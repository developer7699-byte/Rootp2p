import { RateAlertService } from './rate-alert.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { NotificationService } from '../notifications/notification.service';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';

let t: TestDb;
let alerts: RateAlertService;
let provider: MockRateProvider;
let userId: string;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  provider = new MockRateProvider();
  provider.next('90.00');
  alerts = new RateAlertService(
    t.db,
    new RateService(provider),
    new NotificationService(t.db),
  );
  userId = await seedUser(t.pool, 'watcher@example.test');
});

afterAll(async () => {
  await t.close();
});

async function notifications() {
  const r = await t.pool.query<{ type: string; title: string; body: string }>(
    `SELECT type, title, body FROM notification ORDER BY created_at`,
  );
  return r.rows;
}

describe('RateAlertService', () => {
  it('arms an alert above the current rate', async () => {
    const alert = await alerts.create(userId, {
      direction: 'ABOVE',
      targetInr: '92.00',
    });

    expect(alert.active).toBe(true);
    expect(alert.targetInr).toBe('92.00');
    expect(alert.triggeredAt).toBeNull();
  });

  /**
   * An alert the rate already satisfies would fire on the next sweep and
   * read as a bug — asking to be told when it rises above 92 while it is 95
   * should not produce an instant notification.
   */
  it('refuses a target the rate has already passed, naming the rate', async () => {
    await expect(
      alerts.create(userId, { direction: 'ABOVE', targetInr: '88.00' }),
    ).rejects.toThrow(/already at ₹90.00/);

    await expect(
      alerts.create(userId, { direction: 'BELOW', targetInr: '95.00' }),
    ).rejects.toThrow(/already at ₹90.00/);
  });

  it('fires when the rate crosses, and notifies', async () => {
    await alerts.create(userId, { direction: 'ABOVE', targetInr: '92.00' });

    expect(await alerts.sweep()).toBe(0);

    provider.next('92.00');
    expect(await alerts.sweep()).toBe(1);

    const [note] = await notifications();
    expect(note.type).toBe('RATE_ALERT');
    expect(note.title).toContain('92.00');
  });

  /**
   * The decision of 2026-12-25: once. A price oscillating around the target
   * crosses all afternoon, and an alert that re-fires each time turns one
   * piece of news into forty notifications.
   */
  it('fires once and disarms itself', async () => {
    await alerts.create(userId, { direction: 'ABOVE', targetInr: '92.00' });
    provider.next('92.50');

    expect(await alerts.sweep()).toBe(1);
    expect(await alerts.sweep()).toBe(0);
    expect(await alerts.sweep()).toBe(0);

    expect(await notifications()).toHaveLength(1);

    const [stored] = await alerts.list(userId);
    expect(stored.active).toBe(false);
    expect(stored.triggeredRateInr).toBe('92.50');
  });

  it('does not re-fire when the rate dips back and crosses again', async () => {
    await alerts.create(userId, { direction: 'ABOVE', targetInr: '92.00' });

    provider.next('92.50');
    await alerts.sweep();
    provider.next('91.00');
    await alerts.sweep();
    provider.next('93.00');
    await alerts.sweep();

    expect(await notifications()).toHaveLength(1);
  });

  it('fires a BELOW alert when the rate drops', async () => {
    await alerts.create(userId, { direction: 'BELOW', targetInr: '85.00' });

    provider.next('86.00');
    expect(await alerts.sweep()).toBe(0);

    provider.next('85.00');
    expect(await alerts.sweep()).toBe(1);
  });

  /** Two decimal places matter: 91.99 has not reached 92.00. */
  it('compares to the paisa, not approximately', async () => {
    await alerts.create(userId, { direction: 'ABOVE', targetInr: '92.00' });

    provider.next('91.99');
    expect(await alerts.sweep()).toBe(0);

    provider.next('92.00');
    expect(await alerts.sweep()).toBe(1);
  });

  /**
   * A dead feed fires nothing. An alert that did not go off is a missed
   * message; one fired against a stale price is a wrong one, and a wrong
   * price is what people trade on.
   */
  it('fires nothing when pricing is down', async () => {
    await alerts.create(userId, { direction: 'ABOVE', targetInr: '92.00' });

    const broken = new RateAlertService(
      t.db,
      {
        indicative: () => Promise.reject(new Error('feed down')),
      } as unknown as RateService,
      new NotificationService(t.db),
    );

    expect(await broken.sweep()).toBe(0);
    expect(await notifications()).toHaveLength(0);
    expect((await alerts.list(userId))[0].active).toBe(true);
  });

  it("never fires another user's alert", async () => {
    const strangerId = await seedUser(t.pool, 'stranger@example.test');
    await alerts.create(strangerId, { direction: 'ABOVE', targetInr: '92.00' });

    provider.next('93.00');
    await alerts.sweep();

    expect(await alerts.list(userId)).toEqual([]);
    expect((await alerts.list(strangerId))[0].active).toBe(false);
  });

  it("refuses to delete someone else's alert", async () => {
    const strangerId = await seedUser(t.pool, 'stranger@example.test');
    const theirs = await alerts.create(strangerId, {
      direction: 'ABOVE',
      targetInr: '92.00',
    });

    await expect(alerts.remove(userId, theirs.id)).rejects.toThrow(
      /No such alert/,
    );
  });

  it('caps how many alerts can be waiting at once', async () => {
    for (let i = 1; i <= 5; i += 1) {
      await alerts.create(userId, {
        direction: 'ABOVE',
        targetInr: `${90 + i}.00`,
      });
    }

    await expect(
      alerts.create(userId, { direction: 'ABOVE', targetInr: '99.00' }),
    ).rejects.toThrow(/already have 5 alerts/);
  });

  /** A spent alert is already off, so it does not count against the cap. */
  it('does not count a fired alert against the cap', async () => {
    for (let i = 1; i <= 5; i += 1) {
      await alerts.create(userId, {
        direction: 'ABOVE',
        targetInr: `${90 + i}.00`,
      });
    }

    provider.next('99.00');
    await alerts.sweep();
    provider.next('90.00');

    await expect(
      alerts.create(userId, { direction: 'ABOVE', targetInr: '91.00' }),
    ).resolves.toBeDefined();
  });
});
