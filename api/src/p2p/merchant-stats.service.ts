import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

/**
 * What a desk has actually settled. Every money field is a string (PRD §5.1).
 *
 * There is no "commission earned" here on purpose. The merchant's margin is
 * their own spread, realised in rupees outside the system (PRD §6.4), and on
 * a buy the merchant *pays* the platform a fee — so the only two honest
 * numbers the engine can report are what moved and what it cost.
 */
export interface MerchantStats {
  completedTrades: number;
  settledUsdt: string;
  settledInr: string;
  platformFeesPaidUsdt: string;
  todaySettledUsdt: string;
  todaySettledInr: string;
  /**
   * The desk's mean rating to two places, or null when nobody has rated it.
   * Null rather than '0.00' deliberately: a zero reads as "terrible", and a
   * brand-new desk has not earned that.
   */
  averageRating: string | null;
  ratingCount: number;
  /**
   * COMPLETED over assigned, as a percentage to one place. Null when the
   * desk has never been assigned an order — there is nothing to divide.
   */
  completionRate: string | null;
  /**
   * What the desk has earned sourcing gift cards (tier 3), kept apart from
   * the P2P figures above rather than folded into them.
   *
   * Two different trades with two different risks: a P2P settlement pays a
   * spread realised in rupees outside the system, a sourcing job pays a
   * fixed USDT payout against a bond. Summing them into one "volume" would
   * describe a business the desk is not running.
   */
  giftCard: GiftCardStats;
}

export interface GiftCardStats {
  deliveredJobs: number;
  /** Frozen at accept, so this is what was actually paid. */
  payoutUsdt: string;
  todayPayoutUsdt: string;
  /** Still bonded against delivered cards whose complaint window is open. */
  bondHeldUsdt: string;
}

/**
 * The totals behind the merchant's earnings screen.
 *
 * PostgreSQL does the addition. `NUMERIC` sums exactly and comes back through
 * the driver as a string, so no total passes through a JavaScript number on
 * the way to the browser — which is the rule the old screen broke when it
 * multiplied a balance by a hardcoded rate.
 *
 * The scope is the caller's own assignments. No desk id is accepted from the
 * client, so there is no identifier to tamper with (PRD §13.5).
 */
@Injectable()
export class MerchantStatsService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async forUser(userId: string): Promise<MerchantStats> {
    const [row] = await this.db
      .select({
        completedTrades: sql<string>`count(*)`,
        settledUsdt: sql<string>`coalesce(sum(${schema.p2pQuote.usdtAmount}), 0)`,
        settledInr: sql<string>`coalesce(sum(${schema.p2pQuote.inrAmount}), 0)`,
        platformFeesPaidUsdt: sql<string>`coalesce(sum(${schema.p2pQuote.platformFeeUsdt}), 0)`,
        todaySettledUsdt: sql<string>`coalesce(sum(${schema.p2pQuote.usdtAmount})
          filter (where ${schema.p2pOrder.createdAt} >= date_trunc('day', now())), 0)`,
        todaySettledInr: sql<string>`coalesce(sum(${schema.p2pQuote.inrAmount})
          filter (where ${schema.p2pOrder.createdAt} >= date_trunc('day', now())), 0)`,
      })
      .from(schema.p2pOrder)
      .innerJoin(
        schema.p2pQuote,
        eq(schema.p2pQuote.id, schema.p2pOrder.quoteId),
      )
      .innerJoin(
        schema.merchantAssignment,
        eq(schema.merchantAssignment.orderId, schema.p2pOrder.id),
      )
      .where(
        and(
          eq(schema.merchantAssignment.userId, userId),
          eq(schema.p2pOrder.status, 'COMPLETED'),
        ),
      );

    // Completion needs the denominator the query above filters away: every
    // order this desk took, not only the ones that finished. One extra pass
    // rather than widening the first, because the money sums must stay
    // scoped to COMPLETED.
    const [rate] = await this.db
      .select({
        assigned: sql<string>`count(*)`,
        completed: sql<string>`count(*) filter (where ${schema.p2pOrder.status} = 'COMPLETED')`,
      })
      .from(schema.merchantAssignment)
      .innerJoin(
        schema.p2pOrder,
        eq(schema.p2pOrder.id, schema.merchantAssignment.orderId),
      )
      .where(eq(schema.merchantAssignment.userId, userId));

    // PostgreSQL formats the mean, so no JavaScript number rounds it.
    const [rating] = await this.db
      .select({
        average: sql<
          string | null
        >`to_char(avg(${schema.merchantReview.rating}), 'FM9.00')`,
        count: sql<string>`count(*)`,
      })
      .from(schema.merchantReview)
      .where(eq(schema.merchantReview.merchantUserId, userId));

    /**
     * The desk's sourcing side. Scoped to the caller's own jobs, like every
     * other figure here — no desk id is accepted (PRD §13.5).
     *
     * `bondHeldUsdt` counts delivered jobs whose bond has not come back:
     * the delivery journal deliberately does not release it, so a desk that
     * only saw "payout credited" was looking at less than the whole story.
     */
    const [gift] = await this.db
      .select({
        deliveredJobs: sql<string>`count(*) filter (where ${schema.giftCardSourcing.status} = 'DELIVERED')`,
        payoutUsdt: sql<string>`coalesce(sum(${schema.giftCardSourcing.payoutUsdt})
          filter (where ${schema.giftCardSourcing.status} = 'DELIVERED'), 0)`,
        todayPayoutUsdt: sql<string>`coalesce(sum(${schema.giftCardSourcing.payoutUsdt})
          filter (where ${schema.giftCardSourcing.status} = 'DELIVERED'
            and ${schema.giftCardSourcing.deliveredAt} >= date_trunc('day', now())), 0)`,
        bondHeldUsdt: sql<string>`coalesce(sum(${schema.giftCardSourcing.bondUsdt})
          filter (where ${schema.giftCardSourcing.status} = 'DELIVERED'
            and ${schema.giftCardSourcing.bondReleasedAt} is null), 0)`,
      })
      .from(schema.giftCardSourcing)
      .where(eq(schema.giftCardSourcing.merchantUserId, userId));

    const assigned = Number(rate?.assigned ?? 0);
    const completed = Number(rate?.completed ?? 0);

    return {
      completedTrades: Number(row?.completedTrades ?? 0),
      settledUsdt: String(row?.settledUsdt ?? '0'),
      settledInr: String(row?.settledInr ?? '0'),
      platformFeesPaidUsdt: String(row?.platformFeesPaidUsdt ?? '0'),
      todaySettledUsdt: String(row?.todaySettledUsdt ?? '0'),
      todaySettledInr: String(row?.todaySettledInr ?? '0'),
      averageRating: rating?.average ?? null,
      ratingCount: Number(rating?.count ?? 0),
      completionRate:
        assigned === 0 ? null : ((completed / assigned) * 100).toFixed(1),
      giftCard: {
        deliveredJobs: Number(gift?.deliveredJobs ?? 0),
        payoutUsdt: String(gift?.payoutUsdt ?? '0'),
        todayPayoutUsdt: String(gift?.todayPayoutUsdt ?? '0'),
        bondHeldUsdt: String(gift?.bondHeldUsdt ?? '0'),
      },
    };
  }
}
