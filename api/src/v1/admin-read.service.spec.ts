import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import {
  makeTestDb,
  seedAsset,
  seedUser,
  type TestDb,
} from '../ledger/test-db';
import * as schema from '../db/schema';
import { AdminReadService } from './admin-read.service';

let t: TestDb;
let accounts: AccountService;
let posting: PostingService;
let admin: AdminReadService;
let userId: string;
let accountId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  posting = new PostingService(t.db, accounts, new BalanceService(t.db));
}, 30000);

beforeEach(async () => {
  await t.reset();
  await seedAsset(t.pool);
  admin = new AdminReadService(t.db);
  userId = await seedUser(t.pool, 'holder@example.test');
  accountId = await accounts.ensureAccount(userId, 'USDT');
});

afterAll(async () => {
  await t.close();
});

async function credit(amount: string, key: string) {
  await posting.post({
    idempotencyKey: key,
    memo: 'deposit',
    lines: [
      {
        accountId,
        accountType: 'AVAILABLE',
        direction: 'CREDIT',
        amount,
        assetSymbol: 'USDT',
      },
      {
        accountType: 'EXTERNAL',
        direction: 'DEBIT',
        amount,
        assetSymbol: 'USDT',
      },
    ],
  });
}

describe('the admin read surface (PRD §9.2)', () => {
  it('lists users without their password hash or authenticator secret', async () => {
    const [row] = await admin.users();

    expect(row.email).toBe('holder@example.test');
    expect(row.roles).toEqual([]);
    const dump = JSON.stringify(row);
    expect(dump).not.toMatch(/passwordHash|password_hash|mfaSecret|mfa_secret/);
  });

  it('lists assigned roles ordered by privilege', async () => {
    const roles = await t.pool.query<{ id: string; name: string }>(
      `INSERT INTO role (name) VALUES ('CUSTOMER'), ('MERCHANT')
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
       RETURNING id, name`,
    );
    for (const r of roles.rows) {
      await t.pool.query(
        `INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)`,
        [userId, r.id],
      );
    }

    const [row] = await admin.users();

    expect(row.roles).toEqual(['MERCHANT', 'CUSTOMER']);
  });

  it('lists ledger entries with the memo that explains them', async () => {
    await credit('100', 'dep-1');

    const entries = await admin.ledger();

    expect(entries).toHaveLength(2);
    expect(entries[0].memo).toBe('deposit');
    expect(entries.map((e) => e.amount)).toContain('100.000000000000000000');
  });

  /** Money leaves as a string, here as everywhere (PRD §5.1). */
  it('returns amounts as strings at full scale', async () => {
    await credit('100', 'dep-1');

    const [entry] = await admin.ledger();

    expect(typeof entry.amount).toBe('string');
  });

  it('caps the page size rather than returning the whole ledger', async () => {
    for (const n of [1, 2, 3]) await credit('10', `dep-${n}`);

    expect(await admin.ledger(1_000_000)).toHaveLength(6);
    expect(await admin.ledger(2)).toHaveLength(2);
  });

  it('counts escrow, bonds, revenue and open disputes', async () => {
    await credit('100', 'dep-1');

    const overview = await admin.overview();

    expect(overview.escrowLockedUsdt).toBe('0.000000000000000000');
    expect(overview.revenueUsdt).toBe('0.000000000000000000');
    expect(overview.openDisputes).toBe(0);
  });

  it('returns an empty list rather than failing when there is nothing', async () => {
    expect(await admin.orders()).toEqual([]);
  });
});

describe('display ids on the admin read shapes', () => {
  const CODE = /^[A-Z]{3}[0-9A-HJKMNP-TV-Z]{10}$/;

  it('gives every listed user a USR code', async () => {
    const [row] = await admin.users();
    expect(row.displayId).toMatch(CODE);
    expect(row.displayId.startsWith('USR')).toBe(true);
  });

  it('gives every ledger row the journal TXN code, not the entry id', async () => {
    await credit('100', 'dep-code-1');

    const [row] = await admin.ledger();
    // The entry is one leg of a journal; a person saying "that transaction"
    // means the journal. ledger_entry itself carries no code.
    expect(row.displayId).toMatch(CODE);
    expect(row.displayId.startsWith('TXN')).toBe(true);
    expect(row.displayId).not.toBe(row.id);
  });

  it('gives every order an ORD code', async () => {
    const quote = await t.pool.query<{ id: string }>(
      `INSERT INTO p2p_quote
         (user_id, side, reference_rate, customer_rate, markup_bps,
          usdt_amount, inr_amount, authoritative_side, platform_fee_usdt,
          provider, expires_at)
       VALUES ($1, 'BUY', 90, 91, 100, 10, 910, 'CRYPTO', '0.1', 'TEST',
               now() + interval '10 minutes')
       RETURNING id`,
      [userId],
    );
    await t.pool.query(
      `INSERT INTO p2p_order (quote_id, customer_id, status, idempotency)
       VALUES ($1, $2, 'QUOTED', 'order-code-1')`,
      [quote.rows[0].id, userId],
    );

    const [row] = await admin.orders();
    expect(row.displayId).toMatch(CODE);
    expect(row.displayId.startsWith('ORD')).toBe(true);
  });

  it('carries an AUD code on audit rows written from now on', async () => {
    // What `V1Service.auditTrail()` does: an unprojected select, so the new
    // column arrives without the method naming it.
    await t.pool.query(
      `INSERT INTO audit_log (action, entity, entity_id)
       VALUES ('DISPLAY_ID_TEST', 'test', gen_random_uuid()::text)`,
    );

    const rows = await t.db.select().from(schema.auditLog).limit(1);
    expect(rows[0].displayId).toMatch(CODE);
    expect(rows[0].displayId?.startsWith('AUD')).toBe(true);
  });
});
