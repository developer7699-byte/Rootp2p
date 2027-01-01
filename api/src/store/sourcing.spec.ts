import { BadRequestException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { NotificationService } from '../notifications/notification.service';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { BrandRegistryService } from './brand-registry.service';
import { CatalogueService } from './catalogue.service';
import { CodeFingerprint } from './code-fingerprint';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  ProviderOrder,
} from './fulfilment.port';
import { PurchaseService } from './purchase.service';
import { SecretBox } from './secret-box';
import { SourcingService } from './sourcing.service';
import { StorefrontService } from './storefront.service';

/**
 * Tier 3's merchant half: the race, the bond, the delivery and the clocks.
 *
 * Real PostgreSQL throughout (CLAUDE.md money rule 4). Two of these tests
 * run two live transactions against each other, which is the only way to
 * prove the thing rule 19's uniqueness actually rests on.
 */

const SECRET_KEY = `k1:${Buffer.alloc(32, 7).toString('base64')}`;
const FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');
const RATE = '100.00';
const PRICE = '495.00';
const USDT = '4.950000000000000000';

const PACK = {
  packId: 1,
  productId: 11,
  productName: 'Amazon Gift Card',
  keyword: 'amazon',
  label: '₹500',
  faceValueInr: '500.00',
  priceInr: PRICE,
  costInr: '470.00',
  inStock: false,
  requiresUid: false,
  uidLabel: null,
};

class OutOfStockProvider implements FulfilmentProvider {
  catalogue(): Promise<Catalogue> {
    return Promise.resolve({
      products: [
        {
          productId: PACK.productId,
          keyword: PACK.keyword,
          name: PACK.productName,
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [
            {
              packId: PACK.packId,
              label: PACK.label,
              faceValueInr: PACK.faceValueInr,
              priceInr: PACK.priceInr,
              inStock: false,
            },
          ],
        },
      ],
      isStale: false,
      syncedAt: new Date(),
    });
  }
  packForOrder(): Promise<PackForOrder | null> {
    return Promise.resolve(PACK);
  }
  createOrder(): Promise<ProviderOrder> {
    throw new Error('tier 3 never reaches the provider');
  }
  readOrder(): Promise<ProviderOrder> {
    throw new Error('tier 3 never reaches the provider');
  }
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let purchase: PurchaseService;
let sourcing: SourcingService;
let buyerId: string;
let buyerAccount: string;
let deskId: string;
let deskAccount: string;
let rivalId: string;
let rivalAccount: string;
let adminId: string;

const t0 = Date.now();

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
  capabilities = new CapabilityService(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  await t.pool.query(
    'TRUNCATE TABLE store_brand, vault_card, gift_card_sourcing RESTART IDENTITY CASCADE',
  );
  await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );

  const settings = fixedSettings({
    'giftcard.markupBps': 0,
    'giftcard.tier3Enabled': 1,
  });
  const rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  const rates = new RateService(rateProvider, settings);
  const provider = new OutOfStockProvider();
  const catalogue = new CatalogueService(provider, rates, settings);
  const registry = new BrandRegistryService(t.db, provider);
  await registry.syncFromCatalogue();

  purchase = new PurchaseService(
    t.db,
    new StorefrontService(catalogue, { stockFor: () => Promise.resolve([]) }),
    { claim: () => Promise.resolve(null) },
    rates,
    capabilities,
    posting,
    accounts,
    new AuditService(t.db),
    new NotificationService(t.db),
    settings,
  );
  sourcing = new SourcingService(
    t.db,
    posting,
    accounts,
    capabilities,
    new SecretBox(SECRET_KEY),
    new CodeFingerprint(FINGERPRINT_KEY),
    new AuditService(t.db),
    new NotificationService(t.db),
    settings,
  );

  buyerId = await seedUser(t.pool, 'shopper@example.test');
  deskId = await seedUser(t.pool, 'desk@example.test');
  rivalId = await seedUser(t.pool, 'rival@example.test');
  adminId = await seedUser(t.pool, 'admin@example.test');
  buyerAccount = await accounts.ensureAccount(buyerId, 'USDT');
  deskAccount = await accounts.ensureAccount(deskId, 'USDT');
  rivalAccount = await accounts.ensureAccount(rivalId, 'USDT');

  await capabilities.grant(buyerId, 'GIFT_CARD', {
    actorId: null,
    reason: 'customer onboarding',
  });
  for (const id of [deskId, rivalId]) {
    await capabilities.grant(id, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'trusted desk',
    });
  }
  for (const [n, account] of [
    buyerAccount,
    deskAccount,
    rivalAccount,
  ].entries()) {
    await posting.post({
      idempotencyKey: `fund-${n}`,
      memo: 'opening balance',
      lines: [
        {
          accountId: account,
          accountType: 'AVAILABLE',
          direction: 'CREDIT',
          amount: '100',
          assetSymbol: 'USDT',
        },
        {
          accountType: 'EXTERNAL',
          direction: 'DEBIT',
          amount: '100',
          assetSymbol: 'USDT',
        },
      ],
    });
  }
});

afterAll(async () => {
  await t.close();
});

/** A customer who agreed to wait, and the sourcing that produced. */
async function broadcast(key = 'k1'): Promise<string> {
  const order = await purchase.buy({
    userId: buyerId,
    optionId: 'amazon:500.00',
    shownPriceInr: PRICE,
    shownUsdt: USDT,
    sourcing: true,
    idempotencyKey: key,
    now: t0,
  });
  const res = await t.pool.query<{ id: string }>(
    `SELECT id FROM gift_card_sourcing WHERE order_id = $1`,
    [order.id],
  );
  return res.rows[0].id;
}

async function sourcingRow(id: string) {
  const res = await t.pool.query(
    `SELECT * FROM gift_card_sourcing WHERE id = $1`,
    [id],
  );
  return res.rows[0] as {
    status: string;
    merchant_user_id: string | null;
    bond_usdt: string | null;
    payout_usdt: string | null;
    bond_released_at: Date | null;
    cancel_reason: string | null;
  };
}

async function orderStatus(sourcingId: string): Promise<string> {
  const res = await t.pool.query<{ status: string }>(
    `SELECT o.status FROM gift_card_order o
       JOIN gift_card_sourcing s ON s.order_id = o.id WHERE s.id = $1`,
    [sourcingId],
  );
  return res.rows[0].status;
}

describe('the feed', () => {
  it('shows an open sourcing without saying who it is for', async () => {
    await broadcast();

    const [row] = await sourcing.feed(deskId, t0);

    expect(row).toMatchObject({
      brandSlug: 'amazon',
      faceValueInr: '500.00',
      payoutUsdt: USDT,
    });
    // Round -r2 Q6: a desk buys a card and pastes a code. It never needs to
    // know whose card it is.
    expect(JSON.stringify(row)).not.toContain(buyerId);
  });

  it('refuses a desk that is not approved to source', async () => {
    await broadcast();
    const stranger = await seedUser(t.pool, 'nobody@example.test');

    await expect(sourcing.feed(stranger, t0)).rejects.toThrow(/not approved/i);
  });

  it('never offers a desk its own order', async () => {
    await capabilities.grant(buyerId, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'this customer also runs a desk',
    });
    await broadcast();

    await expect(sourcing.feed(buyerId, t0)).resolves.toEqual([]);
  });
});

/**
 * What a desk has taken on.
 *
 * Before this read existed, accept was a one-way door: the row left the
 * feed, the desk's USDT was bonded against it, and no surface showed the
 * job it now owed a code for.
 */
describe('a desk\'s accepted jobs', () => {
  it('lists a job this desk accepted, with its bond and payout', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-mine', t0);

    const [row] = await sourcing.mine(deskId, t0);

    expect(row).toMatchObject({
      brandSlug: 'amazon',
      faceValueInr: '500.00',
      payoutUsdt: USDT,
    });
    expect(row.secondsLeft).toBeGreaterThan(0);
  });

  it('shows nothing before anything is accepted', async () => {
    await broadcast();
    expect(await sourcing.mine(deskId, t0)).toEqual([]);
  });

  it("never shows another desk's job", async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-other', t0);

    const otherDesk = await seedUser(t.pool, 'other-desk@example.test');
    await capabilities.grant(otherDesk, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'second desk',
    });

    expect(await sourcing.mine(otherDesk, t0)).toEqual([]);
  });

  it('drops the job once the code is delivered', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-deliver', t0);
    expect(await sourcing.mine(deskId, t0)).toHaveLength(1);

    await sourcing.deliver(
      id,
      deskId,
      { code: 'AMZN-1234-5678', pin: null, expiresAt: null },
      'deliver-mine',
      t0 + 1000,
    );

    expect(await sourcing.mine(deskId, t0 + 1000)).toEqual([]);
  });

  /** A passed deadline reads as 0, never as a negative countdown. */
  it('never reports a negative countdown', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-late', t0);

    const [row] = await sourcing.mine(deskId, t0 + 86_400_000);
    expect(row.secondsLeft).toBe(0);
  });
});

/**
 * `mine` returns ACCEPTED only, so a delivered job vanished from the desk —
 * the merchant could see what they owed and never what they had done.
 */
describe("a desk's finished jobs", () => {
  it('keeps a delivered job, with its payout and its held bond', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-hist', t0);
    await sourcing.deliver(
      id,
      deskId,
      { code: 'AMZN-9999-0000', pin: null, expiresAt: null },
      'deliver-hist',
      t0 + 1000,
    );

    // Gone from the obligations list, which is the behaviour being kept.
    expect(await sourcing.mine(deskId, t0 + 1000)).toEqual([]);

    const [row] = await sourcing.history(deskId);
    expect(row).toMatchObject({
      status: 'DELIVERED',
      payoutUsdt: USDT,
      cancelReason: null,
    });
    expect(row.deliveredAt).not.toBeNull();
    // The delivery journal does not return the bond; the complaint window
    // has to close first, and the desk is told so rather than left guessing.
    expect(row.bondReleasedAt).toBeNull();
  });

  it('keeps a cancelled job and says why it ended', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-giveup', t0);
    // `cancel` brings the deliver clock forward; the sweep is the one path
    // that refunds and writes CANCELLED.
    await sourcing.cancel(id, deskId, t0 + 1000);
    await sourcing.sweep(t0 + 2000);

    const [row] = await sourcing.history(deskId);
    expect(row.status).toBe('CANCELLED');
    expect(row.cancelReason).toEqual(expect.any(String));
  });

  it('shows nothing before anything has finished', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-open', t0);

    expect(await sourcing.history(deskId)).toEqual([]);
  });

  it("never shows another desk's finished job", async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-mine-hist', t0);
    await sourcing.cancel(id, deskId, t0 + 1000);
    await sourcing.sweep(t0 + 2000);

    const otherDesk = await seedUser(t.pool, 'third-desk@example.test');
    expect(await sourcing.history(otherDesk)).toEqual([]);
  });

  /** Revoking the capability stops new work; it must not erase old work. */
  it('still answers a desk whose sourcing capability was taken away', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'accept-revoked', t0);
    await sourcing.cancel(id, deskId, t0 + 1000);
    await sourcing.sweep(t0 + 2000);

    await capabilities.deny(deskId, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'desk stood down',
    });

    expect(await sourcing.history(deskId)).toHaveLength(1);
  });
});

describe('the race', () => {
  it('gives one sourcing to exactly one of two desks', async () => {
    const id = await broadcast();

    const results = await Promise.allSettled([
      sourcing.accept(id, deskId, 'a', t0),
      sourcing.accept(id, rivalId, 'b', t0),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const row = await sourcingRow(id);
    expect(row.status).toBe('ACCEPTED');
    expect([deskId, rivalId]).toContain(row.merchant_user_id);
  });

  it('bonds the winner and leaves the loser’s money alone', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'a', t0);
    await expect(sourcing.accept(id, rivalId, 'b', t0)).rejects.toThrow(
      /SOURCING_ALREADY_TAKEN/,
    );

    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: '95.050000000000000000',
      BONDED: USDT,
    });
    await expect(balances.balances(rivalAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      BONDED: '0.000000000000000000',
    });
  });

  it('is not a loser when the winner retries its own key', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'a', t0);

    await expect(sourcing.accept(id, deskId, 'a', t0)).resolves.toBeUndefined();
    // And it bonded once, not twice.
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      BONDED: USDT,
    });
  });

  it('refuses a desk that cannot cover the bond', async () => {
    const id = await broadcast();
    const poor = await seedUser(t.pool, 'poor@example.test');
    await accounts.ensureAccount(poor, 'USDT');
    await capabilities.grant(poor, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'trusted desk',
    });

    await expect(sourcing.accept(id, poor, 'c', t0)).rejects.toThrow();
    // Refused before the row was touched, so it is still anybody's.
    expect((await sourcingRow(id)).merchant_user_id).toBeNull();
  });

  it('refuses the customer filling their own order', async () => {
    await capabilities.grant(buyerId, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'this customer also runs a desk',
    });
    const id = await broadcast();

    await expect(sourcing.accept(id, buyerId, 'd', t0)).rejects.toThrow(
      /SELF_DEALING_REFUSED/,
    );
  });

  it('refuses an accept after the clock ran out', async () => {
    const id = await broadcast();

    await expect(
      sourcing.accept(id, deskId, 'a', t0 + 301_000),
    ).rejects.toThrow(/SOURCING_EXPIRED/);
  });
});

describe('the delivery', () => {
  async function accepted(): Promise<string> {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'a', t0);
    return id;
  }

  it('pays the desk from the locked funds and completes the order', async () => {
    const id = await accepted();

    await sourcing.deliver(id, deskId, { code: 'AMZN-1111' }, 'd1', t0);

    expect(await orderStatus(id)).toBe('COMPLETED');
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
    });
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      // Paid the full price: the commission is zero until the client sets it.
      AVAILABLE: '100.000000000000000000',
      // And the bond is still held — the complaint window has not passed.
      BONDED: USDT,
    });
  });

  it('seals the code so only the reveal route can open it', async () => {
    const id = await accepted();

    await sourcing.deliver(
      id,
      deskId,
      { code: 'AMZN-2222', pin: '4821' },
      'd1',
      t0,
    );

    const res = await t.pool.query<{
      secret_ciphertext: string;
      secret_nonce: string;
      secret_tag: string;
      secret_key_id: string;
    }>(
      `SELECT o.* FROM gift_card_order o
         JOIN gift_card_sourcing s ON s.order_id = o.id WHERE s.id = $1`,
      [id],
    );
    const row = res.rows[0];
    expect(JSON.stringify(row)).not.toContain('AMZN-2222');
    expect(
      JSON.parse(
        new SecretBox(SECRET_KEY).open({
          ciphertext: row.secret_ciphertext,
          nonce: row.secret_nonce,
          tag: row.secret_tag,
          keyId: row.secret_key_id,
        }),
      ),
    ).toEqual({ code: 'AMZN-2222', pin: '4821' });
  });

  it('refuses a code already in our system', async () => {
    const first = await accepted();
    await sourcing.deliver(first, deskId, { code: 'AMZN-3333' }, 'd1', t0);

    const second = await broadcast('k2');
    await sourcing.accept(second, rivalId, 'b', t0);

    await expect(
      sourcing.deliver(second, rivalId, { code: 'AMZN-3333' }, 'd2', t0),
    ).rejects.toThrow(/DUPLICATE_CODE/);
    // Refused by the unique index before anything was paid.
    expect(await orderStatus(second)).toBe('SOURCING');
  });

  it('refuses a card expiring inside the vault’s own expiry floor', async () => {
    const id = await accepted();

    await expect(
      sourcing.deliver(
        id,
        deskId,
        { code: 'AMZN-4444', expiresAt: new Date(t0 + 5 * 86_400_000) },
        'd1',
        t0,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a delivery after the clock ran out', async () => {
    const id = await accepted();

    await expect(
      sourcing.deliver(id, deskId, { code: 'AMZN-5555' }, 'd1', t0 + 601_000),
    ).rejects.toThrow(/SOURCING_EXPIRED/);
  });

  it('refuses a delivery from a desk that did not take it', async () => {
    const id = await accepted();

    await expect(
      sourcing.deliver(id, rivalId, { code: 'AMZN-6666' }, 'd1', t0),
    ).rejects.toThrow(/not yours/i);
  });
});

describe('the clocks', () => {
  it('refunds in full when no desk took it in time', async () => {
    const id = await broadcast();

    const result = await sourcing.sweep(t0 + 301_000);

    expect(result.cancelled).toEqual([id]);
    expect(await orderStatus(id)).toBe('CANCELLED');
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      LOCKED: '0.000000000000000000',
    });
  });

  it('refunds and returns the bond when the desk missed its window', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'a', t0);

    await sourcing.sweep(t0 + 601_000);

    expect(await orderStatus(id)).toBe('CANCELLED');
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
    // PRD §6.9: a clock returns funds and takes nothing from anyone.
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      BONDED: '0.000000000000000000',
    });
  });

  it('posts one refund when the sweep runs twice', async () => {
    await broadcast();

    await sourcing.sweep(t0 + 301_000);
    const second = await sourcing.sweep(t0 + 302_000);

    // Nothing left for it to find, and nothing posted a second time.
    expect(second.cancelled).toEqual([]);
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
  });

  it('releases the bond once the complaint window passes in silence', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'a', t0);
    await sourcing.deliver(id, deskId, { code: 'AMZN-7777' }, 'd1', t0);

    const result = await sourcing.sweep(t0 + 25 * 3_600_000);

    expect(result.released).toEqual([id]);
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: '104.950000000000000000',
      BONDED: '0.000000000000000000',
    });
  });

  it('refunds a desk that gave the order up, through the same path', async () => {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'a', t0);

    await sourcing.cancel(id, deskId, t0 + 60_000);
    await sourcing.sweep(t0 + 61_000);

    expect(await orderStatus(id)).toBe('CANCELLED');
    expect((await sourcingRow(id)).cancel_reason).toMatch(/gave the order up/);
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
  });

  it('cancels and refunds a broadcast order whose only desk lost the capability', async () => {
    // Strip the rival first so the desk really is the only one approved
    // when the order broadcasts — then take the capability away from under
    // it. The sweep must still clear the order on time, not hang waiting on
    // a desk that can no longer act.
    await capabilities.deny(rivalId, 'GIFT_CARD_SOURCE', {
      actorId: adminId,
      reason: 'test',
    });
    const id = await broadcast();

    await capabilities.deny(deskId, 'GIFT_CARD_SOURCE', {
      actorId: adminId,
      reason: 'test',
    });

    await sourcing.sweep(t0 + 900_001);

    expect(await orderStatus(id)).toBe('CANCELLED');
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
  });
});

describe('a dead code', () => {
  async function delivered(): Promise<string> {
    const id = await broadcast();
    await sourcing.accept(id, deskId, 'a', t0);
    await sourcing.deliver(id, deskId, { code: 'AMZN-8888' }, 'd1', t0);
    return id;
  }

  it('freezes the desk’s bond for an admin when the customer complains', async () => {
    const id = await delivered();

    await sourcing.complain(await orderIdOf(id), buyerId, t0 + 3_600_000);

    expect(await orderStatus(id)).toBe('MANUAL_REVIEW');
    // The sweep only releases a DELIVERED row, so the bond stays put.
    await sourcing.sweep(t0 + 25 * 3_600_000);
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      BONDED: USDT,
    });
  });

  it('refuses a complaint after the window closed', async () => {
    const id = await delivered();

    await expect(
      sourcing.complain(await orderIdOf(id), buyerId, t0 + 25 * 3_600_000),
    ).rejects.toThrow(/COMPLAINT_WINDOW_CLOSED/);
  });

  it('pays a sustained complaint out of the desk’s bond', async () => {
    const id = await delivered();
    const orderId = await orderIdOf(id);
    await sourcing.complain(orderId, buyerId, t0 + 3_600_000);

    await sourcing.resolveComplaint(
      orderId,
      adminId,
      'REFUND',
      'customer showed a zero balance on the voucher',
      t0 + 4_000_000,
    );

    // The desk supplied the bad card, so the desk pays for it.
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      BONDED: '0.000000000000000000',
    });
    expect(await orderStatus(id)).toBe('CANCELLED');
  });

  it('releases the bond when an admin dismisses the complaint', async () => {
    const id = await delivered();
    const orderId = await orderIdOf(id);
    await sourcing.complain(orderId, buyerId, t0 + 3_600_000);

    await sourcing.resolveComplaint(
      orderId,
      adminId,
      'DISMISS',
      'voucher redeemed fine on a second attempt',
      t0 + 4_000_000,
    );

    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: '104.950000000000000000',
      BONDED: '0.000000000000000000',
    });
    expect(await orderStatus(id)).toBe('COMPLETED');
  });

  it('refuses to decide a sourcing nobody has delivered yet', async () => {
    // The route this method now sits behind takes an order id and nothing
    // else, so a BROADCAST or ACCEPTED sourcing reaches it on any typo. Both
    // carry a null `merchant_account_id` until a desk takes them, and the
    // bond release would post against that null rather than refuse — a money
    // path failing halfway rather than at the door.
    const id = await broadcast();
    const orderId = await orderIdOf(id);

    await expect(
      sourcing.resolveComplaint(orderId, adminId, 'REFUND', 'mistyped', t0),
    ).rejects.toThrow(/bond/i);

    await sourcing.accept(id, deskId, 'a', t0);
    await expect(
      sourcing.resolveComplaint(orderId, adminId, 'REFUND', 'mistyped', t0),
    ).rejects.toThrow(/bond/i);
    // The desk's bond is exactly where it was.
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      BONDED: USDT,
    });
  });

  it('refuses to decide an order nobody has complained about', async () => {
    // A delivered order inside its complaint window has a held bond too.
    // Deciding one here would release it early — out from under a customer
    // who may still be about to complain, which is what the window is for.
    const id = await delivered();
    const orderId = await orderIdOf(id);

    await expect(
      sourcing.resolveComplaint(
        orderId,
        adminId,
        'DISMISS',
        'tidying the queue',
        t0 + 3_600_000,
      ),
    ).rejects.toThrow(/complained/i);

    expect(await orderStatus(id)).toBe('COMPLETED');
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      BONDED: USDT,
    });
  });

  it('refuses a second decision on the same complaint', async () => {
    const id = await delivered();
    const orderId = await orderIdOf(id);
    await sourcing.complain(orderId, buyerId, t0 + 3_600_000);
    await sourcing.resolveComplaint(
      orderId,
      adminId,
      'DISMISS',
      'voucher redeemed fine on a second attempt',
      t0 + 4_000_000,
    );

    // `bondReleasedAt` is set, so there is nothing left to decide — and a
    // second pass must not try to release a bond that is already gone.
    await expect(
      sourcing.resolveComplaint(
        orderId,
        adminId,
        'REFUND',
        'changed my mind',
        t0 + 4_100_000,
      ),
    ).rejects.toThrow(/bond/i);

    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: '104.950000000000000000',
      BONDED: '0.000000000000000000',
    });
  });

  it('refuses a complaint from somebody else’s account', async () => {
    const id = await delivered();

    await expect(
      sourcing.complain(await orderIdOf(id), rivalId, t0 + 3_600_000),
    ).rejects.toThrow(/not yours/i);
  });
});

async function orderIdOf(sourcingId: string): Promise<string> {
  const res = await t.pool.query<{ order_id: string }>(
    `SELECT order_id FROM gift_card_sourcing WHERE id = $1`,
    [sourcingId],
  );
  return res.rows[0].order_id;
}
