import { makeTestDb, type TestDb } from '../../ledger/test-db';

/**
 * The fifteen user-facing tables and their prefixes
 * (docs/decisions/2026-12-18-display-numbers-replace-uuids-on-screen.md).
 *
 * PRD §13.4 again: the behaviour under test is the database's column default
 * and its unique index. A mock would only prove the mock agrees with itself.
 */
const SCOPE: ReadonlyArray<readonly [string, string]> = [
  ['user', 'USR'],
  ['p2p_order', 'ORD'],
  ['withdrawal', 'WDR'],
  ['deposit', 'DEP'],
  ['dispute', 'DSP'],
  ['notification', 'NTF'],
  ['audit_log', 'AUD'],
  ['ledger_transaction', 'TXN'],
  ['recharge_order', 'RCH'],
  ['gift_card_order', 'GFT'],
  ['vault_card', 'VLT'],
  ['gift_card_sourcing', 'SRC'],
  ['payment_method', 'PAY'],
  ['wallet_account', 'ACC'],
  ['support_ticket', 'TKT'],
];

/**
 * Unreferenced by any application code, and the screens behind them are the
 * client-side demo mock the 2026-11-28 decision keeps out of scope. A column
 * on a table nothing reads is speculative work.
 */
const DEAD = ['settlement', 'transfer', 'transaction'];

let t: TestDb;

beforeAll(() => {
  t = makeTestDb();
}, 30000);

afterAll(async () => {
  await t.close();
});

describe('display_id columns', () => {
  it.each(SCOPE)(
    '%s has a display_id defaulting to %s',
    async (table, prefix) => {
      const r = await t.pool.query<{
        is_nullable: string;
        column_default: string | null;
      }>(
        `SELECT is_nullable, column_default
         FROM information_schema.columns
         WHERE table_name = $1 AND column_name = 'display_id'`,
        [table],
      );

      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].column_default).toContain(`gen_display_id('${prefix}'`);
      // audit_log alone stays nullable: `audit_log_no_update` refuses the
      // per-row UPDATE a backfill needs, and writing codes into historical
      // audit rows would rewrite the trail that trigger exists to protect.
      expect(r.rows[0].is_nullable).toBe(table === 'audit_log' ? 'YES' : 'NO');
    },
  );

  it('refuses an UPDATE on audit_log, which is why its column is nullable', async () => {
    await expect(
      t.pool.query(
        `INSERT INTO audit_log (action, entity, entity_id)
           VALUES ('t', 'e', gen_random_uuid()::text);
         UPDATE audit_log SET display_id = gen_display_id('AUD')`,
      ),
    ).rejects.toMatchObject({ code: 'P0001' });
  });

  it.each(SCOPE)('%s has a unique index on display_id', async (table) => {
    const r = await t.pool.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = $1`,
      [table],
    );

    expect(r.rows.map((x) => x.indexdef)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/CREATE UNIQUE INDEX .*\(display_id\)/),
      ]),
    );
  });

  it.each(DEAD)('%s has no display_id column', async (table) => {
    const r = await t.pool.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_name = $1 AND column_name = 'display_id'`,
      [table],
    );
    expect(r.rowCount).toBe(0);
  });

  it('fills display_id on an insert that never mentions it', async () => {
    await t.reset();
    const r = await t.pool.query<{ display_id: string }>(
      `INSERT INTO "user" (email, display_name)
       VALUES ('ids@example.test', 'Ids') RETURNING display_id`,
    );
    expect(r.rows[0].display_id).toMatch(/^USR[0-9A-HJKMNP-TV-Z]{10}$/);
  });

  it('refuses a duplicate code rather than storing it twice', async () => {
    await t.reset();
    const first = await t.pool.query<{ display_id: string }>(
      `INSERT INTO "user" (email, display_name)
       VALUES ('dup-a@example.test', 'A') RETURNING display_id`,
    );
    const taken = first.rows[0].display_id;

    await expect(
      t.pool.query(
        `INSERT INTO "user" (email, display_name, display_id)
         VALUES ('dup-b@example.test', 'B', $1)`,
        [taken],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    const after = await t.pool.query(
      `SELECT count(*)::int AS n FROM "user" WHERE display_id = $1`,
      [taken],
    );
    expect((after.rows[0] as { n: number }).n).toBe(1);
  });
});
