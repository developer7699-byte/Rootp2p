import { randomUUID } from 'node:crypto';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { MerchantReviewService } from './merchant-review.service';
import { MerchantStatsService } from './merchant-stats.service';

let t: TestDb;
let reviews: MerchantReviewService;
let stats: MerchantStatsService;
let customerId: string;
let merchantUserId: string;
let merchantId: string;

async function seedDesk(userId: string, name: string): Promise<string> {
  const { rows } = await t.pool.query<{ id: string }>(
    `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
     VALUES ($1, $2, 'ACTIVE', true, true) RETURNING id`,
    [userId, name],
  );
  return rows[0].id;
}

/** One order, assigned to the desk, in whatever state the test needs. */
async function seedOrder(status: string): Promise<string> {
  const { rows: q } = await t.pool.query<{ id: string }>(
    `INSERT INTO p2p_quote
       (user_id, side, reference_rate, customer_rate, markup_bps, usdt_amount,
        inr_amount, authoritative_side, platform_fee_usdt, provider, expires_at)
     VALUES ($1, 'SELL', '97.00', '97.00', 0, '10.000000000000000000', '970.00',
             'FIAT', '0.100000000000000000', 'test', now() + interval '1 hour')
     RETURNING id`,
    [customerId],
  );
  const { rows: o } = await t.pool.query<{ id: string }>(
    `INSERT INTO p2p_order (quote_id, customer_id, status, idempotency)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [q[0].id, customerId, status, randomUUID()],
  );
  await t.pool.query(
    `INSERT INTO merchant_assignment (order_id, merchant_id, user_id, accepted_at)
     VALUES ($1, $2, $3, now())`,
    [o[0].id, merchantId, merchantUserId],
  );
  return o[0].id;
}

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  reviews = new MerchantReviewService(t.db);
  stats = new MerchantStatsService(t.db);
  customerId = await seedUser(t.pool, 'buyer@example.test');
  merchantUserId = await seedUser(t.pool, 'desk@example.test');
  merchantId = await seedDesk(merchantUserId, 'Bandra Desk');
});

afterAll(async () => {
  await t.close();
});

describe('rating the desk that served a settled order', () => {
  it('records the customer rating', async () => {
    const orderId = await seedOrder('COMPLETED');

    const { id } = await reviews.submit(customerId, { orderId, rating: 5 });

    expect(id).toBeTruthy();
    expect(await reviews.rateable(customerId, orderId)).toBe(false);
  });

  it('refuses a second rating on the same order', async () => {
    const orderId = await seedOrder('COMPLETED');
    await reviews.submit(customerId, { orderId, rating: 5 });

    await expect(
      reviews.submit(customerId, { orderId, rating: 1 }),
    ).rejects.toThrow(/already/i);
  });

  it('refuses a merchant rating their own work', async () => {
    const orderId = await seedOrder('COMPLETED');

    await expect(
      reviews.submit(merchantUserId, { orderId, rating: 5 }),
    ).rejects.toThrow(/customer/i);
  });

  it('refuses a rating before the order has settled', async () => {
    const orderId = await seedOrder('ACCEPTED');

    await expect(
      reviews.submit(customerId, { orderId, rating: 5 }),
    ).rejects.toThrow(/completed/i);
  });

  it('refuses a rating the database would not store either', async () => {
    const orderId = await seedOrder('COMPLETED');

    await expect(
      reviews.submit(customerId, { orderId, rating: 9 }),
    ).rejects.toThrow(/1 to 5/i);
    await expect(
      t.pool.query(
        `INSERT INTO merchant_review (order_id, merchant_user_id, rater_user_id, rating)
         VALUES ($1, $2, $3, 9)`,
        [orderId, merchantUserId, customerId],
      ),
    ).rejects.toThrow();
  });
});

describe('what the desk dashboard reads back', () => {
  it('reports no rating rather than a zero for an unrated desk', async () => {
    await seedOrder('COMPLETED');

    const s = await stats.forUser(merchantUserId);
    expect(s.averageRating).toBeNull();
    expect(s.ratingCount).toBe(0);
  });

  it('reports the mean as a two-place string', async () => {
    await reviews.submit(customerId, {
      orderId: await seedOrder('COMPLETED'),
      rating: 5,
    });
    await reviews.submit(customerId, {
      orderId: await seedOrder('COMPLETED'),
      rating: 4,
    });

    const s = await stats.forUser(merchantUserId);
    expect(s.averageRating).toBe('4.50');
    expect(s.ratingCount).toBe(2);
  });

  it('reports completion as completed over assigned', async () => {
    await seedOrder('COMPLETED');
    await seedOrder('COMPLETED');
    await seedOrder('EXPIRED');

    expect((await stats.forUser(merchantUserId)).completionRate).toBe('66.7');
  });

  it('reports no completion rate for a desk never assigned an order', async () => {
    const fresh = await seedUser(t.pool, 'fresh@example.test');
    await seedDesk(fresh, 'Fresh Desk');

    expect((await stats.forUser(fresh)).completionRate).toBeNull();
  });
});
