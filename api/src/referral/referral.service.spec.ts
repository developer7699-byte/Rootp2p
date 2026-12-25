import { ReferralService } from './referral.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';

let t: TestDb;
let referrals: ReferralService;
let userId: string;

beforeAll(() => {
  t = makeTestDb();
  referrals = new ReferralService(t.db, 'https://example.test');
}, 30000);

beforeEach(async () => {
  await t.reset();
  userId = await seedUser(t.pool, 'referrer@example.test');
});

afterAll(async () => {
  await t.close();
});

async function codeOf(id: string): Promise<string> {
  const r = await t.pool.query<{ referral_code: string }>(
    `SELECT referral_code FROM "user" WHERE id = $1`,
    [id],
  );
  return r.rows[0].referral_code;
}

describe('ReferralService', () => {
  it('gives every account a REF code and a share link', async () => {
    const summary = await referrals.summary(userId);

    expect(summary.code).toMatch(/^REF[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(summary.shareUrl).toBe(
      `https://example.test/register?ref=${summary.code}`,
    );
  });

  /** The code is built from a fresh uuid, so it leaks no account key. */
  it('does not derive the code from the account id', async () => {
    const summary = await referrals.summary(userId);
    expect(summary.code).not.toContain(userId.slice(0, 8).toUpperCase());
  });

  it('starts with nobody referred and nothing settled', async () => {
    const summary = await referrals.summary(userId);

    expect(summary.totalReferrals).toBe(0);
    expect(summary.referrals).toEqual([]);
    expect(summary.totalSettledUsdt).toBe('0');
  });

  it('resolves a code to its owner', async () => {
    const code = await codeOf(userId);
    expect(await referrals.resolveCode(code)).toBe(userId);
  });

  /** A mistyped invite must never cost somebody their sign-up. */
  it('resolves an unknown code to null rather than throwing', async () => {
    expect(await referrals.resolveCode('REFZZZZZZZZZZ')).toBeNull();
    expect(await referrals.resolveCode('')).toBeNull();
    expect(await referrals.resolveCode(undefined)).toBeNull();
  });

  it('refuses to let an account refer itself', async () => {
    const code = await codeOf(userId);
    expect(await referrals.resolveCode(code, userId)).toBeNull();
  });

  it('lists someone who signed up with the code, with a masked name', async () => {
    const friendId = await seedUser(t.pool, 'friend@example.test');
    await t.pool.query(`UPDATE "user" SET display_name = $2 WHERE id = $1`, [
      friendId,
      'Aarav Sharma',
    ]);
    await referrals.attribute(friendId, userId);

    const summary = await referrals.summary(userId);
    expect(summary.totalReferrals).toBe(1);
    expect(summary.referrals[0].name).toBe('Aarav S.');
    expect(summary.referrals[0].completedTrades).toBe(0);
    expect(summary.referrals[0].settledUsdt).toBe('0');
  });

  /**
   * A referral that can be re-attributed belongs to whoever asks last. The
   * attribution is written once, at registration, and never moves.
   */
  it('never re-attributes an account that already has a referrer', async () => {
    const friendId = await seedUser(t.pool, 'friend@example.test');
    const thiefId = await seedUser(t.pool, 'thief@example.test');

    await referrals.attribute(friendId, userId);
    await referrals.attribute(friendId, thiefId);

    expect((await referrals.summary(userId)).totalReferrals).toBe(1);
    expect((await referrals.summary(thiefId)).totalReferrals).toBe(0);
  });

  it('ignores an attempt to attribute an account to itself', async () => {
    await referrals.attribute(userId, userId);
    expect((await referrals.summary(userId)).totalReferrals).toBe(0);
  });

  /**
   * PRD §5 rule 1: a figure the ledger does not back is not reported. The
   * screen this replaces showed "$342.50 USDT" earned under a "30%
   * Commission" badge, with no posting rule and no revenue account behind
   * either number.
   */
  it('reports no commission or earnings figure at all', async () => {
    const summary = await referrals.summary(userId);
    const keys = Object.keys(summary);

    expect(keys).not.toContain('earnings');
    expect(keys).not.toContain('commission');
    expect(JSON.stringify(summary)).not.toMatch(/342\.50|VIP|Tier/i);
  });
});
