import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { AuditService } from '../audit/audit.service';
import { EmailOtpService } from '../auth/v1/email-otp.service';
import { GoogleOauthService } from '../auth/v1/google-oauth.service';
import { SessionService } from '../auth/v1/session.service';
import { CapabilityService } from '../capability/capability.service';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { V1Service } from '../v1/v1.service';
import { CatalogueService } from './catalogue.service';
import { StorefrontService } from './storefront.service';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  ProviderOrder,
} from './fulfilment.port';
import { NotificationService } from '../notifications/notification.service';
import { PurchaseService } from './purchase.service';

/**
 * One pack, with the figures Task 8's settlement split is pinned to:
 * 858.06 / 104.30 truncates to 8.226845637583892617 USDT, and
 * 849.56 / 104.30 truncates to 8.145349952061361457 — the EXTERNAL leg.
 * The REVENUE leg is the subtraction of those two, never a third division.
 */
const PACK = {
  packId: 1,
  label: '₹900',
  faceValueInr: '900.00',
  priceInr: '858.06',
  inStock: true,
  productId: 1,
  productName: 'Flipkart Gift Card',
  keyword: 'flipkart',
  costInr: '849.56',
  requiresUid: false,
  uidLabel: null,
};

/**
 * A game top-up pack. `browse()` never shows one, but pack ids are small
 * sequential integers, so the purchase path is reachable with one by anybody
 * who can guess — which is the point of the gate the tests below pin.
 */
const UID_PACK = {
  packId: 5,
  label: '₹100',
  faceValueInr: '100.00',
  priceInr: '99.00',
  inStock: true,
  productId: 3,
  productName: 'Free Fire Diamonds',
  keyword: 'free-fire',
  costInr: '96.00',
  requiresUid: true,
  uidLabel: 'Free Fire Player UID',
};

/** An invented player ID. The client's real one never enters this repository. */
const TOPUP_UID = '1700000001';

const RATE = '104.30';
const USDT_AMOUNT = '8.226845637583892617';
const PROVIDER_COST = '849.56';

class StubProvider implements FulfilmentProvider {
  reachable = true;

  catalogue(): Promise<Catalogue> {
    if (!this.reachable) {
      return Promise.reject(new Error('the provider deployment is gone'));
    }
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
              inStock: PACK.inStock,
            },
          ],
        },
        {
          // Addressing by option id means a product must exist in the
          // catalogue to be addressable at all — a bare pack id used to
          // reach the provider without one. The top-up gate still lives in
          // `buy`, so this product being listed here is not the same thing
          // as it being on sale.
          productId: UID_PACK.productId,
          keyword: UID_PACK.keyword,
          name: UID_PACK.productName,
          category: 'Gaming',
          requiresUid: true,
          uidLabel: UID_PACK.uidLabel,
          packs: [
            {
              packId: UID_PACK.packId,
              label: UID_PACK.label,
              faceValueInr: UID_PACK.faceValueInr,
              priceInr: UID_PACK.priceInr,
              inStock: UID_PACK.inStock,
            },
          ],
        },
      ],
      isStale: false,
      syncedAt: new Date(),
    });
  }

  packForOrder(packId: number): Promise<PackForOrder | null> {
    if (packId === UID_PACK.packId) return Promise.resolve(UID_PACK);
    return Promise.resolve(packId === PACK.packId ? PACK : null);
  }

  createOrder(): Promise<ProviderOrder> {
    return Promise.reject(new Error('task 7 never places the provider order'));
  }

  readOrder(): Promise<ProviderOrder> {
    return Promise.reject(new Error('task 7 never reads the provider order'));
  }
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let provider: StubProvider;
let catalogue: CatalogueService;
let rateProvider: MockRateProvider;
let rates: RateService;
let purchase: PurchaseService;
let storefront: StorefrontService;
let userId: string;
let accountId: string;
let strangerId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
  capabilities = new CapabilityService(t.db);
}, 30000);

function build(overrides: Record<string, string | number> = {}) {
  const settings = fixedSettings(overrides);
  provider = new StubProvider();
  rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  rates = new RateService(rateProvider, settings);
  catalogue = new CatalogueService(provider, rates, settings);
  // Slice 1 and 2's behaviour is the *provider* path, so the vault is empty
  // here and stays empty: `stockFor` answers nothing, which makes every
  // option's `vaultBrandId` null, which is what tells the router there is
  // nothing of ours to claim. `claim` therefore is never reached, and says
  // so rather than returning a quiet null. `vault-sale.spec.ts` is where a
  // stocked vault is exercised, against real PostgreSQL.
  storefront = new StorefrontService(catalogue, {
    stockFor: () => Promise.resolve([]),
  });
  purchase = new PurchaseService(
    t.db,
    storefront,
    {
      claim: () => {
        throw new Error('the provider path must never reach the vault claim');
      },
    },
    rates,
    capabilities,
    posting,
    accounts,
    new AuditService(t.db),
    new NotificationService(t.db),
    settings,
  );
}

beforeEach(async () => {
  await t.reset();
  await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );

  build();

  userId = await seedUser(t.pool, 'shopper@example.test');
  strangerId = await seedUser(t.pool, 'stranger@example.test');
  accountId = await accounts.ensureAccount(userId, 'USDT');
  await capabilities.grant(userId, 'GIFT_CARD', {
    actorId: null,
    reason: 'customer onboarding',
  });
  await fund('100');
});

afterAll(async () => {
  await t.close();
});

async function fund(amount: string) {
  await posting.post({
    idempotencyKey: `fund-${amount}`,
    memo: 'opening balance',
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

function base(over: Partial<Parameters<PurchaseService['buy']>[0]> = {}) {
  return {
    userId,
    optionId: `${PACK.keyword}:${PACK.faceValueInr}`,
    shownPriceInr: PACK.priceInr,
    shownUsdt: USDT_AMOUNT,
    idempotencyKey: 'k1',
    ...over,
  };
}

/** The stored row, cost column included — the engine's view, never a response's. */
async function rowFor(id: string) {
  const [row] = await t.db
    .select()
    .from(schema.giftCardOrder)
    .where(eq(schema.giftCardOrder.id, id));
  return row;
}

async function countOrders(): Promise<number> {
  const res = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM gift_card_order`,
  );
  return Number(res.rows[0].n);
}

describe('the purchase moves money (PRD §5)', () => {
  it('debits AVAILABLE into LOCKED and nothing else', async () => {
    const o = await purchase.buy(base());

    expect(o.status).toBe('PENDING');
    expect(o.usdtAmount).toBe(USDT_AMOUNT);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '91.773154362416107383',
      LOCKED: USDT_AMOUNT,
      BONDED: '0.000000000000000000',
      PENDING: '0.000000000000000000',
    });
  });

  it('freezes the rate on the order row', async () => {
    const o = await purchase.buy(base());

    // The rate the debit was computed at, not whatever the feed says when
    // settlement runs. Task 8 refunds this exact figure on FAILED.
    expect(o.rateInr).toBe('104.30');

    rateProvider.next('109.00');
    const again = await purchase.buy(
      base({
        idempotencyKey: 'k2',
        shownUsdt: '7.872110091743119266', // 858.06 / 109.00
      }),
    );
    expect(again.rateInr).toBe('109.00');
    expect(again.usdtAmount).toBe('7.872110091743119266');

    const reread = await t.pool.query<{ rate_inr: string }>(
      `SELECT rate_inr FROM gift_card_order WHERE id = $1`,
      [o.id],
    );
    expect(reread.rows[0].rate_inr).toBe('104.30');
  });

  it('stores what the card cost us, because the settlement split needs it', async () => {
    const o = await purchase.buy(base());

    const row = await rowFor(o.id);
    expect(row.providerCostInr).toBe(PROVIDER_COST);
    expect(row.priceInr).toBe('858.06');
    expect(row.faceValueInr).toBe('900.00');
  });

  it('records the pack identity the settlement memo and the screen both need', async () => {
    const o = await purchase.buy(base());

    expect(o.productId).toBe(PACK.productId);
    expect(o.productName).toBe(PACK.productName);
    expect(o.packId).toBe(PACK.packId);
    expect(o.packLabel).toBe(PACK.label);
    expect(o.source).toBe('PROVIDER');

    const row = await rowFor(o.id);
    expect(row.providerOrderId).toBeNull();
    expect(row.secretCiphertext).toBeNull();
    expect(row.secretKeyId).toBeNull();
  });

  it('freezes the product keyword onto the order', async () => {
    const o = await purchase.buy(base());

    // The engine addresses a product by keyword, never by our pack id, and
    // the catalogue it came from is re-synced every half hour. Frozen onto
    // the row for the same reason every other figure on it is: the order is
    // submitted later, against whatever the catalogue says by then.
    const row = await rowFor(o.id);
    const reported = (await provider.catalogue()).products[0].keyword;
    expect(row.productKeyword).toBe(reported);
  });

  it('locks nothing when the order row cannot be written', async () => {
    // The journal is posted before the row is inserted, so the dangerous
    // case is a posting that commits against an order that never existed:
    // money locked with nothing to settle it and nothing to release it.
    // A trigger makes the insert fail for real, in the database, after the
    // journal has already been written inside the same transaction.
    await t.pool.query(`
      CREATE OR REPLACE FUNCTION fail_gift_card_insert() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'injected insert failure'; END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_gift_card_insert_trigger
        BEFORE INSERT ON gift_card_order
        FOR EACH ROW EXECUTE FUNCTION fail_gift_card_insert();
    `);

    try {
      await expect(purchase.buy(base())).rejects.toThrow();
    } finally {
      await t.pool.query(
        `DROP TRIGGER fail_gift_card_insert_trigger ON gift_card_order;
         DROP FUNCTION fail_gift_card_insert();`,
      );
    }

    await expect(countOrders()).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      LOCKED: '0.000000000000000000',
    });
    const journals = await t.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ledger_transaction WHERE idempotency = 'giftcard:k1'`,
    );
    expect(Number(journals.rows[0].n)).toBe(0);
  });

  it('refuses a purchase the balance cannot cover, writing no order', async () => {
    await capabilities.grant(strangerId, 'GIFT_CARD', {
      actorId: null,
      reason: 'customer onboarding',
    });

    // The refusal names both figures rather than saying "insufficient".
    await expect(
      purchase.buy(base({ userId: strangerId, idempotencyKey: 'broke' })),
    ).rejects.toThrow(/balance is .* USDT, but this needs .* USDT/i);
    await expect(countOrders()).resolves.toBe(0);
  });
});

describe('the price echo', () => {
  it('refuses when the rupee price the customer saw has changed', async () => {
    await expect(
      purchase.buy(base({ shownPriceInr: '820.00' })),
    ).rejects.toThrow(/price/i);
    await expect(countOrders()).resolves.toBe(0);
  });

  /**
   * The one price function, exercised end to end. Before this, the markup
   * was applied at `buy` and nowhere at `browse`, so any non-zero value
   * refused 100% of purchases: the screen showed the raw price, the echo
   * demanded the marked-up one, and the client re-rendered the same raw
   * price forever. The default of 0 hid it from every other test.
   */
  it('browses and buys at the same price when a markup is set', async () => {
    build({ 'giftcard.markupBps': 100 });

    const listed = await catalogue.browse();
    const pack = listed.products[0].packs[0];
    expect(pack.priceInr).toBe('866.65'); // 858.06 x 1.01, rounded up

    const o = await purchase.buy(
      base({
        shownPriceInr: pack.priceInr,
        shownUsdt: '8.309204218600191754', // 866.65 / 104.30
        idempotencyKey: 'markup',
      }),
    );

    expect(o.priceInr).toBe('866.65');
    expect(o.usdtAmount).toBe('8.309204218600191754');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '8.309204218600191754',
    });
  });

  it('refuses the un-marked-up price once a markup is set', async () => {
    build({ 'giftcard.markupBps': 100 });

    // The raw provider price is no longer a price anyone was shown.
    await expect(
      purchase.buy(base({ shownPriceInr: '858.06' })),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('refuses when the USDT figure drifted past the tolerance', async () => {
    // 8.30 against 8.2268… is ~89 bps of drift; the tolerance is 50.
    await expect(
      purchase.buy(base({ shownUsdt: '8.300000000000000000' })),
    ).rejects.toThrow(/USDT/i);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('accepts a USDT figure inside the tolerance', async () => {
    // ~10 bps: the rate ticked between the screen rendering and the tap.
    const o = await purchase.buy(base({ shownUsdt: '8.235000000000000000' }));

    // Debited at the figure computed now, never at the stale one shown.
    expect(o.usdtAmount).toBe(USDT_AMOUNT);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  /**
   * The comparison is `.gt(allowed)`, so a drift of exactly the tolerance is
   * accepted. That is the defensible reading, but the ~10 and ~89 bps cases
   * above would not notice it silently becoming `.gte`. These two pin it to
   * the last of the eighteen decimal places: 50 bps of 8.226845637583892617
   * is 0.041134228187919463085, so one unit below the cut is in and one unit
   * above is out.
   */
  it('accepts a drift of exactly the tolerance, to the last decimal place', async () => {
    const o = await purchase.buy(base({ shownUsdt: '8.267979865771812080' }));
    expect(o.usdtAmount).toBe(USDT_AMOUNT);
  });

  it('refuses one unit in the last place beyond the tolerance', async () => {
    await expect(
      purchase.buy(base({ shownUsdt: '8.267979865771812081' })),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('applies the same band below the computed figure', async () => {
    const o = await purchase.buy(base({ shownUsdt: '8.185711409395973154' }));
    expect(o.usdtAmount).toBe(USDT_AMOUNT);
  });

  /**
   * Money arrives from a browser as a string and may be anything. These used
   * to escape `inr()`/`usdt()` as a bare RangeError, which Nest reports as
   * 500 — a client typo rendered as a platform fault.
   */
  it('answers a malformed rupee price with a 400, not a 500', async () => {
    for (const bad of ['858.061', 'abc', '', '1e400']) {
      await expect(
        purchase.buy(base({ shownPriceInr: bad })),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(countOrders()).resolves.toBe(0);
  });

  it('answers a malformed USDT figure with a 400, not a 500', async () => {
    for (const bad of ['8.2268456375838926171', 'abc', '', 'NaN']) {
      await expect(
        purchase.buy(base({ shownUsdt: bad })),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(countOrders()).resolves.toBe(0);
  });
});

describe('the gates', () => {
  it('refuses without the GIFT_CARD capability', async () => {
    await expect(
      purchase.buy(base({ userId: strangerId, idempotencyKey: 'nocap' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('refuses an empty Idempotency-Key', async () => {
    await expect(
      purchase.buy(base({ idempotencyKey: '  ' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('refuses when the provider is UNREACHABLE', async () => {
    provider.reachable = false;

    await expect(purchase.buy(base())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(countOrders()).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
    });
  });

  it('refuses a pack the provider does not sell', async () => {
    await expect(
      purchase.buy(base({ optionId: 'nobody:4242.00' })),
    ).rejects.toThrow();
    await expect(countOrders()).resolves.toBe(0);
  });

  it('refuses a top-up while the setting is off, locking nothing', async () => {
    // `browse()` hides these products while `giftcard.topupsEnabled` is 0,
    // but pack ids are small sequential integers, so the purchase path has to
    // refuse one itself. The refusal has to land before the journal.
    await expect(
      purchase.buy(
        base({
          optionId: `${UID_PACK.keyword}:${UID_PACK.faceValueInr}`,
          shownPriceInr: UID_PACK.priceInr,
          shownUsdt: '0.949185043144774688',
          idempotencyKey: 'uid-pack',
          gamingUid: TOPUP_UID,
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(countOrders()).resolves.toBe(0);
    const journals = await t.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ledger_transaction
        WHERE idempotency = 'giftcard:uid-pack'`,
    );
    expect(journals.rows[0].n).toBe('0');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
      AVAILABLE: '100.000000000000000000',
    });
  });

  describe('a top-up, with the setting on', () => {
    /** Every test in here sells `UID_PACK`, which the gate now permits. */
    beforeEach(() => build({ 'giftcard.topupsEnabled': 1 }));

    function topup(over: Partial<Parameters<PurchaseService['buy']>[0]> = {}) {
      return base({
        optionId: `${UID_PACK.keyword}:${UID_PACK.faceValueInr}`,
        shownPriceInr: UID_PACK.priceInr,
        shownUsdt: '0.949185043144774688',
        idempotencyKey: 'topup-1',
        gamingUid: TOPUP_UID,
        ...over,
      });
    }

    it('refuses a top-up with no player ID, naming the game’s own label', async () => {
      await expect(
        purchase.buy(topup({ gamingUid: undefined })),
      ).rejects.toThrow(UID_PACK.uidLabel);

      await expect(countOrders()).resolves.toBe(0);
      await expect(balances.balances(accountId)).resolves.toMatchObject({
        LOCKED: '0.000000000000000000',
      });
    });

    it('refuses a whitespace-only player ID the same way', async () => {
      // Trimmed to nothing is nothing. Frozen as blank it would reach the
      // engine, which answers 422, after the customer's USDT was locked.
      await expect(purchase.buy(topup({ gamingUid: '   ' }))).rejects.toThrow(
        UID_PACK.uidLabel,
      );

      await expect(countOrders()).resolves.toBe(0);
    });

    it('refuses a player ID sent for a pack that needs none', async () => {
      // A voucher takes no ID. Dropping it silently would hide a client bug
      // and leave the customer believing an account was credited.
      await expect(
        purchase.buy(base({ gamingUid: TOPUP_UID, idempotencyKey: 'vch-uid' })),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(countOrders()).resolves.toBe(0);
    });

    it('freezes the trimmed player ID onto the order', async () => {
      const order = await purchase.buy(topup({ gamingUid: ` ${TOPUP_UID} ` }));

      await expect(rowFor(order.id)).resolves.toMatchObject({
        gamingUid: TOPUP_UID,
        productKeyword: UID_PACK.keyword,
      });
    });

    it('replays the original order when the same key arrives with a different ID', async () => {
      const first = await purchase.buy(topup());

      const replay = await purchase.buy(topup({ gamingUid: '1700000999' }));

      expect(replay.id).toBe(first.id);
      // The ID the customer confirmed is the one the engine was told. A
      // replay that re-froze it would send diamonds to a different account.
      await expect(rowFor(first.id)).resolves.toMatchObject({
        gamingUid: TOPUP_UID,
      });
      await expect(countOrders()).resolves.toBe(1);
    });
  });

  it('answers 503, not 500, when the live provider fails during GRACE', async () => {
    // GRACE means the provider is failing by definition, so the live
    // per-pack read is expected to throw. A plain Error is not an
    // HttpException and would surface as "Internal server error" — our fault
    // rather than the provider's.
    const t0 = Date.now();
    await catalogue.browse(t0); // one good fetch for grace to measure from
    provider.reachable = false; // catalogue() now rejects -> GRACE
    provider.packForOrder = jest
      .fn()
      .mockRejectedValue(new Error('404 Application not found'));

    await expect(
      purchase.buy(base({ now: t0 + 61_000 })),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    // eslint-disable-next-line @typescript-eslint/unbound-method -- a jest.fn(), no `this` to lose
    expect(provider.packForOrder).toHaveBeenCalledWith(PACK.packId);
    await expect(countOrders()).resolves.toBe(0);
  });

  it('fails closed when pricing is unavailable, writing no order and moving no money', async () => {
    rates.quote = jest
      .fn()
      .mockRejectedValue(new ServiceUnavailableException('no feed'));

    await expect(purchase.buy(base())).rejects.toThrow();
    await expect(countOrders()).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
      AVAILABLE: '100.000000000000000000',
    });
  });
});

describe('idempotency', () => {
  it('returns the first order when the same Idempotency-Key arrives twice', async () => {
    const a = await purchase.buy(base({ idempotencyKey: 'same' }));
    const b = await purchase.buy(base({ idempotencyKey: 'same' }));

    expect(b.id).toBe(a.id);
    await expect(countOrders()).resolves.toBe(1);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('replays before the capability check, so a retry is not refused for a reason the first attempt consumed', async () => {
    const a = await purchase.buy(base({ idempotencyKey: 'revoked' }));
    await capabilities.deny(userId, 'GIFT_CARD', {
      actorId: null,
      reason: 'risk hold after the first attempt',
    });

    const b = await purchase.buy(base({ idempotencyKey: 'revoked' }));
    expect(b.id).toBe(a.id);
  });

  it('refuses to hand someone else’s order back on a guessed key', async () => {
    await purchase.buy(base({ idempotencyKey: 'guessed' }));
    await capabilities.grant(strangerId, 'GIFT_CARD', {
      actorId: null,
      reason: 'customer onboarding',
    });

    await expect(
      purchase.buy(base({ userId: strangerId, idempotencyKey: 'guessed' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('debits once when two concurrent buys share an Idempotency-Key', async () => {
    const settled = await Promise.allSettled([
      purchase.buy(base({ idempotencyKey: 'race' })),
      purchase.buy(base({ idempotencyKey: 'race' })),
    ]);

    // The unique index on `idempotency` arbitrates and the loser's whole
    // transaction — journal included — rolls back; the loser then reads the
    // committed winner back, so both callers see one order, not an error.
    const ids = settled.map((r) =>
      r.status === 'fulfilled' ? r.value.id : `rejected: ${String(r.reason)}`,
    );
    expect(new Set(ids).size).toBe(1);
    await expect(countOrders()).resolves.toBe(1);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
      AVAILABLE: '91.773154362416107383',
    });
  });
});

describe('the cost never crosses the boundary', () => {
  it('returns a shape that structurally cannot carry the cost', async () => {
    const o = await purchase.buy(base());

    // Not a convention a caller has to remember: `buy` returns
    // PublicGiftCardOrder, so there is no cost field to serialise even by
    // accident. The row behind it still has one, for Task 8's split.
    expect(Object.keys(o)).not.toContain('providerCostInr');
    expect(JSON.stringify(o)).not.toContain(PROVIDER_COST);
    expect((await rowFor(o.id)).providerCostInr).toBe(PROVIDER_COST);
  });

  it('keeps the account, the user and the key off the projection too', async () => {
    const o = await purchase.buy(base());

    for (const hidden of [
      'providerCostInr',
      'userId',
      'accountId',
      'idempotency',
      'secretCiphertext',
      'secretNonce',
      'secretTag',
      'secretKeyId',
    ]) {
      expect(Object.keys(o)).not.toContain(hidden);
    }
  });

  it('keeps the cost out of the ledger memo and the audit trail', async () => {
    const o = await purchase.buy(base());

    const memos = await t.pool.query<{ memo: string }>(
      `SELECT memo FROM ledger_transaction WHERE idempotency = 'giftcard:k1'`,
    );
    expect(memos.rows[0].memo).not.toContain(PROVIDER_COST);

    const audit = await t.pool.query<{ new_value: unknown }>(
      `SELECT new_value FROM audit_log WHERE entity = 'gift_card_order' AND entity_id = $1`,
      [o.id],
    );
    expect(audit.rowCount).toBe(1);
    expect(JSON.stringify(audit.rows[0].new_value)).not.toContain(
      PROVIDER_COST,
    );
  });
});

/**
 * Carried from Task 1's review: nothing anywhere asserted that the seed and
 * the migration actually hand CUSTOMER the grant this service reads, nor
 * that the staff roles stay clear of it. A grant that quietly vanishes from
 * `V1Service.seed()` would leave every e2e suite — which TRUNCATEs
 * `role_capability` and rebuilds from the seed — buying nothing at all.
 */
describe('the GIFT_CARD grant (PRD §9.3)', () => {
  async function runSeed() {
    const v1 = new V1Service(
      t.db,
      accounts,
      balances,
      capabilities,
      new SessionService(t.db),
      new AuditService(t.db),
      new EmailOtpService(t.db),
      new GoogleOauthService(),
      new NotificationService(t.db),
    );
    await v1.seed();
  }

  async function grantsFor(role: string): Promise<string[]> {
    const res = await t.pool.query<{ capability: string }>(
      `SELECT capability FROM role_capability WHERE role = $1`,
      [role],
    );
    return res.rows.map((r) => r.capability);
  }

  it('grants GIFT_CARD to CUSTOMER', async () => {
    await runSeed();
    expect(await grantsFor('CUSTOMER')).toContain('GIFT_CARD');
  });

  it('grants the store to no staff role', async () => {
    await runSeed();
    for (const role of ['SUPPORT', 'SUPER_ADMIN', 'MERCHANT']) {
      const grants = await grantsFor(role);
      expect(grants).not.toContain('GIFT_CARD');
      expect(grants).not.toContain('UTILITY');
    }
  });

  it('grants UTILITY to CUSTOMER and to no one else', async () => {
    // Was "to nobody, because recharge does not exist yet" until recharge
    // shipped. Round `recharge-a1topup-r2` Q9 settled who holds it: customers
    // only. A merchant desk exists to provide liquidity, not to recharge
    // phones, and the staff roles are covered by the test above.
    await runSeed();
    const res = await t.pool.query<{ role: string }>(
      `SELECT role FROM role_capability WHERE capability = 'UTILITY' ORDER BY role`,
    );
    expect(res.rows.map((r) => r.role)).toEqual(['CUSTOMER']);
  });
});
