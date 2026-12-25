import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { MerchantService } from './merchant.service';

let t: TestDb;
let merchants: MerchantService;
let userId: string;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  merchants = new MerchantService(
    t.db,
    new CapabilityService(t.db),
    new AuditService(t.db),
  );
  await t.pool.query(
    `INSERT INTO role (name) VALUES ('MERCHANT') ON CONFLICT DO NOTHING`,
  );
  userId = await seedUser(t.pool, 'desk@example.test');
});

afterAll(async () => {
  await t.close();
});

describe('opening a merchant desk (PRD §6.5, §9.3)', () => {
  it('opens a desk and grants both P2P capabilities', async () => {
    const profile = await merchants.open(userId, 'Bandra Desk');

    expect(profile.deskName).toBe('Bandra Desk');
    expect(profile.status).toBe('ACTIVE');
    const granted = await new CapabilityService(t.db).effective(userId);
    expect(granted.has('P2P_BUY')).toBe(true);
    expect(granted.has('P2P_SELL')).toBe(true);
  });

  it('refuses a second desk for the same user', async () => {
    await merchants.open(userId, 'Bandra Desk');

    await expect(merchants.open(userId, 'Andheri Desk')).rejects.toThrow(
      /already/i,
    );
  });

  it('gives the user the MERCHANT role, so the merchant shell is reachable', async () => {
    await merchants.open(userId, 'Bandra Desk');

    const roles = await t.pool.query<{ name: string }>(
      `SELECT r.name FROM user_role ur JOIN role r ON r.id = ur.role_id
        WHERE ur.user_id = $1`,
      [userId],
    );
    expect(roles.rows.map((r) => r.name)).toContain('MERCHANT');
  });
});

/**
 * The merchant's own pause switch (`buyEnabled` / `sellEnabled`).
 *
 * These two columns were written when a desk opened, read back for display,
 * and honoured nowhere — the engine gated on `status` alone. The enforcement
 * lives in `EligibilityService`, proven in its own spec; what is proven here
 * is the lever itself, and that the platform's lever still wins.
 */
describe('desk availability (merchant pause and resume)', () => {
  it('pauses one side and leaves the other alone', async () => {
    await merchants.open(userId, 'Bandra Desk');

    const paused = await merchants.setAvailability(userId, {
      buyEnabled: false,
    });

    expect(paused.buyEnabled).toBe(false);
    expect(paused.sellEnabled).toBe(true);
  });

  /** An omitted field keeps what is stored; it does not mean "closed". */
  it('leaves an unmentioned side untouched', async () => {
    await merchants.open(userId, 'Bandra Desk');
    await merchants.setAvailability(userId, { sellEnabled: false });

    const after = await merchants.setAvailability(userId, {
      buyEnabled: false,
    });
    expect(after.sellEnabled).toBe(false);
    expect(after.buyEnabled).toBe(false);
  });

  it('resumes a side the merchant closed', async () => {
    await merchants.open(userId, 'Bandra Desk');
    await merchants.setAvailability(userId, { buyEnabled: false });

    const resumed = await merchants.setAvailability(userId, {
      buyEnabled: true,
    });
    expect(resumed.buyEnabled).toBe(true);
  });

  it('records the change in the audit log', async () => {
    await merchants.open(userId, 'Bandra Desk');
    await merchants.setAvailability(userId, { buyEnabled: false });

    const r = await t.pool.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE action = 'MERCHANT_AVAILABILITY_SET'`,
    );
    expect(r.rows).toHaveLength(1);
  });

  /** Writing the same values is not a change, so it is not an audit entry. */
  it('writes nothing when nothing changed', async () => {
    await merchants.open(userId, 'Bandra Desk');
    await merchants.setAvailability(userId, { buyEnabled: true });

    const r = await t.pool.query<{ count: string }>(
      `SELECT count(*)::text FROM audit_log WHERE action = 'MERCHANT_AVAILABILITY_SET'`,
    );
    expect(r.rows[0].count).toBe('0');
  });

  /**
   * The hole this closes: the dispute tracker pauses a defaulting desk by
   * setting status INACTIVE. If the merchant's own switch could clear that,
   * a desk would simply resume itself out of its penalty.
   */
  it('refuses to reopen a desk the platform paused', async () => {
    await merchants.open(userId, 'Bandra Desk');
    await t.pool.query(`UPDATE merchant_profile SET status = 'INACTIVE'`);

    await expect(
      merchants.setAvailability(userId, { buyEnabled: true }),
    ).rejects.toThrow(/inactive/i);
  });

  it('refuses for an account with no desk', async () => {
    await expect(
      merchants.setAvailability(userId, { buyEnabled: false }),
    ).rejects.toThrow(/no merchant desk/i);
  });
});

/**
 * The order sizes a desk will take.
 *
 * Enforced in `EligibilityService` alongside the pause flags, so one check
 * covers both the feed and the accept — proven in `order-feed.service.spec`.
 * What is proven here is the setting itself, and the rule that a desk can
 * only ever narrow what the platform already allows.
 */
describe('desk order limits', () => {
  it('starts with no opinion, so only the platform bounds apply', async () => {
    const d = await merchants.open(userId, 'Bandra Desk');

    expect(d.minOrderUsdt).toBeNull();
    expect(d.maxOrderUsdt).toBeNull();
    expect(d.platformMinUsdt).toBeTruthy();
    expect(d.platformMaxUsdt).toBeTruthy();
  });

  it('narrows the range the desk takes', async () => {
    const opened = await merchants.open(userId, 'Bandra Desk');

    const limited = await merchants.setOrderLimits(userId, {
      minOrderUsdt: opened.platformMinUsdt,
      maxOrderUsdt: '100',
    });

    expect(limited.maxOrderUsdt).toBe('100.000000000000000000');
  });

  /** A wider bound is inert: no quote outside the platform range exists. */
  it('refuses a ceiling above the platform maximum', async () => {
    const opened = await merchants.open(userId, 'Bandra Desk');
    const tooBig = (Number(opened.platformMaxUsdt) + 1).toString();

    await expect(
      merchants.setOrderLimits(userId, { maxOrderUsdt: tooBig }),
    ).rejects.toThrow(/largest order/i);
  });

  it('refuses a floor below the platform minimum', async () => {
    await merchants.open(userId, 'Bandra Desk');

    await expect(
      merchants.setOrderLimits(userId, { minOrderUsdt: '0.000001' }),
    ).rejects.toThrow(/smallest order/i);
  });

  it('refuses a floor above its own ceiling', async () => {
    await merchants.open(userId, 'Bandra Desk');

    await expect(
      merchants.setOrderLimits(userId, {
        minOrderUsdt: '500',
        maxOrderUsdt: '100',
      }),
    ).rejects.toThrow(/cannot be larger/i);
  });

  /** Omitting a side leaves it alone; null clears it back to the platform's. */
  it('tells an omitted side from a cleared one', async () => {
    await merchants.open(userId, 'Bandra Desk');
    await merchants.setOrderLimits(userId, {
      minOrderUsdt: '10',
      maxOrderUsdt: '100',
    });

    const afterOmit = await merchants.setOrderLimits(userId, {
      maxOrderUsdt: '200',
    });
    expect(afterOmit.minOrderUsdt).toBe('10.000000000000000000');

    const afterClear = await merchants.setOrderLimits(userId, {
      minOrderUsdt: null,
    });
    expect(afterClear.minOrderUsdt).toBeNull();
    expect(afterClear.maxOrderUsdt).toBe('200.000000000000000000');
  });

  it('records the change in the audit log', async () => {
    await merchants.open(userId, 'Bandra Desk');
    await merchants.setOrderLimits(userId, { maxOrderUsdt: '100' });

    const r = await t.pool.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE action = 'MERCHANT_ORDER_LIMITS_SET'`,
    );
    expect(r.rows).toHaveLength(1);
  });

  it('refuses for an account with no desk', async () => {
    await expect(
      merchants.setOrderLimits(userId, { maxOrderUsdt: '100' }),
    ).rejects.toThrow(/no merchant desk/i);
  });
});
