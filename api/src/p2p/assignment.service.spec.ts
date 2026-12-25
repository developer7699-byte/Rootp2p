import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import { PaymentInstructionService } from '../payment/payment-instruction.service';
import { PaymentMethodService } from '../payment/payment-method.service';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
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
import { OrderService } from './order.service';
import { fixedSettings } from '../settings/platform-settings';
import { QuoteService } from './quote.service';

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let quotes: QuoteService;
let orders: OrderService;
let eligibility: EligibilityService;
let assignments: AssignmentService;
let customerId: string;
let customerAccount: string;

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
  customerId = await seedUser(t.pool, 'customer@example.test');
  customerAccount = await accounts.ensureAccount(customerId, 'USDT');
  quotes = new QuoteService(
    t.db,
    new RateService(new MockRateProvider()),
    fixedSettings({ 'quote.buyFeeBps': 100 }),
  );
  orders = new OrderService(
    t.db,
    quotes,
    posting,
    accounts,
    new AbandonmentService(t.db),
  );
  eligibility = new EligibilityService(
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

/** A merchant with a balance and the capability for this side. */
async function merchant(
  email: string,
  available: string,
  capability: 'P2P_SELL' | 'P2P_BUY' = 'P2P_SELL',
) {
  const { userId } = await seedMerchant(t.pool, email);
  const accountId = await accounts.ensureAccount(userId, 'USDT');
  await fund(accountId, available, `fund-${email}`);
  await capabilities.grant(userId, capability, {
    actorId: null,
    reason: 'merchant onboarding',
  });
  return { userId, accountId };
}

async function sellOrder(key = 'order-1') {
  await fund(customerAccount, '100', `customer-${key}`);
  const quote = await quotes.create({
    userId: customerId,
    side: 'SELL',
    usdtAmount: '100',
  });
  return orders.confirm(quote.id, customerId, key);
}

async function buyOrder(key = 'buy-1') {
  const quote = await quotes.create({
    userId: customerId,
    side: 'BUY',
    usdtAmount: '97',
  });
  return orders.confirm(quote.id, customerId, key);
}

/**
 * PRD §6.5. Eligibility is a USDT check, never a rupee one: the platform holds
 * no rupees, so a merchant's rupee balance is self-declared and unenforceable.
 */
describe('merchant eligibility (PRD §6.5)', () => {
  it('sell-side: eligible when available USDT >= obligation x (1 + B)', async () => {
    const order = await sellOrder();
    const m = await merchant('rich@example.test', '110');

    await expect(
      assignments.accept(order.id, m.userId, 'accept-1'),
    ).resolves.toBeDefined();
  });

  it('sell-side: bonds exactly the obligation, not the buffer', async () => {
    const order = await sellOrder();
    const m = await merchant('rich@example.test', '110');

    await assignments.accept(order.id, m.userId, 'accept-1');

    expect(await balances.balance(m.accountId, 'BONDED')).toBe(
      '100.000000000000000000',
    );
    // The buffer stays unreserved and spendable.
    expect(await balances.balance(m.accountId, 'AVAILABLE')).toBe(
      '10.000000000000000000',
    );
  });

  it('buy-side: locks exactly qty + platform fee', async () => {
    const order = await buyOrder();
    const m = await merchant('supplier@example.test', '110', 'P2P_BUY');

    await assignments.accept(order.id, m.userId, 'accept-buy');

    // 97 USDT for the customer plus a 100bps fee the merchant pays.
    expect(await balances.balance(m.accountId, 'LOCKED')).toBe(
      '97.970000000000000000',
    );
  });

  it('an ineligible merchant is refused', async () => {
    const order = await sellOrder();
    const m = await merchant('thin@example.test', '109.99');

    await expect(
      assignments.accept(order.id, m.userId, 'accept-2'),
    ).rejects.toThrow(/eligib|insufficient/i);
    expect(await balances.balance(m.accountId, 'BONDED')).toBe(
      '0.000000000000000000',
    );
  });

  it('a merchant without the capability is refused', async () => {
    const order = await sellOrder();
    const { userId } = await seedMerchant(t.pool, 'nocap@example.test');
    const accountId = await accounts.ensureAccount(userId, 'USDT');
    await fund(accountId, '110', 'fund-nocap');

    await expect(
      assignments.accept(order.id, userId, 'accept-3'),
    ).rejects.toThrow(/capab/i);
  });

  it('an inactive merchant is refused', async () => {
    const order = await sellOrder();
    const m = await merchant('paused@example.test', '110');
    await t.pool.query(
      `UPDATE merchant_profile SET status = 'INACTIVE' WHERE user_id = $1`,
      [m.userId],
    );

    await expect(
      assignments.accept(order.id, m.userId, 'accept-4'),
    ).rejects.toThrow(/active/i);
  });

  it('someone who is not a merchant at all is refused', async () => {
    const order = await sellOrder();
    const stranger = await seedUser(t.pool, 'stranger@example.test');
    const accountId = await accounts.ensureAccount(stranger, 'USDT');
    await fund(accountId, '110', 'fund-stranger');

    await expect(
      assignments.accept(order.id, stranger, 'accept-5'),
    ).rejects.toThrow(/merchant/i);
  });
});

/**
 * Review Focus #1. PRD §9.1 records that the one-phone-one-account rule — the
 * thing that made holding both sides of a trade inconvenient — is gone, and
 * that a replacement control is an open question (q38). Until there is one,
 * the engine refuses the trade outright: self-dealing is the single place
 * this platform's incentives can be gamed, and an HTTP surface makes it one
 * request.
 */
describe('self-dealing (PRD §6.5, §9.1)', () => {
  it('refuses a merchant accepting their own order', async () => {
    await fund(customerAccount, '500', 'self-funds');
    await t.pool.query(
      `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
       VALUES ($1, 'own-desk', 'ACTIVE', true, true)`,
      [customerId],
    );
    await capabilities.grant(customerId, 'P2P_SELL', {
      actorId: null,
      reason: 'merchant onboarding',
    });
    const order = await sellOrder('self-1');

    await expect(
      assignments.accept(order.id, customerId, 'self-accept'),
    ).rejects.toThrow(/SELF_DEALING_REFUSED/);
  });

  it('bonds nothing when a self-dealing accept is refused', async () => {
    await fund(customerAccount, '500', 'self-funds');
    await t.pool.query(
      `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
       VALUES ($1, 'own-desk', 'ACTIVE', true, true)`,
      [customerId],
    );
    await capabilities.grant(customerId, 'P2P_SELL', {
      actorId: null,
      reason: 'merchant onboarding',
    });
    const order = await sellOrder('self-2');

    await expect(
      assignments.accept(order.id, customerId, 'self-accept'),
    ).rejects.toThrow();
    expect(await balances.balance(customerAccount, 'BONDED')).toBe(
      '0.000000000000000000',
    );
  });
});

describe('accepting (PRD §6.7)', () => {
  it('moves the order to ACCEPTED and records who won', async () => {
    const order = await sellOrder();
    const m = await merchant('rich@example.test', '110');

    const assignment = await assignments.accept(order.id, m.userId, 'a-1');

    expect(assignment.userId).toBe(m.userId);
    const r = await t.pool.query(`SELECT status FROM p2p_order WHERE id = $1`, [
      order.id,
    ]);
    expect((r.rows[0] as { status: string }).status).toBe('ACCEPTED');
  });

  it('is idempotent for the merchant who already won', async () => {
    const order = await sellOrder();
    const m = await merchant('rich@example.test', '110');

    const first = await assignments.accept(order.id, m.userId, 'a-1');
    const again = await assignments.accept(order.id, m.userId, 'a-1');

    expect(again.id).toBe(first.id);
    expect(await balances.balance(m.accountId, 'BONDED')).toBe(
      '100.000000000000000000',
    );
  });

  it('a second merchant gets ORDER_ALREADY_ASSIGNED', async () => {
    const order = await sellOrder();
    const winner = await merchant('first@example.test', '110');
    const loser = await merchant('second@example.test', '110');

    await assignments.accept(order.id, winner.userId, 'a-1');

    await expect(
      assignments.accept(order.id, loser.userId, 'a-2'),
    ).rejects.toThrow(/ORDER_ALREADY_ASSIGNED/);
    expect(await balances.balance(loser.accountId, 'BONDED')).toBe(
      '0.000000000000000000',
    );
  });

  /**
   * Review Focus #1. A stale order is a free option on whoever holds it: the
   * market moves, and it is only taken when taking it pays. The search window
   * (PRD §6.9) is what closes it.
   */
  it('an order past its search window cannot be picked off', async () => {
    const order = await sellOrder();
    const m = await merchant('late@example.test', '110');
    await t.pool.query(
      `UPDATE p2p_order SET broadcast_at = now() - interval '10 minutes' WHERE id = $1`,
      [order.id],
    );

    await expect(
      assignments.accept(order.id, m.userId, 'a-late'),
    ).rejects.toThrow(/expired|window/i);
    expect(await balances.balance(m.accountId, 'BONDED')).toBe(
      '0.000000000000000000',
    );
  });

  it('records the broadcast and accept timestamps', async () => {
    const order = await sellOrder();
    const m = await merchant('rich@example.test', '110');

    const assignment = await assignments.accept(order.id, m.userId, 'a-1');

    expect(order.broadcastAt).toBeInstanceOf(Date);
    expect(assignment.acceptedAt).toBeInstanceOf(Date);
    expect(assignment.acceptedAt!.getTime()).toBeGreaterThanOrEqual(
      order.broadcastAt!.getTime(),
    );
  });

  /**
   * Review Focus #2. Eligibility read before the lock is a read of the past:
   * two orders would each see a balance the other is about to consume.
   */
  it('two orders cannot consume the same merchant balance', async () => {
    const first = await sellOrder('order-a');
    const second = await sellOrder('order-b');
    const m = await merchant('one-shot@example.test', '110');

    const results = await Promise.allSettled([
      assignments.accept(first.id, m.userId, 'c-1'),
      assignments.accept(second.id, m.userId, 'c-2'),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await balances.balance(m.accountId, 'BONDED')).toBe(
      '100.000000000000000000',
    );
  });
});

/**
 * PRD §6.4. On a buy the merchant receives the rupees, so winning binds their
 * payee inside the accept transaction — before the bond, so a merchant with no
 * method rolls the whole accept back.
 */
describe('the payee instruction on a buy (PRD §6.4)', () => {
  const BANK = {
    type: 'BANK' as const,
    label: 'HDFC',
    holderName: 'Desk',
    accountNumber: '50100123456789',
    ifsc: 'HDFC0001234',
  };
  let bound: AssignmentService;
  let methods: PaymentMethodService;

  beforeEach(() => {
    methods = new PaymentMethodService(t.db, new AuditService(t.db));
    bound = new AssignmentService(
      t.db,
      quotes,
      eligibility,
      posting,
      accounts,
      fixedSettings(),
      new PaymentInstructionService(t.db),
    );
  });

  it('binds the winning merchant’s method', async () => {
    const order = await buyOrder();
    const m = await merchant('payee@example.test', '200', 'P2P_BUY');
    await methods.add(m.userId, BANK);

    await bound.accept(order.id, m.userId, 'accept-buy');

    const row = await t.pool.query(
      `SELECT payee_user_id, type, account_number
         FROM order_payment_instruction WHERE order_id = $1`,
      [order.id],
    );
    const inst = row.rows[0] as {
      payee_user_id: string;
      type: string;
      account_number: string;
    };
    expect(inst.payee_user_id).toBe(m.userId);
    expect(inst.type).toBe('BANK');
    expect(inst.account_number).toBe('50100123456789');
  });

  it('refuses a buy from a merchant with no method, moving nothing', async () => {
    const order = await buyOrder();
    const m = await merchant('nomethod@example.test', '200', 'P2P_BUY');

    await expect(
      bound.accept(order.id, m.userId, 'accept-nomethod'),
    ).rejects.toThrow(/NO_PAYMENT_METHOD/);

    const assigned = await t.pool.query(
      `SELECT 1 FROM merchant_assignment WHERE order_id = $1`,
      [order.id],
    );
    expect(assigned.rowCount).toBe(0);
    expect(Number(await balances.balance(m.accountId, 'LOCKED'))).toBe(0);
    const status = await t.pool.query(
      `SELECT status FROM p2p_order WHERE id = $1`,
      [order.id],
    );
    expect((status.rows[0] as { status: string }).status).toBe(
      'AWAITING_MERCHANT',
    );

    // A second merchant who has a method can still win the same order.
    const m2 = await merchant('hasmethod@example.test', '200', 'P2P_BUY');
    await methods.add(m2.userId, BANK);
    await expect(
      bound.accept(order.id, m2.userId, 'accept-win'),
    ).resolves.toBeDefined();
  });
});

/**
 * Task 5 (PRD §7.8). A QR pay order is an ordinary sell whose rupees go to a
 * shop instead of the customer — `order_payment_instruction` already carries
 * that shop as a `PAYEE` row with a null `payeeUserId`, bound at confirm. The
 * gap this closes: nothing records which of the *merchant's own* accounts
 * pays the shop, so there was no name for the customer to check against the
 * shop soundbox's announcement. The accepting merchant now declares that
 * account as a `PAYER` row, bound inside the same transaction as the bond —
 * exactly like the buy-side payee above, and for the same reason: a merchant
 * with no usable account must not win an order they cannot pay.
 */
describe('the payer instruction on a QR pay order (PRD §7.8, Task 5)', () => {
  const BANK = {
    type: 'BANK' as const,
    label: 'HDFC',
    holderName: 'Payer',
    accountNumber: '50100198765432',
    ifsc: 'HDFC0005678',
  };
  let bound: AssignmentService;
  let methods: PaymentMethodService;
  let qrOrders: OrderService;
  let instructions: PaymentInstructionService;

  beforeEach(() => {
    methods = new PaymentMethodService(t.db, new AuditService(t.db));
    instructions = new PaymentInstructionService(t.db);
    // A separate OrderService wired with the binder, so confirm actually
    // freezes the PAYEE row this whole describe block exercises — the
    // top-level `orders` is deliberately built without one, for specs that
    // do not care about payment instructions at all.
    qrOrders = new OrderService(
      t.db,
      quotes,
      posting,
      accounts,
      new AbandonmentService(t.db),
      undefined,
      instructions,
    );
    bound = new AssignmentService(
      t.db,
      quotes,
      eligibility,
      posting,
      accounts,
      fixedSettings(),
      instructions,
    );
  });

  async function qrSellOrder(key = 'qr-1') {
    await fund(customerAccount, '100', `qr-customer-${key}`);
    const quote = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });
    return qrOrders.confirm(quote.id, customerId, key, {
      externalPayee: { upiVpa: 'shop@okhdfcbank', holderName: 'Raj Kirana Store' },
    });
  }

  async function ordinarySellOrder(key = 'sell-1') {
    // The customer's own payee for an ordinary sell — resolved at confirm,
    // same as production. Only added once; a repeat call is harmless since
    // `methods.add` does not require uniqueness across calls in this spec.
    await methods.add(customerId, {
      type: 'UPI' as const,
      label: 'GPay',
      holderName: 'Customer',
      upiVpa: 'customer@okhdfcbank',
    });
    await fund(customerAccount, '100', `sell-customer-${key}`);
    const quote = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });
    return qrOrders.confirm(quote.id, customerId, key);
  }

  async function payerRowCount(orderId: string): Promise<number> {
    const r = await t.pool.query(
      `SELECT count(*)::int AS n FROM order_payment_instruction
         WHERE order_id = $1 AND role = 'PAYER'`,
      [orderId],
    );
    return (r.rows[0] as { n: number }).n;
  }

  it('binds the winning merchant’s own method as the PAYER, not the PAYEE', async () => {
    const order = await qrSellOrder();
    const m = await merchant('payer@example.test', '110');
    await methods.add(m.userId, BANK);

    await bound.accept(order.id, m.userId, 'accept-qr');

    const row = await t.pool.query(
      `SELECT payee_user_id, role, type, account_number
         FROM order_payment_instruction WHERE order_id = $1 AND role = 'PAYER'`,
      [order.id],
    );
    expect(row.rowCount).toBe(1);
    const inst = row.rows[0] as {
      payee_user_id: string;
      role: string;
      type: string;
      account_number: string;
    };
    expect(inst.role).toBe('PAYER');
    expect(inst.payee_user_id).toBe(m.userId);
    expect(inst.type).toBe('BANK');
    expect(inst.account_number).toBe('50100198765432');

    // The shop's own PAYEE row is untouched.
    const payee = await t.pool.query(
      `SELECT payee_user_id, upi_vpa FROM order_payment_instruction
         WHERE order_id = $1 AND role = 'PAYEE'`,
      [order.id],
    );
    expect(payee.rowCount).toBe(1);
    const p = payee.rows[0] as { payee_user_id: string | null; upi_vpa: string };
    expect(p.payee_user_id).toBeNull();
    expect(p.upi_vpa).toBe('shop@okhdfcbank');
  });

  /**
   * The ruling carried from the pre-flight scan: `UNIQUE(order_id, role)`
   * replaced `UNIQUE(order_id)`, so `PaymentInstructionService.bind`'s
   * onConflictDoNothing + read-back must stay idempotent *per role* — a
   * retried bind must neither duplicate the PAYER row nor read back the
   * PAYEE row already sitting beside it under the wider key.
   *
   * Bound directly through `instructions.bind`, not through a second
   * `accept()` call: `AssignmentService.accept` short-circuits a retry from
   * the same winning merchant before it ever reaches the bind again (the
   * `taken.userId === merchantUserId` return in step 1), so a retried
   * *accept* cannot exercise this. The re-bind guarantee belongs to the
   * binder, and is tested there.
   */
  it('is idempotent: binding the PAYER twice keeps one row, beside the PAYEE untouched', async () => {
    const order = await qrSellOrder('qr-3');
    const m = await merchant('repeat-payer@example.test', '110');
    const method = await methods.add(m.userId, BANK);
    const other = await methods.add(m.userId, {
      type: 'UPI' as const,
      label: 'GPay',
      holderName: 'Payer',
      upiVpa: 'payer@okaxis',
    });

    const first = await instructions.bind(order.id, m.userId, {
      methodId: method.id,
      role: 'PAYER',
    });
    // A second bind — even naming a *different* method — must not rewrite
    // the snapshot. Same guarantee the PAYEE side already has (Task 3).
    const second = await instructions.bind(order.id, m.userId, {
      methodId: other.id,
      role: 'PAYER',
    });

    expect(second).toEqual(first);
    expect(first.role).toBe('PAYER');
    expect(first.accountNumber).toBe('50100198765432');
    expect(await payerRowCount(order.id)).toBe(1);

    const payee = await t.pool.query(
      `SELECT count(*)::int AS n FROM order_payment_instruction
         WHERE order_id = $1 AND role = 'PAYEE'`,
      [order.id],
    );
    expect((payee.rows[0] as { n: number }).n).toBe(1);
  });

  it('refuses a QR pay accept from a merchant with no method, moving nothing', async () => {
    const order = await qrSellOrder('qr-2');
    const m = await merchant('nomethod-qr@example.test', '110');

    await expect(
      bound.accept(order.id, m.userId, 'accept-qr-nomethod'),
    ).rejects.toThrow(/NO_PAYMENT_METHOD/);

    const assigned = await t.pool.query(
      `SELECT 1 FROM merchant_assignment WHERE order_id = $1`,
      [order.id],
    );
    expect(assigned.rowCount).toBe(0);
    expect(Number(await balances.balance(m.accountId, 'BONDED'))).toBe(0);
    expect(await payerRowCount(order.id)).toBe(0);
    const status = await t.pool.query(
      `SELECT status FROM p2p_order WHERE id = $1`,
      [order.id],
    );
    expect((status.rows[0] as { status: string }).status).toBe(
      'AWAITING_MERCHANT',
    );

    // A second merchant who has a method can still win the same order.
    const m2 = await merchant('hasmethod-qr@example.test', '110');
    await methods.add(m2.userId, BANK);
    await expect(
      bound.accept(order.id, m2.userId, 'accept-qr-win'),
    ).resolves.toBeDefined();
  });

  it('records no payer instrument for an ordinary sell', async () => {
    const order = await ordinarySellOrder();
    const m = await merchant('ordinary@example.test', '110');
    // Has a method, so a payer row would appear here if the external check
    // were not in fact gating it — this merchant simply never needed it.
    await methods.add(m.userId, BANK);

    await bound.accept(order.id, m.userId, 'accept-ordinary');

    expect(await payerRowCount(order.id)).toBe(0);
  });

  it('refuses a method that does not belong to the accepting merchant', async () => {
    const order = await qrSellOrder('qr-4');
    const m = await merchant('legit@example.test', '110');
    const stranger = await merchant('stranger-method@example.test', '110');
    const theirs = await methods.add(stranger.userId, BANK);

    await expect(
      bound.accept(order.id, m.userId, 'accept-qr-stolen', {
        paymentMethodId: theirs.id,
      }),
    ).rejects.toThrow(/NO_PAYMENT_METHOD/);

    expect(await payerRowCount(order.id)).toBe(0);
  });
});
