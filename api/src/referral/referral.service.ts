import { Inject, Injectable, Optional } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

/** One person this user invited, and what they have actually traded. */
export interface Referral {
  /** Masked: a first name and an initial, never the full identity. */
  name: string;
  joinedAt: Date;
  completedTrades: number;
  /** Settled USDT across their completed orders, as a string (PRD §5.1). */
  settledUsdt: string;
}

export interface ReferralSummary {
  code: string;
  shareUrl: string;
  totalReferrals: number;
  /** Everyone's settled volume added up, by PostgreSQL, as a string. */
  totalSettledUsdt: string;
  referrals: Referral[];
}

/**
 * Refer and earn — the "refer" half.
 *
 * **There is no earnings figure here, and that is deliberate.** The screen
 * this replaces showed "$342.50 USDT" over a "VIP Tier 2 • 30% Commission"
 * badge. No journal backs either number: the ledger has no referral revenue
 * account, no rate has been agreed, and nothing decides who funds a payout.
 * PRD §5 rule 1 is that balances derive from the ledger and nowhere else, so
 * a commission balance invented in a service would be exactly the thing the
 * rule exists to forbid — and the worst kind, because a customer would read
 * it as money they are owed.
 *
 * What the engine does know is real and is what this returns: who signed up
 * with the code, when, and what they have settled. When a commission is
 * decided it becomes a posting rule plus a revenue account, and the figure
 * can be read from the ledger like every other balance.
 */
@Injectable()
export class ReferralService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    /**
     * Configuration, not a dependency — `@Optional()` is what says so.
     *
     * A default value does not stop Nest resolving a constructor parameter:
     * it still reads the emitted parameter type, looks for a `String`
     * provider, finds none, and refuses to build the whole application. The
     * parameter stays so specs can pass a base URL without touching
     * `process.env`; the decorator makes the container skip it, and the
     * default then applies the way any JavaScript default does.
     */
    @Optional()
    private readonly publicBaseUrl = process.env.PUBLIC_WEB_URL ??
      'https://rootp2p.io',
  ) {}

  async summary(userId: string): Promise<ReferralSummary> {
    const [me] = await this.db
      .select({ code: schema.user.referralCode })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1);

    // Every authenticated caller has a row, and the column is NOT NULL with a
    // default, so a missing code means a caller that cannot exist.
    const code = me?.code ?? '';

    const rows = await this.db
      .select({
        name: schema.user.displayName,
        joinedAt: schema.user.createdAt,
        completedTrades: sql<string>`count(${schema.p2pOrder.id})`,
        settledUsdt: sql<string>`coalesce(sum(${schema.p2pQuote.usdtAmount}), 0)`,
      })
      .from(schema.user)
      .leftJoin(
        schema.p2pOrder,
        and(
          eq(schema.p2pOrder.customerId, schema.user.id),
          eq(schema.p2pOrder.status, 'COMPLETED'),
        ),
      )
      .leftJoin(
        schema.p2pQuote,
        eq(schema.p2pQuote.id, schema.p2pOrder.quoteId),
      )
      .where(eq(schema.user.referredByUserId, userId))
      .groupBy(schema.user.id)
      .orderBy(desc(schema.user.createdAt));

    const referrals = rows.map((row) => ({
      name: maskName(row.name),
      joinedAt: row.joinedAt,
      completedTrades: Number(row.completedTrades),
      settledUsdt: row.settledUsdt,
    }));

    // Added in PostgreSQL rather than in JavaScript, because this is money
    // and a `number` never holds money (PRD §5.1).
    const [totals] = await this.db
      .select({
        total: sql<string>`coalesce(sum(${schema.p2pQuote.usdtAmount}), 0)`,
      })
      .from(schema.user)
      .leftJoin(
        schema.p2pOrder,
        and(
          eq(schema.p2pOrder.customerId, schema.user.id),
          eq(schema.p2pOrder.status, 'COMPLETED'),
        ),
      )
      .leftJoin(
        schema.p2pQuote,
        eq(schema.p2pQuote.id, schema.p2pOrder.quoteId),
      )
      .where(eq(schema.user.referredByUserId, userId));

    return {
      code,
      shareUrl: `${this.publicBaseUrl}/register?ref=${code}`,
      totalReferrals: referrals.length,
      totalSettledUsdt: totals?.total ?? '0',
      referrals,
    };
  }

  /**
   * Resolve a code typed at registration to the account that owns it.
   *
   * Returns null rather than throwing for an unknown code: a mistyped or
   * expired referral must not stop somebody signing up, and the alternative
   * — a 400 naming the code — tells a stranger which codes are real.
   *
   * Self-referral is refused the only way it can be, by the caller passing
   * the new user's own id in `exclude` once it exists.
   */
  async resolveCode(
    code: string | undefined,
    exclude?: string,
  ): Promise<string | null> {
    const trimmed = (code ?? '').trim().toUpperCase();
    if (!trimmed) return null;

    const [row] = await this.db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.referralCode, trimmed))
      .limit(1);

    if (!row || row.id === exclude) return null;
    return row.id;
  }

  /**
   * Attribute a new account to its referrer.
   *
   * Written once and never overwritten — the `is null` in the predicate is
   * the whole guarantee. A referral that can be re-attributed later belongs
   * to whoever asks last, which turns the field into a race between anyone
   * who can reach the route.
   */
  async attribute(newUserId: string, referrerId: string): Promise<void> {
    if (newUserId === referrerId) return;

    await this.db
      .update(schema.user)
      .set({ referredByUserId: referrerId })
      .where(
        and(
          eq(schema.user.id, newUserId),
          sql`${schema.user.referredByUserId} is null`,
        ),
      );
  }
}

/**
 * "Aarav Sharma" becomes "Aarav S." — enough for the referrer to recognise
 * who joined, without publishing a full name to anyone holding the link.
 */
function maskName(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'A trader';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}
