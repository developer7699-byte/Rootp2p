import { sql } from 'drizzle-orm';
import {
  boolean,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { paymentInstructionRole, paymentMethodType } from './enums';
import { user } from './identity';
import { p2pOrder } from './p2p';

/**
 * A user's INR payee destination (PRD §6.3/§6.4). Reference data, not money —
 * no ledger touches this. Both roles hold methods: a merchant receives INR on a
 * buy, a customer receives INR on a sell.
 *
 * Soft-deleted, never hard-deleted: an order's payment snapshot references the
 * method it was taken from, and the audit trail must survive a user removing it.
 */
export const paymentMethod = pgTable(
  'payment_method',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayId: text('display_id')
      .notNull()
      .unique().default(sql`gen_display_id('PAY')`),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    type: paymentMethodType('type').notNull(),
    label: text('label').notNull(),
    holderName: text('holder_name').notNull(),
    /** BANK only. */
    accountNumber: text('account_number'),
    /** BANK only. */
    ifsc: text('ifsc'),
    /** UPI only. */
    upiVpa: text('upi_vpa'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    // At most one live default per user. A deleted method never counts.
    uniqueIndex('payment_method_one_default_idx')
      .on(t.userId)
      .where(sql`${t.isDefault} and ${t.deletedAt} is null`),
  ],
);

/**
 * The payee instruction frozen onto an order at the moment it binds — the SELL
 * customer's method at confirm, the BUY merchant's method at accept. Immutable
 * like the quote snapshot (PRD §7): a later edit or deletion of the source
 * method must not change where a historical order said to pay.
 */
export const orderPaymentInstruction = pgTable(
  'order_payment_instruction',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => p2pOrder.id),
    /**
     * Which side of the money this row describes (Task 5). `PAYEE` is the
     * existing meaning: who receives the rupees. `PAYER` is new: on a QR pay
     * order the accepting merchant's own account, paying the shop out of
     * pocket — recorded so the customer can read a name back against the
     * shop soundbox's announcement.
     */
    role: paymentInstructionRole('role').notNull().default('PAYEE'),
    /**
     * The platform user this row is about: who receives the rupees for a
     * `PAYEE` row, or the merchant paying for a `PAYER` row.
     *
     * Null only on a `PAYEE` row for a scan-and-pay order, where the rupees
     * go to a shop that has no account here. The instruction still says
     * exactly where to pay — `upiVpa` and `holderName` — which is all the
     * merchant needs. A `PAYER` row is always a platform merchant, so it is
     * never null.
     */
    payeeUserId: uuid('payee_user_id').references(() => user.id),
    /** Trace back to the source; nullable because the method may later be removed. */
    sourceMethodId: uuid('source_method_id').references(
      () => paymentMethod.id,
    ),
    type: paymentMethodType('type').notNull(),
    holderName: text('holder_name').notNull(),
    accountNumber: text('account_number'),
    ifsc: text('ifsc'),
    upiVpa: text('upi_vpa'),
    /**
     * Whether a screenshot must exist before a UTR against this payment can
     * be submitted (Task 7, PRD design §7.5). A property of this specific
     * payment's PAYEE row — not of the order's money — set once at bind time
     * from the customer's own choice and never revisited. Always `false` on
     * a `PAYER` row and on an ordinary sell's `PAYEE` row: only a customer
     * creating a QR payment can ask for this.
     */
    evidenceRequired: boolean('evidence_required').notNull().default(false),
    /**
     * The shop's own QR payload, exactly as the customer scanned it, so the
     * merchant can be shown the identical code instead of one rebuilt from
     * `upiVpa`. A rebuilt QR loses the merchant parameters the sticker
     * carries (`mc`, `tr`, `sign`) and scans as a plain person-to-person
     * transfer — a different payment, with different limits and a different
     * soundbox line for the customer to read back.
     *
     * Null on every row but a scan-and-pay `PAYEE` one, and null there too
     * when the customer typed the UPI ID instead of scanning anything.
     */
    qrPayload: text('qr_payload'),
    chosenAt: timestamp('chosen_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // One instruction per order per role: a PAYEE row and, on a QR pay
    // order only, a PAYER row beside it. Was UNIQUE(order_id) alone before
    // Task 5; `PaymentInstructionService.bind`'s onConflictDoNothing +
    // read-back re-bind stays correct against this wider key because it
    // always reads back filtered by both order_id and role.
    uniqueIndex('order_payment_instruction_order_role_idx').on(
      t.orderId,
      t.role,
    ),
  ],
);
