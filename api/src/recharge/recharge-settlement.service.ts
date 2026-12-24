import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { asc, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import { leg, nonZero, platformLeg } from '../p2p/settlement-legs';
import { inr, payoutDown, usdt, usdtString } from '../money/money';
import { NotificationService } from '../notifications/notification.service';
import {
  RechargeFault,
  RechargeRejection,
  RECHARGE_PROVIDER,
  type ProviderRecharge,
  type RechargeProvider,
} from './recharge.port';
import type { RechargeOrder } from './recharge.service';

type Db = NodePgDatabase<typeof schema>;

const TERMINAL: ReadonlyArray<RechargeOrder['status']> = [
  'COMPLETED',
  'FAILED',
];

/** Every status the poller must keep visiting. The mirror image of `TERMINAL`. */
const NOT_TERMINAL: ReadonlyArray<RechargeOrder['status']> = [
  'PENDING',
  'PROCESSING',
  'MANUAL_REVIEW',
];

/**
 * Settling a recharge against whatever A1Topup now says
 * (docs/superpowers/specs/2026-12-15-mobile-recharge-a1topup-design.md).
 *
 * `RechargeService.buy` already moved the money — `AVAILABLE → LOCKED`, at a
 * rate frozen on the row. This service is the other half: it never re-quotes
 * anything, it asks the vendor what happened and applies exactly one of four
 * outcomes.
 *
 * **It does not hold a database transaction across the provider call**, which
 * is where it deliberately departs from `StoreSettlementService`. That
 * service's own comment concedes that a hung provider pins the order row and
 * a pooled connection for the length of the call; A1Topup is slower than the
 * engine (an operator round trip, with the vendor asking for a 60-second
 * timeout) so the same shape would be worse here. Instead there are three
 * phases, each with its own transaction:
 *
 *   1. **Claim.** Lock the row, decide whether this is a first submission or
 *      a read-back, and commit `submitted_at` *before* anything goes out.
 *   2. **Ask.** Talk to the vendor with no transaction open.
 *   3. **Apply.** Lock the row again, re-check it is still not terminal, and
 *      post the journal.
 *
 * Phase 1 is what makes a recharge safe to retry. **A recharge is not
 * idempotent at the vendor**: they refuse a repeated `orderid`, so a blind
 * second `place` after a timeout would come back a refusal and refund a
 * customer whose phone may well have been credited. Once `submitted_at` is
 * set — committed on its own, so it survives a crash — this service only ever
 * *reads* the order back, and never places it again.
 *
 * **Idempotent per order by two further mechanisms**, both copied from the
 * gift card path: a terminal row returns before the vendor is called, and the
 * journal keys (`recharge-complete:<id>`, `recharge-failed:<id>`) mean that
 * even two advances racing past that check can only post once.
 */
/**
 * How long an order A1Topup cannot find is given before it is called absent
 * and refunded.
 *
 * `Transaction not found` is raised as a fault, not a rejection, because a
 * submission in flight or not yet recorded reads back exactly the same as one
 * that never arrived — and refunding the first case pays a customer whose
 * phone is about to be credited. A fault alone, though, would hold their
 * money forever against an order that genuinely never landed.
 *
 * Ten minutes: comfortably past the pending window observed on the sandbox on
 * 2026-12-17 (the vendor documents about a minute; two orders were still
 * `Pending` four minutes in), and still bounded. The asymmetry is what sets
 * it — waiting too long costs a customer a few minutes of held funds,
 * refunding too early costs the money outright.
 */
export const NOT_FOUND_GRACE_MS = 600_000;

/**
 * The customer-facing codes a failed recharge may carry. Three, deliberately:
 * a customer can act on "the operator said no" and on "it never got there",
 * and can act on nothing else.
 */
const CUSTOMER_SAFE = {
  /** The operator looked at this and refused it — a wrong number, a closed
   *  account. The only one that is genuinely about their recharge. */
  OPERATOR_REJECTED: 'OPERATOR_REJECTED',
  /** It never reached the operator at all, so nothing was attempted. */
  NOT_DELIVERED: 'NOT_DELIVERED',
  /** Ours: our token, our float, our IP, our parsing. Named as ours rather
   *  than dressed up as a problem with their phone number. */
  PLATFORM_ERROR: 'PLATFORM_ERROR',
} as const;

/** Reasons that are our own, not the customer's recharge failing. */
const OUR_FAULT_REASONS = new Set([
  'INVALID_TOKEN',
  'MISSING_PARAMETER',
  'UNPARSEABLE',
  'UNREACHABLE',
  'LOW_BALANCE',
  'INVALID_IP',
  'OPERATOR_DOWN',
  'SERVICE_UNAVAILABLE',
]);

/**
 * Turn whatever reason reached us into something a customer may read.
 *
 * **This is an allow-list, and it has to be.** On a vendor `Failure` the
 * reason is A1Topup's `opid` written verbatim, and that field carries strings
 * like `Sandbox: recharge failed at operator`, `Duplicate orderid` and
 * `Low Balance` — our float, our order ids, our configuration. `errorCode` is
 * the one field on a failed recharge a customer sees, and until 2026-12-17 it
 * was that string unmodified: `publicRechargeOrder` withheld `operatorRef` for
 * exactly this reason and then passed `errorCode` straight through.
 *
 * A deny-list would not work. The vendor's contract is plain text and
 * undocumented beyond the four strings in `FAULT_REASONS`; anything they add
 * tomorrow would pass a deny-list and land in a receipt. So only reasons we
 * minted ourselves are recognised, and everything else — every raw vendor
 * string — collapses to `OPERATOR_REJECTED`.
 *
 * The real reason is not lost: it goes to the log, which is where an operator
 * reference belongs.
 */
export function customerSafeReason(reason: string): string {
  if (reason === 'NOT_FOUND') return CUSTOMER_SAFE.NOT_DELIVERED;
  if (OUR_FAULT_REASONS.has(reason)) return CUSTOMER_SAFE.PLATFORM_ERROR;
  return CUSTOMER_SAFE.OPERATOR_REJECTED;
}

@Injectable()
export class RechargeSettlementService {
  private readonly log = new Logger(RechargeSettlementService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    @Inject(RECHARGE_PROVIDER) private readonly provider: RechargeProvider,
    private readonly posting: PostingService,
    private readonly notifications: NotificationService,
  ) {}

  async advance(orderId: string): Promise<RechargeOrder> {
    const claim = await this.claim(orderId);
    if (claim.action === 'none') return claim.row;

    let observed: ProviderRecharge;
    try {
      observed =
        claim.action === 'place'
          ? await this.provider.place({
              operatorCode: claim.row.operatorCode,
              circleCode: claim.row.circleCode,
              number: claim.row.number,
              amountInr: claim.row.amountInr,
              value1: claim.row.value1,
              value2: claim.row.value2,
              // Our row id is their `orderid`. It exists exactly once, which
              // is what makes their duplicate-orderid refusal a second
              // idempotency guard underneath our own.
              externalOrderId: claim.row.id,
            })
          : await this.provider.read(claim.row.id);
    } catch (err) {
      if (err instanceof RechargeRejection) {
        // The vendor will refuse this request every time it is made — a
        // rotated token, a missing parameter, a repeated `orderid`. Holding
        // the customer's money against it forever helps nobody, so it refunds
        // on the same path a genuine failure takes.
        //
        // An `orderid` they have *no record of* used to be listed here and no
        // longer belongs: that one is a fault with a grace window, because it
        // is what a submission still in flight looks like. See
        // `NOT_FOUND_GRACE_MS`.
        this.log.error(
          `Recharge ${claim.row.id} was refused by A1Topup (${err.reason}); the customer has been refunded.`,
        );
        return this.apply(claim.row.id, {
          kind: 'failed',
          reason: err.reason,
        });
      }
      if (err instanceof RechargeFault) {
        // One fault is time-boxed. An order A1Topup has no record of is
        // indistinguishable from one still in flight, so it waits rather than
        // refunding — but only until the grace expires, because an order that
        // genuinely never reached them would otherwise hold the customer's
        // money forever.
        if (
          err.reason === 'NOT_FOUND' &&
          claim.row.submittedAt !== null &&
          Date.now() - claim.row.submittedAt.getTime() > NOT_FOUND_GRACE_MS
        ) {
          this.log.error(
            `Recharge ${claim.row.id} has been unknown to A1Topup for more than ${NOT_FOUND_GRACE_MS / 60_000} minutes, so it never reached them; the customer has been refunded.`,
          );
          return this.apply(claim.row.id, {
            kind: 'failed',
            reason: err.reason,
          });
        }

        // Ours, not the customer's: our float, our IP, their outage, or a
        // call that timed out and may well have credited the phone. The
        // order stays exactly where it is for the next sweep.
        this.log.error(
          `Recharge ${claim.row.id} could not be settled (${err.reason}); the order stays open and the funds stay locked.`,
        );
        return claim.row;
      }
      throw err;
    }

    return this.apply(claim.row.id, { kind: 'observed', observed });
  }

  /** Every order not in a terminal state, oldest first — the poller's claim. */
  async pending(limit: number): Promise<RechargeOrder[]> {
    return this.db
      .select()
      .from(schema.rechargeOrder)
      .where(inArray(schema.rechargeOrder.status, NOT_TERMINAL))
      .orderBy(asc(schema.rechargeOrder.createdAt))
      .limit(limit);
  }

  /**
   * Phase 1. Decides, under a row lock, whether this advance is allowed to
   * *place* the recharge or may only *read* it back — and commits that
   * decision before returning, so a crash between here and the vendor call
   * can never turn into a second recharge.
   */
  private async claim(
    orderId: string,
  ): Promise<
    | { action: 'none'; row: RechargeOrder }
    | { action: 'place' | 'read'; row: RechargeOrder }
  > {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.rechargeOrder)
        .where(eq(schema.rechargeOrder.id, orderId))
        .limit(1)
        .for('update');

      if (!row) throw new NotFoundException('That recharge does not exist.');

      // Terminal is terminal. A vendor that contradicts itself later — a
      // delayed Failure behind an applied Success — must not re-settle an
      // order whose money has found its final home.
      if (TERMINAL.includes(row.status)) {
        return { action: 'none' as const, row };
      }

      if (row.submittedAt) {
        return { action: 'read' as const, row };
      }

      const [updated] = await tx
        .update(schema.rechargeOrder)
        .set({ submittedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.rechargeOrder.id, orderId))
        .returning();

      return { action: 'place' as const, row: updated };
    });
  }

  /** Phase 3. One outcome, under a fresh lock and a fresh terminal check. */
  private async apply(
    orderId: string,
    outcome:
      | { kind: 'observed'; observed: ProviderRecharge }
      | { kind: 'failed'; reason: string },
  ): Promise<RechargeOrder> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.rechargeOrder)
        .where(eq(schema.rechargeOrder.id, orderId))
        .limit(1)
        .for('update');

      if (!row) throw new NotFoundException('That recharge does not exist.');
      // Another advance settled it while we were talking to the vendor.
      if (TERMINAL.includes(row.status)) return row;

      if (outcome.kind === 'failed') {
        return this.fail(tx, row, outcome.reason);
      }

      const { observed } = outcome;
      const stamped = await this.stamp(tx, row, observed);

      switch (observed.state) {
        case 'SUCCESS':
          return this.complete(tx, stamped, observed);
        case 'FAILURE':
          return this.fail(tx, stamped, observed.operatorRef ?? 'FAILED');
        case 'PENDING':
          // The vendor's own instruction for this state is *do not resend*.
          // So it is a status, not a retry, and the money stays locked.
          return this.statusOnly(tx, stamped, 'PROCESSING');
      }
    });
  }

  /** Whatever the vendor told us about identity, recorded before any journal. */
  private async stamp(
    tx: Db,
    row: RechargeOrder,
    observed: ProviderRecharge,
  ): Promise<RechargeOrder> {
    if (
      row.providerTxId === observed.providerTxId &&
      row.operatorRef === observed.operatorRef
    ) {
      return row;
    }
    const [updated] = await tx
      .update(schema.rechargeOrder)
      .set({
        providerTxId: observed.providerTxId,
        operatorRef: observed.operatorRef,
        updatedAt: new Date(),
      })
      .where(eq(schema.rechargeOrder.id, row.id))
      .returning();
    return updated;
  }

  /**
   * `LOCKED` splits into what the vendor kept and what the platform earned.
   *
   * The split is a **subtraction, never a second division**: `usdtAmount` is
   * already frozen on the row from the rate at purchase, so computing
   * `usdtCost` the same way and subtracting is the only arithmetic that
   * cannot leave the three legs short of summing to zero.
   *
   * Note which way round the margin runs. A gift card costs us less than the
   * marked-up price we charged; a recharge costs us less than its face value
   * because the vendor pays a **commission** out of it. Same journal, same
   * direction — but here there is no markup anywhere, and the customer paid
   * exactly what went onto the phone.
   */
  private async complete(
    tx: Db,
    row: RechargeOrder,
    observed: ProviderRecharge,
  ): Promise<RechargeOrder> {
    const costInr = observed.costInr ?? row.providerCostInr;

    // A Success with no `debited` anywhere.
    //
    // This was a wait-and-re-read until 2026-12-17, on the reasoning that the
    // commission block arrives once a recharge resolves. Probing the real
    // A1Topup sandbox killed that reasoning: `commission=1` returns no
    // commission, no `debited` and no `balance` on any call, to `/api` or
    // `/status`, for mobile or DTH. Waiting for a figure that never comes
    // holds a customer's USDT in `LOCKED` forever, and against that host it
    // would be every successful recharge.
    //
    // So the cost becomes the whole amount: `EXTERNAL` takes all of it and
    // the `REVENUE` leg is zero, which `nonZero` drops. Nothing is
    // overstated — the customer paid the amount and the phone received the
    // amount — and we simply book no margin. Understated revenue is
    // recoverable later as a compensating entry, which is how the money rules
    // already say a ledger gets corrected; funds stuck in `LOCKED` are
    // recoverable only by a human noticing.
    //
    // What is deliberately NOT done is inventing a commission rate. A made-up
    // margin in a real journal is worse than a missing one.
    const costUnreported = !costInr;
    if (costUnreported) {
      this.log.error(
        `Recharge ${row.id} came back Success with no commission figure. Settling at zero commission: the full ₹${row.amountInr} is booked as cost and no revenue is recognised. provider_cost_inr stays NULL — reconcile against A1Topup's own statement with: SELECT * FROM recharge_order WHERE status = 'COMPLETED' AND provider_cost_inr IS NULL;`,
      );
    }

    const total = usdt(row.usdtAmount);
    const rate = inr(row.rateInr);
    const providerCostInr = inr(costInr ?? row.amountInr);

    // The vendor's number, so it is checked rather than trusted. A cost above
    // what the customer paid makes the revenue leg negative — `leg()` would
    // refuse to build it, or `nonZero` would drop it and leave the journal
    // unbalanced, and neither failure says what went wrong. On a recharge
    // this should be impossible by construction: `debited` is the amount less
    // a commission. If it ever happens, the vendor's arithmetic is wrong and
    // a human needs to look before any money moves.
    if (providerCostInr.gt(inr(row.amountInr))) {
      this.log.error(
        `Recharge ${row.id} cannot settle: A1Topup's cost is above what the customer paid, so the revenue leg would be negative. No journal has been written and the funds stay locked; this needs a human.`,
      );
      return this.statusOnly(tx, row, 'MANUAL_REVIEW');
    }

    const usdtCost = usdt(payoutDown(providerCostInr.div(rate), 18).value);
    const usdtRevenue = total.minus(usdtCost);

    await this.posting.postDebit(
      row.accountId,
      'LOCKED',
      usdtString(total),
      {
        idempotencyKey: `recharge-complete:${row.id}`,
        memo: `${row.serviceType.toLowerCase()} settled ${row.operatorName} ${row.number}`,
        lines: nonZero([
          leg(row.accountId, 'LOCKED', 'DEBIT', total),
          platformLeg('EXTERNAL', 'CREDIT', usdtCost),
          platformLeg('REVENUE', 'CREDIT', usdtRevenue),
        ]),
      },
      tx,
    );

    const [updated] = await tx
      .update(schema.rechargeOrder)
      .set({
        status: 'COMPLETED',
        // Frozen now that it is known. The row carried null from purchase:
        // unlike a gift card there was no catalogue to read a cost from.
        //
        // Stays NULL when the vendor never reported one. Writing the full
        // amount here would settle the journal correctly and then lie about
        // why — an unreported commission would be indistinguishable from a
        // genuine zero-commission recharge, and this column is exactly what
        // the reconciliation query reads.
        ...(costUnreported
          ? {}
          : { providerCostInr: inr(costInr!).toFixed(2) }),
        updatedAt: new Date(),
      })
      .where(eq(schema.rechargeOrder.id, row.id))
      .returning();

    await this.notifications.post(
      {
        userId: row.userId,
        type: 'RECHARGE',
        title:
          row.serviceType === 'ELECTRICITY' ||
          row.serviceType === 'FASTAG' ||
          row.serviceType === 'POSTPAID'
            ? 'Bill payment successful'
            : 'Recharge successful',
        body:
          row.serviceType === 'ELECTRICITY' ||
          row.serviceType === 'FASTAG' ||
          row.serviceType === 'POSTPAID'
            ? `₹${row.amountInr} has been paid to ${row.operatorName} for ${row.number}.`
            : `₹${row.amountInr} has been recharged on ${row.number} (${row.operatorName}).`,
        email: true,
      },
      tx,
    );

    return updated;
  }

  /**
   * `FAILED` returns the exact USDT that was debited at purchase, never a
   * re-quote at whatever the rate happens to be now — the figure is read off
   * the row, not recomputed.
   */
  private async fail(
    tx: Db,
    row: RechargeOrder,
    reason: string,
  ): Promise<RechargeOrder> {
    const total = usdt(row.usdtAmount);

    await this.posting.postDebit(
      row.accountId,
      'LOCKED',
      usdtString(total),
      {
        idempotencyKey: `recharge-failed:${row.id}`,
        memo: `${row.serviceType.toLowerCase()} failed ${row.operatorName} ${row.number}`,
        lines: nonZero([
          leg(row.accountId, 'LOCKED', 'DEBIT', total),
          leg(row.accountId, 'AVAILABLE', 'CREDIT', total),
        ]),
      },
      tx,
    );

    const [updated] = await tx
      .update(schema.rechargeOrder)
      .set({
        status: 'FAILED',
        // Never the vendor's own words. `reason` is their `opid` on a
        // Failure, and it names our float, our order ids and our IP.
        errorCode: customerSafeReason(reason),
        updatedAt: new Date(),
      })
      .where(eq(schema.rechargeOrder.id, row.id))
      .returning();

    await this.notifications.post(
      {
        userId: row.userId,
        type: 'RECHARGE',
        title:
          row.serviceType === 'ELECTRICITY' ||
          row.serviceType === 'FASTAG' ||
          row.serviceType === 'POSTPAID'
            ? 'Bill payment failed'
            : 'Recharge failed',
        body:
          row.serviceType === 'ELECTRICITY' ||
          row.serviceType === 'FASTAG' ||
          row.serviceType === 'POSTPAID'
            ? `The ₹${row.amountInr} payment to ${row.operatorName} for ${row.number} could not be completed. ${usdtString(total)} USDT has been returned to your available balance.`
            : `The ₹${row.amountInr} recharge on ${row.number} could not be completed. ${usdtString(total)} USDT has been returned to your available balance.`,
        email: true,
      },
      tx,
    );

    return updated;
  }

  private async statusOnly(
    tx: Db,
    row: RechargeOrder,
    state: 'PROCESSING' | 'MANUAL_REVIEW',
  ): Promise<RechargeOrder> {
    if (row.status === state) return row;
    const [updated] = await tx
      .update(schema.rechargeOrder)
      .set({ status: state, updatedAt: new Date() })
      .where(eq(schema.rechargeOrder.id, row.id))
      .returning();
    return updated;
  }
}
