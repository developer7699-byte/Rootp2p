import { randomUUID } from 'node:crypto';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { MerchantStatsService } from './merchant-stats.service';

let t: TestDb;
let stats: MerchantStatsService;
let deskUserId: string;
let otherDeskUserId: string;
let customerId: string;

/** A desk row, so an assignment has something to point at. */
async function seedDesk(userId: string, name: string): Promise<string> {
  const { rows } = await t.pool.query<{ id: string }>(
    `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
     VALUES ($1, $2, 'ACTIVE', true, true) RETURNING id`,
    [userId, name],
  );
  return rows[0].id;
}

/**
 * One settled order: a quote, the order, and the assignment that says which
 * desk took it. Written with SQL rather than through the engine because what
 * is under test is the sum, not the path that produced the rows.
 */
async function seedOrder(input: {
  merchantUserId: string;
  merchantId: string;
  status: string;
  usdt: string;
  inr: string;
  fee: string;
  createdAt?: string;
}): Promise<void> {
  const { rows } = await t.pool.query<{ id: string }>(
    `INSERT INTO p2p_quote
       (user_id, side, reference_rate, customer_rate, markup_bps, usdt_amount,
        inr_amount, authoritative_side, platform_fee_usdt, provider, expires_at)
     VALUES ($1, 'SELL', '97.00', '97.00', 0, $2, $3, 'FIAT', $4, 'test',
             now() + interval '1 hour')
     RETURNING id`,
    [customerId, input.usdt, input.inr, input.fee],
  );
  const quoteId = rows[0].id;

  const at = input.createdAt ?? 'now()';
  const { rows: orderRows } = await t.pool.query<{ id: string }>(
    `INSERT INTO p2p_order (quote_id, customer_id, status, idempotency, created_at, updated_at)
     VALUES ($1, $2, $3, $4, ${input.createdAt ? '$5' : 'now()'}, now())
     RETURNING id`,
    input.createdAt
      ? [quoteId, customerId, input.status, randomUUID(), at]
      : [quoteId, customerId, input.status, randomUUID()],
  );

  await t.pool.query(
    `INSERT INTO merchant_assignment (order_id, merchant_id, user_id, accepted_at)
     VALUES ($1, $2, $3, now())`,
    [orderRows[0].id, input.merchantId, input.merchantUserId],
  );
}

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  stats = new MerchantStatsService(t.db);
  customerId = await seedUser(t.pool, 'buyer@example.test');
  deskUserId = await seedUser(t.pool, 'desk@example.test');
  otherDeskUserId = await seedUser(t.pool, 'other@example.test');
});

afterAll(async () => {
  await t.close();
});

describe("a merchant's own settled totals (PRD §5.1, §13.5)", () => {
  it('returns zeros for a desk that has settled nothing', async () => {
    const result = await stats.forUser(deskUserId);

    expect(result).toEqual({
      completedTrades: 0,
      settledUsdt: '0',
      settledInr: '0',
      platformFeesPaidUsdt: '0',
      todaySettledUsdt: '0',
      todaySettledInr: '0',
      // Null, not zero: a desk nobody has rated has not earned a bad score,
      // and a desk never assigned an order has nothing to divide.
      averageRating: null,
      ratingCount: 0,
      completionRate: null,
    });
  });

  it('sums the USDT and INR the engine settled, as strings', async () => {
    const merchantId = await seedDesk(deskUserId, 'Bandra Desk');
    await seedOrder({
      merchantUserId: deskUserId,
      merchantId,
      status: 'COMPLETED',
      usdt: '100.000000000000000000',
      inr: '9700.00',
      fee: '3.000000000000000000',
    });
    await seedOrder({
      merchantUserId: deskUserId,
      merchantId,
      status: 'COMPLETED',
      usdt: '50.500000000000000000',
      inr: '4898.50',
      fee: '1.515000000000000000',
    });

    const result = await stats.forUser(deskUserId);

    expect(result.completedTrades).toBe(2);
    expect(result.settledUsdt).toBe('150.500000000000000000');
    expect(result.settledInr).toBe('14598.50');
    expect(typeof result.settledUsdt).toBe('string');
  });

  it('sums the platform fee the merchant paid', async () => {
    const merchantId = await seedDesk(deskUserId, 'Bandra Desk');
    await seedOrder({
      merchantUserId: deskUserId,
      merchantId,
      status: 'COMPLETED',
      usdt: '100.000000000000000000',
      inr: '9700.00',
      fee: '3.000000000000000000',
    });

    expect((await stats.forUser(deskUserId)).platformFeesPaidUsdt).toBe(
      '3.000000000000000000',
    );
  });

  it("counts only this merchant's completed orders", async () => {
    const mine = await seedDesk(deskUserId, 'Bandra Desk');
    const theirs = await seedDesk(otherDeskUserId, 'Andheri Desk');
    await seedOrder({
      merchantUserId: deskUserId,
      merchantId: mine,
      status: 'COMPLETED',
      usdt: '10.000000000000000000',
      inr: '970.00',
      fee: '0.300000000000000000',
    });
    await seedOrder({
      merchantUserId: otherDeskUserId,
      merchantId: theirs,
      status: 'COMPLETED',
      usdt: '999.000000000000000000',
      inr: '96903.00',
      fee: '29.970000000000000000',
    });

    const result = await stats.forUser(deskUserId);

    expect(result.completedTrades).toBe(1);
    expect(result.settledUsdt).toBe('10.000000000000000000');
    expect(result.settledInr).toBe('970.00');
  });

  it('ignores orders that are open, expired or refunded', async () => {
    const merchantId = await seedDesk(deskUserId, 'Bandra Desk');
    for (const status of ['ACCEPTED', 'EXPIRED', 'REFUNDED', 'DISPUTED']) {
      await seedOrder({
        merchantUserId: deskUserId,
        merchantId,
        status,
        usdt: '10.000000000000000000',
        inr: '970.00',
        fee: '0.300000000000000000',
      });
    }

    const result = await stats.forUser(deskUserId);

    expect(result.completedTrades).toBe(0);
    expect(result.settledUsdt).toBe('0');
  });

  it("counts today's settlement separately from the lifetime total", async () => {
    const merchantId = await seedDesk(deskUserId, 'Bandra Desk');
    await seedOrder({
      merchantUserId: deskUserId,
      merchantId,
      status: 'COMPLETED',
      usdt: '10.000000000000000000',
      inr: '970.00',
      fee: '0.300000000000000000',
    });
    await seedOrder({
      merchantUserId: deskUserId,
      merchantId,
      status: 'COMPLETED',
      usdt: '7.000000000000000000',
      inr: '679.00',
      fee: '0.210000000000000000',
      createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    });

    const result = await stats.forUser(deskUserId);

    expect(result.settledUsdt).toBe('17.000000000000000000');
    expect(result.todaySettledUsdt).toBe('10.000000000000000000');
    expect(result.todaySettledInr).toBe('970.00');
  });
});
