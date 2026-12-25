import { SupportService } from './support.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';

let t: TestDb;
let support: SupportService;
let userId: string;
let strangerId: string;

const TICKET = {
  category: 'WITHDRAWAL',
  subject: 'Withdrawal stuck on QUEUED',
  body: 'I requested a withdrawal two hours ago and it has not moved.',
};

beforeAll(() => {
  t = makeTestDb();
  support = new SupportService(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  userId = await seedUser(t.pool, 'ticket@example.test');
  strangerId = await seedUser(t.pool, 'stranger@example.test');
});

afterAll(async () => {
  await t.close();
});

/**
 * PRD §13.4: the real database. The ownership scoping under test is a WHERE
 * clause and the ticket number is a column default — a mock would prove
 * neither.
 */
describe('SupportService', () => {
  it('opens a ticket with its first message, and a TKT number', async () => {
    const ticket = await support.open(userId, TICKET);

    expect(ticket.displayId).toMatch(/^TKT[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(ticket.status).toBe('OPEN');
    expect(ticket.messageCount).toBe(1);

    const thread = await support.thread(userId, ticket.id);
    expect(thread.messages).toHaveLength(1);
    expect(thread.messages[0].body).toBe(TICKET.body);
    expect(thread.messages[0].mine).toBe(true);
  });

  /** A subject line with no message is nothing support can act on. */
  it('never leaves a ticket without its opening message', async () => {
    const ticket = await support.open(userId, TICKET);

    const r = await t.pool.query<{ count: string }>(
      `SELECT count(*)::text FROM support_message WHERE ticket_id = $1`,
      [ticket.id],
    );
    expect(r.rows[0].count).toBe('1');
  });

  it("lists only the caller's own tickets", async () => {
    await support.open(userId, TICKET);
    await support.open(strangerId, { ...TICKET, subject: 'Not yours' });

    const mine = await support.list(userId);
    expect(mine).toHaveLength(1);
    expect(mine[0].subject).toBe(TICKET.subject);
  });

  it("refuses to open someone else's thread", async () => {
    const theirs = await support.open(strangerId, TICKET);

    await expect(support.thread(userId, theirs.id)).rejects.toThrow(
      /No such ticket/,
    );
  });

  it("refuses to reply to someone else's ticket", async () => {
    const theirs = await support.open(strangerId, TICKET);

    await expect(support.reply(userId, theirs.id, 'hello')).rejects.toThrow(
      /No such ticket/,
    );
  });

  it('appends a reply and counts it', async () => {
    const ticket = await support.open(userId, TICKET);
    await support.reply(userId, ticket.id, 'Any update?');

    const thread = await support.thread(userId, ticket.id);
    expect(thread.messages.map((m) => m.body)).toEqual([
      TICKET.body,
      'Any update?',
    ]);
    expect(thread.messageCount).toBe(2);
  });

  /** Support closed it on purpose; a reply there reads as being ignored. */
  it('refuses a reply on a closed ticket, naming it', async () => {
    const ticket = await support.open(userId, TICKET);
    await t.pool.query(`UPDATE support_ticket SET status = 'CLOSED'`);

    await expect(support.reply(userId, ticket.id, 'still broken')).rejects.toThrow(
      new RegExp(ticket.displayId),
    );
  });

  it('moves WAITING_FOR_USER back to IN_PROGRESS when the user answers', async () => {
    const ticket = await support.open(userId, TICKET);
    await t.pool.query(
      `UPDATE support_ticket SET status = 'WAITING_FOR_USER'`,
    );

    await support.reply(userId, ticket.id, 'Here is the UTR.');

    const thread = await support.thread(userId, ticket.id);
    expect(thread.status).toBe('IN_PROGRESS');
  });

  /** A reply from support is labelled as theirs, not as the reader's. */
  it("marks an agent's message as from support", async () => {
    const ticket = await support.open(userId, TICKET);
    await t.pool.query(
      `INSERT INTO support_message (ticket_id, author_id, body)
       VALUES ($1, $2, 'Looking into it now.')`,
      [ticket.id, strangerId],
    );

    const thread = await support.thread(userId, ticket.id);
    const reply = thread.messages[1];
    expect(reply.mine).toBe(false);
    expect(reply.fromSupport).toBe(true);
  });

  /** One user's bad afternoon must not bury the queue everyone is waiting in. */
  it('caps how many tickets one user may have open at once', async () => {
    for (let i = 0; i < 10; i += 1) {
      await support.open(userId, { ...TICKET, subject: `Issue ${i}` });
    }

    await expect(support.open(userId, TICKET)).rejects.toThrow(/10 open/);
  });

  it('does not count resolved tickets against the cap', async () => {
    for (let i = 0; i < 10; i += 1) {
      await support.open(userId, { ...TICKET, subject: `Issue ${i}` });
    }
    await t.pool.query(`UPDATE support_ticket SET status = 'RESOLVED'`);

    await expect(support.open(userId, TICKET)).resolves.toBeDefined();
  });
});
