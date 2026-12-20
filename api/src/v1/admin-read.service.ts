import { Inject, Injectable } from '@nestjs/common';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

/** A page size that protects the server from a question nobody meant to ask. */
const MAX_ROWS = 200;

const ROLE_PRIORITY: Record<string, number> = {
  SUPER_ADMIN: 0,
  SUPPORT: 1,
  MERCHANT: 2,
  CUSTOMER: 3,
};

/**
 * What an administrator can look at (PRD §9.2).
 *
 * Read-only by construction: nothing here writes, so a SUPPORT account —
 * which may reach every one of these — cannot move money through them. That
 * separation is the cheap and essential one, and it is enforced by this
 * service having no mutating method rather than by remembering not to call
 * one.
 */
@Injectable()
export class AdminReadService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async users(limit = 100) {
    const rows = await this.db
      .select({
        id: schema.user.id,
        displayId: schema.user.displayId,
        email: schema.user.email,
        displayName: schema.user.displayName,
        status: schema.user.status,
        emailVerifiedAt: schema.user.emailVerifiedAt,
        mfaEnrolledAt: schema.user.mfaEnrolledAt,
        createdAt: schema.user.createdAt,
      })
      .from(schema.user)
      .orderBy(desc(schema.user.createdAt))
      .limit(page(limit));

    if (rows.length === 0) return [];

    const roleRows = await this.db
      .select({
        userId: schema.userRole.userId,
        roleName: schema.role.name,
      })
      .from(schema.userRole)
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
      .where(
        inArray(
          schema.userRole.userId,
          rows.map((r) => r.id),
        ),
      );

    const rolesByUser = new Map<string, string[]>();
    for (const rr of roleRows) {
      const list = rolesByUser.get(rr.userId) ?? [];
      list.push(rr.roleName);
      rolesByUser.set(rr.userId, list);
    }
    for (const list of rolesByUser.values()) {
      list.sort(
        (a, b) => (ROLE_PRIORITY[a] ?? 99) - (ROLE_PRIORITY[b] ?? 99),
      );
    }

    return rows.map((u) => ({
      ...u,
      roles: rolesByUser.get(u.id) ?? [],
    }));
  }

  async orders(limit = 100) {
    const rows = await this.db
      .select({
        order: schema.p2pOrder,
        quote: schema.p2pQuote,
        assignment: schema.merchantAssignment,
        buyerName: schema.user.displayName,
        merchantDeskName: schema.merchantProfile.deskName,
      })
      .from(schema.p2pOrder)
      .innerJoin(
        schema.p2pQuote,
        eq(schema.p2pQuote.id, schema.p2pOrder.quoteId),
      )
      .leftJoin(
        schema.merchantAssignment,
        eq(schema.merchantAssignment.orderId, schema.p2pOrder.id),
      )
      .leftJoin(schema.user, eq(schema.user.id, schema.p2pOrder.customerId))
      .leftJoin(
        schema.merchantProfile,
        eq(schema.merchantProfile.id, schema.merchantAssignment.merchantId),
      )
      .orderBy(desc(schema.p2pOrder.createdAt))
      .limit(page(limit));

    return rows.map((r) => ({
      orderId: r.order.id,
      displayId: r.order.displayId,
      status: r.order.status,
      side: r.quote.side,
      usdtAmount: r.quote.usdtAmount,
      inrAmount: r.quote.inrAmount,
      customerRate: r.quote.customerRate,
      platformFeeUsdt: r.quote.platformFeeUsdt,
      customerId: r.order.customerId,
      buyerName: r.buyerName ?? null,
      merchantUserId: r.assignment?.userId ?? null,
      merchantName: r.merchantDeskName ?? null,
      broadcastAt: r.order.broadcastAt,
      createdAt: r.order.createdAt,
    }));
  }

  /**
   * The journal, newest first. Entries rather than balances: a balance is
   * derived, and an admin reading this is usually asking how it got there.
   */
  async ledger(limit = 100) {
    const rows = await this.db
      .select({
        entry: schema.ledgerEntry,
        transaction: schema.ledgerTransaction,
      })
      .from(schema.ledgerEntry)
      .innerJoin(
        schema.ledgerTransaction,
        eq(schema.ledgerTransaction.id, schema.ledgerEntry.transactionId),
      )
      .orderBy(desc(schema.ledgerTransaction.createdAt))
      .limit(page(limit));

    return rows.map((r) => ({
      id: r.entry.id,
      displayId: r.transaction.displayId,
      transactionId: r.entry.transactionId,
      accountId: r.entry.accountId,
      accountType: r.entry.accountType,
      direction: r.entry.direction,
      amount: r.entry.amount,
      assetSymbol: r.entry.assetSymbol,
      memo: r.transaction.memo,
      idempotency: r.transaction.idempotency,
      at: r.transaction.createdAt,
    }));
  }

  /** The money metrics PRD §13.3 asks for, not generic APM. */
  async overview() {
    const orders = await this.db.execute<{ status: string; n: number }>(
      sql`SELECT status::text AS status, count(*)::int AS n FROM p2p_order GROUP BY status`,
    );
    const escrow = await this.db.execute<{ total: string }>(sql`
      SELECT COALESCE(
               SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END),
               0
             )::numeric(38,18)::text AS total
        FROM ledger_entry WHERE account_type = 'LOCKED'
    `);
    const bonded = await this.db.execute<{ total: string }>(sql`
      SELECT COALESCE(
               SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END),
               0
             )::numeric(38,18)::text AS total
        FROM ledger_entry WHERE account_type = 'BONDED'
    `);
    const revenue = await this.db.execute<{ total: string }>(sql`
      SELECT COALESCE(
               SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END),
               0
             )::numeric(38,18)::text AS total
        FROM ledger_entry WHERE account_type = 'REVENUE'
    `);
    const disputes = await this.db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM dispute WHERE status IN ('OPEN','UNDER_REVIEW')`,
    );
    const dailyTrend = await this.db.execute<{
      date: string;
      label: string;
      volume_inr: string;
      revenue_usdt: string;
      orders_count: number;
    }>(sql`
      WITH days AS (
        SELECT generate_series(
          (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date - 6,
          (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date,
          INTERVAL '1 day'
        )::date AS d
      ),
      orders_daily AS (
        SELECT
          (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d,
          COALESCE(SUM(q.inr_amount), 0)::numeric(20,2) AS volume_inr,
          COUNT(*)::int AS orders_count
        FROM p2p_order o
        INNER JOIN p2p_quote q ON q.id = o.quote_id
        WHERE o.status::text <> 'EXPIRED'
          AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date - 6
        GROUP BY 1
      ),
      revenue_daily AS (
        SELECT
          (lt.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d,
          COALESCE(SUM(CASE WHEN le.direction = 'CREDIT' THEN le.amount ELSE -le.amount END), 0)::numeric(38,18) AS revenue_usdt
        FROM ledger_entry le
        INNER JOIN ledger_transaction lt ON lt.id = le.transaction_id
        WHERE le.account_type = 'REVENUE'
          AND (lt.created_at AT TIME ZONE 'Asia/Kolkata')::date >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date - 6
        GROUP BY 1
      )
      SELECT
        to_char(days.d, 'YYYY-MM-DD') AS date,
        to_char(days.d, 'DD Mon') AS label,
        COALESCE(orders_daily.volume_inr, 0)::numeric(20,2)::text AS volume_inr,
        COALESCE(revenue_daily.revenue_usdt, 0)::numeric(38,18)::text AS revenue_usdt,
        COALESCE(orders_daily.orders_count, 0)::int AS orders_count
      FROM days
      LEFT JOIN orders_daily ON orders_daily.d = days.d
      LEFT JOIN revenue_daily ON revenue_daily.d = days.d
      ORDER BY days.d ASC
    `);

    return {
      ordersByStatus: Object.fromEntries(
        orders.rows.map((r) => [r.status, Number(r.n)]),
      ),
      escrowLockedUsdt: escrow.rows[0].total,
      bondedUsdt: bonded.rows[0].total,
      revenueUsdt: revenue.rows[0].total,
      openDisputes: Number(disputes.rows[0]?.n ?? 0),
      dailyTrend: dailyTrend.rows.map((r) => ({
        date: r.date,
        label: r.label,
        volumeInr: r.volume_inr,
        revenueUsdt: r.revenue_usdt,
        ordersCount: Number(r.orders_count ?? 0),
      })),
    };
  }
}

function page(limit: number): number {
  return Math.min(Math.max(1, Math.floor(limit)), MAX_ROWS);
}
