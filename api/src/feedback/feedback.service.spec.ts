import { FeedbackService } from './feedback.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';

let t: TestDb;
let feedback: FeedbackService;
let userId: string;

beforeAll(() => {
  t = makeTestDb();
  feedback = new FeedbackService(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  userId = await seedUser(t.pool, 'teller@example.test');
});

afterAll(async () => {
  await t.close();
});

describe('FeedbackService', () => {
  it('stores a rating and a message', async () => {
    const saved = await feedback.submit(userId, {
      rating: 4,
      body: 'The withdrawal cooldown caught me out.',
    });

    expect(saved.id).toBeTruthy();

    const page = await feedback.list();
    expect(page.total).toBe(1);
    expect(page.entries[0].rating).toBe(4);
    expect(page.entries[0].body).toBe(
      'The withdrawal cooldown caught me out.',
    );
  });

  it('tells staff who sent it', async () => {
    await feedback.submit(userId, { rating: 5, body: 'Good.' });

    const page = await feedback.list();
    expect(page.entries[0].email).toBe('teller@example.test');
  });

  it('lists newest first', async () => {
    await feedback.submit(userId, { rating: 1, body: 'first' });
    await t.pool.query(
      `UPDATE feedback SET created_at = now() - interval '1 hour'`,
    );
    await feedback.submit(userId, { rating: 5, body: 'second' });

    const page = await feedback.list();
    expect(page.entries.map((e) => e.body)).toEqual(['second', 'first']);
  });

  /** Averaged by PostgreSQL and returned as a string, like every number
   *  somebody will quote. */
  it('reports the average rating to two places', async () => {
    await feedback.submit(userId, { rating: 5, body: 'a' });
    await feedback.submit(userId, { rating: 4, body: 'b' });
    await feedback.submit(userId, { rating: 4, body: 'c' });

    const page = await feedback.list();
    expect(page.averageRating).toBe('4.33');
  });

  it('reports no average when nothing has been sent', async () => {
    const page = await feedback.list();
    expect(page.total).toBe(0);
    expect(page.averageRating).toBeNull();
  });

  /**
   * The check constraint, not the DTO. A rating outside 1-5 would skew an
   * average somebody quotes, and validation that lives only in the API is
   * validation a script or a future caller can walk around.
   */
  it('refuses a rating the database considers impossible', async () => {
    await expect(
      t.pool.query(
        `INSERT INTO feedback (user_id, rating, body) VALUES ($1, 9, 'nope')`,
        [userId],
      ),
    ).rejects.toThrow(/feedback_rating_range/);

    await expect(
      t.pool.query(
        `INSERT INTO feedback (user_id, rating, body) VALUES ($1, 0, 'nope')`,
        [userId],
      ),
    ).rejects.toThrow(/feedback_rating_range/);
  });
});
