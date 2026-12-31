import { eq } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import * as schema from '../db/schema';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { NotificationService } from '../notifications/notification.service';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import {
  fixedSettings,
  PLATFORM_SETTINGS,
} from '../settings/platform-settings';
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
import { StoreSettlementService } from './settlement.service';
import { SourcingService } from './sourcing.service';
import { StorefrontService } from './storefront.service';
import { VaultService } from './vault.service';

/**
 * The three tiers, in order, against one real database.
 *
 * Every piece of this is already unit-tested somewhere else — the vault sale
 * in `vault-sale.spec.ts`, the router's settlement in
 * `settlement.service.spec.ts`, the desks' half in `sourcing.spec.ts`. What
 * none of them can show is the *order*: that one card in our own stock keeps
 * the router out of it entirely, that an empty vault falls through to the
 * router, and that a router that cannot fill the order hands it to the desks
 * rather than to a refund.
 *
 * So this suite builds all three tiers once, over one brand at one
 * denomination, and walks a customer down them. The services are the real
 * ones and PostgreSQL is real (CLAUDE.md money rule 4); the only stub is the
 * provider itself, which stands in for the Rooter engine and counts what it
 * was asked to do.
 *
 * Every test asserts the money as well as the status. A status alone cannot
 * tell a completed order from one that completed while the customer's USDT
 * is still sitting in `LOCKED`.
 */

const SECRET_KEY = `k1:${Buffer.alloc(32, 7).toString('base64')}`;
const FINGERPRINT_KEY = Buffer.alloc(32, 9).toString('base64');

const RATE = '100.00';
const OPENING = '100';

/**
 * The router's Amazon ₹500. Its price and cost are what the COMPLETED
 * journal splits on: 495.00 / 100.00 is the customer's debit, 470.00 / 100.00
 * is what the provider is owed, and the margin is the subtraction of the two
 * rather than a third division.
 */
const ROUTER_PRICE = '495.00';
const ROUTER_COST = '470.00';
const ROUTER_USDT = '4.950000000000000000';
const EXTERNAL_LEG = '4.700000000000000000';
const REVENUE_LEG = '0.250000000000000000';

/** Our own stock of the same card, cheaper — which is why the vault wins. */
const VAULT_PRICE = '480.00';
const VAULT_USDT = '4.800000000000000000';

/** The customer's balance after each tier's debit, from an opening 100. */
const AFTER_ROUTER_DEBIT = '95.050000000000000000';
const AFTER_VAULT_DEBIT = '95.200000000000000000';
const FULL = '100.000000000000000000';
const ZERO = '0.000000000000000000';

const BUY_KEY = 'buy-1';

/**
 * The merchant stage's ceiling: five minutes to take the order, ten more to
 * hand over a code. Read off the shipped defaults rather than pinned through
 * `fixedSettings`, because "fifteen minutes" is the claim being made — a test
 * that set its own windows would prove only that it can add up its own
 * numbers.
 *
 * Derived from the registry rather than copied out of it. They were literals
 * under this same comment for a while, which is a claim about where a number
 * came from that nothing checked: moving a default would have left the
 * comment true and the test passing against the old figure.
 */
function defaultWindowMs(
  key: 'tier3AcceptWindowSec' | 'tier3DeliverWindowSec',
) {
  return Number(PLATFORM_SETTINGS[`giftcard.${key}`].default) * 1000;
}

const ACCEPT_WINDOW_MS = defaultWindowMs('tier3AcceptWindowSec');
const DELIVER_WINDOW_MS = defaultWindowMs('tier3DeliverWindowSec');
const MERCHANT_STAGE_MS = ACCEPT_WINDOW_MS + DELIVER_WINDOW_MS;

const PACK = {
  packId: 1,
  productId: 11,
  productName: 'Amazon Gift Card',
  keyword: 'amazon',
  label: '₹500',
  faceValueInr: '500.00',
  priceInr: ROUTER_PRICE,
  costInr: ROUTER_COST,
  inStock: true,
  requiresUid: false,
  uidLabel: null,
};

/**
 * The Rooter engine, stubbed and counted.
 *
 * `createOrder` replays by idempotency key the way the real adapters do, and
 * `respond` pins what a given provider order settles to. `calls` is the point
 * of the stub for this suite: tier 1 must leave it empty, and an empty array
 * is a claim no amount of status checking can make for you.
 */
class StubRouter implements FulfilmentProvider {
  private readonly responses = new Map<string, ProviderOrder>();

  /** Every order-placing or order-reading call, in the order they arrived. */
  readonly calls: string[] = [];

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
              inStock: PACK.inStock,
            },
          ],
        },
      ],
      isStale: false,
      syncedAt: new Date(),
    });
  }

  packForOrder(packId: number): Promise<PackForOrder | null> {
    return Promise.resolve(packId === PACK.packId ? PACK : null);
  }

  createOrder(req: { idempotencyKey: string }): Promise<ProviderOrder> {
    this.calls.push(`createOrder:${req.idempotencyKey}`);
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
    this.calls.push(`readOrder:${providerOrderId}`);
    const found = this.responses.get(providerOrderId);
    if (!found) {
      return Promise.reject(
        new Error(`StubRouter has no response for ${providerOrderId}`),
      );
    }
    return Promise.resolve(found);
  }

  respond(
    providerOrderId: string,
    order: Omit<ProviderOrder, 'providerOrderId' | 'deliveryType'>,
  ): void {
    this.responses.set(providerOrderId, {
      providerOrderId,
      ...order,
      deliveryType: order.state === 'COMPLETED' ? 'VOUCHER' : null,
    });
  }
}

/** Deterministic, so a test can pin a response before the order exists. */
function providerOrderIdFor(idempotencyKey: string): string {
  return `prov-${idempotencyKey}`;
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let router: StubRouter;
let vault: VaultService;
let purchase: PurchaseService;
let settlement: StoreSettlementService;
let sourcing: SourcingService;
let buyerId: string;
let buyerAccount: string;
let deskId: string;
let deskAccount: string;
let operatorId: string;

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
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );

  // Markup off so the figures above are the provider's own, and tier 3 on —
  // the staging switch, which production keeps at 0.
  const settings = fixedSettings({
    'giftcard.markupBps': 0,
    'giftcard.tier3Enabled': 1,
  });
  const rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  const rates = new RateService(rateProvider, settings);
  const notifications = new NotificationService(t.db);

  router = new StubRouter();
  const catalogue = new CatalogueService(router, rates, settings);
  const registry = new BrandRegistryService(t.db, router);
  vault = new VaultService(
    t.db,
    registry,
    catalogue,
    new SecretBox(SECRET_KEY),
    new CodeFingerprint(FINGERPRINT_KEY),
    new AuditService(t.db),
    settings,
  );
  // The whole chain, wired as production wires it: one storefront that reads
  // both our own stock and the router's, one settlement that falls back to
  // the desks, one sourcing service on the same settings as the service that
  // broadcasts into it.
  purchase = new PurchaseService(
    t.db,
    new StorefrontService(catalogue, vault),
    vault,
    rates,
    capabilities,
    posting,
    accounts,
    new AuditService(t.db),
    notifications,
    settings,
  );
  settlement = new StoreSettlementService(
    t.db,
    router,
    new SecretBox(SECRET_KEY),
    posting,
    notifications,
    null,
    capabilities,
    new AuditService(t.db),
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
    notifications,
    settings,
  );

  await registry.syncFromCatalogue();

  buyerId = await seedUser(t.pool, 'shopper@example.test');
  deskId = await seedUser(t.pool, 'desk@example.test');
  operatorId = await seedUser(t.pool, 'operator@example.test');
  buyerAccount = await accounts.ensureAccount(buyerId, 'USDT');
  deskAccount = await accounts.ensureAccount(deskId, 'USDT');

  await capabilities.grant(buyerId, 'GIFT_CARD', {
    actorId: null,
    reason: 'customer onboarding',
  });
  // Tier 3 only exists for a desk an admin approved, and a desk can only
  // take an order it can bond against — so it is funded like the customer.
  await capabilities.grant(deskId, 'GIFT_CARD_SOURCE', {
    actorId: null,
    reason: 'trusted desk',
  });
  for (const [n, account] of [buyerAccount, deskAccount].entries()) {
    await posting.post({
      idempotencyKey: `fund-${n}`,
      memo: 'opening balance',
      lines: [
        {
          accountId: account,
          accountType: 'AVAILABLE',
          direction: 'CREDIT',
          amount: OPENING,
          assetSymbol: 'USDT',
        },
        {
          accountType: 'EXTERNAL',
          direction: 'DEBIT',
          amount: OPENING,
          assetSymbol: 'USDT',
        },
      ],
    });
  }
});

afterAll(async () => {
  await t.close();
});

/** One Amazon ₹500 on our own shelf, priced under the router's ₹495. */
async function loadVaultStock(code = 'VAULT-AMZN-0001') {
  await vault.loadBatch({
    brandSlug: PACK.keyword,
    faceValueInr: PACK.faceValueInr,
    costInr: '450.00',
    priceInr: VAULT_PRICE,
    codes: code,
    actorId: operatorId,
  });
}

/**
 * The customer buys the one option this store carries, at whatever the
 * cheapest tier currently quotes. The price is passed in rather than read
 * back, because `buy` refuses a mismatch exactly — which makes the figure
 * the caller names a statement about *which tier served them*.
 */
function buy(priceInr: string, usdtAmount: string) {
  return purchase.buy({
    userId: buyerId,
    optionId: `${PACK.keyword}:${PACK.faceValueInr}`,
    shownPriceInr: priceInr,
    shownUsdt: usdtAmount,
    idempotencyKey: BUY_KEY,
  });
}

async function orderRow(id: string) {
  const [row] = await t.db
    .select()
    .from(schema.giftCardOrder)
    .where(eq(schema.giftCardOrder.id, id));
  return row;
}

async function sourcingRowFor(orderId: string) {
  const [row] = await t.db
    .select()
    .from(schema.giftCardSourcing)
    .where(eq(schema.giftCardSourcing.orderId, orderId));
  return row;
}

async function vaultCardCount(): Promise<number> {
  const res = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM vault_card`,
  );
  return Number(res.rows[0].n);
}

interface Leg {
  accountType: string;
  direction: string;
  amount: string;
}

/**
 * Every leg of one journal, sorted by account type.
 *
 * Sorted here rather than in SQL: `account_type` is a PostgreSQL enum, so
 * `ORDER BY` on it sorts by declaration order, which is an ordering a reader
 * of this file cannot see and a later migration could change.
 */
async function legsFor(idempotencyKey: string): Promise<Leg[]> {
  const res = await t.pool.query<Leg>(
    `SELECT e.account_type AS "accountType", e.direction, e.amount::text AS amount
       FROM ledger_entry e
       JOIN ledger_transaction x ON x.id = e.transaction_id
      WHERE x.idempotency = $1`,
    [idempotencyKey],
  );
  return res.rows.sort((a, b) => a.accountType.localeCompare(b.accountType));
}

/**
 * The router takes the order and cannot fill it. Pinned before the first
 * `advance`, so the create reply is itself the FAILED observation and one
 * pass settles it.
 */
async function failAtRouter(orderId: string) {
  router.respond(providerOrderIdFor(BUY_KEY), {
    state: 'FAILED',
    code: null,
    pin: null,
    errorCode: 'OUT_OF_STOCK',
  });
  await settlement.advance(orderId);
}

describe('tier 1: our own vault', () => {
  it('serves from the vault when we hold the card, and never asks the router', async () => {
    await loadVaultStock();

    // ₹480 is our own shelf price. Had the vault been skipped the storefront
    // would have quoted the router's ₹495 and this purchase would have been
    // refused as a price change — so the figure itself names the tier.
    const order = await buy(VAULT_PRICE, VAULT_USDT);

    expect(order.status).toBe('COMPLETED');
    expect(order.source).toBe('VAULT');
    // The whole point of tier 1: the order was finished by the purchase
    // itself. Nothing was submitted and nothing was read back, so no card was
    // ever bought from the router for an order our own shelf filled.
    //
    // `calls` records order-placing and order-reading only — `catalogue()`
    // and `packForOrder()` really are called, because the storefront prices
    // every option against the router's catalogue before the vault wins on
    // price. Those are questions about a price list, not about an order, and
    // widening `calls` to cover them would make this assertion unwritable.
    expect(router.calls).toEqual([]);

    // A card paid for outside this platform owes nobody, so there is no lock
    // to wait on and no EXTERNAL leg — the payment is revenue on the spot.
    await expect(legsFor(`giftcard:${BUY_KEY}`)).resolves.toEqual([
      { accountType: 'AVAILABLE', direction: 'DEBIT', amount: VAULT_USDT },
      { accountType: 'REVENUE', direction: 'CREDIT', amount: VAULT_USDT },
    ]);
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: AFTER_VAULT_DEBIT,
      LOCKED: ZERO,
    });

    const [card] = await t.db.select().from(schema.vaultCard);
    expect(card.status).toBe('SOLD');
    expect(card.soldOrderId).toBe(order.id);
  });
});

describe('tier 2: the router', () => {
  it('buys from the router when the vault is empty', async () => {
    expect(await vaultCardCount()).toBe(0);

    // ₹495 is the router's price, and it is the only price on offer now that
    // our own shelf is bare.
    const order = await buy(ROUTER_PRICE, ROUTER_USDT);
    expect(order.status).toBe('PENDING');
    expect(order.source).toBe('PROVIDER');
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: AFTER_ROUTER_DEBIT,
      LOCKED: ROUTER_USDT,
    });

    router.respond(providerOrderIdFor(BUY_KEY), {
      state: 'COMPLETED',
      code: 'ROUTER-AMZN-0001',
      pin: null,
      errorCode: null,
    });
    await settlement.advance(order.id);

    expect((await orderRow(order.id)).status).toBe('COMPLETED');
    // The order really was placed with the router, exactly once.
    expect(router.calls).toContain(`createOrder:${BUY_KEY}`);

    // The lock splits into what the provider is owed and what we kept, and
    // nothing is left behind in LOCKED.
    await expect(legsFor(`giftcard-complete:${order.id}`)).resolves.toEqual([
      { accountType: 'EXTERNAL', direction: 'CREDIT', amount: EXTERNAL_LEG },
      { accountType: 'LOCKED', direction: 'DEBIT', amount: ROUTER_USDT },
      { accountType: 'REVENUE', direction: 'CREDIT', amount: REVENUE_LEG },
    ]);
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: AFTER_ROUTER_DEBIT,
      LOCKED: ZERO,
    });

    // Nothing was taken off our own shelf: the vault is still empty and the
    // desks were never involved.
    expect(await vaultCardCount()).toBe(0);
    await expect(sourcingRowFor(order.id)).resolves.toBeUndefined();
  });
});

describe('tier 3: the merchant desks', () => {
  it('reaches a desk when the vault is empty and the router fails', async () => {
    expect(await vaultCardCount()).toBe(0);
    const order = await buy(ROUTER_PRICE, ROUTER_USDT);

    await failAtRouter(order.id);

    // The order really did go to the router first and come back refused —
    // this is the fallback path, not the purchase-time offer, which could
    // not have fired here because the router lists the pack in stock.
    expect(router.calls).toContain(`createOrder:${BUY_KEY}`);

    // Broadcast, not refunded: the customer still gets their card, and the
    // USDT the purchase locked is exactly what a desk bonds against.
    const failed = await orderRow(order.id);
    expect(failed.status).toBe('SOURCING');
    // The router's own reason is kept — SOURCING alone does not say which
    // of the three tiers gave up.
    expect(failed.errorCode).toBe('OUT_OF_STOCK');
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: AFTER_ROUTER_DEBIT,
      LOCKED: ROUTER_USDT,
    });
    const broadcast = await sourcingRowFor(order.id);
    expect(broadcast.status).toBe('BROADCAST');
    expect(broadcast.merchantUserId).toBeNull();

    const now = Date.now();
    expect(await sourcing.feed(deskId, now)).toHaveLength(1);

    await sourcing.accept(broadcast.id, deskId, `accept:${broadcast.id}`, now);
    // The desk put its own money behind the promise before it went shopping.
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: AFTER_ROUTER_DEBIT,
      BONDED: ROUTER_USDT,
    });

    await sourcing.deliver(
      broadcast.id,
      deskId,
      { code: 'AMZN-TEST-CODE' },
      `deliver:${broadcast.id}`,
      now,
    );

    expect((await orderRow(order.id)).status).toBe('COMPLETED');
    expect((await sourcingRowFor(order.id)).status).toBe('DELIVERED');

    // The customer's lock is spent, in full, in one journal.
    await expect(legsFor(`giftcard-tier3:${order.id}`)).resolves.toEqual([
      { accountType: 'AVAILABLE', direction: 'CREDIT', amount: ROUTER_USDT },
      { accountType: 'LOCKED', direction: 'DEBIT', amount: ROUTER_USDT },
    ]);
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: AFTER_ROUTER_DEBIT,
      LOCKED: ZERO,
    });
    // Paid the whole price — the commission is zero until the client sets
    // it — and the bond stays posted through the complaint window.
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: FULL,
      BONDED: ROUTER_USDT,
    });

    // And the card the customer can reveal is the desk's, sealed.
    const row = await orderRow(order.id);
    expect(JSON.stringify(row)).not.toContain('AMZN-TEST-CODE');
    expect(
      JSON.parse(
        new SecretBox(SECRET_KEY).open({
          ciphertext: row.secretCiphertext!,
          nonce: row.secretNonce!,
          tag: row.secretTag!,
          keyId: row.secretKeyId!,
        }),
      ),
    ).toMatchObject({ code: 'AMZN-TEST-CODE' });
  });

  it('refunds in full when no desk takes it within fifteen minutes', async () => {
    const order = await buy(ROUTER_PRICE, ROUTER_USDT);
    const broadcastAt = Date.now();
    await failAtRouter(order.id);
    const broadcast = await sourcingRowFor(order.id);

    const result = await sourcing.sweep(broadcastAt + MERCHANT_STAGE_MS + 1);

    expect(result.cancelled).toEqual([broadcast.id]);
    expect((await orderRow(order.id)).status).toBe('CANCELLED');
    // PRD §6.9: the clock returns the money to where it started. Every USDT
    // of it, with nothing stranded in LOCKED behind a cancelled order.
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: FULL,
      LOCKED: ZERO,
    });
  });

  it('returns the bond untouched when the desk that took it never delivered', async () => {
    const order = await buy(ROUTER_PRICE, ROUTER_USDT);
    const broadcastAt = Date.now();
    await failAtRouter(order.id);
    const broadcast = await sourcingRowFor(order.id);

    // Taken a second before the accept window shuts, which is what makes the
    // merchant stage fifteen minutes rather than ten: the delivery clock
    // starts when the desk accepts, not when the order broadcast. So the
    // latest a desk can still be working is its own deadline, and that is
    // bounded by the two windows added together.
    const acceptedAt = broadcastAt + ACCEPT_WINDOW_MS - 1_000;
    await sourcing.accept(
      broadcast.id,
      deskId,
      `accept:${broadcast.id}`,
      acceptedAt,
    );
    const deliverDeadline = acceptedAt + DELIVER_WINDOW_MS;
    expect((await sourcingRowFor(order.id)).deliverDeadlineAt!.getTime()).toBe(
      deliverDeadline,
    );
    expect(deliverDeadline).toBeLessThanOrEqual(
      broadcastAt + MERCHANT_STAGE_MS,
    );

    // A millisecond before that deadline the desk is still working, and
    // nothing has moved back to anybody.
    await expect(sourcing.sweep(deliverDeadline - 1)).resolves.toMatchObject({
      cancelled: [],
    });
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      LOCKED: ROUTER_USDT,
    });
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      BONDED: ROUTER_USDT,
    });

    const result = await sourcing.sweep(broadcastAt + MERCHANT_STAGE_MS + 1);

    expect(result.cancelled).toEqual([broadcast.id]);
    expect((await orderRow(order.id)).status).toBe('CANCELLED');
    await expect(balances.balances(buyerAccount)).resolves.toMatchObject({
      AVAILABLE: FULL,
      LOCKED: ZERO,
    });
    // PRD §6.9 again, from the desk's side: a missed clock is not a penalty,
    // so the bond comes back whole and the desk is no worse off than if it
    // had never looked at the feed.
    await expect(balances.balances(deskAccount)).resolves.toMatchObject({
      AVAILABLE: FULL,
      BONDED: ZERO,
    });
  });
});
