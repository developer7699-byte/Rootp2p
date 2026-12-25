import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { NotificationService } from './notification.service';

let t: TestDb;
let notifications: NotificationService;
let userId: string;

beforeAll(() => {
  t = makeTestDb();
  notifications = new NotificationService(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  userId = await seedUser(t.pool, 'notified@example.test');
});

afterAll(async () => {
  await t.close();
});

async function rows() {
  const r = await t.pool.query(
    `SELECT type, title, body, email_state, attempts, read_at
       FROM notification ORDER BY created_at`,
  );
  return r.rows as {
    type: string;
    title: string;
    body: string;
    email_state: string;
    attempts: number;
    read_at: string | null;
  }[];
}

describe('writing a notification (PRD §10)', () => {
  it('writes a row the user can read back', async () => {
    await notifications.post({
      userId,
      type: 'DEPOSIT',
      title: 'Deposit credited',
      body: '150.000000000000000000 USDT is available.',
    });

    expect(await rows()).toEqual([
      expect.objectContaining({
        type: 'DEPOSIT',
        title: 'Deposit credited',
        read_at: null,
      }),
    ]);
  });

  /**
   * Review Focus #1. The whole point of the outbox: a notification that
   * survives a rolled-back journal is a message about money that did not
   * move. It has to be impossible, not merely unlikely.
   */
  it('is rolled back with the transaction that wrote it', async () => {
    await expect(
      t.db.transaction(async (tx) => {
        await notifications.post(
          { userId, type: 'SETTLEMENT', title: 'Order complete', body: 'x' },
          tx,
        );
        throw new Error('the journal failed');
      }),
    ).rejects.toThrow('the journal failed');

    expect(await rows()).toEqual([]);
  });

  it('commits with the transaction that wrote it', async () => {
    await t.db.transaction(async (tx) => {
      await notifications.post(
        { userId, type: 'SETTLEMENT', title: 'Order complete', body: 'x' },
        tx,
      );
    });

    expect(await rows()).toHaveLength(1);
  });

  /** PRD §5.1: a notification renders a server string, it never computes one. */
  it('stores the amount exactly as the ledger holds it', async () => {
    await notifications.post({
      userId,
      type: 'DEPOSIT',
      title: 'Deposit credited',
      body: '0.000000000000000001 USDT is available.',
    });

    expect((await rows())[0].body).toContain('0.000000000000000001');
  });
});

describe('the email leg', () => {
  it('is not queued unless the caller asks for it', async () => {
    await notifications.post({
      userId,
      type: 'SETTLEMENT',
      title: 'Order complete',
      body: 'x',
    });

    expect((await rows())[0].email_state).toBe('NONE');
  });

  it('is queued as PENDING when the caller asks for it', async () => {
    await notifications.post({
      userId,
      type: 'DEPOSIT',
      title: 'Deposit credited',
      body: 'x',
      email: true,
    });

    expect((await rows())[0]).toMatchObject({
      email_state: 'PENDING',
      attempts: 0,
    });
  });
});

/**
 * The email copy, after the user's own choice.
 *
 * The in-app row is never affected: it is the durable record written inside
 * the transaction that moved the money, so there is nothing here that can
 * delete it.
 */
describe('email opt-outs', () => {
  async function optOut(types: string[]) {
    await t.pool.query(
      `INSERT INTO notification_preference (user_id, email_opt_out)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET email_opt_out = $2`,
      [userId, types],
    );
  }

  async function emailStateOf(type: string): Promise<string> {
    const r = await t.pool.query<{ email_state: string }>(
      `SELECT email_state FROM notification WHERE type = $1`,
      [type],
    );
    return r.rows[0].email_state;
  }

  it('queues the email copy when nothing is opted out', async () => {
    await notifications.post({
      userId,
      type: 'SETTLEMENT',
      title: 'Order settled',
      body: 'You received 97.00 USDT.',
      email: true,
    });

    expect(await emailStateOf('SETTLEMENT')).toBe('PENDING');
  });

  it('suppresses the email copy for an opted-out category', async () => {
    await optOut(['SETTLEMENT']);

    await notifications.post({
      userId,
      type: 'SETTLEMENT',
      title: 'Order settled',
      body: 'You received 97.00 USDT.',
      email: true,
    });

    expect(await emailStateOf('SETTLEMENT')).toBe('NONE');
  });

  /** Opting out of one category must not silence another. */
  it('leaves other categories alone', async () => {
    await optOut(['SETTLEMENT']);

    await notifications.post({
      userId,
      type: 'WITHDRAWAL',
      title: 'Withdrawal sent',
      body: '20.00 USDT sent.',
      email: true,
    });

    expect(await emailStateOf('WITHDRAWAL')).toBe('PENDING');
  });

  /** The in-app row is the durable record; no setting removes it. */
  it('still writes the in-app row for an opted-out category', async () => {
    await optOut(['SETTLEMENT']);

    await notifications.post({
      userId,
      type: 'SETTLEMENT',
      title: 'Order settled',
      body: 'You received 97.00 USDT.',
      email: true,
    });

    const r = await t.pool.query<{ count: string }>(
      `SELECT count(*)::text FROM notification WHERE type = 'SETTLEMENT'`,
    );
    expect(r.rows[0].count).toBe('1');
  });

  /**
   * The point of storing opt-outs rather than opt-ins: a row that somehow
   * lists SECURITY still cannot silence a security alert. A thief with a
   * session must not be able to switch off the email the real owner reads.
   */
  it('never suppresses a security alert, even if the row names it', async () => {
    await optOut(['SECURITY', 'SETTLEMENT']);

    await notifications.post({
      userId,
      type: 'SECURITY',
      title: 'New withdrawal address added',
      body: 'If this was not you, contact support.',
      email: true,
    });

    expect(await emailStateOf('SECURITY')).toBe('PENDING');
  });

  it('never suppresses a dispute message', async () => {
    await optOut(['DISPUTE']);

    await notifications.post({
      userId,
      type: 'DISPUTE',
      title: 'Your dispute was decided',
      body: 'See the order for the outcome.',
      email: true,
    });

    expect(await emailStateOf('DISPUTE')).toBe('PENDING');
  });
});
