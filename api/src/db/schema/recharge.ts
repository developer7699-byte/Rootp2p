import { sql } from 'drizzle-orm';
import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { rechargeOrderStatus } from './enums';
import { user } from './identity';
import { inr, usdt } from './money-columns';
import { walletAccount } from './money';

/**
 * One mobile recharge a customer bought (docs/superpowers/specs/
 * 2026-12-15-mobile-recharge-a1topup-design.md).
 *
 * Its own table rather than columns bolted onto `gift_card_order`, because a
 * recharge shares none of that table's nouns: there is no pack, no face
 * value, no voucher code to seal and no vault to claim from. What the two do
 * share is the money path, and that lives in the journal rather than in
 * either table.
 *
 * The row is not the money — same rule as `gift_card_order`. The money is the
 * journal the purchase posted, and nothing here is ever written without a
 * matching journal in the same transaction.
 *
 * Every figure is frozen at purchase and never re-read. The rate moves
 * between placing a recharge and settling it, and a refund computed at
 * today's rate returns a different number from the one that was taken.
 */
export const rechargeOrder = pgTable(
  'recharge_order',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayId: text('display_id')
      .notNull()
      .unique().default(sql`gen_display_id('RCH')`),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => walletAccount.id),

    /**
     * The vendor's `txid`. Null until they have accepted the recharge.
     * Unique for the reason `gift_card_order.provider_order_id` is: the
     * poller reads orders back by it, and two of our rows pointing at one of
     * theirs would settle the same recharge twice.
     *
     * Note this is *their* id. The id we send them as `orderid`, and the one
     * their callback echoes back as `txid` despite the name, is this row's
     * own `id`.
     */
    providerTxId: text('provider_tx_id').unique(),

    /**
     * The operator's own reference for a completed recharge — what a customer
     * quotes to their telco when they claim the money never arrived.
     *
     * On a failure this same field carries the *reason* instead, because the
     * vendor overloads it: `Low Balance`, `Invalid IP`, `Operator Down`. Only
     * `status` says which of the two meanings applies.
     */
    operatorRef: text('operator_ref'),

    /** The vendor's operator code, frozen: `A`, `RC`, `BT`, `BR`, `V`, `I`. */
    operatorCode: text('operator_code').notNull(),
    /** Our display name for it at purchase, so a receipt reads the same forever. */
    operatorName: text('operator_name').notNull(),
    /**
     * The vendor's circle code. `0` means unknown and is the default — the
     * vendor resolves it, which is better than a guess from a number prefix
     * that portability stopped making reliable.
     */
    circleCode: text('circle_code').notNull().default('0'),

    /**
     * Which of the vendor's nine services this is — MOBILE, DTH, ELECTRICITY
     * and so on. Frozen at purchase alongside the operator code, because the
     * code tables are ours and editable: an operator moved between services,
     * or retired outright, must not change what a settled order says it was.
     *
     * Plain text rather than an enum. These are A1Topup's categories, not
     * ours, and a provider adding a tenth service should be one row in
     * `operators.ts` rather than a migration.
     */
    serviceType: text('service_type').notNull(),

    /** The number that was recharged. */
    number: text('number').notNull(),

    /**
     * Extra biller fields the vendor asks for on a few boards — MSEDC's
     * billing unit, Reliance Energy's cycle number. Null for every other
     * payment. Frozen here because settlement places the vendor call later
     * and has nowhere else to read them from.
     */
    value1: text('value1'),
    value2: text('value2'),

    /**
     * What the customer asked to pay the biller, and exactly what they are
     * charged. There is no markup anywhere: the operator or board sets the
     * amount and the vendor pays us a commission out of it.
     */
    amountInr: inr('amount_inr').notNull(),

    /**
     * What the recharge cost us — the vendor's `debited`, which is `amount`
     * less their commission, so it is always the *smaller* number. The
     * mirror image of `gift_card_order.provider_cost_inr`, which is a cost
     * below a marked-up price; here there is no markup and the margin is
     * entirely the vendor's commission.
     *
     * Null until the vendor has answered, because it arrives on their
     * response rather than from any catalogue we could read beforehand. The
     * `COMPLETED` journal cannot be written while it is null — the split of
     * `LOCKED` into `EXTERNAL` and `REVENUE` has no other source.
     *
     * Never on a read path. See `publicRechargeOrder`.
     */
    providerCostInr: inr('provider_cost_inr'),

    /** The USDT/INR rate the debit was computed at, frozen. */
    rateInr: inr('rate_inr').notNull(),
    /** What was actually taken from the wallet. A refund returns this exactly. */
    usdtAmount: usdt('usdt_amount').notNull(),

    /**
     * When we first handed this recharge to the vendor — committed in its own
     * transaction *before* the call goes out, which is the whole point of it.
     *
     * A recharge is not safely retryable. If the request times out we do not
     * know whether the phone was credited, and the vendor refuses a repeated
     * `orderid`, so a blind second `place` would come back as a refusal and
     * refund a customer whose recharge may well have landed.
     *
     * So this column is the fact that survives a crash: once it is set, the
     * settlement path only ever *reads* the order back by `orderid` and never
     * places it again. Null means the vendor has certainly never seen it.
     */
    submittedAt: timestamp('submitted_at', { withTimezone: true }),

    status: rechargeOrderStatus('status').notNull().default('PENDING'),

    /**
     * Why it failed, in the vendor's own words where they gave any. Shown to
     * the customer, so it carries no figure of ours.
     */
    errorCode: text('error_code'),

    /**
     * The `Idempotency-Key` the purchase arrived under. Unique, and that
     * uniqueness is the whole replay defence: a retried POST finds this row
     * and returns it rather than recharging the phone a second time.
     *
     * It doubles as the vendor's `orderid` guard — they refuse a repeated
     * `orderid`, and ours is this row's `id`, which only exists once.
     */
    idempotency: text('idempotency').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('recharge_order_idempotency_key').on(t.idempotency),
    /** The customer's own history, newest first. */
    index('recharge_order_user_created_idx').on(t.userId, t.createdAt),
    /** The poller's claim: every order not yet terminal, oldest first. */
    index('recharge_order_status_created_idx').on(t.status, t.createdAt),
  ],
);
