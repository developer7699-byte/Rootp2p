import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import verifyUPI from 'validate-upi-id';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import {
  makeTestDb,
  seedAsset,
  seedMerchant,
  seedUser,
  type TestDb,
} from '../ledger/test-db';
import { AbandonmentService } from '../p2p/abandonment.service';
import { AssignmentService } from '../p2p/assignment.service';
import { CapabilityService } from '../capability/capability.service';
import { EligibilityService } from '../p2p/eligibility.service';
import { OrderService } from '../p2p/order.service';
import { QuoteService } from '../p2p/quote.service';
import { AuditService } from '../audit/audit.service';
import { PaymentInstructionService } from '../payment/payment-instruction.service';
import { PaymentMethodService } from '../payment/payment-method.service';
import { PayService } from './pay.service';

/**
 * The VPA lookup is the only untrusted I/O here (PRD §7.8) — everything else
 * is the real P2P engine against the real database (PRD §13.4), the same way
 * `order.service.spec.ts` exercises it.
 */
jest.mock('validate-upi-id', () => jest.fn());
const lookup = verifyUPI as unknown as jest.Mock;

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let quotes: QuoteService;
let orders: OrderService;
let methods: PaymentMethodService;
let pay: PayService;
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
    undefined,
    new PaymentInstructionService(t.db),
  );
  methods = new PaymentMethodService(t.db, new AuditService(t.db));
  pay = new PayService(t.db, methods, quotes, orders);

  lookup.mockReset();
  // The verifier's default answer disagrees with any QR claim on purpose —
  // a test that happened to use the same name both ways could not tell a
  // correct implementation from one that forwarded the QR's own claim.
  lookup.mockResolvedValue({
    vpaValid: true,
    payeeAccountName: 'Verified Shop Name',
  });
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

describe('PayService.resolvePayee', () => {
  it("returns the VPA and the verifier's name, not the QR's claim", async () => {
    const result = await pay.resolvePayee(
      'upi://pay?pa=shop@okaxis&pn=Chai%20Point',
    );

    expect(result).toEqual({
      vpa: 'shop@okaxis',
      payeeName: 'Chai Point',
      verifiedName: 'Verified Shop Name',
      amountInr: null,
    });
  });

  /**
   * PRD §7.2: the verifier failing soft ("unavailable") is correct for
   * saving a payment method and wrong here — the resolved name is the only
   * thing standing between the customer and a swapped QR sticker, so this
   * path goes dark during a verifier outage rather than trusting the QR.
   */
  it('blocks rather than trusting the QR when the verifier is unavailable', async () => {
    lookup.mockRejectedValue(new Error('network down'));

    let caught: unknown;
    try {
      await pay.resolvePayee('upi://pay?pa=shop@okaxis&pn=Chai%20Point');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    const message = (caught as Error).message;
    expect(message).toMatch(/try again/i);
    // The fault is the system's, not the customer's — nothing should read
    // as "you did something wrong".
    expect(message).not.toMatch(
      /you (scanned|typed|entered)|your (qr|mistake)/i,
    );
  });

  it('refuses a VPA the verifier reports invalid', async () => {
    lookup.mockResolvedValue({ vpaValid: false });

    await expect(
      pay.resolvePayee('upi://pay?pa=shop@okaxis&pn=Chai%20Point'),
    ).rejects.toThrow(BadRequestException);
  });

  /**
   * Deferred finding 2 (Task 3): `parseUpiQr` ignores `cu`, so a QR priced in
   * another currency would otherwise be treated as rupees. This flow pays
   * rupees, so a non-INR QR is refused rather than silently mispriced.
   */
  it('refuses a QR priced in a currency other than rupees', async () => {
    await expect(
      pay.resolvePayee('upi://pay?pa=shop@okaxis&pn=Chai%20Point&cu=USD'),
    ).rejects.toThrow(/rupee/i);
    // Refused before the verifier is ever asked.
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('PayService.createPayment', () => {
  /**
   * Below `upiPay.minInr` (default ₹100). ₹99 converts to roughly 1.05 USDT
   * at the mock rate — comfortably inside `order.minUsdt` (1) and well
   * within the funded balance, so nothing else in the pipeline would refuse
   * this amount. Only the floor can be the reason it is refused.
   */
  it('refuses a payment below the floor, naming rupees and nothing else', async () => {
    await fund('1000');

    let caught: unknown;
    try {
      await pay.createPayment(
        customerId,
        { vpa: 'shop@okaxis', amountInr: '99' },
        'pay-floor-1',
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    const message = (caught as Error).message;
    expect(message).toContain('₹');
    expect(message).not.toMatch(/usdt/i);
    expect(message).not.toMatch(/\border\b/i);
  });

  /**
   * Review Focus 1: the same customer-copy assertion, but for the ledger's
   * own insufficient-balance refusal rather than the floor. Unguarded, that
   * refusal reads "Your balance is 10.00 USDT, but this needs ... USDT" —
   * USDT-shaped and with no ₹ at all — so this only passes if `createPayment`
   * translates it.
   */
  it('refuses a payment above the available balance, naming rupees and nothing else', async () => {
    await fund('10');

    let caught: unknown;
    try {
      await pay.createPayment(
        customerId,
        { vpa: 'shop@okaxis', amountInr: '5000' },
        'pay-balance-1',
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    const message = (caught as Error).message;
    expect(message).toContain('₹');
    expect(message).not.toMatch(/usdt/i);
    expect(message).not.toMatch(/\border\b/i);
  });

  /**
   * Task 4 review finding 1b: `quotes.create`'s own size limits
   * ("The largest order is 10000 USDT.") are just as USDT-and-order-shaped
   * as the ledger's balance refusal, and used to be thrown outside the
   * translating `try`. ₹10,000,000 converts to far more than the 10000 USDT
   * ceiling at the mock rate, and comfortably clears `upiPay.minInr`, so the
   * ceiling is the only reason this can be refused — no funding is needed
   * because `quotes.create` refuses before any balance is ever read.
   */
  it('refuses a payment above the engine’s order ceiling, naming no asset or order', async () => {
    let caught: unknown;
    try {
      await pay.createPayment(
        customerId,
        { vpa: 'shop@okaxis', amountInr: '10000000' },
        'pay-ceiling-1',
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    const message = (caught as Error).message;
    expect(message).not.toMatch(/usdt/i);
    expect(message).not.toMatch(/\border\b/i);
    expect(message).not.toMatch(/\bsell\b/i);
  });

  it('creates exactly one order, paid to a shop with no account here', async () => {
    await fund('1000');

    const result = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'pay-create-1',
    );

    expect(result.status).toBe('AWAITING_MERCHANT');
    expect(result.vpa).toBe('shop@okaxis');
    expect(result.payeeName).toBe('Verified Shop Name');

    const orderCount = await t.pool.query(
      `SELECT count(*)::int AS n FROM p2p_order`,
    );
    expect((orderCount.rows[0] as { n: number }).n).toBe(1);

    const instruction = await t.pool.query(
      `SELECT payee_user_id, upi_vpa FROM order_payment_instruction WHERE order_id = $1`,
      [result.id],
    );
    const bound = instruction.rows[0] as {
      payee_user_id: string | null;
      upi_vpa: string;
    };
    expect(bound.payee_user_id).toBeNull();
    expect(bound.upi_vpa).toBe('shop@okaxis');
  });

  /**
   * Review Focus 2 / deferred finding 1 (Task 3): `createPayment` builds a
   * fresh quote every call, but `OrderService.confirm`'s own idempotency is
   * keyed off the quote it is handed. A naive retry that quotes again would
   * hand `confirm` a *different* quote id under the same key, which it
   * treats as "key already used for a different quote" — stranding the
   * customer rather than returning what the first call already did.
   */
  it('a retried payment under the same key returns the original rather than stranding it', async () => {
    await fund('1000');

    const first = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'pay-retry-1',
    );
    const second = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'pay-retry-1',
    );

    expect(second.id).toBe(first.id);
    expect(second.status).toBe('AWAITING_MERCHANT');

    const orderCount = await t.pool.query(
      `SELECT count(*)::int AS n FROM p2p_order`,
    );
    expect((orderCount.rows[0] as { n: number }).n).toBe(1);
  });

  /**
   * Task 4 review finding 2: the payee is already frozen onto an immutable
   * instruction row once an order exists, so a retry has nothing left to
   * verify. PRD §7.2 treats a verifier outage as an expected condition, not
   * an exotic one — a retry during one must still be able to recover what
   * the first call already did, which means the existing-order lookup has
   * to run *before* the VPA is re-verified, not after.
   */
  it('a retry recovers the original payment even if the verifier is down for the retry', async () => {
    await fund('1000');

    const first = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'pay-retry-outage-1',
    );

    lookup.mockRejectedValue(new Error('network down'));

    const second = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'pay-retry-outage-1',
    );

    expect(second.id).toBe(first.id);
    expect(second.status).toBe('AWAITING_MERCHANT');
  });
});

/**
 * Task 8: the customer's own read model. The engine sees a sell order; the
 * customer must never see one — not an ordinary sell leaking into the list,
 * and not a field name borrowed from the engine's own vocabulary.
 */
describe('PayService.listPayments / PayService.paymentDetail (Task 8)', () => {
  let capabilities: CapabilityService;
  let eligibility: EligibilityService;
  let assignments: AssignmentService;

  beforeEach(() => {
    capabilities = new CapabilityService(t.db);
    eligibility = new EligibilityService(
      t.db,
      quotes,
      balances,
      capabilities,
      accounts,
    );
    // The payee binder (Task 5), so an accepted QR payment's PAYER row —
    // which `paidBy` reads — actually gets written, not just the assignment.
    assignments = new AssignmentService(
      t.db,
      quotes,
      eligibility,
      posting,
      accounts,
      undefined,
      new PaymentInstructionService(t.db),
    );
  });

  async function fundAccount(
    targetAccountId: string,
    amount: string,
    key: string,
  ): Promise<void> {
    await posting.post({
      idempotencyKey: key,
      memo: 'opening balance',
      lines: [
        {
          accountId: targetAccountId,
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

  /** A merchant who can accept a QR pay order and pay from a bank account. */
  async function merchantWithCapability(email: string): Promise<string> {
    const { userId } = await seedMerchant(t.pool, email);
    const merchantAccountId = await accounts.ensureAccount(userId, 'USDT');
    await fundAccount(merchantAccountId, '200', `fund-${email}`);
    await capabilities.grant(userId, 'P2P_SELL', {
      actorId: null,
      reason: 'merchant onboarding',
    });
    await methods.add(userId, {
      type: 'BANK',
      label: 'HDFC',
      holderName: 'Payer',
      accountNumber: '50100198765432',
      ifsc: 'HDFC0005678',
    });
    return userId;
  }

  /** Recursively every key a JSON response carries, nested objects included. */
  function allKeys(value: unknown, acc: string[] = []): string[] {
    if (value && typeof value === 'object') {
      for (const [key, nested] of Object.entries(value)) {
        acc.push(key);
        allKeys(nested, acc);
      }
    }
    return acc;
  }

  it("the list contains only this user's QR payments and no ordinary sells", async () => {
    await fund('5000');
    const qr = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'list-qr-1',
    );

    // An ordinary sell, same customer: needs a payment method of its own
    // (QR pay needs none), and goes through the engine directly — it is not
    // something a customer created through `PayService`.
    await methods.add(customerId, {
      type: 'UPI',
      label: 'Mine',
      holderName: 'Customer',
      upiVpa: 'customer@okhdfcbank',
    });
    const sellQuote = await quotes.create({
      userId: customerId,
      side: 'SELL',
      usdtAmount: '10',
    });
    await orders.confirm(sellQuote.id, customerId, 'list-sell-1');

    const list = await pay.listPayments(customerId);

    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(qr.id);
  });

  it('the detail exposes paidBy only once a merchant has accepted', async () => {
    await fund('1000');
    const qr = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'detail-1',
    );

    const before = await pay.paymentDetail(customerId, qr.id);
    expect(before.paidBy).toBeNull();

    const merchantId = await merchantWithCapability(
      'merchant-detail@example.test',
    );
    await assignments.accept(qr.id, merchantId, 'accept-detail-1');

    const after = await pay.paymentDetail(customerId, qr.id);
    expect(after.paidBy).toEqual({ holderName: 'Payer', upiVpa: null });
  });

  it("a stranger's payment is a 404", async () => {
    await fund('1000');
    const qr = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'detail-stranger-1',
    );
    const strangerId = await seedUser(t.pool, 'stranger@example.test');

    await expect(
      pay.paymentDetail(strangerId, qr.id),
    ).rejects.toThrow(NotFoundException);
  });

  it('no field name in the response contains merchant, escrow or sell', async () => {
    await fund('1000');
    const qr = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '500' },
      'detail-vocab-1',
    );
    const merchantId = await merchantWithCapability(
      'merchant-vocab@example.test',
    );
    await assignments.accept(qr.id, merchantId, 'accept-vocab-1');

    const detail = await pay.paymentDetail(customerId, qr.id);

    for (const key of allKeys(detail)) {
      expect(key).not.toMatch(/merchant|escrow|sell/i);
    }
  });
});

/**
 * Task: "send the QR picture to the merchant". The merchant screen needs
 * the shop's own code, byte for byte — one rebuilt from the VPA loses the
 * merchant parameters and scans as a person-to-person transfer, which is a
 * different payment with different limits and a different soundbox line.
 */
describe('PayService.createPayment — the scanned QR', () => {
  const QR =
    'upi://pay?pa=shop@okaxis&pn=Chai%20Point&mc=5411&tr=TR90210&sign=SIGNED';

  it('keeps the scanned payload on the payment, exactly as scanned', async () => {
    await fund('1000');

    const view = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '250', payload: QR },
      'pay-qr-keep-1',
    );

    const row = await t.pool.query(
      `SELECT qr_payload FROM order_payment_instruction
        WHERE order_id = $1 AND role = 'PAYEE'`,
      [view.id],
    );
    expect((row.rows[0] as { qr_payload: string | null }).qr_payload).toBe(QR);
  });

  it('pays fine when no payload travels — a typed UPI ID has no QR', async () => {
    await fund('1000');

    const view = await pay.createPayment(
      customerId,
      { vpa: 'shop@okaxis', amountInr: '250' },
      'pay-qr-none-1',
    );

    const row = await t.pool.query(
      `SELECT qr_payload FROM order_payment_instruction
        WHERE order_id = $1 AND role = 'PAYEE'`,
      [view.id],
    );
    expect(
      (row.rows[0] as { qr_payload: string | null }).qr_payload,
    ).toBeNull();
  });

  /**
   * The two fields have to agree before any money moves. A payload naming
   * another shop can only mislead the merchant who scans it, so it is
   * refused at the boundary rather than quietly dropped — and refused
   * before the quote, so nothing is created to clean up.
   */
  it('refuses a payload that names a different shop than the VPA being paid', async () => {
    await fund('1000');

    await expect(
      pay.createPayment(
        customerId,
        {
          vpa: 'shop@okaxis',
          amountInr: '250',
          payload: 'upi://pay?pa=other-shop@okaxis&pn=Not%20The%20Shop',
        },
        'pay-qr-mismatch-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const count = await t.pool.query(
      `SELECT count(*)::int AS n FROM p2p_order WHERE customer_id = $1`,
      [customerId],
    );
    expect((count.rows[0] as { n: number }).n).toBe(0);
  });
});
