import { desc, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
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
import { CodeFingerprint } from './code-fingerprint';
import { SourcingService } from './sourcing.service';
import { StorefrontService } from './storefront.service';
import type {
  Catalogue,
  CreateOrderRequest,
  FulfilmentProvider,
  PackForOrder,
  ProviderOrder,
} from './fulfilment.port';
import { PurchaseService } from './purchase.service';
import { ProviderRejection } from './rooter.adapter';
import { SecretBox } from './secret-box';
import { StoreSettlementService } from './settlement.service';

/**
 * The exact pack and figures Task 7 pinned, reused so Task 8's split is
 * checked against numbers that are already proven correct on the purchase
 * side: 858.06 / 104.30 truncates to 8.226845637583892617 USDT (`usdtAmount`,
 * `total`), 849.56 / 104.30 truncates to 8.145349952061361457 (`EXTERNAL`),
 * and the REVENUE leg is the subtraction of those two — never a third
 * division — landing on 0.081495685522531160.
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
 * A game top-up pack. Same shape, one difference that drives this whole
 * task: the provider delivers it into a player's account, so a COMPLETED
 * order carries no code at all.
 */
const TOPUP_PACK = {
  packId: 5,
  label: '80 Diamonds',
  faceValueInr: '80.00',
  priceInr: '80.00',
  inStock: true,
  productId: 3,
  productName: 'Free Fire Diamonds',
  keyword: 'free-fire-diamonds',
  costInr: '78.40',
  requiresUid: true,
  uidLabel: 'Free Fire Player UID',
};

/**
 * A pack the provider lists and cannot fill, on a brand of its own.
 *
 * Its figures are `PACK`'s, so the pinned USDT constant carries over
 * unchanged; the one difference that matters is `inStock: false`, which is
 * what sends a purchase down the tier 3 path and produces a `SOURCING` order
 * nothing in this suite had to fabricate by hand.
 */
const SOURCE_PACK = {
  packId: 2,
  label: '₹900',
  faceValueInr: '900.00',
  priceInr: '858.06',
  inStock: false,
  productId: 2,
  productName: 'Amazon Gift Card',
  keyword: 'amazon',
  costInr: '849.56',
  requiresUid: false,
  uidLabel: null,
};

/** An invented player ID. The client's real one never enters this repository. */
const TOPUP_UID = '1700000001';
const TOPUP_USDT = '0.766989453499520613';
const TOPUP_KEY = 'buy-topup-1';

const RATE = '104.30';
const USDT_AMOUNT = '8.226845637583892617';
const EXTERNAL_LEG = '8.145349952061361457';
const REVENUE_LEG = '0.081495685522531160';
const BUY_KEY = 'buy-1';
const SOURCE_KEY = 'buy-sourcing-1';
const CUSTOM_KEY = 'buy-custom-1';

/**
 * Deterministic from an order's own idempotency key, so a test can predict
 * what `StubProvider.createOrder` assigns without reading it back off a row
 * first.
 */
function providerOrderIdFor(idempotencyKey: string): string {
  return `prov-${idempotencyKey}`;
}

/**
 * A fake provider under this test's own control, distinct from
 * `MockFulfilmentAdapter`. `createOrder` is keyed by `idempotencyKey`,
 * deterministically, and replays rather than creating a second provider
 * order for the same key — mirroring the real adapters' contract that
 * `advance`'s submission step depends on. `respond` lets a test pin exactly
 * what a given `providerOrderId` settles to; `createOrder` honours a
 * pre-configured response if one exists, and otherwise answers `PENDING`,
 * the way a real provider's create call does before the card is actually
 * issued.
 */
class StubProvider implements FulfilmentProvider {
  private readonly responses = new Map<string, ProviderOrder>();

  /** How many times `createOrder` was actually invoked — the submit-once check. */
  createOrderCalls = 0;
  /** Makes the next `createOrder` call reject, as a transient provider fault would. */
  failNextCreate = false;
  /**
   * Makes the next `createOrder` call reject with a `ProviderRejection`, as
   * the engine's own 4xx does — a refusal it will repeat, not a fault that
   * may clear.
   */
  refuseNextCreate: ProviderRejection | null = null;
  /**
   * Makes `readOrder` refuse, as the engine does with a 404 for a
   * `providerOrderId` it no longer holds — an engine restarted onto a database
   * that has never seen our orders answers that way for every one of them.
   */
  refuseNextRead: ProviderRejection | null = null;
  /** Every create request this stub was handed, in order. */
  readonly createRequests: CreateOrderRequest[] = [];

  /**
   * What `createOrder` answers, when it must differ from what `readOrder`
   * answers for the same order. That is not a contrivance: the engine strips
   * secrets from every create response including the idempotency replay
   * (`include_secrets=False`), while the read route passes
   * `include_secrets=True`. So a replayed create of an already-finished order
   * really does answer COMPLETED with no code while the read carries one.
   */
  createReturns: ProviderOrder | null = null;

  catalogue(): Promise<Catalogue> {
    return Promise.resolve({
      products: [
        {
          productId: PACK.productId,
          keyword: 'flipkart',
          name: PACK.productName,
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          allowCustom: true,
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
          // Listed, out of stock, and carried by nothing else: the one
          // option on this shelf a purchase can only have by agreeing to
          // wait for a desk.
          productId: SOURCE_PACK.productId,
          keyword: SOURCE_PACK.keyword,
          name: SOURCE_PACK.productName,
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [
            {
              packId: SOURCE_PACK.packId,
              label: SOURCE_PACK.label,
              faceValueInr: SOURCE_PACK.faceValueInr,
              priceInr: SOURCE_PACK.priceInr,
              inStock: SOURCE_PACK.inStock,
            },
          ],
        },
        {
          // Listed because an option id addresses a product, where a bare
          // pack id used to reach the provider without one. The top-up gate
          // still lives in `buy`.
          productId: TOPUP_PACK.productId,
          keyword: TOPUP_PACK.keyword,
          name: TOPUP_PACK.productName,
          category: 'Gaming',
          requiresUid: true,
          uidLabel: TOPUP_PACK.uidLabel,
          packs: [
            {
              packId: TOPUP_PACK.packId,
              label: TOPUP_PACK.label,
              faceValueInr: TOPUP_PACK.faceValueInr,
              priceInr: TOPUP_PACK.priceInr,
              inStock: TOPUP_PACK.inStock,
            },
          ],
        },
      ],
      isStale: false,
      syncedAt: new Date(),
    });
  }

  packForOrder(packId: number): Promise<PackForOrder | null> {
    if (packId === TOPUP_PACK.packId) return Promise.resolve(TOPUP_PACK);
    if (packId === SOURCE_PACK.packId) return Promise.resolve(SOURCE_PACK);
    return Promise.resolve(packId === PACK.packId ? PACK : null);
  }

  /**
   * A customer-entered rupee amount, priced at the pinned pack's figures so
   * the suite's USDT constant still applies. The only thing the settlement
   * path reads differently about one of these is `packId`, which is null.
   */
  customPackForOrder(
    keyword: string,
    amountInr: string,
  ): Promise<PackForOrder | null> {
    if (keyword !== PACK.keyword) return Promise.resolve(null);
    return Promise.resolve({
      ...PACK,
      packId: null,
      isCustom: true,
      label: `₹${amountInr}`,
      faceValueInr: `${amountInr}.00`,
    });
  }

  createOrder(req: CreateOrderRequest): Promise<ProviderOrder> {
    this.createOrderCalls += 1;
    this.createRequests.push(req);
    if (this.failNextCreate) {
      this.failNextCreate = false;
      return Promise.reject(new Error('provider temporarily unreachable'));
    }
    if (this.refuseNextCreate) {
      const rejection = this.refuseNextCreate;
      this.refuseNextCreate = null;
      return Promise.reject(rejection);
    }

    if (this.createReturns) {
      const override = this.createReturns;
      this.createReturns = null;
      return Promise.resolve(override);
    }

    const providerOrderId = providerOrderIdFor(req.idempotencyKey);
    const order: ProviderOrder = this.responses.get(providerOrderId) ?? {
      providerOrderId,
      state: 'PENDING',
      deliveryType: null,
      code: null,
      pin: null,
      errorCode: null,
    };
    this.responses.set(providerOrderId, order);
    return Promise.resolve(order);
  }

  readOrder(providerOrderId: string): Promise<ProviderOrder> {
    if (this.refuseNextRead) {
      const rejection = this.refuseNextRead;
      this.refuseNextRead = null;
      return Promise.reject(rejection);
    }
    const found = this.responses.get(providerOrderId);
    if (!found) {
      return Promise.reject(
        new Error(
          `StubProvider has no response configured for ${providerOrderId}`,
        ),
      );
    }
    return Promise.resolve(found);
  }

  /**
   * `deliveryType` is optional and defaults the way the real engine reports
   * it: a terminal order that captured a code is a `VOUCHER`, one that
   * completed without is a `DIRECT_TOPUP`, and anything still in flight has
   * no delivery yet (`rooter_client.py:1917,1945`). Tests that care about the
   * distinction — a UID-bearing voucher, an `UNKNOWN` hold — pass it
   * explicitly and override this.
   */
  respond(
    providerOrderId: string,
    order: Omit<ProviderOrder, 'providerOrderId' | 'deliveryType'> &
      Partial<Pick<ProviderOrder, 'deliveryType'>>,
  ): void {
    const deliveryType =
      order.deliveryType !== undefined
        ? order.deliveryType
        : order.state !== 'COMPLETED'
          ? null
          : order.code
            ? 'VOUCHER'
            : 'DIRECT_TOPUP';
    this.responses.set(providerOrderId, {
      providerOrderId,
      ...order,
      deliveryType,
    });
  }
}

const SECRET_KEY = `k1:${Buffer.alloc(32, 7).toString('base64')}`;
const FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let notifications: NotificationService;
let provider: StubProvider;
let catalogue: CatalogueService;
let rateProvider: MockRateProvider;
let rates: RateService;
let purchase: PurchaseService;
let settlement: StoreSettlementService;
let sourcing: SourcingService;
let userId: string;
let accountId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
  capabilities = new CapabilityService(t.db);
  notifications = new NotificationService(t.db);
}, 30000);

function build(
  callbackUrl: string | null = null,
  settingOverrides: Record<string, string | number> = {},
) {
  const settings = fixedSettings(settingOverrides);
  provider = new StubProvider();
  rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  rates = new RateService(rateProvider, settings);
  catalogue = new CatalogueService(provider, rates, settings);
  purchase = new PurchaseService(
    t.db,
    // An empty vault, so these suites keep exercising the provider path
    // exactly as they did before the router existed. See the longer note in
    // purchase.service.spec.ts.
    new StorefrontService(catalogue, { stockFor: () => Promise.resolve([]) }),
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
  settlement = new StoreSettlementService(
    t.db,
    provider,
    new SecretBox(SECRET_KEY),
    posting,
    notifications,
    callbackUrl,
    capabilities,
    new AuditService(t.db),
    settings,
  );
  // The desks' own half of tier 3, on the same settings as the service that
  // broadcasts into it — what a desk is shown has to be the row the
  // fallback just wrote, not one built from a second set of windows.
  sourcing = new SourcingService(
    t.db,
    posting,
    accounts,
    capabilities,
    new SecretBox(SECRET_KEY),
    new CodeFingerprint(FINGERPRINT_KEY),
    new AuditService(t.db),
    notifications,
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

/** Buys the pinned pack. `advance`'s own first call is what submits it. */
async function buyOrder(idempotencyKey = BUY_KEY): Promise<string> {
  const order = await purchase.buy({
    userId,
    optionId: `${PACK.keyword}:${PACK.faceValueInr}`,
    shownPriceInr: PACK.priceInr,
    shownUsdt: USDT_AMOUNT,
    idempotencyKey,
  });
  return order.id;
}

/** Buys the top-up pack. Needs the gate open, which `build` is told about. */
async function buyTopup(idempotencyKey = TOPUP_KEY): Promise<string> {
  const order = await purchase.buy({
    userId,
    optionId: `${TOPUP_PACK.keyword}:${TOPUP_PACK.faceValueInr}`,
    shownPriceInr: TOPUP_PACK.priceInr,
    shownUsdt: TOPUP_USDT,
    gamingUid: TOPUP_UID,
    idempotencyKey,
  });
  return order.id;
}

async function rowFor(id: string) {
  const [row] = await t.db
    .select()
    .from(schema.giftCardOrder)
    .where(eq(schema.giftCardOrder.id, id));
  return row;
}

async function journalCount(
  orderId: string,
  buyKey: string = BUY_KEY,
): Promise<number> {
  const res = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM ledger_transaction WHERE idempotency = ANY($1)`,
    [
      [
        `giftcard:${buyKey}`,
        `giftcard-complete:${orderId}`,
        `giftcard-failed:${orderId}`,
      ],
    ],
  );
  return Number(res.rows[0].n);
}

interface Leg {
  accountType: string;
  direction: 'DEBIT' | 'CREDIT';
  amount: string;
}

async function journalLegs(idempotencyKey: string): Promise<Leg[]> {
  const res = await t.pool.query<Leg>(
    `SELECT le.account_type AS "accountType", le.direction, le.amount
       FROM ledger_entry le
       JOIN ledger_transaction lt ON lt.id = le.transaction_id
      WHERE lt.idempotency = $1`,
    [idempotencyKey],
  );
  return res.rows;
}

/**
 * A decimal string, scaled to a BigInt at 18 fractional digits. `Number()`
 * cannot carry `8.226845637583892617` exactly — a double has nowhere near
 * eighteen significant decimal digits of precision — so this check, like the
 * production code it is verifying, never routes money through one.
 */
function toScaled(amount: string): bigint {
  const [intPart, fracPart = ''] = amount.split('.');
  const fraction = (fracPart + '0'.repeat(18)).slice(0, 18);
  return BigInt(intPart || '0') * 10n ** 18n + BigInt(fraction);
}

/** Credits minus debits. A balanced journal always nets to exactly zero. */
function sum(legs: Leg[]): string {
  let net = 0n;
  for (const leg of legs) {
    const scaled = toScaled(leg.amount);
    net += leg.direction === 'CREDIT' ? scaled : -scaled;
  }
  if (net === 0n) return '0';
  const negative = net < 0n;
  const abs = negative ? -net : net;
  const digits = (abs % 10n ** 18n).toString().padStart(18, '0');
  const formatted = `${abs / 10n ** 18n}.${digits}`;
  return negative ? `-${formatted}` : formatted;
}

function legFor(legs: Leg[], accountType: string): string {
  const found = legs.find((l) => l.accountType === accountType);
  if (!found) throw new Error(`No ${accountType} leg found.`);
  return found.amount;
}

async function notificationFor(userId: string) {
  const [row] = await t.db
    .select()
    .from(schema.notification)
    .where(eq(schema.notification.userId, userId))
    .orderBy(desc(schema.notification.createdAt))
    .limit(1);
  return row;
}

async function notificationCountFor(userId: string): Promise<number> {
  const res = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM notification WHERE user_id = $1`,
    [userId],
  );
  return Number(res.rows[0].n);
}

async function revenueTotal(): Promise<string> {
  const res = await t.pool.query<{ total: string }>(
    `SELECT COALESCE(SUM(amount), 0)::numeric(38,18)::text AS total
       FROM ledger_entry WHERE account_type = 'REVENUE' AND direction = 'CREDIT'`,
  );
  return res.rows[0].total;
}

async function grantRole(targetUserId: string, name: string) {
  await t.pool.query(
    `INSERT INTO role (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`,
    [name],
  );
  await t.pool.query(
    `INSERT INTO user_role (user_id, role_id)
     SELECT $1, id FROM role WHERE name = $2`,
    [targetUserId, name],
  );
}

describe('COMPLETED', () => {
  it('splits LOCKED into EXTERNAL and REVENUE on COMPLETED, and the three legs sum to zero', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code: 'MOCK-prov-1',
      pin: 'PIN-prov-1',
      errorCode: null,
    });

    await settlement.advance(orderId);

    const legs = await journalLegs(`giftcard-complete:${orderId}`);
    expect(sum(legs)).toBe('0');
    expect(legFor(legs, 'EXTERNAL')).toBe(EXTERNAL_LEG);
    expect(legFor(legs, 'REVENUE')).toBe(REVENUE_LEG);
  });

  it('refuses to settle when the provider cost is above the price charged', async () => {
    const orderId = await buyOrder();
    // The cost is frozen onto the row at purchase and the row is the only
    // place it lives afterwards, so that is where the pathological pack is
    // injected: a provider card costing more than we sold it for. Nothing
    // else about the order changes. Left to its own devices the revenue leg
    // would come out negative and the journal would be refused or
    // unbalanced, with nothing saying why.
    await t.pool.query(
      `UPDATE gift_card_order SET provider_cost_inr = price_inr + 10 WHERE id = $1`,
      [orderId],
    );
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code: 'MOCK-prov-1',
      pin: 'PIN-prov-1',
      errorCode: null,
    });

    const row = await settlement.advance(orderId);

    expect(row.status).toBe('PENDING');
    await expect(journalLegs(`giftcard-complete:${orderId}`)).resolves.toEqual(
      [],
    );
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
    const reread = await rowFor(orderId);
    expect(reread.secretCiphertext).toBeNull();
  });

  it('seals the code and pin and stores no plaintext anywhere on the row', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code: 'MOCK-prov-1',
      pin: 'PIN-prov-1',
      errorCode: null,
    });

    await settlement.advance(orderId);

    const row = await rowFor(orderId);
    expect(JSON.stringify(row)).not.toContain('MOCK-');
    expect(row.secretKeyId).toBeTruthy();
  });

  it('never puts the code in the notification body', async () => {
    const orderId = await buyOrder();
    const code = 'MOCK-prov-1';
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code,
      pin: 'PIN-prov-1',
      errorCode: null,
    });

    await settlement.advance(orderId);

    const n = await notificationFor(userId);
    expect(n.body).not.toContain(code);
  });

  it('posts one journal when COMPLETED is observed twice', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code: 'MOCK-prov-1',
      pin: 'PIN-prov-1',
      errorCode: null,
    });

    await settlement.advance(orderId);
    await settlement.advance(orderId);

    await expect(journalCount(orderId)).resolves.toBe(2); // purchase + one completion
    await expect(revenueTotal()).resolves.toBe(REVENUE_LEG);
  });

  it('leaves a COMPLETED order alone if the provider later says FAILED', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code: 'MOCK-prov-1',
      pin: 'PIN-prov-1',
      errorCode: null,
    });
    await settlement.advance(orderId);

    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'FAILED',
      code: null,
      pin: null,
      errorCode: 'LATE_REVERSAL',
    });
    const result = await settlement.advance(orderId);

    expect(result.status).toBe('COMPLETED');
    await expect(journalCount(orderId)).resolves.toBe(2);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
      AVAILABLE: '91.773154362416107383',
    });
  });
});

describe('FAILED', () => {
  it('returns the exact USDT that was debited on FAILED, not a re-quote', async () => {
    const orderId = await buyOrder();

    // The rate moves between purchase and failure. FAILED must return
    // exactly what was debited, never a fresh computation at this new rate.
    rateProvider.next('109.00');
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'FAILED',
      code: null,
      pin: null,
      errorCode: 'OUT_OF_STOCK',
    });

    await settlement.advance(orderId);

    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      LOCKED: '0.000000000000000000',
    });
  });

  it('stores the errorCode and notifies the customer', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'FAILED',
      code: null,
      pin: null,
      errorCode: 'OUT_OF_STOCK',
    });

    await settlement.advance(orderId);

    const row = await rowFor(orderId);
    expect(row.status).toBe('FAILED');
    expect(row.errorCode).toBe('OUT_OF_STOCK');
    const n = await notificationFor(userId);
    expect(n.title).toMatch(/failed/i);
  });
});

describe('MANUAL_REVIEW', () => {
  it('leaves the money in LOCKED on MANUAL_REVIEW', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'MANUAL_REVIEW',
      code: null,
      pin: null,
      errorCode: null,
    });

    await settlement.advance(orderId);

    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
    await expect(journalCount(orderId)).resolves.toBe(1); // the purchase only
  });

  it('notifies every SUPER_ADMIN once when an order is held', async () => {
    const admin1 = await seedUser(t.pool, 'admin1@example.test');
    const admin2 = await seedUser(t.pool, 'admin2@example.test');
    await grantRole(admin1, 'SUPER_ADMIN');
    await grantRole(admin2, 'SUPER_ADMIN');

    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'MANUAL_REVIEW',
      code: null,
      pin: null,
      errorCode: null,
    });

    await settlement.advance(orderId);
    await settlement.advance(orderId);

    await expect(notificationCountFor(admin1)).resolves.toBe(1);
    await expect(notificationCountFor(admin2)).resolves.toBe(1);
  });
});

describe('PROCESSING', () => {
  it('updates status only, posting no journal and no notification', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'PROCESSING',
      code: null,
      pin: null,
      errorCode: null,
    });

    await settlement.advance(orderId);

    const row = await rowFor(orderId);
    expect(row.status).toBe('PROCESSING');
    await expect(journalCount(orderId)).resolves.toBe(1); // the purchase only
    expect(await notificationFor(userId)).toBeUndefined();
  });
});

describe('pending()', () => {
  it('lists every order not in a terminal state, oldest first', async () => {
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code: 'MOCK-prov-1',
      pin: 'PIN-prov-1',
      errorCode: null,
    });
    const a = await buyOrder(BUY_KEY);
    const b = await purchase.buy({
      userId,
      optionId: `${PACK.keyword}:${PACK.faceValueInr}`,
      shownPriceInr: PACK.priceInr,
      shownUsdt: USDT_AMOUNT,
      idempotencyKey: 'buy-2',
    });
    await settlement.advance(a);

    const open = await settlement.pending(50);

    expect(open.map((o) => o.id)).toEqual([b.id]);
  });
});

describe('submission', () => {
  it('submits a PENDING order with no providerOrderId and stores its id', async () => {
    const orderId = await buyOrder();

    const result = await settlement.advance(orderId);

    expect(result.providerOrderId).toBe(providerOrderIdFor(BUY_KEY));
    expect(result.status).toBe('PENDING'); // the stub's default create response
    expect(provider.createOrderCalls).toBe(1);
  });

  it('leaves a submission failure PENDING and unrefunded, for the next sweep to retry', async () => {
    provider.failNextCreate = true;
    const orderId = await buyOrder();

    const result = await settlement.advance(orderId);

    expect(result.status).toBe('PENDING');
    expect(result.providerOrderId).toBeNull();
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
      AVAILABLE: '91.773154362416107383',
    });
  });

  /**
   * The C1a window: our row has no `provider_order_id` because the create
   * response was lost (a timeout, a reset, a crash between the engine's
   * commit and our UPDATE) — the very window the `idempotency` column exists
   * to make recoverable. The retried create is an idempotency replay, and the
   * engine answers that with the finished order minus its secrets.
   *
   * The create envelope must therefore not be trusted as the settling
   * observation when it is already terminal: the order is read back instead,
   * and the read carries the code.
   */
  it('reads the order back rather than settling from a terminal create reply', async () => {
    const orderId = await buyOrder();
    const providerOrderId = providerOrderIdFor(BUY_KEY);
    // What the read route answers: finished, with the card.
    provider.respond(providerOrderId, {
      state: 'COMPLETED',
      code: 'FLIP-REAL-9001',
      pin: null,
      errorCode: null,
    });
    // What the replayed create answers: finished, secrets stripped. The
    // delivery type survives that stripping — `_serialize_order` gates only
    // `code`/`pin` on `include_secrets` — so this is what makes the order
    // recognisable as one that still owes a code.
    provider.createReturns = {
      providerOrderId,
      state: 'COMPLETED',
      deliveryType: 'VOUCHER',
      code: null,
      pin: null,
      errorCode: null,
    };

    const result = await settlement.advance(orderId);

    // Settled properly on this same pass, from the read — not sealed as null,
    // and not left for a later sweep.
    expect(result.status).toBe('COMPLETED');
    expect(result.secretCiphertext).not.toBeNull();
    expect(result.secretCiphertext).not.toContain('FLIP-REAL-9001');
  });

  it('does not submit again once an order already has a providerOrderId', async () => {
    const orderId = await buyOrder();
    await settlement.advance(orderId);
    expect(provider.createOrderCalls).toBe(1);

    await settlement.advance(orderId);

    expect(provider.createOrderCalls).toBe(1);
  });
});

describe('what the engine is actually sent, and what a refusal costs', () => {
  it('submits the keyword and the frozen cost from the row', async () => {
    const orderId = await buyOrder();

    await settlement.advance(orderId);

    const row = await rowFor(orderId);
    const req = provider.createRequests[0];
    // Both read off the row, never re-derived: the catalogue may have been
    // re-synced since the purchase, and the figure the customer agreed to is
    // the one the engine must be asked to honour.
    expect(req.productKeyword).toBe(row.productKeyword);
    expect(req.amountInr).toBe(row.providerCostInr);
    expect(req.externalOrderId).toBe(orderId);
  });

  it('sends the configured callback url', async () => {
    build(
      'http://host.docker.internal:3001/internal/fulfillment/order-callback',
    );
    const withUrl = await buyOrder('cb-1');
    await settlement.advance(withUrl);
    expect(provider.createRequests[0].callbackUrl).toBe(
      'http://host.docker.internal:3001/internal/fulfillment/order-callback',
    );

    // Unconfigured means the engine posts nowhere and the sweep is the only
    // path — never an empty string, which its SSRF guard would alert on.
    build();
    const without = await buyOrder('cb-2');
    await settlement.advance(without);
    expect(provider.createRequests[0].callbackUrl).toBeUndefined();
  });

  it('refunds the customer when the provider refuses the order', async () => {
    // Review Focus 5. A 400 is a request that will never succeed — a drifted
    // price, an unknown keyword. Retrying it every fifteen seconds holds the
    // customer's money against an order that can never settle.
    provider.refuseNextCreate = new ProviderRejection(
      'Rooter POST /api/v1/orders failed with status 400.',
      400,
      'Price drifted beyond tolerance for flipkart.',
    );
    const orderId = await buyOrder();

    const result = await settlement.advance(orderId);

    expect(result.status).toBe('FAILED');
    expect(result.providerOrderId).toBeNull();
    await expect(journalLegs(`giftcard-failed:${orderId}`)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountType: 'LOCKED', direction: 'DEBIT' }),
        expect.objectContaining({
          accountType: 'AVAILABLE',
          direction: 'CREDIT',
        }),
      ]),
    );
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      LOCKED: '0.000000000000000000',
    });
  });

  it('records the provider error code on a refusal', async () => {
    provider.refuseNextCreate = new ProviderRejection(
      'Rooter POST /api/v1/orders failed with status 400.',
      400,
      'Unknown product keyword "flipkartt".',
    );
    const orderId = await buyOrder();

    const result = await settlement.advance(orderId);

    expect(result.errorCode).toBe('Unknown product keyword "flipkartt".');
  });

  it('refunds the customer when the provider denies an order it already issued', async () => {
    // Two orders sat PENDING for a day exactly this way: the engine was
    // restarted onto a database that had never seen them, so every sweep's
    // read threw 404 out of the transaction and left the row untouched. The
    // customer's funds stayed LOCKED against an order nothing could settle.
    const orderId = await buyOrder();
    const submitted = await settlement.advance(orderId);
    expect(submitted.providerOrderId).not.toBeNull();

    provider.refuseNextRead = new ProviderRejection(
      'Rooter GET /api/v1/orders/ORD_X failed with status 404.',
      404,
      'Order not found',
    );

    const result = await settlement.advance(orderId);

    expect(result.status).toBe('FAILED');
    expect(result.errorCode).toBe('Order not found');
    await expect(journalLegs(`giftcard-failed:${orderId}`)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountType: 'LOCKED', direction: 'DEBIT' }),
        expect.objectContaining({
          accountType: 'AVAILABLE',
          direction: 'CREDIT',
        }),
      ]),
    );
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      LOCKED: '0.000000000000000000',
    });
  });

  it('leaves the order pending when the provider is merely unreachable', async () => {
    provider.failNextCreate = true;
    const orderId = await buyOrder();

    const result = await settlement.advance(orderId);

    expect(result.status).toBe('PENDING');
    expect(result.providerOrderId).toBeNull();
    // Only the purchase's own journal — no refund, nothing settled.
    await expect(journalCount(orderId)).resolves.toBe(1);
  });
});

/**
 * A game top-up is the same path with one difference that reaches all the way
 * into the money: the provider credits a player's account rather than handing
 * back a code, so a delivered top-up legitimately carries none. The guard that
 * refuses a codeless COMPLETED voucher must not refuse these — it would hold
 * every top-up forever with the customer's USDT locked.
 */
describe('game top-ups', () => {
  beforeEach(() => build(null, { 'giftcard.topupsEnabled': 1 }));

  it('sends the frozen player ID on the create call', async () => {
    const orderId = await buyTopup();

    await settlement.advance(orderId);

    expect(provider.createRequests[0]).toMatchObject({
      productKeyword: TOPUP_PACK.keyword,
      gamingUid: TOPUP_UID,
    });
  });

  it('settles a top-up with no code, and splits the money exactly as a voucher does', async () => {
    const orderId = await buyTopup();
    await settlement.advance(orderId); // submits
    provider.respond(providerOrderIdFor(TOPUP_KEY), {
      state: 'COMPLETED',
      code: null, // DIRECT_TOPUP: the delivery is the credit, not a string
      pin: null,
      errorCode: null,
    });

    const row = await settlement.advance(orderId);

    expect(row.status).toBe('COMPLETED');
    // Nothing to seal, so nothing is sealed — not an empty ciphertext.
    expect(row.secretCiphertext).toBeNull();
    expect(row.secretKeyId).toBeNull();
    // 80.00 / 104.30 → 0.766989453499520613 locked, of which
    // 78.40 / 104.30 → 0.751677852348993288 is the provider's cost.
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
    });
    // The purchase journal and the completion journal, and nothing else.
    await expect(journalCount(orderId, TOPUP_KEY)).resolves.toBe(2);
  });

  it('still refuses a voucher that completed with no code', async () => {
    // The same guard, still shut for the product that owes a code. The
    // delivery type is stated rather than left to the helper's default: what
    // is under test is precisely that a `VOUCHER` with no code is refused,
    // and a default derived from the absent code would beg the question.
    const orderId = await buyOrder();
    await settlement.advance(orderId);
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      deliveryType: 'VOUCHER',
      code: null,
      pin: null,
      errorCode: null,
    });

    const row = await settlement.advance(orderId);

    expect(row.status).not.toBe('COMPLETED');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('settles a top-up even after top-ups are turned off', async () => {
    // The setting gates selling, never settling. An order already paid for
    // must finish; a gate consulted here would strand the customer's money
    // the moment an admin flipped it.
    const orderId = await buyTopup();
    build(null, { 'giftcard.topupsEnabled': 0 });
    await settlement.advance(orderId); // submits against the rebuilt provider
    provider.respond(providerOrderIdFor(TOPUP_KEY), {
      state: 'COMPLETED',
      code: null,
      pin: null,
      errorCode: null,
    });

    const row = await settlement.advance(orderId);

    expect(row.status).toBe('COMPLETED');
  });

  it('tells the customer a top-up was delivered, not that a code is waiting', async () => {
    // The completion notice is the one message the customer gets. Pointing a
    // top-up at the reveal route would send them to a link that answers 409
    // for this very order, and "your gift card is ready" is not what happened
    // — the diamonds were credited to their game account.
    const orderId = await buyTopup();
    await settlement.advance(orderId);
    provider.respond(providerOrderIdFor(TOPUP_KEY), {
      state: 'COMPLETED',
      code: null,
      pin: null,
      errorCode: null,
    });

    await settlement.advance(orderId);

    const n = await notificationFor(userId);
    expect(n.body).not.toContain('/code');
    expect(n.body).toContain(TOPUP_UID);
  });

  it('refunds a top-up the provider refused for an invalid player ID', async () => {
    // The ID check runs before the Pay click (`rooter_client.py:1432`), so
    // nothing was delivered and nothing was spent: a refund is correct.
    const orderId = await buyTopup();
    await settlement.advance(orderId);
    provider.respond(providerOrderIdFor(TOPUP_KEY), {
      state: 'FAILED',
      code: null,
      pin: null,
      errorCode: 'INVALID_UID',
    });

    const row = await settlement.advance(orderId);

    expect(row.status).toBe('FAILED');
    expect(row.errorCode).toBe('INVALID_UID');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
      AVAILABLE: '100.000000000000000000',
    });
  });
});

/**
 * Tier 3 on, with the accept window pinned rather than defaulted: a later
 * task moves the default, and an assertion that moves with a setting is an
 * assertion about the setting.
 *
 * Shared by the two blocks below — the one that proves a router failure
 * reaches the desks, and the one that proves nothing takes the order back off
 * them afterwards. They are two halves of one path, so they are driven from
 * one set of figures.
 */
const WINDOW_SEC = 300;
/**
 * Pinned for the same reason the accept window is, and needed here because
 * the fallback notification quotes the **sum** of the two — the whole wait,
 * not the first clock of it. Both figures are the test's, so "15 minutes"
 * below is arithmetic this file can be held to rather than a default it
 * happens to agree with today.
 */
const DELIVER_WINDOW_SEC = 600;
const ETA_MINUTES = (WINDOW_SEC + DELIVER_WINDOW_SEC) / 60;
const TIER_3_ON = {
  'giftcard.tier3Enabled': 1,
  'giftcard.tier3AcceptWindowSec': WINDOW_SEC,
  'giftcard.tier3DeliverWindowSec': DELIVER_WINDOW_SEC,
};

/**
 * The router refusing this order outright. Pre-configured before the first
 * `advance`, so the create reply itself is the FAILED observation and one
 * pass settles it — exactly what `describe('FAILED')` does.
 */
async function failAtRouter(
  orderId: string,
  key = BUY_KEY,
  errorCode: string | null = 'OUT_OF_STOCK',
): Promise<void> {
  provider.respond(providerOrderIdFor(key), {
    state: 'FAILED',
    code: null,
    pin: null,
    errorCode,
  });
  await settlement.advance(orderId);
}

/**
 * An order the *purchase* path broadcast: out of stock everywhere, and the
 * customer agreed to the wait. It already carries a sourcing row, written
 * by `PurchaseService` with the journal that locked the money.
 */
async function buyAlreadySourcing(): Promise<string> {
  const order = await purchase.buy({
    userId,
    optionId: `${SOURCE_PACK.keyword}:${SOURCE_PACK.faceValueInr}`,
    shownPriceInr: SOURCE_PACK.priceInr,
    shownUsdt: USDT_AMOUNT,
    sourcing: true,
    idempotencyKey: SOURCE_KEY,
  });
  return order.id;
}

async function sourcingRows() {
  return t.db.select().from(schema.giftCardSourcing);
}

/** Opening balance for a desk, so it can post the bond an accept costs. */
async function fundDesk(deskUserId: string, amount: string) {
  const deskAccount = await accounts.ensureAccount(deskUserId, 'USDT');
  await posting.post({
    idempotencyKey: `fund-desk-${deskUserId}`,
    memo: 'desk opening balance',
    lines: [
      {
        accountId: deskAccount,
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

/**
 * Tier 3 reached from the other end.
 *
 * `PurchaseService` broadcasts to the desks when the customer agreed to wait
 * *before* any money moved. This suite is the case nobody agreed to: the
 * order went to the router, the router could not fill it, and the question
 * is what happens to a customer whose money is already LOCKED. Broadcasting
 * is strictly better than refunding — they still get the card — but only
 * while every guard that made the purchase-time offer safe still holds, so
 * each of those is checked here from the failure side.
 */
describe('router failure falls back to the desks', () => {
  let deskId: string;

  beforeEach(async () => {
    build(null, TIER_3_ON);
    deskId = await seedUser(t.pool, 'desk@example.test');
    await capabilities.grant(deskId, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'trusted desk',
    });
  });

  /** A customer-entered rupee amount: a real order whose `packId` is null. */
  async function buyCustom(): Promise<string> {
    const order = await purchase.buy({
      userId,
      optionId: `${PACK.keyword}:custom:900`,
      shownPriceInr: PACK.priceInr,
      shownUsdt: USDT_AMOUNT,
      idempotencyKey: CUSTOM_KEY,
    });
    return order.id;
  }

  it('broadcasts instead of refunding when the router fails', async () => {
    const orderId = await buyOrder();

    await failAtRouter(orderId);

    const row = await rowFor(orderId);
    expect(row.status).toBe('SOURCING');
    // The router's own reason, kept for support exactly as a refund keeps it.
    expect(row.errorCode).toBe('OUT_OF_STOCK');

    // The money does not move at all. No compensating journal, no second
    // debit — the purchase's lock is still the only journal this order has.
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
    await expect(journalCount(orderId)).resolves.toBe(1);
    await expect(
      journalLegs(`giftcard-failed:${orderId}`),
    ).resolves.toHaveLength(0);

    const [broadcast] = await sourcingRows();
    expect(broadcast.orderId).toBe(orderId);
    expect(broadcast.status).toBe('BROADCAST');
    expect(broadcast.merchantUserId).toBeNull();
    // Asserted against the row's own clock rather than the test's, so the
    // arithmetic — the pinned window, in milliseconds — is exact rather than
    // a tolerance around `Date.now()`.
    expect(broadcast.acceptDeadlineAt.getTime()).toBe(
      broadcast.createdAt.getTime() + WINDOW_SEC * 1000,
    );
  });

  it('tells the customer their money is safe, and how long', async () => {
    const orderId = await buyOrder();

    await failAtRouter(orderId);

    const n = await notificationFor(userId);
    expect(n.title).toBe('Finding a seller for your gift card');
    expect(n.body).toMatch(/money is safe/i);
    // The figure the spec asks for twice, and the one `sourcingOffer` quotes
    // to a customer who agrees to sourcing at checkout. Without it the two
    // doors into the same queue told two different stories: one "about 15
    // minutes", the other an unbounded "we are finding you a seller".
    expect(n.body).toMatch(new RegExp(`about ${ETA_MINUTES} minutes`, 'i'));
  });

  it('quotes both clocks, not just the accept window', async () => {
    // The discriminating case: windows that do not add up to the default 15,
    // and whose first clock alone would read as a different number. A
    // notification built from the accept window would say 2 minutes here.
    build(null, {
      ...TIER_3_ON,
      'giftcard.tier3AcceptWindowSec': 120,
      'giftcard.tier3DeliverWindowSec': 180,
    });
    const orderId = await buyOrder();

    await failAtRouter(orderId);

    expect((await notificationFor(userId)).body).toMatch(/about 5 minutes/i);
  });

  it('records the broadcast in the audit trail', async () => {
    // Nobody pressed anything to get here — a clock handed a customer's
    // locked funds to the desks. `accept`, `deliver` and a complaint
    // resolution all leave a row; the step that starts all three left none.
    const orderId = await buyOrder();

    await failAtRouter(orderId);

    const rows = await t.pool.query<{
      action: string;
      actor_id: string | null;
      entity: string;
      entity_id: string;
      new_value: { errorCode: string | null; previousStatus: string };
    }>(
      `SELECT action, actor_id, entity, entity_id, new_value
         FROM audit_log WHERE entity_id = $1 ORDER BY created_at`,
      [orderId],
    );
    const broadcast = rows.rows.find(
      (r) => r.action === 'GIFT_CARD_SOURCING_BROADCAST',
    );
    expect(broadcast).toBeDefined();
    // The platform's clock, not a person.
    expect(broadcast!.actor_id).toBeNull();
    expect(broadcast!.entity).toBe('gift_card_order');
    expect(broadcast!.new_value.errorCode).toBe('OUT_OF_STOCK');
    // No cost figure and no USDT amount — an audit row is read by support
    // screens, and the margin leaks through one just the same.
    expect(JSON.stringify(broadcast!.new_value)).not.toMatch(
      /providerCost|usdtAmount/,
    );
  });

  it('refunds a top-up rather than sourcing it', async () => {
    // PRD rule 13: a top-up is an action on a live game account, so no desk
    // can fill one. The desks deal in strings.
    build(null, { ...TIER_3_ON, 'giftcard.topupsEnabled': 1 });
    const orderId = await buyTopup();

    await failAtRouter(orderId, TOPUP_KEY, 'INVALID_UID');

    expect((await rowFor(orderId)).status).toBe('FAILED');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      LOCKED: '0.000000000000000000',
    });
    await expect(sourcingRows()).resolves.toHaveLength(0);
  });

  it('refunds when tier 3 is off', async () => {
    build(null, { ...TIER_3_ON, 'giftcard.tier3Enabled': 0 });
    const orderId = await buyOrder();

    await failAtRouter(orderId);

    expect((await rowFor(orderId)).status).toBe('FAILED');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
    await expect(sourcingRows()).resolves.toHaveLength(0);
  });

  it('refunds when the only approved desk has been denied', async () => {
    // Locking a customer's money against a card nobody is approved to source
    // is worse than handing it back — the same test `sourcingDecision` makes
    // before it ever offers the wait.
    //
    // `deny`, not `revoke`. This used to revoke, which deletes the ALLOW row
    // outright — a state an operator cannot reach: the admin users screen
    // offers grant and deny and nothing else. So the refusal was proven for
    // a mechanism nobody has, while the one an admin actually presses left
    // `anyoneHolds` answering true and every failed order still broadcasting
    // into a room where `assertMaySource` refused the only desk in it.
    await capabilities.deny(deskId, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'desk suspended',
    });
    const orderId = await buyOrder();

    await failAtRouter(orderId);

    expect((await rowFor(orderId)).status).toBe('FAILED');
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
    });
    await expect(sourcingRows()).resolves.toHaveLength(0);
  });

  it('broadcasts a custom-amount voucher whose packId is null', async () => {
    const orderId = await buyCustom();
    expect((await rowFor(orderId)).packId).toBeNull();

    await failAtRouter(orderId, CUSTOM_KEY);

    expect((await rowFor(orderId)).status).toBe('SOURCING');
    await expect(sourcingRows()).resolves.toHaveLength(1);
  });

  it('writes one sourcing row when two settles race the same failed order', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'FAILED',
      code: null,
      pin: null,
      errorCode: 'OUT_OF_STOCK',
    });

    await Promise.all([
      settlement.advance(orderId),
      settlement.advance(orderId),
    ]);

    await expect(sourcingRows()).resolves.toHaveLength(1);
    // And the loser refunds nothing: the desks are holding this order now,
    // so returning the money behind them would pay a card out twice.
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
    // The loser read the same failure a moment after the winner broadcast it,
    // which is a terminal report arriving on an order the desks already hold
    // — so it lands on the held queue rather than settling. The block below
    // is where that rule is proved; here it is only noted, because this is
    // the one place in this block where two settles overlap.
    expect((await rowFor(orderId)).status).toBe('MANUAL_REVIEW');
  });

  it('does not insert a second sourcing row for an order that already has one', async () => {
    // `fail()` reached a second time for an order the desks already hold.
    //
    // The route there is the read-back refusal, and only that one: a second
    // *FAILED reading* is a terminal report on a sourced order and is held
    // for a human before `fail` is ever called, while an unsubmitted order is
    // never put to the router at all. But an engine restarted onto a database
    // that never saw our orders answers 404 for an id it issued, and that
    // throws into `fail` from `advance` with the broadcast already written.
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    await expect(sourcingRows()).resolves.toHaveLength(1);

    provider.refuseNextRead = new ProviderRejection(
      'Rooter GET /api/v1/orders/ORD_X failed with status 404.',
      404,
      'Order not found',
    );
    await settlement.advance(orderId);

    // One sourcing row, and no refund behind the desks holding it: the
    // customer's USDT is still the lock a desk can bond against.
    await expect(sourcingRows()).resolves.toHaveLength(1);
    expect((await rowFor(orderId)).status).toBe('SOURCING');
    await expect(
      journalLegs(`giftcard-failed:${orderId}`),
    ).resolves.toHaveLength(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('falls back from MANUAL_REVIEW that later resolves to FAILED', async () => {
    const orderId = await buyOrder();
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'MANUAL_REVIEW',
      code: null,
      pin: null,
      errorCode: null,
    });
    await settlement.advance(orderId);
    expect((await rowFor(orderId)).status).toBe('MANUAL_REVIEW');

    await failAtRouter(orderId);

    expect((await rowFor(orderId)).status).toBe('SOURCING');
    await expect(sourcingRows()).resolves.toHaveLength(1);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('shows the fallback broadcast only to desks the admin approved', async () => {
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    const [row] = await sourcingRows();
    expect(row.orderId).toBe(orderId);
    const now = Date.now();

    const stranger = await seedUser(t.pool, 'nobody@example.test');
    await expect(sourcing.feed(stranger, now)).rejects.toThrow(/not approved/i);
    await expect(sourcing.accept(row.id, stranger, 'k', now)).rejects.toThrow(
      /not approved/i,
    );

    await expect(sourcing.feed(deskId, now)).resolves.toHaveLength(1);
  });
});

/**
 * The hole the fallback opens, and the guard that closes it.
 *
 * `fail` leaves a broadcast order's USDT `LOCKED` — that lock is what a desk
 * accepts a bond against — and `SOURCING` is in neither `TERMINAL` nor
 * `NOT_TERMINAL`, so the poller walks past it. But the poller is not the only
 * way in. The engine's signed callback (`internal.controller.ts:150` →
 * `settleFrom`) and the recharge callback (`recharge-callback.controller.ts:80`
 * → `advance`) both reach the order directly, and the trigger is ordinary:
 * we broadcast on a read-back refusal *while the engine still held the order*,
 * and the engine then reports what it actually did.
 *
 * Without a guard that report runs `complete()`, which has no status check of
 * its own, and spends the very `LOCKED` the desks are holding — so either a
 * desk delivers against money already gone, or the sourcing sweep's expiry
 * refund finds nothing to return, which is PRD §6.9 broken.
 *
 * So a terminal report on a sourced order goes to the held-orders queue for a
 * human: we may now hold two cards, and only a person can decide which one the
 * customer gets. The guard keys on the **sourcing row**, not on the order's
 * status, and the last two tests are why — `hold()` writes `MANUAL_REVIEW`,
 * which *is* in `NOT_TERMINAL`, so a status-keyed guard would be undone by its
 * own first hold.
 */
describe('a late provider report on a sourced order', () => {
  let deskId: string;
  /** Somebody has to be on the other end of the held-queue notification. */
  let adminId: string;

  beforeEach(async () => {
    build(null, TIER_3_ON);
    deskId = await seedUser(t.pool, 'desk@example.test');
    adminId = await seedUser(t.pool, 'late-report-admin@example.test');
    await grantRole(adminId, 'SUPER_ADMIN');
    await capabilities.grant(deskId, 'GIFT_CARD_SOURCE', {
      actorId: null,
      reason: 'trusted desk',
    });
  });

  /**
   * The engine's signed terminal callback for an order it did issue, as
   * `settleFrom` receives it — a body we are handed, never one we asked for.
   */
  function completedCallback(code = 'MOCK-late-1'): ProviderOrder {
    return {
      providerOrderId: providerOrderIdFor(BUY_KEY),
      state: 'COMPLETED',
      deliveryType: 'VOUCHER',
      code,
      pin: null,
      errorCode: null,
    };
  }

  it('holds for a human when the router completes an order already sourcing', async () => {
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    expect((await rowFor(orderId)).status).toBe('SOURCING');

    await settlement.settleFrom(orderId, completedCallback());

    const row = await rowFor(orderId);
    expect(row.status).toBe('MANUAL_REVIEW');
    // No settlement journal at all: the purchase's lock is still the only
    // journal this order has, and the LOCKED the desks are bonded against is
    // untouched.
    await expect(journalCount(orderId)).resolves.toBe(1);
    await expect(
      journalLegs(`giftcard-complete:${orderId}`),
    ).resolves.toHaveLength(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
    // The router's code is not written over the desk's. Sealing it here would
    // hand the customer a card from a provider that a desk may be about to
    // supersede, with no journal saying which one was paid for.
    expect(row.secretCiphertext).toBeNull();
  });

  it('holds for a human when the router reports FAILED twice', async () => {
    const orderId = await buyOrder();
    await failAtRouter(orderId);

    // The same failure read a second time — a sweep overlapping itself, or an
    // operator poking the order through the internal route.
    await settlement.advance(orderId);

    expect((await rowFor(orderId)).status).toBe('MANUAL_REVIEW');
    // Never a second broadcast, and never a refund behind the desks.
    await expect(sourcingRows()).resolves.toHaveLength(1);
    await expect(
      journalLegs(`giftcard-failed:${orderId}`),
    ).resolves.toHaveLength(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('leaves the sourcing row alone so the desk keeps its claim', async () => {
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    const [broadcast] = await sourcingRows();
    await fundDesk(deskId, '20');
    await sourcing.accept(broadcast.id, deskId, 'accept-late-1', Date.now());

    await settlement.settleFrom(orderId, completedCallback());

    const [row] = await sourcingRows();
    expect(row.status).toBe('ACCEPTED');
    expect(row.merchantUserId).toBe(deskId);
    // The desk's bond stays posted and its delivery clock keeps running: the
    // admin decides, and until they do the desk's claim is exactly what it
    // was.
    expect(row.bondReleasedAt).toBeNull();
    expect(row.deliverDeadlineAt).not.toBeNull();
    expect((await rowFor(orderId)).status).toBe('MANUAL_REVIEW');
  });

  it('never places a router order for a card the desks already hold', async () => {
    // The purchase-time broadcast: out of stock everywhere, the customer
    // agreed to wait, and nothing was ever submitted. A stray callback —
    // `recharge-callback.controller.ts:80` does not guard on the order's
    // status the way `store.controller.ts:316` does — must not turn that into
    // a router order for a card a desk is at this moment buying.
    const orderId = await buyAlreadySourcing();
    const before = provider.createOrderCalls;

    await settlement.advance(orderId);

    expect(provider.createOrderCalls).toBe(before);
    const row = await rowFor(orderId);
    expect(row.providerOrderId).toBeNull();
    expect(row.status).toBe('SOURCING');
    await expect(sourcingRows()).resolves.toHaveLength(1);
  });

  it('still refuses to complete once its own hold has put it back in the poller’s claim', async () => {
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    provider.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code: 'MOCK-late-2',
      pin: null,
      errorCode: null,
    });

    await settlement.advance(orderId);
    expect((await rowFor(orderId)).status).toBe('MANUAL_REVIEW');
    // MANUAL_REVIEW is in NOT_TERMINAL, so the order really is back in the
    // poller's claim — this is not a hypothetical second visit.
    await expect(settlement.pending(10)).resolves.toHaveLength(1);

    await settlement.advance(orderId);

    const row = await rowFor(orderId);
    expect(row.status).toBe('MANUAL_REVIEW');
    expect(row.secretCiphertext).toBeNull();
    await expect(
      journalLegs(`giftcard-complete:${orderId}`),
    ).resolves.toHaveLength(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('refuses a late completion after a desk delivered and the customer complained', async () => {
    // The one state where the sourcing row is DELIVERED and the order is
    // back in NOT_TERMINAL: a complaint moves the order to MANUAL_REVIEW and
    // deliberately leaves the row at DELIVERED, because the delivery did
    // happen. The customer's LOCKED is already spent by `giftcard-tier3:` at
    // that point, so a late router COMPLETED would try to debit it twice.
    await t.pool.query(
      `INSERT INTO store_brand (slug, name, category, colour, product_id)
       VALUES ($1, $2, 'Shopping', '#111111', $3)`,
      [PACK.keyword, PACK.productName, PACK.productId],
    );
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    const [broadcast] = await sourcingRows();
    await fundDesk(deskId, '20');
    const now = Date.now();
    await sourcing.accept(broadcast.id, deskId, 'accept-late-2', now);
    await sourcing.deliver(
      broadcast.id,
      deskId,
      { code: 'DESK-CODE-1', pin: null },
      'deliver-late-1',
      now,
    );
    await sourcing.complain(orderId, userId, now);
    expect((await rowFor(orderId)).status).toBe('MANUAL_REVIEW');

    await settlement.settleFrom(orderId, completedCallback('MOCK-late-3'));

    expect((await rowFor(orderId)).status).toBe('MANUAL_REVIEW');
    await expect(
      journalLegs(`giftcard-complete:${orderId}`),
    ).resolves.toHaveLength(0);
    const [row] = await sourcingRows();
    expect(row.status).toBe('DELIVERED');
    expect(row.bondReleasedAt).toBeNull();
  });
  it('leaves a cancelled, refunded order cancelled and records the conflict', async () => {
    // The sourcing is finished and the customer has their money back, so on
    // the face of it the desks are out and ordinary settlement could resume.
    // It cannot. `complete()` debits `LOCKED`, and `postDebit` compares the
    // request against the account's **aggregate** LOCKED rather than this
    // order's own lock (`posting.service.ts:131-143`) — so one other live
    // order of the same customer's is all it takes for a refunded order to
    // be paid for a second time out of somebody else's money, leaving that
    // order to settle underwater. The second buy below is the whole test.
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    const [broadcast] = await sourcingRows();

    // Nobody took it in time: the sweep refunds in full, cancels the order
    // and cancels the sourcing row.
    await sourcing.sweep(broadcast.acceptDeadlineAt.getTime() + 1);
    expect((await rowFor(orderId)).status).toBe('CANCELLED');
    expect((await sourcingRows())[0].status).toBe('CANCELLED');

    // A second, unrelated order of this customer's, with a lock of its own.
    const liveOrderId = await buyOrder('buy-2');

    await settlement.settleFrom(orderId, completedCallback('MOCK-late-4'));

    // Still cancelled. It used to become MANUAL_REVIEW, and that was a trap
    // rather than a safeguard: `sweep` keys on the sourcing row, which is
    // CANCELLED and ignored; `resolveHeldOrder` refuses any order carrying a
    // sourcing row; and MANUAL_REVIEW is in NOT_TERMINAL, so the poller
    // re-read this order from the provider every pass, forever, with no
    // route able to close it — while the customer's history flipped from
    // "Cancelled · Returned to wallet" to "Held for review · USDT safe" days
    // after they had been paid.
    expect((await rowFor(orderId)).status).toBe('CANCELLED');
    await expect(
      journalLegs(`giftcard-complete:${orderId}`),
    ).resolves.toHaveLength(0);
    // The refund is still in the customer's hands and the live order's lock
    // is still the live order's.
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '91.773154362416107383',
      LOCKED: USDT_AMOUNT,
    });
    expect((await rowFor(liveOrderId)).status).toBe('PENDING');

    // Not silently dropped, either: the provider may have issued a card we
    // paid for, and that is ours to recover.
    const audits = await t.pool.query<{ actor_id: string | null }>(
      `SELECT actor_id FROM audit_log
        WHERE entity_id = $1 AND action = 'GIFT_CARD_LATE_PROVIDER_REPORT'`,
      [orderId],
    );
    expect(audits.rows).toHaveLength(1);
    expect(audits.rows[0].actor_id).toBeNull();

    // And the SUPER_ADMIN is told the truth about the money. The old body
    // said "The customer's funds stay locked", which on a refunded order is
    // simply false.
    const adminNote = await notificationFor(adminId);
    expect(adminNote.title).toMatch(/cancelled/i);
    expect(adminNote.body).not.toMatch(/stay locked/i);
    expect(adminNote.body).toMatch(/refunded in full/i);
  });

  it('does not re-notify when the same late report arrives twice', async () => {
    // The engine retries its callback and an operator can re-fire one, and
    // CANCELLED is in neither TERMINAL nor NOT_TERMINAL, so nothing upstream
    // short-circuits the repeat. The audit row is this path's own
    // idempotency key.
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    const [broadcast] = await sourcingRows();
    await sourcing.sweep(broadcast.acceptDeadlineAt.getTime() + 1);

    await settlement.settleFrom(orderId, completedCallback('MOCK-late-5'));
    await settlement.settleFrom(orderId, completedCallback('MOCK-late-5'));

    const audits = await t.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log
        WHERE entity_id = $1 AND action = 'GIFT_CARD_LATE_PROVIDER_REPORT'`,
      [orderId],
    );
    expect(audits.rows[0].n).toBe('1');
    const notes = await t.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM notification WHERE user_id = $1`,
      [adminId],
    );
    expect(notes.rows[0].n).toBe('1');
    expect((await rowFor(orderId)).status).toBe('CANCELLED');
  });

  it('keeps a cancelled order out of the poller for good', async () => {
    // The other half of the old trap: MANUAL_REVIEW put a refunded order
    // back in `pending()`, so every sweep called `provider.readOrder` on an
    // order nobody could act on.
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    const [broadcast] = await sourcingRows();
    await sourcing.sweep(broadcast.acceptDeadlineAt.getTime() + 1);

    await settlement.settleFrom(orderId, completedCallback('MOCK-late-6'));

    await expect(settlement.pending(10)).resolves.toHaveLength(0);
  });

  it('does not rewrite a cancelled order back to PENDING', async () => {
    // A non-terminal report moves no money, so this is purely what the
    // customer's screen says — and it said "In progress · USDT safe" about
    // an order that had been refunded days earlier.
    const orderId = await buyOrder();
    await failAtRouter(orderId);
    const [broadcast] = await sourcingRows();
    await sourcing.sweep(broadcast.acceptDeadlineAt.getTime() + 1);

    await settlement.settleFrom(orderId, {
      providerOrderId: providerOrderIdFor(BUY_KEY),
      state: 'PROCESSING',
      deliveryType: 'VOUCHER',
      code: null,
      pin: null,
      errorCode: null,
    });

    expect((await rowFor(orderId)).status).toBe('CANCELLED');
    await expect(settlement.pending(10)).resolves.toHaveLength(0);
  });

  it('does not rewrite a SOURCING order back to PROCESSING', async () => {
    // "Finding a seller" is the merchant stage's word, and the engine knows
    // nothing about that stage. Reverting it to "In progress" while a desk
    // is actively buying the card tells the customer the wrong thing about
    // who has their order.
    const orderId = await buyOrder();
    await failAtRouter(orderId);

    await settlement.settleFrom(orderId, {
      providerOrderId: providerOrderIdFor(BUY_KEY),
      state: 'PROCESSING',
      deliveryType: 'VOUCHER',
      code: null,
      pin: null,
      errorCode: null,
    });

    expect((await rowFor(orderId)).status).toBe('SOURCING');
    // And the desks still hold it, untouched.
    const [row] = await sourcingRows();
    expect(row.status).toBe('BROADCAST');
  });
});
