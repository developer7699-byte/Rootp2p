import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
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
   * Idempotency note (Task 3 finding): a retry must not hand `confirm` a
   * fresh quote under the same key, because `confirm`'s own idempotency is
   * keyed off the quote id and would read a second quote as "this key was
   * already used for something else". An existing order under this key is
   * looked up first and its quote reused, so a retry resumes the same
   * order — whether it already finished or stalled between binding the
   * payee and locking the funds — instead of colliding with it.
   */
  async createPayment(
    userId: string,
    input: CreatePaymentInput,
    idempotencyKey: string,
  ): Promise<PayPaymentView> {
    const vpa = (input.vpa ?? '').trim().toLowerCase();
    const amountInr = await this.assertAboveFloor(input.amountInr);
    const verifiedName = await this.verifyOrThrow(vpa);

    const existing = await this.orderByIdempotencyKey(userId, idempotencyKey);
    const quote = existing
      ? await this.quotes.get(existing.quoteId)
      : await this.quotes.create({ userId, side: 'SELL', inrAmount: amountInr });

    let order: Order;
    try {
      order = await this.orders.confirm(quote.id, userId, idempotencyKey, {
        externalPayee: { upiVpa: vpa, holderName: verifiedName },
      });
    } catch (err) {
      // The ledger's own refusal is USDT-shaped ("Your balance is X USDT,
      // but this needs Y USDT") — correct for the wallet, wrong for a
      // customer who never typed USDT. Translate it into the rupee figure
      // they did type rather than let the shape of the asset leak through.
      if (err instanceof BadRequestException && /usdt/i.test(String(err.message))) {
        throw new BadRequestException(
          `You don't have enough to pay ₹${amountInr} right now.`,
        );
      }
      throw err;
    }

    return this.viewFor(order, quote);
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
    const [instruction] = await this.db
      .select()
      .from(schema.orderPaymentInstruction)
      .where(eq(schema.orderPaymentInstruction.orderId, order.id))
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
