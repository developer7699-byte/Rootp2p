import { ConflictException } from '@nestjs/common';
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
import { CatalogueService } from './catalogue.service';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  ProviderOrder,
} from './fulfilment.port';
import { PurchaseService } from './purchase.service';
import { StorefrontService } from './storefront.service';

/**
 * Tier 3's seam: what happens when neither our own vault nor the provider
 * can serve a card. Real PostgreSQL — the question is what gets written, and
 * in several of these the answer is "nothing", which only a real database
 * can be trusted to confirm.
 */

const RATE = '100.00';

const PACK = {
  packId: 1,
  productId: 11,
  productName: 'Amazon Gift Card',
  keyword: 'amazon',
  label: '₹500',
  faceValueInr: '500.00',
  priceInr: '495.00',
  costInr: '470.00',
  inStock: false,
  requiresUid: false,
  uidLabel: null,
};

const UID_PACK = {
  packId: 5,
  productId: 3,
  productName: 'Free Fire Diamonds',
  keyword: 'free-fire',
  label: '₹100',
  faceValueInr: '100.00',
  priceInr: '99.00',
  costInr: '96.00',
  inStock: false,
  requiresUid: true,
  uidLabel: 'Free Fire Player UID',
};

class OutOfStockProvider implements FulfilmentProvider {
  catalogue(): Promise<Catalogue> {
    return Promise.resolve({
      products: [PACK, UID_PACK].map((p) => ({
        productId: p.productId,
        keyword: p.keyword,
        name: p.productName,
        category: 'Shopping',
        requiresUid: p.requiresUid,
        uidLabel: p.uidLabel,
        packs: [
          {
            packId: p.packId,
            label: p.label,
            faceValueInr: p.faceValueInr,
            priceInr: p.priceInr,
            inStock: false,
          },
        ],
      })),
      isStale: false,
      syncedAt: new Date(),
    });
  }
  packForOrder(packId: number): Promise<PackForOrder | null> {
    if (packId === UID_PACK.packId) return Promise.resolve(UID_PACK);
    return Promise.resolve(packId === PACK.packId ? PACK : null);
  }
  createOrder(): Promise<ProviderOrder> {
    throw new Error('nothing here reaches the provider');
  }
  readOrder(): Promise<ProviderOrder> {
    throw new Error('nothing here reaches the provider');
  }
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let purchase: PurchaseService;
let userId: string;
let accountId: string;
let deskId: string;

const PRICE = '495.00';
const USDT = '4.950000000000000000';

function build(overrides: Record<string, string | number> = {}) {
  const settings = fixedSettings({
    'giftcard.markupBps': 0,
    'giftcard.tier3Enabled': 1,
    ...overrides,
  });
  const rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  const rates = new RateService(rateProvider, settings);
  const catalogue = new CatalogueService(
    new OutOfStockProvider(),
    rates,
    settings,
  );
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
}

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
    'TRUNCATE TABLE store_brand, vault_card RESTART IDENTITY CASCADE',
  );
  await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );
  build();

  userId = await seedUser(t.pool, 'shopper@example.test');
  deskId = await seedUser(t.pool, 'desk@example.test');
  accountId = await accounts.ensureAccount(userId, 'USDT');
  await capabilities.grant(userId, 'GIFT_CARD', {
    actorId: null,
    reason: 'customer onboarding',
  });
  await capabilities.grant(deskId, 'GIFT_CARD_SOURCE', {
    actorId: null,
    reason: 'trusted desk',
  });
  await posting.post({
    idempotencyKey: 'opening',
    memo: 'opening balance',
    lines: [
      {
        accountId,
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
});

afterAll(async () => {
  await t.close();
});

/** The error a call rejected with, or a failure saying it did not reject. */
async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected the purchase to be refused, and it was not');
}

function buy(over: Record<string, unknown> = {}) {
  return purchase.buy({
    userId,
    optionId: 'amazon:500.00',
    shownPriceInr: PRICE,
    shownUsdt: USDT,
    idempotencyKey: 'k1',
    ...over,
  });
}

async function counts() {
  const orders = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM gift_card_order`,
  );
  const journals = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM ledger_transaction WHERE memo LIKE 'gift card%'`,
  );
  return {
    orders: Number(orders.rows[0].n),
    journals: Number(journals.rows[0].n),
  };
}

describe('the offer', () => {
  it('offers to source an out-of-stock card, charging nothing', async () => {
    const err = await rejection(buy());

    expect(err).toBeInstanceOf(ConflictException);
    const body = (err as ConflictException).getResponse() as {
      message: string;
    };
    expect(body).toMatchObject({
      code: 'SOURCING_AVAILABLE',
      optionId: 'amazon:500.00',
      priceInr: PRICE,
      usdtAmount: USDT,
      // Both clocks, because that is the wait being agreed to.
      etaSeconds: 900,
    });
    // The sentence a customer actually reads has no protection of its own —
    // guard it here so a future change to the template or the rounding
    // can't drift from the two clocks above in silence.
    expect(body.message).toMatch(/about 15 minutes/);
    // An offer is a refusal: nothing written, nothing charged.
    expect(await counts()).toEqual({ orders: 0, journals: 0 });
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
  });

  it('refuses as out of stock when the feature is switched off', async () => {
    build({ 'giftcard.tier3Enabled': 0 });

    await expect(buy()).rejects.toThrow(/out of stock/i);
    expect(await counts()).toEqual({ orders: 0, journals: 0 });
  });

  it('refuses as out of stock when the only approved desk is denied', async () => {
    // Promising to find a card that nobody is allowed to go and buy is
    // worse than the wall it replaced: the money would lock and come back
    // fifteen minutes later.
    //
    // `deny` rather than `revoke`, deliberately: deny is the only
    // un-approval an operator can actually press. The admin users screen
    // offers grant and deny and nothing else, and `revoke` appears nowhere
    // in its adapter — so a test that revoked would prove the refusal for a
    // mechanism nobody in staging has.
    await capabilities.deny(deskId, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'desk suspended',
    });

    const err = await rejection(buy());

    // Asserted on the code, never on the message. "out of stock" matches the
    // *offer* just as happily as the refusal — `sourcingOffer`'s own sentence
    // opens "… is out of stock, but we can try to source it for you" — so a
    // regex on the text passed this test for the entire time the deny was
    // being ignored.
    expect(err).toBeInstanceOf(ConflictException);
    const body = (err as ConflictException).getResponse() as {
      code?: string;
      message: string;
    };
    expect(body.code).not.toBe('SOURCING_AVAILABLE');
    expect(body.message).toMatch(/out of stock/i);
    // A refusal charges nothing and writes nothing, same as the offer.
    expect(await counts()).toEqual({ orders: 0, journals: 0 });
  });

  it('leaves the ALLOW row in place when a desk is denied', async () => {
    // Why the test above has to be the shape it is. `deny` does not delete
    // the grant — the unique key is (user, capability, effect) precisely so
    // a grant cannot overwrite a hold — so "is anybody approved?" has to
    // subtract denies rather than count ALLOW rows. It did not, and this is
    // the row that made the difference invisible.
    await capabilities.deny(deskId, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'desk suspended',
    });

    const rows = await t.pool.query<{ effect: string }>(
      `SELECT effect FROM user_capability
        WHERE user_id = $1 AND capability = 'GIFT_CARD_SOURCE'
        ORDER BY effect`,
      [deskId],
    );
    expect(rows.rows.map((r) => r.effect)).toEqual(['ALLOW', 'DENY']);
    expect(await capabilities.anyoneHolds('GIFT_CARD_SOURCE')).toBe(false);
  });

  it('never offers to source a game top-up', async () => {
    // Rule 13: a top-up is an action on a live game account, not a string a
    // desk can go and buy.
    const err = await rejection(
      purchase.buy({
        userId,
        optionId: 'free-fire:100.00',
        shownPriceInr: '99.00',
        shownUsdt: '0.990000000000000000',
        gamingUid: '1700000001',
        idempotencyKey: 'topup',
      }),
    );

    expect(
      JSON.stringify((err as ConflictException).getResponse()),
    ).not.toMatch(/SOURCING_AVAILABLE/);
  });
});

describe('the customer agrees to wait', () => {
  it('locks the money and broadcasts to desks', async () => {
    const order = await buy({ sourcing: true });

    expect(order.status).toBe('SOURCING');
    expect(order.source).toBe('MERCHANT');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '95.050000000000000000',
      LOCKED: USDT,
    });

    const sourcing = await t.pool.query<{
      status: string;
      merchant_user_id: string | null;
      accept_deadline_at: Date;
    }>(`SELECT * FROM gift_card_sourcing`);
    expect(sourcing.rows).toHaveLength(1);
    expect(sourcing.rows[0].status).toBe('BROADCAST');
    // Nobody has it yet, and that null is what the race locks on.
    expect(sourcing.rows[0].merchant_user_id).toBeNull();
  });

  it('writes the sourcing row in the same transaction as the lock', async () => {
    await buy({ sourcing: true });

    // One journal, one order, one sourcing — a broadcast with no lock behind
    // it would be an order desks could accept against nothing.
    expect(await counts()).toEqual({ orders: 1, journals: 1 });
  });

  it('still refuses when the feature is off, even if the customer asks', async () => {
    build({ 'giftcard.tier3Enabled': 0 });

    await expect(buy({ sourcing: true })).rejects.toThrow(/out of stock/i);
    expect(await counts()).toEqual({ orders: 0, journals: 0 });
  });

  it('replays one order for a repeated Idempotency-Key', async () => {
    const first = await buy({ sourcing: true });
    const second = await buy({ sourcing: true });

    expect(second.id).toBe(first.id);
    expect(await counts()).toEqual({ orders: 1, journals: 1 });
  });
});
