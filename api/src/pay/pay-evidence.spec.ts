import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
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
import { EligibilityService } from '../p2p/eligibility.service';
import { OrderService, type Order } from '../p2p/order.service';
import { QuoteService } from '../p2p/quote.service';
import { PaymentMethodService } from '../payment/payment-method.service';
import { PayService, type UploadedEvidenceFile } from './pay.service';

/**
 * Evidence upload and read-back (PRD design §7.5, §7.6, Task 6).
 *
 * The underlying order is built exactly the way `assignment.service.spec.ts`
 * builds a QR pay order — `OrderService.confirm` with `externalPayee`, then
 * `AssignmentService.accept` — so "a merchant assigned to the order" means
 * the real `merchant_assignment` row Task 5 already proved correct, not a
 * fixture invented for this file.
 *
 * `ObjectStore` is stubbed, not PostgreSQL (the brief's own carve-out): the
 * stub's `put` reproduces the one behaviour these tests actually depend on —
 * refusing a content type outside the allow-list — so the "non-image
 * refused" case exercises `PayService`'s own catch-and-translate, not a
 * second copy of `object-store.spec.ts`'s assertions.
 */

const ALLOWED_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function makeStore() {
  return {
    // Shaped `async` to match `ObjectStore.put`'s signature; the body never
    // awaits anything, same arrangement as the mock adapters elsewhere.
    // eslint-disable-next-line @typescript-eslint/require-await
    put: jest.fn(async (_key: string, _body: Buffer, contentType: string) => {
      if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
        throw new Error(`unsupported content type "${contentType}"`);
      }
    }),
    signedUrl: jest.fn(
      // eslint-disable-next-line @typescript-eslint/require-await -- see above
      async (key: string, ttlSeconds: number) =>
        `https://evidence.example.test/${key}?ttl=${ttlSeconds}`,
    ),
  };
}

function png(bytes = 'fake-png-bytes'): UploadedEvidenceFile {
  return {
    buffer: Buffer.from(bytes),
    mimetype: 'image/png',
    size: bytes.length,
  };
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let quotes: QuoteService;
let orders: OrderService;
let eligibility: EligibilityService;
let assignments: AssignmentService;
let methods: PaymentMethodService;
let store: ReturnType<typeof makeStore>;
let pay: PayService;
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

  quotes = new QuoteService(t.db, new RateService(new MockRateProvider()));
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
  methods = new PaymentMethodService(t.db, new AuditService(t.db));

  store = makeStore();
  pay = new PayService(t.db, methods, quotes, orders, undefined, store);
});

afterAll(async () => {
  await t.close();
});

async function fund(
  accountId: string,
  amount: string,
  key: string,
): Promise<void> {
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

/** A QR pay order — a sell whose payee is a shop with no account here. */
async function qrOrder(key = 'qr-1'): Promise<Order> {
  await fund(customerAccount, '100', `qr-customer-${key}`);
  const quote = await quotes.create({
    userId: customerId,
    side: 'SELL',
    usdtAmount: '100',
  });
  return orders.confirm(quote.id, customerId, key, {
    externalPayee: {
      upiVpa: 'shop@okhdfcbank',
      holderName: 'Raj Kirana Store',
    },
  });
}

/** A merchant with the capability, balance and method needed to accept a QR pay order. */
async function merchant(email: string): Promise<string> {
  const { userId } = await seedMerchant(t.pool, email);
  const accountId = await accounts.ensureAccount(userId, 'USDT');
  await fund(accountId, '200', `fund-${email}`);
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

/** An order with a merchant already assigned — the state evidence upload needs. */
async function acceptedQrOrder(
  key = 'qr-1',
): Promise<{ order: Order; merchantId: string }> {
  const order = await qrOrder(key);
  const merchantId = await merchant(`merchant-${key}@example.test`);
  await assignments.accept(order.id, merchantId, `accept-${key}`);
  return { order, merchantId };
}

async function proofCount(orderId: string): Promise<number> {
  const r = await t.pool.query(
    `SELECT count(*)::int AS n FROM payment_proof WHERE order_id = $1 AND url IS NOT NULL`,
    [orderId],
  );
  return (r.rows[0] as { n: number }).n;
}

describe('PayService.uploadEvidence', () => {
  it('lets the merchant assigned to the order upload a screenshot', async () => {
    const { order, merchantId } = await acceptedQrOrder('upload-1');

    const result = await pay.uploadEvidence(order.id, merchantId, png());

    expect(result).toEqual({ uploaded: true });
    expect(store.put).toHaveBeenCalledTimes(1);
    const [key, , contentType] = store.put.mock.calls[0];
    // `pay/{orderId}/{uuid}` exactly (brief, Step 3).
    expect(key).toMatch(
      new RegExp(
        `^pay/${order.id}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
      ),
    );
    expect(contentType).toBe('image/png');

    const row = await t.pool.query(
      `SELECT url FROM payment_proof WHERE order_id = $1`,
      [order.id],
    );
    expect((row.rows[0] as { url: string }).url).toBe(key);
  });

  /**
   * A merchant who exists, has a method, and could in principle work QR pay
   * orders — but is not the one `merchant_assignment` names for *this*
   * order. Refused, and nothing is written or uploaded.
   */
  it('refuses a merchant who is not assigned to the order', async () => {
    const { order } = await acceptedQrOrder('upload-2');
    const otherMerchantId = await merchant('other-merchant@example.test');

    await expect(
      pay.uploadEvidence(order.id, otherMerchantId, png()),
    ).rejects.toThrow(ForbiddenException);

    expect(store.put).not.toHaveBeenCalled();
    expect(await proofCount(order.id)).toBe(0);
  });

  it('refuses a non-image upload, writing nothing', async () => {
    const { order, merchantId } = await acceptedQrOrder('upload-3');
    const file: UploadedEvidenceFile = {
      buffer: Buffer.from('%PDF-1.4 not a screenshot'),
      mimetype: 'application/pdf',
      size: 20,
    };

    await expect(
      pay.uploadEvidence(order.id, merchantId, file),
    ).rejects.toThrow(BadRequestException);

    // Reached the store — this is PayService's translation of the store's
    // own refusal, not a check that short-circuits before ever trying.
    expect(store.put).toHaveBeenCalledTimes(1);
    expect(await proofCount(order.id)).toBe(0);
  });

  /**
   * Asserts the specific "attach a screenshot" message, not just the
   * exception class: the generic `BadRequestException` the `put` catch
   * block also throws for a bad content type would otherwise make this
   * pass for the wrong reason (an absent `file` makes `file.buffer` throw
   * first, and a broad `catch {}` around `store.put` would swallow that
   * too) — caught by the guard-deletion check, see the task report.
   */
  it('refuses an upload with no file attached', async () => {
    const { order, merchantId } = await acceptedQrOrder('upload-4');

    await expect(
      pay.uploadEvidence(order.id, merchantId, undefined),
    ).rejects.toThrow(/attach a screenshot/i);
    expect(store.put).not.toHaveBeenCalled();
  });

  it('refuses an upload against a payment that does not exist', async () => {
    await expect(
      pay.uploadEvidence(randomUUID(), customerId, png()),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('PayService.getEvidence', () => {
  it('returns a signed URL for the customer, never the bytes', async () => {
    const { order, merchantId } = await acceptedQrOrder('read-1');
    await pay.uploadEvidence(order.id, merchantId, png());
    store.signedUrl.mockClear();

    const result = await pay.getEvidence(order.id, customerId);

    expect(Object.keys(result)).toEqual(['url']);
    expect(store.signedUrl).toHaveBeenCalledTimes(1);
    const [key, ttl] = store.signedUrl.mock.calls[0];
    expect(ttl).toBe(300);
    expect(result.url).toBe(`https://evidence.example.test/${key}?ttl=${ttl}`);
  });

  it('also lets the assigned merchant read their own upload back', async () => {
    const { order, merchantId } = await acceptedQrOrder('read-2');
    await pay.uploadEvidence(order.id, merchantId, png());

    const result = await pay.getEvidence(order.id, merchantId);
    expect(typeof result.url).toBe('string');
    expect(result.url.length).toBeGreaterThan(0);
  });

  /** Review Focus 5. */
  it('refuses a third user who is neither party nor staff', async () => {
    const { order, merchantId } = await acceptedQrOrder('read-3');
    await pay.uploadEvidence(order.id, merchantId, png());
    const strangerId = await seedUser(t.pool, 'stranger@example.test');

    await expect(pay.getEvidence(order.id, strangerId)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('refuses before any screenshot has been uploaded', async () => {
    const { order } = await acceptedQrOrder('read-4');

    await expect(pay.getEvidence(order.id, customerId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('refuses a read against a payment that does not exist', async () => {
    await expect(pay.getEvidence(randomUUID(), customerId)).rejects.toThrow(
      NotFoundException,
    );
  });
});
