import { eq } from 'drizzle-orm';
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
import { StorefrontService } from './storefront.service';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  ProviderOrder,
} from './fulfilment.port';
import type { GiftCardOrder } from './purchase.service';
import { PurchaseService } from './purchase.service';
import { SecretBox } from './secret-box';
import { StoreSettlementService } from './settlement.service';

/** The same pack and figures `settlement.service.spec.ts` pins. */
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

const RATE = '104.30';
const USDT_AMOUNT = '8.226845637583892617';
const EXTERNAL_LEG = '8.145349952061361457';
const REVENUE_LEG = '0.081495685522531160';
const PROVIDER_ORDER_ID = 'ORD_AB12';
const CODE = 'FLIPKART-CODE-9931';

/**
 * A provider that answers the catalogue and nothing else. `settleFrom` must
 * never call `createOrder` or `readOrder` — the callback body *is* the
 * provider's answer, and a settlement path that went back to ask would
 * defeat the whole point of being told. Both reject loudly so a test fails
 * rather than quietly passing on a second opinion.
 */
class NoReadProvider implements FulfilmentProvider {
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

  createOrder(): Promise<ProviderOrder> {
    return Promise.reject(
      new Error('settleFrom must never place an order with the provider'),
    );
  }

  readOrder(): Promise<ProviderOrder> {
    return Promise.reject(
      new Error('settleFrom must never read back from the provider'),
    );
  }
}

const SECRET_KEY = `k1:${Buffer.alloc(32, 7).toString('base64')}`;

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let notifications: NotificationService;
let purchase: PurchaseService;
let settlement: StoreSettlementService;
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

beforeEach(async () => {
  await t.reset();
  await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );

  const settings = fixedSettings();
  const provider = new NoReadProvider();
  const rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  const rates = new RateService(rateProvider, settings);
  const catalogue = new CatalogueService(provider, rates, settings);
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
    null,
    capabilities,
    new AuditService(t.db),
    settings,
  );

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

/**
 * A bought order that the engine has already accepted. The callback can only
 * ever arrive for an order that was submitted, so the `providerOrderId` is
 * written here rather than left for a submission `settleFrom` must not make.
 */
async function submittedOrder(idempotencyKey = 'buy-1'): Promise<string> {
  const order = await purchase.buy({
    userId,
    optionId: `${PACK.keyword}:${PACK.faceValueInr}`,
    shownPriceInr: PACK.priceInr,
    shownUsdt: USDT_AMOUNT,
    idempotencyKey,
  });
  await t.db
    .update(schema.giftCardOrder)
    .set({ providerOrderId: `${PROVIDER_ORDER_ID}-${idempotencyKey}` })
    .where(eq(schema.giftCardOrder.id, order.id));
  return order.id;
}

async function rowFor(id: string) {
  const [row] = await t.db
    .select()
    .from(schema.giftCardOrder)
    .where(eq(schema.giftCardOrder.id, id));
  return row;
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

async function journalsFor(idempotencyKey: string): Promise<number> {
  const res = await t.pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM ledger_transaction WHERE idempotency = $1`,
    [idempotencyKey],
  );
  return Number(res.rows[0].n);
}

function legFor(legs: Leg[], accountType: string): string | undefined {
  return legs.find((l) => l.accountType === accountType)?.amount;
}

/**
 * Every test below settles an order that exists, so a `null` here is the
 * test failing rather than a case to handle — the missing-row answer has its
 * own test at the bottom.
 */
function settled(row: GiftCardOrder | null): GiftCardOrder {
  if (!row) throw new Error('expected settleFrom to answer a row');
  return row;
}

function observed(over: Partial<ProviderOrder> = {}): ProviderOrder {
  return {
    providerOrderId: PROVIDER_ORDER_ID,
    state: 'COMPLETED',
    // The default is the common case: a code-bearing voucher. Tests about a
    // top-up override it, and the engine always reports one on a terminal
    // callback.
    deliveryType: 'VOUCHER',
    code: CODE,
    pin: 'PIN-1234',
    errorCode: null,
    ...over,
  };
}

/**
 * Settling from the engine's signed callback instead of from a poll.
 *
 * The callback body is the provider's own view of the order, handed to us
 * rather than asked for. Everything the poll path guarantees must hold here
 * too — one journal per order, terminal is terminal, the code sealed before
 * it touches a column — because the engine retries four times and an admin
 * can re-fire a callback by hand.
 */
describe('settleFrom', () => {
  it('completes an order from the callback body and stores the code sealed', async () => {
    const orderId = await submittedOrder();

    const row = settled(await settlement.settleFrom(orderId, observed()));

    expect(row.status).toBe('COMPLETED');
    const legs = await journalLegs(`giftcard-complete:${orderId}`);
    expect(legFor(legs, 'EXTERNAL')).toBe(EXTERNAL_LEG);
    expect(legFor(legs, 'REVENUE')).toBe(REVENUE_LEG);
    expect(legFor(legs, 'LOCKED')).toBe(USDT_AMOUNT);

    const stored = await rowFor(orderId);
    expect(stored.secretCiphertext).toBeTruthy();
    expect(stored.secretCiphertext).not.toBe(CODE);
    expect(JSON.stringify(stored)).not.toContain(CODE);
  });

  it('ignores a second delivery of the same callback', async () => {
    // The engine retries at 0s, 1s, 3s and 8s on anything that is not a 2xx,
    // and an admin can re-fire one by hand. A second delivery must cost
    // nothing at all.
    const orderId = await submittedOrder();

    await settlement.settleFrom(orderId, observed());
    const before = await rowFor(orderId);
    const again = settled(await settlement.settleFrom(orderId, observed()));

    expect(again.status).toBe('COMPLETED');
    expect(again.updatedAt).toEqual(before.updatedAt);
    await expect(journalsFor(`giftcard-complete:${orderId}`)).resolves.toBe(1);
  });

  it('ignores a callback that contradicts an already-terminal order', async () => {
    const orderId = await submittedOrder();
    await settlement.settleFrom(orderId, observed());

    const row = settled(
      await settlement.settleFrom(
        orderId,
        observed({ state: 'FAILED', code: null, pin: null, errorCode: 'LATE' }),
      ),
    );

    expect(row.status).toBe('COMPLETED');
    expect(row.errorCode).toBeNull();
    await expect(journalsFor(`giftcard-failed:${orderId}`)).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
    });
  });

  it('ignores a non-terminal callback', async () => {
    const orderId = await submittedOrder();

    const row = settled(
      await settlement.settleFrom(
        orderId,
        observed({ state: 'PROCESSING', code: null, pin: null }),
      ),
    );

    expect(row.status).toBe('PROCESSING');
    await expect(journalsFor(`giftcard-complete:${orderId}`)).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('refunds from a FAILED callback', async () => {
    const orderId = await submittedOrder();

    const row = settled(
      await settlement.settleFrom(
        orderId,
        observed({
          state: 'FAILED',
          code: null,
          pin: null,
          errorCode: 'OUT_OF_STOCK',
        }),
      ),
    );

    expect(row.status).toBe('FAILED');
    expect(row.errorCode).toBe('OUT_OF_STOCK');
    const legs = await journalLegs(`giftcard-failed:${orderId}`);
    expect(legFor(legs, 'LOCKED')).toBe(USDT_AMOUNT);
    expect(legFor(legs, 'AVAILABLE')).toBe(USDT_AMOUNT);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      AVAILABLE: '100.000000000000000000',
      LOCKED: '0.000000000000000000',
    });
  });

  it('holds on a MANUAL_REVIEW callback', async () => {
    const orderId = await submittedOrder();

    const row = settled(
      await settlement.settleFrom(
        orderId,
        observed({ state: 'MANUAL_REVIEW', code: null, pin: null }),
      ),
    );

    expect(row.status).toBe('MANUAL_REVIEW');
    await expect(journalsFor(`giftcard-complete:${orderId}`)).resolves.toBe(0);
    await expect(journalsFor(`giftcard-failed:${orderId}`)).resolves.toBe(0);
    // The money stays exactly where the purchase left it: the engine may yet
    // resolve this card, and refunding a customer who then receives it pays
    // twice.
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('does nothing for an order id we have no row for', async () => {
    // Review Focus 1. A callback for an order we never wrote — a stale
    // re-fire, a different environment's order id — must not throw: the
    // engine answers a non-2xx by retrying four times and then alerting, so
    // a throw turns somebody else's stale row into our incident.
    await expect(
      settlement.settleFrom('00000000-0000-4000-8000-000000000000', observed()),
    ).resolves.toBeNull();
  });

  it('never asks the provider anything', async () => {
    // The stub rejects on both provider calls, so this passing at all is the
    // assertion. Settling from a body we were handed and then going back to
    // ask would reintroduce exactly the fifteen-second wait the callback
    // exists to remove.
    const orderId = await submittedOrder();

    await expect(
      settlement.settleFrom(orderId, observed()),
    ).resolves.toMatchObject({ status: 'COMPLETED' });
  });

  /**
   * A `COMPLETED` observation with nothing to deliver.
   *
   * The engine strips secrets from every create response, including the
   * idempotency replay (`order_engine.py:229`, `include_secrets=False`), and
   * `_serialize_order` adds `code`/`pin` only for a COMPLETED order when
   * secrets are asked for. So a replayed create of an order the engine has
   * already finished answers `status: "COMPLETED"` with no `code` key at all,
   * which the adapter maps to `code: null`.
   *
   * Sealing that would debit the customer, recognise the money as revenue,
   * tell them the card is ready, and leave `/code` answering `{code: null}` —
   * terminally, because COMPLETED is terminal. The money rules exist to stop
   * exactly this, so the order stays LOCKED and non-terminal instead, and the
   * next sweep reads the order back (which *does* carry the code) and settles
   * it properly.
   */
  it('refuses to complete an order with no code, leaving the money locked', async () => {
    const orderId = await submittedOrder();

    const row = await settlement.settleFrom(orderId, observed({ code: null }));

    // Not settled: still in flight, so the sweep comes back for it.
    expect(row?.status).not.toBe('COMPLETED');
    expect(row?.secretCiphertext).toBeNull();
    // No journal, and the customer's USDT is still held rather than spent.
    await expect(journalsFor(`giftcard-complete:${orderId}`)).resolves.toBe(0);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: USDT_AMOUNT,
    });
  });

  it('completes normally when the code is present but the pin is not', async () => {
    // A pin is genuinely optional — plenty of brands issue none — so the
    // guard above must key on the code alone, not on both fields.
    const orderId = await submittedOrder();

    const row = await settlement.settleFrom(orderId, observed({ pin: null }));

    expect(settled(row).status).toBe('COMPLETED');
    await expect(journalsFor(`giftcard-complete:${orderId}`)).resolves.toBe(1);
  });
});

/**
 * The callback path for a top-up. The engine posts `status: "COMPLETED"` with
 * `delivery_type: "DIRECT_TOPUP"` and no code at all — the delivery was the
 * credit to the player's account. Settling must treat that as finished, not
 * as the codeless voucher the guard above refuses.
 */
describe('a game top-up settled from a callback', () => {
  it('settles with no code, and seals nothing', async () => {
    const orderId = await submittedOrder();
    await t.db
      .update(schema.giftCardOrder)
      .set({ gamingUid: '1700000001' })
      .where(eq(schema.giftCardOrder.id, orderId));

    // What makes this order a top-up is the engine saying so, not the player
    // ID: a UID is collected for code-delivered packs too (the test below).
    const row = settled(
      await settlement.settleFrom(
        orderId,
        observed({ deliveryType: 'DIRECT_TOPUP', code: null, pin: null }),
      ),
    );

    expect(row.status).toBe('COMPLETED');
    expect(row.deliveryType).toBe('DIRECT_TOPUP');
    expect(row.secretCiphertext).toBeNull();
    await expect(journalsFor(`giftcard-complete:${orderId}`)).resolves.toBe(1);
    await expect(balances.balances(accountId)).resolves.toMatchObject({
      LOCKED: '0.000000000000000000',
    });
  });

  /**
   * The regression. Rooter sells `free-fire-diamonds` as a Google Play redeem
   * code — the pack is labelled `100 Diamonds ~ 80 GPRC` — and asks for a
   * player UID anyway, so the engine answers `VOUCHER` *with* a code on an
   * order that carries one.
   *
   * Settled by the old `gamingUid !== null` test, such an order sealed its
   * code and then had the reveal route refuse it forever, while the customer
   * was told to go and look in a game nothing had been sent to.
   */
  it('seals the code when a UID-bearing order was delivered as a voucher', async () => {
    const orderId = await submittedOrder();
    await t.db
      .update(schema.giftCardOrder)
      .set({ gamingUid: '1774962842' })
      .where(eq(schema.giftCardOrder.id, orderId));

    const row = settled(
      await settlement.settleFrom(
        orderId,
        observed({ deliveryType: 'VOUCHER', code: 'GPRC-49U3L4340Y6G9RA2' }),
      ),
    );

    expect(row.status).toBe('COMPLETED');
    expect(row.deliveryType).toBe('VOUCHER');
    expect(row.secretCiphertext).not.toBeNull();
    await expect(journalsFor(`giftcard-complete:${orderId}`)).resolves.toBe(1);
  });

  /**
   * The other half of the same mistake: a voucher that carries a UID and
   * arrives with no code is still a voucher owing a code, so it must hold
   * with the funds LOCKED rather than seal an order with nothing to reveal.
   */
  it('holds a UID-bearing voucher that completed with no code', async () => {
    const orderId = await submittedOrder();
    await t.db
      .update(schema.giftCardOrder)
      .set({ gamingUid: '1774962842' })
      .where(eq(schema.giftCardOrder.id, orderId));

    const row = settled(
      await settlement.settleFrom(
        orderId,
        observed({ deliveryType: 'VOUCHER', code: null, pin: null }),
      ),
    );

    expect(row.status).not.toBe('COMPLETED');
    expect(row.secretCiphertext).toBeNull();
    await expect(journalsFor(`giftcard-complete:${orderId}`)).resolves.toBe(0);
  });
});
