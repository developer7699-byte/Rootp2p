import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import {
  makeTestDb,
  seedAsset,
  seedUser,
  type TestDb,
} from '../ledger/test-db';
import { canTransition, ORDER_STATES } from './order.state';
import { AbandonmentService } from './abandonment.service';
import { OrderService } from './order.service';
import { fixedSettings } from '../settings/platform-settings';
import { QuoteService } from './quote.service';
import { AuditService } from '../audit/audit.service';
import { PaymentInstructionService } from '../payment/payment-instruction.service';
import { PaymentMethodService } from '../payment/payment-method.service';

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let quotes: QuoteService;
let orders: OrderService;
let customerId: string;
let accountId: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
}, 30000);

beforeEach(async () => {
  await t.reset();
  await seedAsset(t.pool);
  customerId = await seedUser(t.pool, 'customer@example.test');
  accountId = await accounts.ensureAccount(customerId, 'USDT');
  quotes = new QuoteService(t.db, new RateService(new MockRateProvider()));
  orders = new OrderService(
    t.db,
    quotes,
    posting,
    accounts,
    new AbandonmentService(t.db),
  );
});

afterAll(async () => {
  await t.close();
});

async function fund(amount: string): Promise<void> {
  await posting.post({
    idempotencyKey: `seed-${amount}`,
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

function sellQuote() {
  return quotes.create({ userId: customerId, side: 'SELL', usdtAmount: '100' });
}

describe('confirming an order (PRD §6.3, §6.4)', () => {
  it('a sell order locks the customer USDT: available falls, locked rises', async () => {
    await fund('100');
    const quote = await sellQuote();

    await orders.confirm(quote.id, customerId, 'confirm-1');

    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '0.000000000000000000',
    );
    expect(await balances.balance(accountId, 'LOCKED')).toBe(
      '100.000000000000000000',
    );
  });

  it('a buy order moves no customer money — they hold nothing yet', async () => {
    const quote = await quotes.create({
      userId: customerId,
      side: 'BUY',
      usdtAmount: '97',
    });

    await orders.confirm(quote.id, customerId, 'confirm-buy');

    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '0.000000000000000000',
    );
    expect(await balances.balance(accountId, 'LOCKED')).toBe(
      '0.000000000000000000',
    );
  });

  it('the order starts in AWAITING_MERCHANT once funds are locked', async () => {
    await fund('100');
    const quote = await sellQuote();

    const order = await orders.confirm(quote.id, customerId, 'confirm-2');

    expect(order.status).toBe('AWAITING_MERCHANT');
    expect(order.quoteId).toBe(quote.id);
  });

  /**
   * PRD §7: a quote that outlives its TTL is a free option on the platform.
   * Whoever holds one only exercises it when the market has moved their way.
   */
  it('confirming an expired quote is refused', async () => {
    await fund('100');
    const expiring = new QuoteService(
      t.db,
      new RateService(new MockRateProvider()),
      fixedSettings({ 'quote.ttlSeconds': 0 }),
    );
    const quote = await expiring.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });

    await expect(
      orders.confirm(quote.id, customerId, 'confirm-3'),
    ).rejects.toThrow(/expired/i);
    expect(await balances.balance(accountId, 'LOCKED')).toBe(
      '0.000000000000000000',
    );
  });

  it('confirm is idempotent', async () => {
    await fund('100');
    const quote = await sellQuote();

    const first = await orders.confirm(quote.id, customerId, 'confirm-4');
    const second = await orders.confirm(quote.id, customerId, 'confirm-4');

    expect(second.id).toBe(first.id);
    expect(await balances.balance(accountId, 'LOCKED')).toBe(
      '100.000000000000000000',
    );
    const r = await t.pool.query(`SELECT count(*)::int AS n FROM p2p_order`);
    expect((r.rows[0] as { n: number }).n).toBe(1);
  });

  it('a customer with insufficient available balance cannot confirm a sell', async () => {
    await fund('99');
    const quote = await sellQuote();

    // The refusal names both figures rather than saying "insufficient": the
    // message is what the customer reads, and two numbers tell them how much
    // more to deposit.
    await expect(
      orders.confirm(quote.id, customerId, 'confirm-5'),
    ).rejects.toThrow(/balance is 99.00 USDT, but this needs 100.00 USDT/i);
    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '99.000000000000000000',
    );
    expect(await balances.balance(accountId, 'LOCKED')).toBe(
      '0.000000000000000000',
    );
  });

  it('an order that failed to lock never reaches a merchant', async () => {
    await fund('99');
    const quote = await sellQuote();

    await expect(
      orders.confirm(quote.id, customerId, 'confirm-6'),
    ).rejects.toThrow();

    const r = await t.pool.query(`SELECT status FROM p2p_order`);
    const rows = r.rows as { status: string }[];
    expect(rows.every((row) => row.status !== 'AWAITING_MERCHANT')).toBe(true);
  });
});

/**
 * UPI QR pay (PRD §7.8): a sell order may point its rupees at a shop that
 * has no account here, instead of back at the customer. The engine must be
 * unmoved on the ordinary path — Review Focus 4 — while making the shop
 * path work for a customer who has registered no payment method at all,
 * because the whole point of scan-and-pay is that they never need one.
 */
describe('binding the sell payee — plain customer vs. a shop (PRD §6.3 / §7.8)', () => {
  let instructions: PaymentInstructionService;
  let methods: PaymentMethodService;
  let withPayee: OrderService;

  beforeEach(() => {
    instructions = new PaymentInstructionService(t.db);
    methods = new PaymentMethodService(t.db, new AuditService(t.db));
    withPayee = new OrderService(
      t.db,
      quotes,
      posting,
      accounts,
      new AbandonmentService(t.db),
      undefined,
      instructions,
    );
  });

  it('an ordinary sell still binds the customer’s own stored method', async () => {
    await fund('100');
    await methods.add(customerId, {
      type: 'UPI',
      label: 'GPay',
      holderName: 'Customer Name',
      upiVpa: 'customer@okaxis',
    });
    const quote = await sellQuote();

    const order = await withPayee.confirm(
      quote.id,
      customerId,
      'payee-plain-1',
    );

    expect(order.status).toBe('AWAITING_MERCHANT');
    const row = await t.pool.query(
      `SELECT payee_user_id, upi_vpa FROM order_payment_instruction WHERE order_id = $1`,
      [order.id],
    );
    const bound = row.rows[0] as { payee_user_id: string; upi_vpa: string };
    expect(bound.payee_user_id).toBe(customerId);
    expect(bound.upi_vpa).toBe('customer@okaxis');
  });

  it('an ordinary sell still refuses a customer with no stored method (422)', async () => {
    await fund('100');
    const quote = await sellQuote();

    await expect(
      withPayee.confirm(quote.id, customerId, 'payee-plain-2'),
    ).rejects.toThrow(/NO_PAYMENT_METHOD/i);
    expect(await balances.balance(accountId, 'LOCKED')).toBe(
      '0.000000000000000000',
    );
  });

  it('a sell paying a shop locks USDT for a customer who has no payment method at all', async () => {
    await fund('100');
    const quote = await sellQuote();

    const order = await withPayee.confirm(
      quote.id,
      customerId,
      'payee-shop-1',
      {
        externalPayee: {
          upiVpa: 'shop@okhdfcbank',
          holderName: 'Raj Kirana Store',
        },
      },
    );

    expect(order.status).toBe('AWAITING_MERCHANT');
    expect(await balances.balance(accountId, 'LOCKED')).toBe(
      '100.000000000000000000',
    );
    const row = await t.pool.query(
      `SELECT payee_user_id, upi_vpa, holder_name FROM order_payment_instruction WHERE order_id = $1`,
      [order.id],
    );
    const bound = row.rows[0] as {
      payee_user_id: string | null;
      upi_vpa: string;
      holder_name: string;
    };
    expect(bound.payee_user_id).toBeNull();
    expect(bound.upi_vpa).toBe('shop@okhdfcbank');
    expect(bound.holder_name).toBe('Raj Kirana Store');
  });
});

/** PRD §6.6. */
/**
 * PRD §9.1: a money operation needs a verified email and an enrolled
 * security factor. `confirm` checks it on the sell side, before the lock.
 *
 * Nothing asserted this. `seedUser` now seeds an onboarded account, which
 * is what every other spec here is about, so the gate itself is proven by
 * clearing the column rather than by 113 specs failing on it.
 */
describe('the security factor a sell order needs', () => {
  it('refuses to lock customer USDT without one', async () => {
    await fund('100');
    const quote = await sellQuote();
    await t.pool.query(
      `UPDATE "user" SET security_method = NULL, mfa_enrolled_at = NULL WHERE id = $1`,
      [customerId],
    );

    await expect(
      orders.confirm(quote.id, customerId, 'confirm-no-2fa'),
    ).rejects.toThrow(/2FA verification method/i);

    // Refused before the lock, so the money has not moved.
    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '100.000000000000000000',
    );
  });

  /** An enrolled authenticator satisfies it even with no stored preference. */
  it('accepts an enrolled authenticator alone', async () => {
    await fund('100');
    const quote = await sellQuote();
    await t.pool.query(
      `UPDATE "user" SET security_method = NULL, mfa_enrolled_at = now() WHERE id = $1`,
      [customerId],
    );

    await expect(
      orders.confirm(quote.id, customerId, 'confirm-totp-only'),
    ).resolves.toBeDefined();
  });

  /** A buy locks nothing of the customer's, so it is not gated here. */
  it('does not gate a buy order, which locks nothing of theirs', async () => {
    const quote = await quotes.create({
      userId: customerId,
      side: 'BUY',
      usdtAmount: '97',
    });
    await t.pool.query(
      `UPDATE "user" SET security_method = NULL, mfa_enrolled_at = NULL WHERE id = $1`,
      [customerId],
    );

    await expect(
      orders.confirm(quote.id, customerId, 'confirm-buy-no-2fa'),
    ).resolves.toBeDefined();
  });
});

describe('the state machine', () => {
  const legal: [string, string][] = [
    ['QUOTED', 'AWAITING_MERCHANT'],
    ['QUOTED', 'EXPIRED'],
    ['AWAITING_MERCHANT', 'ACCEPTED'],
    ['AWAITING_MERCHANT', 'EXPIRED'],
    ['ACCEPTED', 'PAYMENT_SUBMITTED'],
    ['ACCEPTED', 'DISPUTED'],
    ['PAYMENT_SUBMITTED', 'COMPLETED'],
    ['PAYMENT_SUBMITTED', 'DISPUTED'],
    ['DISPUTED', 'COMPLETED'],
    ['DISPUTED', 'REFUNDED'],
  ];

  it('every legal transition in §6.6 is allowed', () => {
    for (const [from, to] of legal) {
      expect(canTransition(from, to)).toBe(true);
    }
  });

  it('an illegal transition is refused', () => {
    expect(canTransition('QUOTED', 'COMPLETED')).toBe(false);
  });

  /**
   * A timeout may return funds to where they started. It may never advance
   * them to someone's benefit (PRD §6.9), so silence can never reach a
   * paying state from a waiting one.
   */
  it('nothing advances out of a terminal state', () => {
    for (const terminal of ['COMPLETED', 'REFUNDED', 'EXPIRED']) {
      for (const to of ORDER_STATES) {
        expect(canTransition(terminal, to)).toBe(false);
      }
    }
  });

  it('an order can never jump straight from waiting to completed', () => {
    expect(canTransition('AWAITING_MERCHANT', 'COMPLETED')).toBe(false);
    expect(canTransition('AWAITING_MERCHANT', 'PAYMENT_SUBMITTED')).toBe(false);
  });
});

/**
 * PRD §5 rule 2: every money operation is atomic, idempotent and auditable.
 * The two ways a confirmation can collide are a quote confirmed twice and a
 * key reused for something else; both must be refused rather than silently
 * answered with the wrong order.
 */
/**
 * PRD §13.5 requires object-level checks, not just route-level ones. A quote
 * id is not a capability: whoever holds one must not be able to lock someone
 * else's USDT into escrow.
 */
describe('whose quote it is', () => {
  it('refuses a confirmation from anyone but the customer who asked', async () => {
    await fund('100');
    const quote = await sellQuote();
    const stranger = await seedUser(t.pool, 'stranger@example.test');

    await expect(
      orders.confirm(quote.id, stranger, 'confirm-stranger'),
    ).rejects.toThrow(/not yours|your quote/i);
    expect(await balances.balance(accountId, 'LOCKED')).toBe(
      '0.000000000000000000',
    );
  });
});

describe('collisions', () => {
  it('a quote can be confirmed only once', async () => {
    await fund('100');
    const quote = await sellQuote();
    await orders.confirm(quote.id, customerId, 'key-a');

    await expect(orders.confirm(quote.id, customerId, 'key-b')).rejects.toThrow(
      /already been confirmed/i,
    );
  });

  it('refuses a key already used for a different quote', async () => {
    await fund('200');
    const first = await sellQuote();
    const second = await sellQuote();
    await orders.confirm(first.id, customerId, 'shared-key');

    await expect(
      orders.confirm(second.id, customerId, 'shared-key'),
    ).rejects.toThrow(/different quote/i);
  });
});

/**
 * PRD §11. The broadcast happens where the order reaches the merchants, so
 * every caller gets it — not only the HTTP one.
 */
describe('announcing a new order', () => {
  it('announces once when the order reaches the merchants', async () => {
    const announced: { orderId: string }[] = [];
    const withBroadcast = new OrderService(
      t.db,
      quotes,
      posting,
      accounts,
      new AbandonmentService(t.db),
      { broadcast: (o) => announced.push(o) },
    );
    await fund('100');
    const quote = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });

    const order = await withBroadcast.confirm(quote.id, customerId, 'b-1');

    expect(announced).toHaveLength(1);
    expect(announced[0].orderId).toBe(order.id);
  });

  /** A retry moved no money the first time it replayed, and moves no news. */
  it('announces nothing when the confirmation is a replay', async () => {
    const announced: { orderId: string }[] = [];
    const withBroadcast = new OrderService(
      t.db,
      quotes,
      posting,
      accounts,
      new AbandonmentService(t.db),
      { broadcast: (o) => announced.push(o) },
    );
    await fund('100');
    const quote = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });
    await withBroadcast.confirm(quote.id, customerId, 'b-1');

    await withBroadcast.confirm(quote.id, customerId, 'b-1');

    expect(announced).toHaveLength(1);
  });

  it('carries the quote snapshot, not a recomputed price', async () => {
    const announced: { customerRate: string; inrAmount: string }[] = [];
    const withBroadcast = new OrderService(
      t.db,
      quotes,
      posting,
      accounts,
      new AbandonmentService(t.db),
      { broadcast: (o) => announced.push(o) },
    );
    await fund('100');
    const quote = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '100',
    });

    await withBroadcast.confirm(quote.id, customerId, 'b-1');

    expect(announced[0].customerRate).toBe(quote.customerRate);
    expect(announced[0].inrAmount).toBe(quote.inrAmount);
  });
});
