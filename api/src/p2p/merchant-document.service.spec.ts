import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { MerchantDocumentService } from './merchant-document.service';
import { MerchantService } from './merchant.service';

let t: TestDb;
let capabilities: CapabilityService;
let merchants: MerchantService;
let documents: MerchantDocumentService;
let merchantUserId: string;
let adminId: string;

/**
 * The object store, as the two methods this service actually uses. Not a
 * mock of PostgreSQL — the money rules forbid that, and every assertion
 * below is about a capability row or a status, both of which are the
 * database's answer. S3 is the one thing here that is genuinely remote.
 */
const puts = new Map<string, { contentType: string }>();
const fakeStore = {
  put: jest.fn((key: string, _body: Buffer, contentType: string) => {
    puts.set(key, { contentType });
    return Promise.resolve();
  }),
  signedUrl: jest.fn((key: string) =>
    Promise.resolve(`https://signed.test/${key}`),
  ),
};

const png = () => ({
  buffer: Buffer.from('fake-png-bytes'),
  mimetype: 'image/png',
  size: 14,
});

async function profileIdFor(userId: string): Promise<string> {
  const { rows } = await t.pool.query<{ id: string }>(
    `SELECT id FROM merchant_profile WHERE user_id = $1`,
    [userId],
  );
  return rows[0].id;
}

async function submitBoth(userId: string): Promise<void> {
  await documents.upload(userId, 'AADHAAR', png());
  await documents.upload(userId, 'BANK_PASSBOOK', png());
}

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  puts.clear();
  jest.clearAllMocks();
  capabilities = new CapabilityService(t.db);
  merchants = new MerchantService(t.db, capabilities, new AuditService(t.db));
  documents = new MerchantDocumentService(t.db, capabilities, fakeStore);
  await t.pool.query(
    `INSERT INTO role (name) VALUES ('MERCHANT') ON CONFLICT DO NOTHING`,
  );
  merchantUserId = await seedUser(t.pool, 'desk@example.test');
  adminId = await seedUser(t.pool, 'admin@example.test');
});

afterAll(async () => {
  await t.close();
});

/**
 * Merchant document verification (decided 2026-12-29). Three assertions,
 * deliberately: the lock holds, the review moves it, and desks that predate
 * the feature are untouched. Content types, file size and the enum are
 * already owned by `ObjectStore` and the database, and re-asserting them
 * here would prove the framework works rather than that this does.
 */
describe('the document gate', () => {
  it('opens a new desk locked until its documents are cleared', async () => {
    const desk = await merchants.open(merchantUserId, 'Bandra Desk');

    expect(desk.status).toBe('APPLIED');
    expect(await capabilities.can(merchantUserId, 'P2P_BUY')).toBe(false);
    expect(await capabilities.can(merchantUserId, 'P2P_SELL')).toBe(false);
  });

  it('keeps the desk locked when only one document is in', async () => {
    await merchants.open(merchantUserId, 'Bandra Desk');

    const status = await documents.upload(merchantUserId, 'AADHAAR', png());

    expect(status.status).toBe('APPLIED');
    expect(status.tradingUnlocked).toBe(false);
    expect(await capabilities.can(merchantUserId, 'P2P_BUY')).toBe(false);
  });

  it('submits for review once both are in, still locked', async () => {
    await merchants.open(merchantUserId, 'Bandra Desk');

    await submitBoth(merchantUserId);

    const status = await documents.mine(merchantUserId);
    expect(status.status).toBe('UNDER_REVIEW');
    expect(status.tradingUnlocked).toBe(false);
    expect(await capabilities.can(merchantUserId, 'P2P_SELL')).toBe(false);
    expect(await documents.queue()).toHaveLength(1);
  });

  it('replaces a document on re-upload rather than stacking a second', async () => {
    await merchants.open(merchantUserId, 'Bandra Desk');
    await documents.upload(merchantUserId, 'AADHAAR', png());
    await documents.upload(merchantUserId, 'AADHAAR', png());

    const { rows } = await t.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM merchant_document WHERE kind = 'AADHAAR'`,
    );
    expect(rows[0].n).toBe(1);
  });
});

describe('the review', () => {
  beforeEach(async () => {
    await merchants.open(merchantUserId, 'Bandra Desk');
    await submitBoth(merchantUserId);
  });

  it('unlocks trading on approval', async () => {
    await documents.review(
      adminId,
      await profileIdFor(merchantUserId),
      'APPROVE',
      'documents legible',
    );

    expect(await capabilities.can(merchantUserId, 'P2P_BUY')).toBe(true);
    expect(await capabilities.can(merchantUserId, 'P2P_SELL')).toBe(true);
    expect((await documents.mine(merchantUserId)).tradingUnlocked).toBe(true);
  });

  it('keeps the lock and records why on a rejection', async () => {
    await documents.review(
      adminId,
      await profileIdFor(merchantUserId),
      'REJECT',
      'passbook is unreadable',
    );

    expect(await capabilities.can(merchantUserId, 'P2P_BUY')).toBe(false);
    const status = await documents.mine(merchantUserId);
    expect(status.status).toBe('REJECTED');
    expect(status.reviewNote).toBe('passbook is unreadable');
  });

  it('refuses a rejection that carries no reason', async () => {
    await expect(
      documents.review(
        adminId,
        await profileIdFor(merchantUserId),
        'REJECT',
        '   ',
      ),
    ).rejects.toThrow(/reason/i);
  });

  it('is harmless when an approved desk is approved again', async () => {
    const profileId = await profileIdFor(merchantUserId);
    await documents.review(adminId, profileId, 'APPROVE', 'ok');
    await documents.review(adminId, profileId, 'APPROVE', 'ok again');

    expect(await capabilities.can(merchantUserId, 'P2P_BUY')).toBe(true);
  });

  it('hands the admin signed URLs, never the bytes', async () => {
    const docs = await documents.documentsFor(
      await profileIdFor(merchantUserId),
    );

    expect(docs.aadhaarUrl).toMatch(/^https:\/\/signed\.test\//);
    expect(docs.bankPassbookUrl).toMatch(/^https:\/\/signed\.test\//);
  });
});

describe('desks that predate the feature', () => {
  it('keeps trading, because the migration denied nothing', async () => {
    // Seeded the way the table looked before 2026-12-29: ACTIVE, with the
    // role grant and no deny row.
    const legacyUserId = await seedUser(t.pool, 'legacy@example.test');
    await t.pool.query(
      `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
       VALUES ($1, 'Legacy Desk', 'ACTIVE', true, true)`,
      [legacyUserId],
    );
    for (const capability of ['P2P_BUY', 'P2P_SELL'] as const) {
      await capabilities.grant(legacyUserId, capability, {
        actorId: legacyUserId,
        reason: 'merchant desk opened',
      });
    }

    expect(await capabilities.can(legacyUserId, 'P2P_BUY')).toBe(true);
    expect(await capabilities.can(legacyUserId, 'P2P_SELL')).toBe(true);
  });
});

/**
 * Only `documentsFor` — the admin review read — signed these URLs, so a
 * desk refused over a blurred passbook could not see which image the admin
 * had been looking at.
 */
describe('a desk reading its own documents', () => {
  it('signs the uploader their own images', async () => {
    await merchants.open(merchantUserId, 'Andheri Desk');
    await submitBoth(merchantUserId);

    const mine = await documents.mine(merchantUserId);

    expect(mine.aadhaarUrl).toMatch(/^https:\/\/signed\.test\//);
    expect(mine.bankPassbookUrl).toMatch(/^https:\/\/signed\.test\//);
  });

  it('signs nothing for a kind that was never uploaded', async () => {
    await merchants.open(merchantUserId, 'Andheri Desk');
    await documents.upload(merchantUserId, 'AADHAAR', png());

    const mine = await documents.mine(merchantUserId);

    expect(mine.aadhaarUrl).toMatch(/^https:\/\/signed\.test\//);
    expect(mine.bankPassbookUrl).toBeNull();
  });

  /** A URL, never the bytes — same rule the admin read follows. */
  it('never hands back the image itself', async () => {
    await merchants.open(merchantUserId, 'Andheri Desk');
    await submitBoth(merchantUserId);

    const mine = await documents.mine(merchantUserId);

    expect(JSON.stringify(mine)).not.toContain('fake-png-bytes');
  });
});
