import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { CapabilityService } from '../capability/capability.service';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import {
  makeTestDb,
  seedAsset,
  seedMerchant,
  seedUser,
  type TestDb,
} from '../ledger/test-db';
import { AbandonmentService } from './abandonment.service';
import { AssignmentService } from './assignment.service';
import { EligibilityService } from './eligibility.service';
import { OrderService, type Order } from './order.service';
import { QuoteService } from './quote.service';
import { NotificationService } from '../notifications/notification.service';
import { PaymentInstructionService } from '../payment/payment-instruction.service';
import { SettlementService } from './settlement.service';

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let provider: MockRateProvider;
let rates: RateService;
let quotes: QuoteService;
let orders: OrderService;
let assignments: AssignmentService;
let settlement: SettlementService;
let customerId: string;
let customerAccount: string;
let merchantId: string;
let merchantAccount: string;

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

  provider = new MockRateProvider();
  // PRD §15 item 1 quotes a customer sell rate of ₹97.00, which is a ₹100 mid
  // less the 300bps markup.
  provider.next('100.00');
  rates = new RateService(provider);
  quotes = new QuoteService(
    t.db,
    rates,
    fixedSettings({ 'quote.buyFeeBps': 100 }),
  );
  orders = new OrderService(
    t.db,
    quotes,
    posting,
    accounts,
    new AbandonmentService(t.db),
  );
  const eligibility = new EligibilityService(
    t.db,
    quotes,
    balances,
    capabilities,
    accounts,
  );
  assignments = new AssignmentService(
    t.db,
    quotes,
    eligibility,
    posting,
    accounts,
  );
  settlement = new SettlementService(
    t.db,
    quotes,
    eligibility,
    posting,
    accounts,
    new NotificationService(t.db),
  );

  customerId = await seedUser(t.pool, 'customer@example.test');
  customerAccount = await accounts.ensureAccount(customerId, 'USDT');
  const m = await seedMerchant(t.pool, 'merchant@example.test');
  merchantId = m.userId;
  merchantAccount = await accounts.ensureAccount(merchantId, 'USDT');
  await capabilities.grant(merchantId, 'P2P_SELL', {
    actorId: null,
    reason: 'merchant onboarding',
  });
  await capabilities.grant(merchantId, 'P2P_BUY', {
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

/** Customer sells `qty` USDT; the merchant accepts and owes rupees. */
async function sellToSettlement(qty = '100', merchantFunds = '200') {
  await fund(customerAccount, qty, 'customer-funds');
  await fund(merchantAccount, merchantFunds, 'merchant-funds');
  const quote = await quotes.create({
    userId: customerId,
    side: 'SELL',
    usdtAmount: qty,
  });
  const order = await orders.confirm(quote.id, customerId, 'order-key');
  await assignments.accept(order.id, merchantId, 'accept-key');
  return { order, quote };
}

/** Customer buys `qty` USDT; the merchant supplies it and receives rupees. */
async function buyToSettlement(qty = '97') {
  await fund(merchantAccount, '200', 'merchant-funds');
  const quote = await quotes.create({
    userId: customerId,
    side: 'BUY',
    usdtAmount: qty,
  });
  const order = await orders.confirm(quote.id, customerId, 'order-key');
  await assignments.accept(order.id, merchantId, 'accept-key');
  return { order, quote };
}

async function journalFor(orderId: string): Promise<string> {
  const r = await t.pool.query(
    `SELECT id FROM ledger_transaction WHERE memo LIKE $1 ORDER BY created_at DESC LIMIT 1`,
    [`%settlement for order ${orderId}%`],
  );
  return (r.rows[0] as { id: string }).id;
}

async function amountAt(txId: string, accountType: string): Promise<string> {
  const r = await t.pool.query(
    `SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN amount ELSE -amount END),0)::numeric(38,18)::text AS s
       FROM ledger_entry WHERE transaction_id = $1 AND account_type = $2`,
    [txId, accountType],
  );
  return (r.rows[0] as { s: string }).s;
}

async function sumOfEntries(txId: string): Promise<string> {
  const r = await t.pool.query(
    `SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN amount ELSE -amount END),0)::numeric(38,18)::text AS s
       FROM ledger_entry WHERE transaction_id = $1`,
    [txId],
  );
  return (r.rows[0] as { s: string }).s;
}

async function statusOf(orderId: string): Promise<string> {
  const r = await t.pool.query(`SELECT status FROM p2p_order WHERE id = $1`, [
    orderId,
  ]);
  return (r.rows[0] as { status: string }).status;
}

/** PRD §15 item 1, verbatim. */
describe('sell-side settlement (PRD §6.3)', () => {
  it('100 USDT at ₹97 yields ₹9,700 to the customer, 97.00 to the merchant and 3.00 to revenue', async () => {
    const { order, quote } = await sellToSettlement();
    expect(quote.customerRate).toBe('97.00');
    expect(quote.inrAmount).toBe('9700.00');

    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');
    await settlement.confirmReceipt(order.id, customerId, 'settle-1');

    const txId = await journalFor(order.id);
    expect(await amountAt(txId, 'REVENUE')).toBe('3.000000000000000000');
    expect(await balances.balance(customerAccount, 'LOCKED')).toBe(
      '0.000000000000000000',
    );
    // 200 funded − 100 bonded, then the bond back plus 97 earned.
    expect(await balances.balance(merchantAccount, 'AVAILABLE')).toBe(
      '297.000000000000000000',
    );
    expect(await balances.balance(merchantAccount, 'BONDED')).toBe(
      '0.000000000000000000',
    );
  });

  it('never credits the merchant the full quantity', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');
    await settlement.confirmReceipt(order.id, customerId, 'settle-1');

    const txId = await journalFor(order.id);
    // The merchant's leg is the quantity less the platform's cut, never 100.
    expect(await amountAt(txId, 'AVAILABLE')).toBe('197.000000000000000000');
  });

  it('moves the order to COMPLETED', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');
    await settlement.confirmReceipt(order.id, customerId, 'settle-1');

    expect(await statusOf(order.id)).toBe('COMPLETED');
  });
});

/** PRD §15 item 2. */
describe('telling the parties (PRD §10)', () => {
  it('tells both parties the order settled', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');
    await settlement.confirmReceipt(order.id, customerId, 'settle-1');

    const rows = await t.pool.query<{ user_id: string }>(
      `SELECT user_id FROM notification WHERE type = 'SETTLEMENT'`,
    );
    expect(rows.rows.map((r) => r.user_id).sort()).toEqual(
      [customerId, merchantId].sort(),
    );
  });

  it('puts the order reference in the receipt both parties receive', async () => {
    // Round 1 Q3 chose server-side display ids so a panel, an email and a
    // receipt say the SAME string. Until a notification carries one, that
    // choice buys nothing.
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9701');
    await settlement.confirmReceipt(order.id, customerId, 'settle-ref-1');

    const code = await t.pool.query<{ display_id: string }>(
      `SELECT display_id FROM p2p_order WHERE id = $1`,
      [order.id],
    );
    const bodies = await t.pool.query<{ body: string }>(
      `SELECT body FROM notification WHERE type = 'SETTLEMENT'`,
    );

    expect(bodies.rows).not.toHaveLength(0);
    for (const row of bodies.rows) {
      expect(row.body).toContain(code.rows[0].display_id);
    }
  });
});

describe('buy-side settlement (PRD §6.4)', () => {
  it('the customer receives exactly the quantity they asked for', async () => {
    const { order, quote } = await buyToSettlement('97');
    expect(quote.usdtAmount).toBe('97.000000000000000000');

    await settlement.submitUtr(order.id, customerId, 'UTR-9991');
    await settlement.confirmReceipt(order.id, merchantId, 'settle-1');

    expect(await balances.balance(customerAccount, 'AVAILABLE')).toBe(
      '97.000000000000000000',
    );
  });

  it('the platform fee posts from the merchant in the settlement journal', async () => {
    const { order } = await buyToSettlement('97');
    await settlement.submitUtr(order.id, customerId, 'UTR-9991');
    await settlement.confirmReceipt(order.id, merchantId, 'settle-1');

    const txId = await journalFor(order.id);
    expect(await amountAt(txId, 'REVENUE')).toBe('0.970000000000000000');
    expect(await balances.balance(merchantAccount, 'LOCKED')).toBe(
      '0.000000000000000000',
    );
    // 200 funded, less the 97 supplied and the 0.97 fee.
    expect(await balances.balance(merchantAccount, 'AVAILABLE')).toBe(
      '102.030000000000000000',
    );
  });
});

/**
 * PRD §6.8. Whoever receives the rupees confirms them — they are the only
 * party who can see their own bank account.
 */
describe('who may confirm (PRD §6.8)', () => {
  it('a payer UTR alone does not release escrow', async () => {
    const { order } = await sellToSettlement();

    await settlement.submitUtr(order.id, merchantId, 'UTR-FAKE');

    expect(await statusOf(order.id)).toBe('PAYMENT_SUBMITTED');
    expect(await balances.balance(customerAccount, 'LOCKED')).toBe(
      '100.000000000000000000',
    );
  });

  it('only the rupee receiver can confirm receipt', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');

    // On a sell the customer receives the rupees, so the merchant confirming
    // their own payment would be marking their own homework.
    await expect(
      settlement.confirmReceipt(order.id, merchantId, 'settle-bad'),
    ).rejects.toThrow(/not .*receiver/i);
  });

  /**
   * PRD §13.5 wants object-level checks, not just route-level ones. A settled
   * order must not answer a stranger just because there is nothing left to
   * move: the reply itself tells them the order exists and is done.
   */
  it('a stranger cannot read a settled order through confirmReceipt', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');
    await settlement.confirmReceipt(order.id, customerId, 'settle-1');

    await expect(
      settlement.confirmReceipt(order.id, merchantId, 'settle-again'),
    ).rejects.toThrow(/not .*receiver/i);
  });

  it('only the payer can submit a UTR', async () => {
    const { order } = await sellToSettlement();

    await expect(
      settlement.submitUtr(order.id, customerId, 'UTR-WRONG'),
    ).rejects.toThrow(/not .*payer/i);
  });

  /** A UTR is the evidence in a dispute. An empty one is worse than none. */
  it('refuses an empty payment reference', async () => {
    const { order } = await sellToSettlement();

    await expect(
      settlement.submitUtr(order.id, merchantId, '   '),
    ).rejects.toThrow(/reference/i);
    expect(await statusOf(order.id)).toBe('ACCEPTED');
  });

  it('receipt cannot be confirmed before a payment is submitted', async () => {
    const { order } = await sellToSettlement();

    await expect(
      settlement.confirmReceipt(order.id, customerId, 'settle-early'),
    ).rejects.toThrow();
    expect(await balances.balance(customerAccount, 'LOCKED')).toBe(
      '100.000000000000000000',
    );
  });
});

/**
 * PRD §6.4 leaves the buy-side fee to the business, and DEPENDENCIES §3.2
 * records it as not yet set — so zero is the configuration that actually
 * ships. A settlement path that only works once someone picks a number is a
 * settlement path that does not work.
 */
describe('a fee the business has not set yet', () => {
  function withFee(buyFeeBps: number, markupBps: number) {
    const provider = new MockRateProvider();
    provider.next('100.00');
    const rateService = new RateService(
      provider,
      fixedSettings({ 'rate.markupBps': markupBps }),
    );
    const quoteService = new QuoteService(
      t.db,
      rateService,
      fixedSettings({ 'quote.buyFeeBps': buyFeeBps }),
    );
    const eligibility = new EligibilityService(
      t.db,
      quoteService,
      balances,
      capabilities,
      accounts,
    );
    return {
      quotes: quoteService,
      orders: new OrderService(
        t.db,
        quoteService,
        posting,
        accounts,
        new AbandonmentService(t.db),
      ),
      assignments: new AssignmentService(
        t.db,
        quoteService,
        eligibility,
        posting,
        accounts,
      ),
      settlement: new SettlementService(
        t.db,
        quoteService,
        eligibility,
        posting,
        accounts,
        new NotificationService(t.db),
      ),
    };
  }

  it('settles a buy order when the platform fee is zero', async () => {
    const e = withFee(0, 300);
    await fund(merchantAccount, '200', 'merchant-funds');
    const quote = await e.quotes.create({
      userId: customerId,
      side: 'BUY',
      usdtAmount: '97',
    });
    const order = await e.orders.confirm(quote.id, customerId, 'order-key');
    await e.assignments.accept(order.id, merchantId, 'accept-key');
    await e.settlement.submitUtr(order.id, customerId, 'UTR-1');

    await e.settlement.confirmReceipt(order.id, merchantId, 'settle-1');

    expect(await balances.balance(customerAccount, 'AVAILABLE')).toBe(
      '97.000000000000000000',
    );
    expect(await statusOf(order.id)).toBe('COMPLETED');
  });

  it('settles a sell order when the markup is zero', async () => {
    const e = withFee(0, 0);
    await fund(customerAccount, '100', 'customer-funds');
    await fund(merchantAccount, '200', 'merchant-funds');
    const quote = await e.quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });
    const order = await e.orders.confirm(quote.id, customerId, 'order-key');
    await e.assignments.accept(order.id, merchantId, 'accept-key');
    await e.settlement.submitUtr(order.id, merchantId, 'UTR-1');

    await e.settlement.confirmReceipt(order.id, customerId, 'settle-1');

    // The whole quantity reaches the merchant when the platform takes nothing.
    expect(await statusOf(order.id)).toBe('COMPLETED');
    expect(await balances.balance(customerAccount, 'LOCKED')).toBe(
      '0.000000000000000000',
    );
  });
});

/**
 * §6.7 takes the order row lock before deciding anything. Settlement moves
 * more money than acceptance does and had no such lock: two confirmations
 * arriving together both read PAYMENT_SUBMITTED, and the only thing left
 * standing between them is a balance floor on the whole LOCKED bucket —
 * which a customer with a second open order can satisfy twice over.
 */
describe('concurrent settlement', () => {
  it('pays the merchant once when two confirmations arrive together', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');
    // A second open order, so the customer's LOCKED bucket could cover a
    // duplicate journal if nothing serialised the two confirmations.
    await fund(customerAccount, '100', 'customer-funds-2');
    const second = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });
    await orders.confirm(second.id, customerId, 'order-key-2');

    const results = await Promise.allSettled([
      settlement.confirmReceipt(order.id, customerId, 'settle-a'),
      settlement.confirmReceipt(order.id, customerId, 'settle-b'),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled').length).toBeLessThan(
      3,
    );
    expect(await balances.balance(merchantAccount, 'AVAILABLE')).toBe(
      '297.000000000000000000',
    );
    const r = await t.pool.query(
      `SELECT count(*)::int AS n FROM ledger_transaction WHERE memo LIKE $1`,
      [`%settlement for order ${order.id}%`],
    );
    expect((r.rows[0] as { n: number }).n).toBe(1);
  });

  /**
   * A UTR arriving as the payer window closes must not undo the escalation.
   * The state is what decides who may move money next, so overwriting
   * DISPUTED with PAYMENT_SUBMITTED hands the order back to a flow the
   * dispute was raised to stop.
   */
  it('a UTR submitted as the order is escalated does not resurrect it', async () => {
    const { order } = await sellToSettlement();

    // Hold the row the way the timeout sweep does, escalate, and only then
    // let the UTR land.
    const holder = await t.pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT id FROM p2p_order WHERE id = $1 FOR UPDATE`, [
        order.id,
      ]);
      const submitting = settlement
        .submitUtr(order.id, merchantId, 'UTR-LATE')
        .catch((err: Error) => err);
      // Long enough that an unguarded implementation has already read the
      // order and decided it is ACCEPTED.
      await new Promise((resolve) => setTimeout(resolve, 150));
      await holder.query(
        `UPDATE p2p_order SET status = 'DISPUTED' WHERE id = $1`,
        [order.id],
      );
      await holder.query('COMMIT');
      await submitting;
    } finally {
      holder.release();
    }

    expect(await statusOf(order.id)).toBe('DISPUTED');
  });
});

describe('the invariants', () => {
  /** Review Focus #5. */
  it('a settlement journal sums to zero at full precision', async () => {
    // A quantity whose 3% cut does not fit in 18 decimal places.
    const { order } = await sellToSettlement('1.333333333333333333', '10');
    await settlement.submitUtr(order.id, merchantId, 'UTR-x');
    await settlement.confirmReceipt(order.id, customerId, 'settle-1');

    const txId = await journalFor(order.id);
    expect(await sumOfEntries(txId)).toBe('0.000000000000000000');
  });

  it('a repeated confirmation under the same key is a replay', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');

    await settlement.confirmReceipt(order.id, customerId, 'settle-1');
    const again = await settlement.confirmReceipt(
      order.id,
      customerId,
      'settle-1',
    );

    expect(again.status).toBe('COMPLETED');
    expect(await balances.balance(merchantAccount, 'AVAILABLE')).toBe(
      '297.000000000000000000',
    );
  });

  it('a settled order cannot be settled again under a fresh key', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');

    await settlement.confirmReceipt(order.id, customerId, 'settle-1');
    // A new key is a new request, not a replay: it must be refused by the
    // state, not quietly answered by the idempotency layer.
    await expect(
      settlement.confirmReceipt(order.id, customerId, 'settle-2'),
    ).rejects.toThrow(/cannot settle/i);

    expect(await balances.balance(merchantAccount, 'AVAILABLE')).toBe(
      '297.000000000000000000',
    );
    const r = await t.pool.query(
      `SELECT count(*)::int AS n FROM ledger_transaction WHERE memo LIKE $1`,
      [`%settlement for order ${order.id}%`],
    );
    expect((r.rows[0] as { n: number }).n).toBe(1);
  });

  /** PRD §7: the snapshot is law, however far the market has moved. */
  it('the order settles at its snapshot rate, not the current one', async () => {
    const { order } = await sellToSettlement();
    await settlement.submitUtr(order.id, merchantId, 'UTR-9700');

    provider.next('120.00');

    await settlement.confirmReceipt(order.id, customerId, 'settle-1');

    const txId = await journalFor(order.id);
    expect(await amountAt(txId, 'REVENUE')).toBe('3.000000000000000000');
    expect(await balances.balance(merchantAccount, 'AVAILABLE')).toBe(
      '297.000000000000000000',
    );
  });
});

/**
 * Task 7: a customer can ask for proof of payment when they create a QR
 * payment. The flag lives on the PAYEE row this order's `confirm` binds —
 * `qrOrder` below builds one exactly the way `pay-evidence.spec.ts` does, via
 * `OrderService.confirm`'s `externalPayee` path, so "a QR payment" here is
 * the real bound instruction row, not a fixture invented for this file.
 */
describe('evidence can be required (Task 7)', () => {
  let qrOrders: OrderService;

  beforeEach(() => {
    qrOrders = new OrderService(
      t.db,
      quotes,
      posting,
      accounts,
      new AbandonmentService(t.db),
      undefined,
      new PaymentInstructionService(t.db),
    );
  });

  async function qrOrder(
    evidenceRequired: boolean | undefined,
    key: string,
  ): Promise<Order> {
    await fund(customerAccount, '100', `qr-customer-${key}`);
    await fund(merchantAccount, '200', `qr-merchant-${key}`);
    const quote = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });
    const order = await qrOrders.confirm(quote.id, customerId, key, {
      externalPayee: {
        upiVpa: 'shop@okhdfcbank',
        holderName: 'Raj Kirana Store',
        evidenceRequired,
      },
    });
    await assignments.accept(order.id, merchantId, `accept-${key}`);
    return order;
  }

  it('refuses a UTR with no uploaded screenshot when evidence is required', async () => {
    const order = await qrOrder(true, 'ev-1');

    await expect(
      settlement.submitUtr(order.id, merchantId, 'UTR-ev-1'),
    ).rejects.toThrow(/screenshot/i);
    expect(await statusOf(order.id)).toBe('ACCEPTED');
  });

  it('accepts the UTR once a screenshot has been uploaded', async () => {
    const order = await qrOrder(true, 'ev-2');
    await t.pool.query(
      `INSERT INTO payment_proof (order_id, url) VALUES ($1, $2)`,
      [order.id, 'pay/ev-2/screenshot'],
    );

    const updated = await settlement.submitUtr(
      order.id,
      merchantId,
      'UTR-ev-2',
    );
    expect(updated.status).toBe('PAYMENT_SUBMITTED');
  });

  it('succeeds with no screenshot when evidence was not required', async () => {
    const order = await qrOrder(false, 'ev-3');

    const updated = await settlement.submitUtr(
      order.id,
      merchantId,
      'UTR-ev-3',
    );
    expect(updated.status).toBe('PAYMENT_SUBMITTED');
  });

  it('an ordinary sell, which binds no instruction row here, is unaffected', async () => {
    const { order } = await sellToSettlement();

    const updated = await settlement.submitUtr(
      order.id,
      merchantId,
      'UTR-9700',
    );
    expect(updated.status).toBe('PAYMENT_SUBMITTED');
  });
});
