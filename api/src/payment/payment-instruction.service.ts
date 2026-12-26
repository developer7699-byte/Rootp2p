import {
  BadRequestException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { parseUpiQr, VPA } from './upi-qr';

/** The same cap `parseUpiQr` applies to a QR's claimed name (`upi-qr.ts`). */
const MAX_HOLDER_NAME = 120;

/** The DTO's own cap on a scanned payload (`pay.dto.ts`), applied again here. */
const MAX_QR_PAYLOAD = 2048;

type Db = NodePgDatabase<typeof schema>;

export type PaymentInstructionRole = 'PAYEE' | 'PAYER';

export interface PaymentInstructionView {
  orderId: string;
  /** Which side of the money this row describes (Task 5). */
  role: PaymentInstructionRole;
  /** Null for a shop with no account here (UPI QR pay, PRD §7.8). */
  payeeUserId: string | null;
  type: 'BANK' | 'UPI';
  holderName: string;
  accountNumber: string | null;
  ifsc: string | null;
  upiVpa: string | null;
  /** The shop's own QR, when one was scanned (UPI QR pay, PRD §7.8). */
  qrPayload: string | null;
}

/** Where to pay a shop that has no account here (UPI QR pay, PRD §7.8). */
export interface ExternalPayee {
  upiVpa: string;
  holderName: string;
  /**
   * The customer's own choice, at the moment they created this payment
   * (Task 7): require a screenshot before the merchant can submit a UTR for
   * it. A property of this payment, not of the order's money, so it is
   * stored on the PAYEE row this bind writes rather than anywhere shared
   * across orders. Defaults to `false` — most payments ask for nothing more
   * than the UTR itself.
   */
  evidenceRequired?: boolean;
  /**
   * The shop's QR payload, exactly as scanned, so the merchant can be shown
   * the identical code rather than one rebuilt from the VPA. Optional: a
   * customer who typed the UPI ID scanned nothing.
   */
  qrPayload?: string;
}

export interface BindOptions {
  /** A specific method to bind; otherwise the payee's default is used. */
  methodId?: string;
  /**
   * Pay a shop directly instead of resolving a stored method. Mutually
   * exclusive with `methodId` — a bind is either a platform user's method
   * or a scan-and-pay destination, never both.
   */
  externalPayee?: ExternalPayee;
  /** Run inside the caller's transaction, so a bind and a bond commit together. */
  tx?: Db;
  /**
   * Which side of the money this bind is for. Defaults to `PAYEE` — the
   * original, and still by far the common, meaning. `PAYER` is UPI QR pay
   * only (Task 5): the accepting merchant's own account, paying the shop
   * out of pocket, so the customer can read the same name the shop's
   * soundbox will announce.
   */
  role?: PaymentInstructionRole;
}

/**
 * The seam the engine binds through. Kept narrow and optional on the engine
 * side (like the broadcaster) so the ledger services stay testable without the
 * payment module, and so there is exactly one place that freezes a payee.
 */
export interface PaymentInstructionBinder {
  bind(
    orderId: string,
    payeeUserId: string,
    opts?: BindOptions,
  ): Promise<PaymentInstructionView>;
}

/**
 * Freezes an INR destination onto an order (PRD §6.3/§6.4) — a payee's, on
 * every path but one, and a QR pay merchant's own paying account (Task 5) on
 * that one. The snapshot is law like the quote (PRD §7): once bound, editing
 * or removing the source method cannot change what a historical order said.
 * Binding is idempotent per role — one PAYEE row and, on a QR pay order, one
 * PAYER beside it — so a retried confirm or accept neither duplicates nor
 * rewrites either.
 */
@Injectable()
export class PaymentInstructionService implements PaymentInstructionBinder {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async bind(
    orderId: string,
    payeeUserId: string,
    opts: BindOptions = {},
  ): Promise<PaymentInstructionView> {
    if (opts.methodId && opts.externalPayee) {
      throw new BadRequestException(
        'A bind is either a stored method or an external payee, never both.',
      );
    }

    const role = opts.role ?? 'PAYEE';
    const db = opts.tx ?? this.db;
    const values = opts.externalPayee
      ? this.fromExternalPayee(orderId, opts.externalPayee, role)
      : await this.fromStoredMethod(
          db,
          orderId,
          payeeUserId,
          role,
          opts.methodId,
        );

    const [row] = await db
      .insert(schema.orderPaymentInstruction)
      .values(values)
      .onConflictDoNothing()
      .returning();

    if (row) return toView(row);

    // Already bound for this role (a retried confirm/accept). The first
    // binding for that role stands. Filtered by role too, now that an order
    // can carry both a PAYEE and a PAYER row — reading back by order_id
    // alone would pick whichever row Postgres happened to return first.
    const [existing] = await db
      .select()
      .from(schema.orderPaymentInstruction)
      .where(
        and(
          eq(schema.orderPaymentInstruction.orderId, orderId),
          eq(schema.orderPaymentInstruction.role, role),
        ),
      )
      .limit(1);
    return toView(existing);
  }

  /**
   * Builds the row for a shop payee. This is a freezing point, not the QR
   * parser's trust boundary — `parseUpiQr` already validates whatever a
   * caller resolved the VPA against — but it is the one place every path to
   * this immutable row passes through, so it re-checks the VPA's shape and
   * caps the claimed name defensively, rather than assuming every future
   * caller remembered to.
   */
  private fromExternalPayee(
    orderId: string,
    externalPayee: ExternalPayee,
    role: PaymentInstructionRole,
  ): typeof schema.orderPaymentInstruction.$inferInsert {
    const vpa = externalPayee.upiVpa.trim().toLowerCase();
    if (!VPA.test(vpa)) {
      throw new BadRequestException(
        'That UPI ID is not a usable shape for a shop payee.',
      );
    }

    return {
      orderId,
      role,
      payeeUserId: null,
      sourceMethodId: null,
      type: 'UPI',
      holderName: externalPayee.holderName.slice(0, MAX_HOLDER_NAME),
      accountNumber: null,
      ifsc: null,
      upiVpa: vpa,
      evidenceRequired: externalPayee.evidenceRequired ?? false,
      qrPayload: qrPayloadFor(vpa, externalPayee.qrPayload),
    };
  }

  private async fromStoredMethod(
    db: Db,
    orderId: string,
    payeeUserId: string,
    role: PaymentInstructionRole,
    methodId?: string,
  ): Promise<typeof schema.orderPaymentInstruction.$inferInsert> {
    const method = await this.resolve(db, payeeUserId, role, methodId);
    return {
      orderId,
      role,
      payeeUserId,
      sourceMethodId: method.id,
      type: method.type,
      holderName: method.holderName,
      accountNumber: method.accountNumber,
      ifsc: method.ifsc,
      upiVpa: method.upiVpa,
    };
  }

  private async resolve(
    db: Db,
    payeeUserId: string,
    role: PaymentInstructionRole,
    methodId?: string,
  ): Promise<typeof schema.paymentMethod.$inferSelect> {
    const where = methodId
      ? and(
          eq(schema.paymentMethod.id, methodId),
          eq(schema.paymentMethod.userId, payeeUserId),
          isNull(schema.paymentMethod.deletedAt),
        )
      : and(
          eq(schema.paymentMethod.userId, payeeUserId),
          eq(schema.paymentMethod.isDefault, true),
          isNull(schema.paymentMethod.deletedAt),
        );

    const [row] = await db
      .select()
      .from(schema.paymentMethod)
      .where(where)
      .limit(1);

    if (!row) {
      if (methodId) {
        throw new UnprocessableEntityException(
          'NO_PAYMENT_METHOD: that payment method is not available.',
        );
      }
      throw new UnprocessableEntityException(
        role === 'PAYER'
          ? 'NO_PAYMENT_METHOD: add a bank or UPI method to pay the shop from.'
          : 'NO_PAYMENT_METHOD: add a bank or UPI method to receive the rupees.',
      );
    }
    return row;
  }
}

function toView(
  row: typeof schema.orderPaymentInstruction.$inferSelect,
): PaymentInstructionView {
  return {
    orderId: row.orderId,
    role: row.role,
    payeeUserId: row.payeeUserId,
    type: row.type,
    holderName: row.holderName,
    accountNumber: row.accountNumber,
    ifsc: row.ifsc,
    upiVpa: row.upiVpa,
    qrPayload: row.qrPayload,
  };
}

/**
 * The scanned payload, but only when it really is this payee's own QR.
 *
 * Defence in depth, like the VPA shape check above rather than a trust
 * boundary — `PayService.createPayment` refuses a mismatch outright, before
 * any money moves. Here the payment is already good and the row is about to
 * be frozen, so a payload that disagrees with the VPA beside it is dropped
 * instead: a merchant shown a QR that pays somebody else is worse than a
 * merchant shown no QR at all, and the VPA line still says where to pay.
 */
function qrPayloadFor(vpa: string, payload: string | undefined): string | null {
  const raw = (payload ?? '').trim();
  if (!raw || raw.length > MAX_QR_PAYLOAD) return null;
  try {
    return parseUpiQr(raw).vpa === vpa ? raw : null;
  } catch {
    return null;
  }
}
