import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import { PaymentInstructionService } from '../payment/payment-instruction.service';
import { PaymentMethodService } from '../payment/payment-method.service';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import {
  makeTestDb,
  seedAsset,
  seedMerchant,
  seedUser,
  type TestDb,
} from '../ledger/test-db';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { AbandonmentService } from './abandonment.service';
import { AssignmentService } from './assignment.service';
import { EligibilityService } from './eligibility.service';
import { OrderFeedService } from './order-feed.service';
import { OrderService } from './order.service';
import { QuoteService } from './quote.service';

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let quotes: QuoteService;
let orders: OrderService;
let assignments: AssignmentService;
let eligibility: EligibilityService;
let feed: OrderFeedService;
let customerId: string;
let customerAccount: string;
let merchantId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
  capabilities = new CapabilityService(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  await seedAsset(t.pool);
  const settings = fixedSettings();
  const provider = new MockRateProvider();
  provider.next('100.00');
  quotes = new QuoteService(t.db, new RateService(provider), settings);
  orders = new OrderService(
    t.db,
    quotes,
    posting,
    accounts,
    new AbandonmentService(t.db, settings),
  );
  eligibility = new EligibilityService(
    t.db,
    quotes,
    balances,
    capabilities,
    accounts,
    settings,
  );
  assignments = new AssignmentService(
    t.db,
    quotes,
    eligibility,
    posting,
    accounts,
    settings,
  );
  feed = new OrderFeedService(t.db, quotes, eligibility, settings);

  customerId = await seedUser(t.pool, 'customer@example.test');
  customerAccount = await accounts.ensureAccount(customerId, 'USDT');
  await fund(customerAccount, '1000', 'customer-funds');

  const m = await seedMerchant(t.pool, 'merchant@example.test');
  merchantId = m.userId;
  const merchantAccount = await accounts.ensureAccount(merchantId, 'USDT');
  await fund(merchantAccount, '1000', 'merchant-funds');
  await capabilities.grant(merchantId, 'P2P_SELL', {
    actorId: null,
    reason: 'merchant onboarding',
  });
});

afterAll(async () => {
  await t.close();
});

async function fund(accountId: string, amount: string, key: string) {
  await posting.post({
    idempotencyKey: key,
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

async function sellOrder(key = 'order-1') {
  const quote = await quotes.create({
    userId: customerId,
    side: 'SELL',
    usdtAmount: '100',
  });
  return orders.confirm(quote.id, customerId, key);
}

describe('what a merchant may accept (PRD §6.7)', () => {
  it('offers an order the merchant can take', async () => {
    const order = await sellOrder();

    const offered = await feed.availableFor(merchantId);

    expect(offered.map((o) => o.orderId)).toEqual([order.id]);
  });

  /** Money crosses the boundary as strings (PRD §5.1). */
  it('states the snapshot and the obligation as strings', async () => {
    await sellOrder();

    const [offered] = await feed.availableFor(merchantId);

    expect(offered.usdtAmount).toBe('100.000000000000000000');
    expect(offered.inrAmount).toBe('9700.00');
    expect(typeof offered.obligationUsdt).toBe('string');
  });

  /** Review Focus #1 — the same refusal the engine makes, made earlier. */
  it('never offers a merchant their own order', async () => {
    await t.pool.query(
      `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
       VALUES ($1, 'own-desk', 'ACTIVE', true, true)`,
      [customerId],
    );
    await capabilities.grant(customerId, 'P2P_SELL', {
      actorId: null,
      reason: 'merchant onboarding',
    });
    await sellOrder();

    expect(await feed.availableFor(customerId)).toEqual([]);
  });

  /**
   * Review Focus #2. A feed that lists what cannot be accepted costs the
   * merchant a wasted request and costs us their trust in the queue.
   */
  it('omits an order already assigned', async () => {
    const order = await sellOrder();
    await assignments.accept(order.id, merchantId, 'a-1');

    const other = await seedMerchant(t.pool, 'other@example.test');
    const otherAccount = await accounts.ensureAccount(other.userId, 'USDT');
    await fund(otherAccount, '1000', 'other-funds');
    await capabilities.grant(other.userId, 'P2P_SELL', {
      actorId: null,
      reason: 'merchant onboarding',
    });

    expect(await feed.availableFor(other.userId)).toEqual([]);
  });

  it('omits an order past its search window', async () => {
    const order = await sellOrder();
    await t.pool.query(
      `UPDATE p2p_order SET broadcast_at = now() - interval '10 minutes' WHERE id = $1`,
      [order.id],
    );

    expect(await feed.availableFor(merchantId)).toEqual([]);
  });

  it('omits a side the merchant has no capability for', async () => {
    await sellOrder();
    await capabilities.deny(merchantId, 'P2P_SELL', {
      actorId: null,
      reason: 'risk hold',
    });

    expect(await feed.availableFor(merchantId)).toEqual([]);
  });

  it('omits an order the merchant cannot afford', async () => {
    const poor = await seedMerchant(t.pool, 'poor@example.test');
    await accounts.ensureAccount(poor.userId, 'USDT');
    await capabilities.grant(poor.userId, 'P2P_SELL', {
      actorId: null,
      reason: 'merchant onboarding',
    });
    await sellOrder();

    expect(await feed.availableFor(poor.userId)).toEqual([]);
  });

  it('offers nothing to someone who is not a merchant', async () => {
    await sellOrder();
    const stranger = await seedUser(t.pool, 'stranger@example.test');

    expect(await feed.availableFor(stranger)).toEqual([]);
  });

  it('lists the oldest broadcast first', async () => {
    const first = await sellOrder('order-a');
    const second = await sellOrder('order-b');
    await t.pool.query(
      `UPDATE p2p_order SET broadcast_at = now() - interval '30 seconds' WHERE id = $1`,
      [first.id],
    );

    const offered = await feed.availableFor(merchantId);

    expect(offered.map((o) => o.orderId)).toEqual([first.id, second.id]);
  });
});

describe('reading one order (PRD §13.5)', () => {
  it('shows the customer their own order with its snapshot', async () => {
    const order = await sellOrder();

    const detail = await feed.detail(order.id, customerId);

    expect(detail.orderId).toBe(order.id);
    expect(detail.status).toBe('AWAITING_MERCHANT');
    expect(detail.usdtAmount).toBe('100.000000000000000000');
    expect(detail.role).toBe('CUSTOMER');
  });

  it('shows the assigned merchant the same order', async () => {
    const order = await sellOrder();
    await assignments.accept(order.id, merchantId, 'a-1');

    const detail = await feed.detail(order.id, merchantId);

    expect(detail.role).toBe('MERCHANT');
    expect(detail.status).toBe('ACCEPTED');
  });

  /** An order id is not a capability. */
  it('refuses a stranger', async () => {
    const order = await sellOrder();
    const stranger = await seedUser(t.pool, 'stranger@example.test');

    await expect(feed.detail(order.id, stranger)).rejects.toThrow(
      /not yours|forbidden/i,
    );
  });

  it('refuses a merchant who did not win the order', async () => {
    const order = await sellOrder();
    const other = await seedMerchant(t.pool, 'other@example.test');

    await expect(feed.detail(order.id, other.userId)).rejects.toThrow(
      /not yours|forbidden/i,
    );
  });

  it('refuses an order that does not exist', async () => {
    await expect(
      feed.detail('00000000-0000-0000-0000-000000000000', customerId),
    ).rejects.toThrow(/does not exist/i);
  });
});

describe('the orders I am party to (PRD §13.5)', () => {
  it('lists orders where I am the customer', async () => {
    const order = await sellOrder();

    const mine = await feed.minePaged(customerId);

    expect(mine.map((o) => o.orderId)).toEqual([order.id]);
    expect(mine[0].role).toBe('CUSTOMER');
  });

  it('lists orders where I am the assigned merchant', async () => {
    const order = await sellOrder();
    await assignments.accept(order.id, merchantId, 'accept-1');

    const mine = await feed.minePaged(merchantId);

    expect(mine.map((o) => o.orderId)).toEqual([order.id]);
    expect(mine[0].role).toBe('MERCHANT');
  });

  it('never lists an order I am not party to', async () => {
    await sellOrder();
    const stranger = await seedUser(t.pool, 'stranger@example.test');

    expect(await feed.minePaged(stranger)).toEqual([]);
  });

  /**
   * The screen used to ask for one page and stop, so a desk past its first
   * 50 orders could not reach the rest of its own history.
   */
  it('walks past the first page on the cursor', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push((await sellOrder(`page-${i}`)).id);
    }

    const first = await feed.minePaged(customerId, 2);
    expect(first).toHaveLength(2);

    const second = await feed.minePaged(customerId, 2, {
      updatedAt: first[1].updatedAt,
      orderId: first[1].orderId,
    });
    const third = await feed.minePaged(customerId, 2, {
      updatedAt: second[1].updatedAt,
      orderId: second[1].orderId,
    });

    const walked = [...first, ...second, ...third].map((o) => o.orderId);
    // Every order, once: no row skipped and none served twice.
    expect(walked).toHaveLength(5);
    expect(new Set(walked).size).toBe(5);
    expect([...walked].sort()).toEqual([...ids].sort());
  });

  /** A cursor is a position, not a filter: the page after the last is empty. */
  it('returns nothing after the final row', async () => {
    const order = await sellOrder();
    const [only] = await feed.minePaged(customerId, 10);

    expect(
      await feed.minePaged(customerId, 10, {
        updatedAt: only.updatedAt,
        orderId: only.orderId,
      }),
    ).toEqual([]);
    expect(only.orderId).toBe(order.id);
  });
});

describe('the payee instruction on an order (PRD §6.3/§6.4)', () => {
  it('is null until a payee is bound', async () => {
    const order = await sellOrder();

    const detail = await feed.detail(order.id, customerId);

    expect(detail.payeeInstruction).toBeNull();
  });

  it('shows the bound payee destination in full to a party', async () => {
    const methods = new PaymentMethodService(t.db, new AuditService(t.db));
    await methods.add(customerId, {
      type: 'BANK',
      label: 'HDFC',
      holderName: 'Aarav Sharma',
      accountNumber: '50100123456789',
      ifsc: 'HDFC0001234',
    });
    const bound = new OrderService(
      t.db,
      quotes,
      posting,
      accounts,
      new AbandonmentService(t.db, fixedSettings()),
      undefined,
      new PaymentInstructionService(t.db),
    );
    const quote = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });
    const order = await bound.confirm(quote.id, customerId, 'bound-1');

    const detail = await feed.detail(order.id, customerId);

    expect(detail.payeeInstruction).not.toBeNull();
    expect(detail.payeeInstruction?.type).toBe('BANK');
    expect(detail.payeeInstruction?.accountNumber).toBe('50100123456789');
    expect(detail.payeeInstruction?.ifsc).toBe('HDFC0001234');
    expect(detail.payeeInstruction?.payeeUserId).toBe(customerId);
  });
});

/**
 * The merchant's own pause switch, enforced.
 *
 * `buy_enabled` and `sell_enabled` were set when a desk opened and read back
 * for display, and nothing in the engine consulted them: a desk flagged
 * closed was still offered orders and could still win them. The check lives
 * in `EligibilityService`, which is why one addition covers both the feed
 * and the accept — the feed treats a throw from there as "do not offer".
 */
describe('a desk that has paused itself', () => {
  it('is offered no orders on the side it closed', async () => {
    await sellOrder();
    expect(await feed.availableFor(merchantId)).toHaveLength(1);

    await t.pool.query(
      `UPDATE merchant_profile SET sell_enabled = false WHERE user_id = $1`,
      [merchantId],
    );

    expect(await feed.availableFor(merchantId)).toEqual([]);
  });

  /** Closing one side must not close the other. */
  it('still sees the side it left open', async () => {
    await sellOrder();
    await t.pool.query(
      `UPDATE merchant_profile SET buy_enabled = false WHERE user_id = $1`,
      [merchantId],
    );

    expect(await feed.availableFor(merchantId)).toHaveLength(1);
  });

  it('cannot accept an order on a side it closed', async () => {
    const order = await sellOrder();
    await t.pool.query(
      `UPDATE merchant_profile SET sell_enabled = false WHERE user_id = $1`,
      [merchantId],
    );

    await expect(eligibility.check(merchantId, order)).rejects.toThrow(
      /not accepting sell orders/i,
    );
  });

  it('is offered orders again once it resumes', async () => {
    await sellOrder();
    await t.pool.query(
      `UPDATE merchant_profile SET sell_enabled = false WHERE user_id = $1`,
      [merchantId],
    );
    expect(await feed.availableFor(merchantId)).toEqual([]);

    await t.pool.query(
      `UPDATE merchant_profile SET sell_enabled = true WHERE user_id = $1`,
      [merchantId],
    );

    expect(await feed.availableFor(merchantId)).toHaveLength(1);
  });
});

/**
 * A desk's own size appetite.
 *
 * Same place as the pause flags, for the same reason: the feed treats a
 * throw from `EligibilityService` as "do not offer it", so the list and the
 * accept cannot disagree about what this desk will take.
 */
describe('a desk that limits the order sizes it takes', () => {
  it('is not offered an order below its floor', async () => {
    await sellOrder(); // 100 USDT
    expect(await feed.availableFor(merchantId)).toHaveLength(1);

    await t.pool.query(
      `UPDATE merchant_profile SET min_order_usdt = 200 WHERE user_id = $1`,
      [merchantId],
    );

    expect(await feed.availableFor(merchantId)).toEqual([]);
  });

  it('is not offered an order above its ceiling', async () => {
    await sellOrder();
    await t.pool.query(
      `UPDATE merchant_profile SET max_order_usdt = 50 WHERE user_id = $1`,
      [merchantId],
    );

    expect(await feed.availableFor(merchantId)).toEqual([]);
  });

  it('is offered an order inside its range', async () => {
    await sellOrder();
    await t.pool.query(
      `UPDATE merchant_profile
       SET min_order_usdt = 50, max_order_usdt = 500
       WHERE user_id = $1`,
      [merchantId],
    );

    expect(await feed.availableFor(merchantId)).toHaveLength(1);
  });

  it('cannot accept an order outside its range', async () => {
    const order = await sellOrder();
    await t.pool.query(
      `UPDATE merchant_profile SET max_order_usdt = 50 WHERE user_id = $1`,
      [merchantId],
    );

    await expect(eligibility.check(merchantId, order)).rejects.toThrow(
      /does not take orders above 50/i,
    );
  });

  /** Null is "no opinion", not "take nothing". */
  it('takes anything the platform allows when it has set no limits', async () => {
    await sellOrder();
    await t.pool.query(
      `UPDATE merchant_profile
       SET min_order_usdt = NULL, max_order_usdt = NULL
       WHERE user_id = $1`,
      [merchantId],
    );

    expect(await feed.availableFor(merchantId)).toHaveLength(1);
  });
})
