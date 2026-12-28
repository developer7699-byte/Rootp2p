import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * PRD §9.2. Two admin roles in v1: SUPPORT reads everything and moves no money,
 * SUPER_ADMIN does everything. The essential separation is between people who
 * look at things and people who move money — a support account able to release
 * escrow is the most common insider-fraud path in platforms like this.
 */
export const roleName = pgEnum('role_name', [
  'CUSTOMER',
  'MERCHANT',
  'SUPPORT',
  'SUPER_ADMIN',
]);

/**
 * PRD §9.3. Features declare named capabilities. GIFT_CARD and UTILITY
 * entered here in the phase-2 migration, per
 * docs/decisions/2026-12-05-phase-2-store-and-recharge.md: that is the §18
 * re-entry the deferral always pointed to. GIFT_CARD is granted to CUSTOMER
 * only; UTILITY is granted to nobody until recharge exists.
 */
export const capabilityKey = pgEnum('capability_key', [
  'DEPOSIT',
  'WITHDRAW',
  'SEND',
  'P2P_BUY',
  'P2P_SELL',
  'GIFT_CARD',
  /**
   * Tier 3: a merchant desk trusted to go and buy a voucher we are out of.
   * Deliberately not `GIFT_CARD`, which is a customer's right to buy one —
   * sourcing hands a stranger's money to a desk on the strength of a code
   * nobody can verify, so it is granted desk by desk by an admin and to no
   * role by default.
   */
  'GIFT_CARD_SOURCE',
  'UTILITY',
]);

export const grantEffect = pgEnum('grant_effect', ['ALLOW', 'DENY']);

export const userStatus = pgEnum('user_status', [
  'PENDING_VERIFICATION',
  'ACTIVE',
  'SUSPENDED',
  'CLOSED',
]);

export const merchantStatus = pgEnum('merchant_status', [
  'APPLIED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'ACTIVE',
  'INACTIVE',
]);

/**
 * What a merchant must put up before the desk may trade (decided 2026-12-29).
 * Two documents, both images: the identity and the bank account the rupees
 * will actually move through.
 */
export const merchantDocumentKind = pgEnum('merchant_document_kind', [
  'AADHAAR',
  'BANK_PASSBOOK',
]);

export const otpPurpose = pgEnum('otp_purpose', [
  'REGISTER',
  'LOGIN',
  'RESET_PASSWORD',
  'ADMIN_2FA',
  'SECURITY_CHANGE',
  'ACTION_2FA',
]);

export const securityMethod = pgEnum('security_method', [
  'EMAIL_OTP',
  'TOTP',
  'PASSCODE',
]);

export const ledgerDirection = pgEnum('ledger_direction', ['DEBIT', 'CREDIT']);

/**
 * PRD §5.2 defines four wallet buckets: available, locked, bonded and pending.
 * PRD §5.1 requires a dedicated ROUNDING account so a dropped sub-paisa residue
 * cannot silently unbalance a journal. REVENUE is the platform's own earnings
 * account, which the settlement journals in §6.3 and §6.4 post into.
 *
 * TREASURY is USDT the platform owns and holds in the hot wallet — operating
 * float sent in by hand — as against REVENUE, which is what it has earned.
 * Keeping them apart matters because once float and fees share a bucket
 * nobody can separate them afterwards.
 */
export const ledgerAccountType = pgEnum('ledger_account_type', [
  'AVAILABLE',
  'LOCKED',
  'BONDED',
  'PENDING',
  'PLATFORM_FEE',
  'ESCROW',
  'EXTERNAL',
  'ROUNDING',
  'REVENUE',
  'TREASURY',
]);

/**
 * PRD §6.6. Exactly the states the spec's machine names — no more. The
 * previous fourteen values were the prototype's and described a different
 * flow; a state nothing can reach is a state someone will eventually write
 * into the column by hand.
 */
export const orderStatus = pgEnum('order_status', [
  'QUOTED',
  'AWAITING_MERCHANT',
  'ACCEPTED',
  'PAYMENT_SUBMITTED',
  'COMPLETED',
  'DISPUTED',
  'REFUNDED',
  'EXPIRED',
]);

/** Which way the price has to move for an alert to fire. */
export const rateAlertDirection = pgEnum('rate_alert_direction', [
  'ABOVE',
  'BELOW',
]);

export const ticketStatus = pgEnum('ticket_status', [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_FOR_USER',
  'RESOLVED',
  'CLOSED',
]);

/**
 * PRD §6.10's closed list, stated so it holds on both sides of a trade.
 *
 * RELEASE pays the escrow to the counterparty as a normal settlement would —
 * the payer did pay. REFUND returns it to whoever posted it — they did not.
 * SPLIT divides it. REFUND_WITH_PENALTY refunds in full and draws
 * compensation from the defaulting party's bond.
 */
export const disputeOutcome = pgEnum('dispute_outcome', [
  'RELEASE',
  'REFUND',
  'SPLIT',
  'REFUND_WITH_PENALTY',
]);

export const disputeStatus = pgEnum('dispute_status', [
  'OPEN',
  'UNDER_REVIEW',
  'RESOLVED_CUSTOMER',
  'RESOLVED_MERCHANT',
  'CLOSED',
]);

export const quoteSide = pgEnum('quote_side', ['BUY', 'SELL']);

/**
 * PRD §6.2. A customer enters either a USDT quantity or an INR amount and the
 * system solves for the other. This records which one they typed: that side is
 * exact, and the derived side absorbs the remainder. A dispute six months
 * later can then show which figure was authoritative rather than arguing about
 * a paisa.
 */
export const authoritativeSide = pgEnum('authoritative_side', [
  'CRYPTO',
  'FIAT',
]);

/**
 * PRD §6.3/§6.4. A payee's INR destination for the manual bank-to-bank leg.
 * A UPI VPA here is a static payee address the payer sends to — not a scanned
 * QR, which is a §3 non-goal.
 */
export const paymentMethodType = pgEnum('payment_method_type', ['BANK', 'UPI']);

/**
 * UPI QR pay (PRD §7.8, Task 5). `order_payment_instruction` now holds two
 * rows for a scan-and-pay order: the shop's `PAYEE` destination, bound at
 * confirm, and the accepting merchant's own `PAYER` account — the one the
 * shop's soundbox will announce a name against. Every pre-existing row is a
 * `PAYEE`; `PAYER` exists only on the QR pay path.
 */
export const paymentInstructionRole = pgEnum('payment_instruction_role', [
  'PAYEE',
  'PAYER',
]);

/**
 * docs/decisions/2026-12-05-phase-2-store-and-recharge.md. The provider's own
 * order states, mirrored one for one, so nothing has to be translated at the
 * seam: an order we cannot map is an order whose money nobody can account
 * for. PENDING and PROCESSING are in flight; COMPLETED, FAILED and
 * MANUAL_REVIEW are where the settlement journal (or deliberately, in the
 * held case, no journal) lands.
 *
 * `SOURCING` and `CANCELLED` are the exception to that mirror, and they are
 * an exception by construction rather than by oversight: tier 3 has no
 * provider to mirror. `SOURCING` is an order broadcast to merchant desks and
 * waiting — funds locked, nothing delivered. `CANCELLED` is where one of
 * tier 3's two clocks ran out and the customer was refunded in full. It is
 * deliberately not `FAILED`: a failure is the provider refusing an order we
 * placed, and a support screen that cannot tell the two apart cannot answer
 * "why did my purchase stop". See
 * docs/superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-design.md.
 */
export const giftCardOrderStatus = pgEnum('gift_card_order_status', [
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'MANUAL_REVIEW',
  'SOURCING',
  'CANCELLED',
]);

/**
 * Tier 3's own lifecycle, on the sourcing row rather than the order.
 *
 * `BROADCAST` is open to every eligible desk and nobody has taken it;
 * `ACCEPTED` is one desk's, bonded, with the delivery clock running;
 * `DELIVERED` is a code handed over and paid for, with the bond still held
 * through the complaint window; `CANCELLED` is either clock running out, or
 * the desk giving the order up early.
 */
export const giftCardSourcingStatus = pgEnum('gift_card_sourcing_status', [
  'BROADCAST',
  'ACCEPTED',
  'DELIVERED',
  'CANCELLED',
]);

/**
 * Store slice 3 (the vault). `AVAILABLE` is stock the claim can sell.
 * `SOLD` is `soldOrderId`'s own order, settled. `VOIDED` is rule 19's soft
 * delete for a card that never sold — a decryption fault, a loader fat-
 * finger, a support complaint — kept, not removed. `EXPIRED` is a card the
 * claim must never hand out past its own `expiresAt`; a sweep sets it, the
 * claim's own query never needs to compute it inline.
 */
export const vaultCardStatus = pgEnum('vault_card_status', [
  'AVAILABLE',
  'SOLD',
  'VOIDED',
  'EXPIRED',
]);

/**
 * A recharge's lifecycle (docs/superpowers/specs/2026-12-15-mobile-recharge-
 * a1topup-design.md).
 *
 * Deliberately the same five names `gift_card_order_status` opens with, so
 * the two settlement services can be read against each other line by line.
 * The provider's own vocabulary is only three words — `Success`, `Failure`,
 * `Pending` — and the mapping is in `a1topup.adapter.ts`.
 *
 * `PENDING` is ours alone: the order exists, the money is locked and the
 * provider has not been called yet. `PROCESSING` is the provider's
 * `Pending` — it has the recharge and has not finished. The vendor's own
 * instruction for that state is *do not resend*, which is why it is a
 * status and not a retry.
 *
 * `MANUAL_REVIEW` is not reachable from any provider status. It is where a
 * settlement refuses itself — a cost above what the customer paid, so the
 * revenue leg would be negative — and the funds stay locked for a human.
 * Tier 3's `SOURCING` and `CANCELLED` have no meaning here: nobody sources a
 * recharge from a merchant desk.
 */
export const rechargeOrderStatus = pgEnum('recharge_order_status', [
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
  'MANUAL_REVIEW',
]);
