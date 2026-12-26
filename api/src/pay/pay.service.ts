import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { hasRole } from '../auth/v1/roles';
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
import type { ObjectStore } from '../storage/object-store';

type Db = NodePgDatabase<typeof schema>;

/**
 * What `PayService` needs from `ObjectStore` (Task 1) — `put` and `signedUrl`
 * only, as a structural type rather than the concrete class. `ObjectStore`
 * carries private fields, so a plain stub object (the brief's "stubbing
 * `ObjectStore` itself is fine; it is not PostgreSQL") could never satisfy
 * the class type directly; `Pick` drops that nominal requirement while still
 * keeping the two call signatures type-checked against the real class.
 */
type EvidenceStore = Pick<ObjectStore, 'put' | 'signedUrl'>;

/** What a multipart upload hands the controller — just the fields used here. */
export interface UploadedEvidenceFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

/** 5 minutes (PRD design §7.6): long enough to load, short enough to not be a standing leak. */
const EVIDENCE_URL_TTL_SECONDS = 5 * 60;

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
  /** "I need proof of payment" (Task 7). Defaults to `false` when absent. */
  evidenceRequired?: boolean;
  /**
   * The payload the customer scanned, carried through from `resolvePayee`
   * so the merchant can be shown the shop's own QR. Absent when the UPI ID
   * was typed rather than scanned.
   */
  payload?: string;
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

/** A row in the customer's own list of QR payments (Task 8). */
export interface PayPaymentListItem extends PayPaymentView {
  createdAt: Date;
}

/**
 * One QR payment, in full (Task 8). The engine underneath is an ordinary
 * sell order; nothing here says so. `paidBy` is who the shop soundbox will
 * announce — filled in only once a merchant has accepted and declared which
 * of their own accounts they are paying from, and `null` until then.
 */
export interface PayPaymentDetail extends PayPaymentListItem {
  paidBy: { holderName: string; upiVpa: string | null } | null;
  utr: string | null;
  hasEvidence: boolean;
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
    private readonly objectStore?: EvidenceStore,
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
    const qrPayload = this.assertSameShop(vpa, input.payload);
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
        externalPayee: {
          upiVpa: vpa,
          holderName: verifiedName,
          evidenceRequired: input.evidenceRequired ?? false,
          qrPayload,
        },
      });
    } catch (err) {
      throw this.customerSafe(err, amountInr);
    }

    return this.viewFor(order, quote);
  }

  /**
   * The customer's own list of QR payments (Task 8, PRD design §7.8). The
   * engine sees a sell order; this never says so — "an order whose PAYEE
   * instruction has `payee_user_id IS NULL`" is the only signal a QR payment
   * carries, and the inner join on that exact condition is both the filter
   * and the proof that an ordinary sell (whose PAYEE row names a platform
   * customer) can never appear here.
   */
  async listPayments(userId: string): Promise<PayPaymentListItem[]> {
    const rows = await this.db
      .select({
        id: schema.p2pOrder.id,
        displayId: schema.p2pOrder.displayId,
        status: schema.p2pOrder.status,
        payeeName: schema.orderPaymentInstruction.holderName,
        vpa: schema.orderPaymentInstruction.upiVpa,
        amountInr: schema.p2pQuote.inrAmount,
        usdtAmount: schema.p2pQuote.usdtAmount,
        createdAt: schema.p2pOrder.createdAt,
      })
      .from(schema.p2pOrder)
      .innerJoin(
        schema.orderPaymentInstruction,
        and(
          eq(schema.orderPaymentInstruction.orderId, schema.p2pOrder.id),
          eq(schema.orderPaymentInstruction.role, 'PAYEE'),
          isNull(schema.orderPaymentInstruction.payeeUserId),
        ),
      )
      .innerJoin(
        schema.p2pQuote,
        eq(schema.p2pQuote.id, schema.p2pOrder.quoteId),
      )
      .where(eq(schema.p2pOrder.customerId, userId))
      .orderBy(desc(schema.p2pOrder.createdAt));

    return rows;
  }

  /**
   * One QR payment, for its own customer only (Task 8). Scoped to the same
   * QR-pay join `listPayments` uses, so a stranger's payment — or an
   * ordinary sell, which this join can never match — is a plain 404, not a
   * 403 that would confirm something exists. `paidBy` and the evidence
   * fields are read separately: they describe state that may not exist yet
   * (no merchant has accepted, or nothing has been uploaded), where the
   * PAYEE join above describes state that always does.
   */
  async paymentDetail(
    userId: string,
    orderId: string,
  ): Promise<PayPaymentDetail> {
    const [row] = await this.db
      .select({
        id: schema.p2pOrder.id,
        displayId: schema.p2pOrder.displayId,
        status: schema.p2pOrder.status,
        payeeName: schema.orderPaymentInstruction.holderName,
        vpa: schema.orderPaymentInstruction.upiVpa,
        amountInr: schema.p2pQuote.inrAmount,
        usdtAmount: schema.p2pQuote.usdtAmount,
        createdAt: schema.p2pOrder.createdAt,
      })
      .from(schema.p2pOrder)
      .innerJoin(
        schema.orderPaymentInstruction,
        and(
          eq(schema.orderPaymentInstruction.orderId, schema.p2pOrder.id),
          eq(schema.orderPaymentInstruction.role, 'PAYEE'),
          isNull(schema.orderPaymentInstruction.payeeUserId),
        ),
      )
      .innerJoin(
        schema.p2pQuote,
        eq(schema.p2pQuote.id, schema.p2pOrder.quoteId),
      )
      .where(
        and(
          eq(schema.p2pOrder.id, orderId),
          eq(schema.p2pOrder.customerId, userId),
        ),
      )
      .limit(1);

    if (!row) throw new NotFoundException('That payment does not exist.');

    // Who the shop soundbox will announce — the PAYER row a merchant
    // declares at accept (Task 5), filtered by role for the same reason
    // every other read of this table is: a PAYEE row sits beside it.
    const [payer] = await this.db
      .select({
        holderName: schema.orderPaymentInstruction.holderName,
        upiVpa: schema.orderPaymentInstruction.upiVpa,
      })
      .from(schema.orderPaymentInstruction)
      .where(
        and(
          eq(schema.orderPaymentInstruction.orderId, orderId),
          eq(schema.orderPaymentInstruction.role, 'PAYER'),
        ),
      )
      .limit(1);

    // The payment reference specifically (Task 6 review finding 2): an
    // evidence screenshot can land its own `payment_proof` row, with `utr`
    // null, beside the one `submitUtr` writes.
    const [utrRow] = await this.db
      .select({ utr: schema.paymentProof.utr })
      .from(schema.paymentProof)
      .where(
        and(
          eq(schema.paymentProof.orderId, orderId),
          isNotNull(schema.paymentProof.utr),
        ),
      )
      .orderBy(desc(schema.paymentProof.createdAt))
      .limit(1);

    const [evidenceRow] = await this.db
      .select({ url: schema.paymentProof.url })
      .from(schema.paymentProof)
      .where(
        and(
          eq(schema.paymentProof.orderId, orderId),
          isNotNull(schema.paymentProof.url),
        ),
      )
      .limit(1);

    return {
      ...row,
      paidBy: payer
        ? { holderName: payer.holderName, upiVpa: payer.upiVpa }
        : null,
      utr: utrRow?.utr ?? null,
      hasEvidence: !!evidenceRow,
    };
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
   * The scanned payload, checked against the VPA it is supposed to belong
   * to, so the merchant screen can show the shop's own QR (merchant tier
   * round, Q1). A rebuilt QR would lose `mc`, `tr` and `sign` and scan as a
   * plain transfer, so the sticker's bytes are what travel.
   *
   * A payload naming another shop is refused rather than dropped, and
   * refused here — before the quote — so nothing is created to clean up.
   * The two fields come from the same scan; if they disagree, the client
   * is confused about which shop is being paid, and that is not a thing to
   * carry into an immutable row a human will be told to pay from.
   */
  private assertSameShop(
    vpa: string,
    payload: string | undefined,
  ): string | undefined {
    const raw = (payload ?? '').trim();
    if (!raw) return undefined;

    // Not a UPI QR, or no usable VPA in it: `parseUpiQr`'s own refusals,
    // in its own customer-readable words.
    if (parseUpiQr(raw).vpa !== vpa) {
      throw new BadRequestException(
        'That QR is for a different UPI ID. Scan the shop’s QR again.',
      );
    }
    this.assertRupees(raw);
    return raw;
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

  /**
   * The screenshot, when the customer asked for one (PRD design §7.5, §7.6).
   * Only the merchant assigned to this payment may upload — not a third
   * party, and not a merchant who merely exists. `payment_proof.url` is
   * written in the same statement that creates the proof row, so there is
   * never a row without an object behind it: the S3 put happens first and,
   * if it throws (wrong content type, too large), nothing is written.
   */
  async uploadEvidence(
    orderId: string,
    actorId: string,
    file: UploadedEvidenceFile | undefined,
  ): Promise<{ uploaded: true }> {
    if (!file) {
      throw new BadRequestException('Attach a screenshot to continue.');
    }

    await this.assertMerchantAssigned(orderId, actorId);

    const key = `pay/${orderId}/${randomUUID()}`;
    try {
      await this.store().put(key, file.buffer, file.mimetype);
    } catch {
      // `ObjectStore.put`'s own refusal (wrong content type, over 5 MB) is a
      // plain `Error`, not customer-facing copy — translate rather than let
      // it surface as a 500 or leak storage-layer wording.
      throw new BadRequestException(
        'That file could not be used. Upload a PNG, JPEG or WEBP screenshot.',
      );
    }

    await this.db.transaction(async (tx) => {
      await tx.insert(schema.paymentProof).values({ orderId, url: key });
    });

    return { uploaded: true };
  }

  /**
   * Read-back is a signed URL with a short TTL, never the bytes (PRD design
   * §7.6) — this is a real person's bank app on the other end of that key.
   * Authorised against the order's two parties — the customer and whichever
   * merchant is assigned — plus staff (PRD §9.2), as predicates checked here
   * rather than left to whatever guard happens to sit on the route.
   */
  async getEvidence(
    orderId: string,
    actorId: string,
  ): Promise<{ url: string }> {
    const [order] = await this.db
      .select({ customerId: schema.p2pOrder.customerId })
      .from(schema.p2pOrder)
      .where(eq(schema.p2pOrder.id, orderId))
      .limit(1);
    if (!order) throw new NotFoundException('That payment does not exist.');

    const assignment = await this.assignmentFor(orderId);
    const isParty =
      actorId === order.customerId || assignment?.userId === actorId;

    if (!isParty && !(await this.isStaff(actorId))) {
      throw new ForbiddenException(
        'You are not a party to this payment, so you cannot view its evidence.',
      );
    }

    const [proof] = await this.db
      .select({ url: schema.paymentProof.url })
      .from(schema.paymentProof)
      .where(
        and(
          eq(schema.paymentProof.orderId, orderId),
          isNotNull(schema.paymentProof.url),
        ),
      )
      .orderBy(desc(schema.paymentProof.createdAt))
      .limit(1);

    if (!proof?.url) {
      throw new NotFoundException(
        'No screenshot has been uploaded for this payment.',
      );
    }

    const url = await this.store().signedUrl(
      proof.url,
      EVIDENCE_URL_TTL_SECONDS,
    );
    return { url };
  }

  private async assertMerchantAssigned(
    orderId: string,
    actorId: string,
  ): Promise<void> {
    const [order] = await this.db
      .select({ id: schema.p2pOrder.id })
      .from(schema.p2pOrder)
      .where(eq(schema.p2pOrder.id, orderId))
      .limit(1);
    if (!order) throw new NotFoundException('That payment does not exist.');

    const assignment = await this.assignmentFor(orderId);
    if (!assignment || assignment.userId !== actorId) {
      // No "merchant" in this message (PRD design §4 vocabulary rule): the
      // route has no role gate of its own, so a customer who calls it by
      // mistake or on purpose reads this same refusal.
      throw new ForbiddenException(
        'You are not assigned to handle this payment, so you cannot attach a screenshot.',
      );
    }
  }

  private async assignmentFor(
    orderId: string,
  ): Promise<{ userId: string } | undefined> {
    const [assignment] = await this.db
      .select({ userId: schema.merchantAssignment.userId })
      .from(schema.merchantAssignment)
      .where(eq(schema.merchantAssignment.orderId, orderId))
      .limit(1);
    return assignment;
  }

  /** SUPPORT or SUPER_ADMIN (PRD §9.2) — the same pair `StaffGuard` admits. */
  private async isStaff(userId: string): Promise<boolean> {
    return (
      (await hasRole(this.db, userId, 'SUPPORT')) ||
      (await hasRole(this.db, userId, 'SUPER_ADMIN'))
    );
  }

  private store(): EvidenceStore {
    if (!this.objectStore) {
      throw new Error('PayService: ObjectStore is not configured.');
    }
    return this.objectStore;
  }
}
