import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { inr, inrString } from '../money/money';
import { PaymentMethodService } from '../payment/payment-method.service';
import { parseUpiQr } from '../payment/upi-qr';
import { OrderService, type Order } from '../p2p/order.service';
import { QuoteService, type QuoteSnapshot } from '../p2p/quote.service';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';

type Db = NodePgDatabase<typeof schema>;

/** What the customer sees before they type an amount and confirm. */
export interface ResolvedPayee {
  vpa: string;
  /** The QR's own claim. Advisory only — a sticker can say anything. */
  payeeName: string | null;
  /** The verifier's answer. This, not `payeeName`, is what the customer reads. */
  verifiedName: string;
  /** A fixed amount the QR carried, when it had one. */
  amountInr: string | null;
}

export interface CreatePaymentInput {
  vpa: string;
  amountInr: string;
}

export interface PayPaymentView {
  id: string;
  displayId: string;
  status: string;
  payeeName: string | null;
  vpa: string | null;
  amountInr: string;
  usdtAmount: string;
}

/**
 * Scan a shop's UPI QR and pay it in USDT (PRD §7.8).
 *
 * Underneath this is an ordinary SELL order whose rupees go to a shop
 * instead of back to the customer — `OrderService.confirm`'s `externalPayee`
 * path already exists for exactly this. This service's job is the part that
 * is specific to scan-and-pay: turning a QR into a VPA nobody should trust
 * on sight, and refusing to move money against a name this service did not
 * itself verify.
 */
@Injectable()
export class PayService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly methods: PaymentMethodService,
    private readonly quotes: QuoteService,
    private readonly orders: OrderService,
    private readonly settings: SettingsReader = fixedSettings(),
  ) {}

  /**
   * Parse the QR, then verify — the parse is trusted shape, the verify is
   * the only real check (`upi-qr.ts`'s own docs). The customer reads
   * `verifiedName`, never the QR's `payeeName`.
   */
  async resolvePayee(payload: string): Promise<ResolvedPayee> {
    const parsed = parseUpiQr(payload);
    this.assertRupees(payload);
    const verifiedName = await this.verifyOrThrow(parsed.vpa);

    return {
      vpa: parsed.vpa,
      payeeName: parsed.payeeName,
      verifiedName,
      amountInr: parsed.amountInr,
    };
  }

  /**
   * Create the QR payment (PRD §7.8): check the floor, re-verify the VPA
   * server-side — a client-supplied name is never trusted, which is also
   * why `CreatePaymentInput` carries no name field for one to tamper with —
   * quote in INR, and confirm with the shop as an external payee.
   *
   * Idempotency note (Task 3 finding, amended on review — Task 4 finding 2):
   * an existing order under this key is looked up *first*, before the VPA is
   * re-verified or anything is quoted. Two things depend on that ordering.
   * First, `confirm`'s own idempotency is keyed off the quote id it is
   * handed, so a retry that quoted afresh would collide with the order the
   * first call already wrote ("this key was already used for something
   * else") rather than return it. Second, once an order exists its payee is
   * already frozen onto an immutable instruction row — re-verifying buys a
   * retry nothing and can only fail it, which is exactly backwards during
   * the one condition PRD §7.2 treats as expected: a verifier outage. A
   * retry must still be able to recover what the first call already did
   * while the verifier is down, not just while it is up.
   */
  async createPayment(
    userId: string,
    input: CreatePaymentInput,
    idempotencyKey: string,
  ): Promise<PayPaymentView> {
    const vpa = (input.vpa ?? '').trim().toLowerCase();

    const existing = await this.orderByIdempotencyKey(userId, idempotencyKey);
    if (existing) {
      const existingQuote = await this.quotes.get(existing.quoteId);
      return this.viewFor(existing, existingQuote);
    }

    const amountInr = await this.assertAboveFloor(input.amountInr);
    const verifiedName = await this.verifyOrThrow(vpa);

    let quote: QuoteSnapshot;
    let order: Order;
    try {
      // `quotes.create` is inside this try too (Task 4 review finding 1b):
      // its own size limits throw USDT-and-order-shaped refusals just as the
      // ledger's balance check does, and both need the same translation
      // before either reaches a customer.
      quote = await this.quotes.create({
        userId,
        side: 'SELL',
        inrAmount: amountInr,
      });
      order = await this.orders.confirm(quote.id, userId, idempotencyKey, {
        externalPayee: { upiVpa: vpa, holderName: verifiedName },
      });
    } catch (err) {
      throw this.customerSafe(err, amountInr);
    }

    return this.viewFor(order, quote);
  }

  /**
   * Both `quotes.create`'s size limits and the ledger's own insufficient-
   * balance refusal are USDT-and-order-shaped — correct for the engine, wrong
   * for a customer who typed rupees and has never heard of either. Translate
   * the ones that can actually happen here rather than let the shape of the
   * asset leak through; anything else passes through unchanged.
   */
  private customerSafe(err: unknown, amountInr: string): unknown {
    if (!(err instanceof BadRequestException)) return err;
    const message = String(err.message);
    if (!/usdt/i.test(message)) return err;

    if (/balance/i.test(message)) {
      return new BadRequestException(
        `You don't have enough to pay ₹${amountInr} right now.`,
      );
    }
    // The engine's min/max order size, not a balance shortfall — true for
    // both the "too small" and "too large" refusals, so one honest message
    // covers both without claiming the wrong thing happened.
    return new BadRequestException(
      `₹${amountInr} can't be paid as a QR payment right now. Try a different amount.`,
    );
  }

  /**
   * The only real check (`upi-qr.ts`): whatever a QR or a client claims, this
   * is what decides. Unavailable fails closed — see the class docs on why a
   * payee-resolution outage must not fall back to trusting an unverified
   * name — rather than the soft "unavailable" `validateUpi` reports for a
   * saved payment method.
   */
  private async verifyOrThrow(vpa: string): Promise<string> {
    const result = await this.methods.validateUpi(vpa);

    if (result.unavailable) {
      throw new ServiceUnavailableException(
        "We can't verify this UPI ID right now. Please try again shortly.",
      );
    }
    if (!result.valid || !result.holderName) {
      throw new BadRequestException('That UPI ID could not be verified.');
    }
    return result.holderName;
  }

  private async assertAboveFloor(amountInr: string): Promise<string> {
    const value = inr(amountInr);
    if (!value.gt(0)) {
      throw new BadRequestException('Enter an amount to pay.');
    }

    const min = inr(await this.settings.money('upiPay.minInr'));
    if (value.lt(min)) {
      throw new BadRequestException(
        `Pay at least ₹${inrString(min)} to use this.`,
      );
    }
    return inrString(value);
  }

  /**
   * Deferred finding 2 (Task 3): `parseUpiQr` ignores the QR's `cu` field, so
   * a QR priced in another currency parses `amountInr` as though it were
   * rupees. This flow pays rupees, so a declared non-INR currency is refused
   * rather than silently mispriced. Checked independently of the parser —
   * which deliberately ignores fields it does not need — because this is the
   * one caller for whom the field matters.
   */
  private assertRupees(payload: string): void {
    const raw = (payload ?? '').trim();
    const qIndex = raw.indexOf('?');
    if (qIndex === -1) return; // parseUpiQr already refused this payload

    const params = new URLSearchParams(raw.slice(qIndex + 1));
    const currency = (params.get('cu') ?? '').trim().toUpperCase();
    if (currency && currency !== 'INR') {
      throw new BadRequestException(
        'This QR is not a rupee payment. Scan a different one.',
      );
    }
  }

  private async orderByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<Order | null> {
    const [row] = await this.db
      .select()
      .from(schema.p2pOrder)
      .where(eq(schema.p2pOrder.idempotency, idempotencyKey))
      .limit(1);
    if (!row) return null;

    // An idempotency key is not a capability (PRD §13.5): whoever picked it
    // first owns it.
    if (row.customerId !== userId) {
      throw new ForbiddenException('That idempotency key is not yours.');
    }
    return row;
  }

  private async viewFor(
    order: Order,
    quote: QuoteSnapshot,
  ): Promise<PayPaymentView> {
    // Filtered by role too (Task 5): once a merchant accepts, this order can
    // carry a PAYER row beside the shop's PAYEE one — the shop's name and
    // VPA are what the customer reads here, regardless of accept state.
    const [instruction] = await this.db
      .select()
      .from(schema.orderPaymentInstruction)
      .where(
        and(
          eq(schema.orderPaymentInstruction.orderId, order.id),
          eq(schema.orderPaymentInstruction.role, 'PAYEE'),
        ),
      )
      .limit(1);

    return {
      id: order.id,
      displayId: order.displayId,
      status: order.status,
      payeeName: instruction?.holderName ?? null,
      vpa: instruction?.upiVpa ?? null,
      amountInr: quote.inrAmount,
      usdtAmount: quote.usdtAmount,
    };
  }
}
