import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { AuditService } from '../audit/audit.service';
import { makeTestDb, seedUser, type TestDb } from '../ledger/test-db';
import { PaymentInstructionService } from './payment-instruction.service';
import { PaymentMethodService } from './payment-method.service';

let t: TestDb;
let instructions: PaymentInstructionService;
let methods: PaymentMethodService;
let payeeId: string;

const BANK = {
  type: 'BANK' as const,
  label: 'HDFC',
  holderName: 'Aarav Sharma',
  accountNumber: '50100123456789',
  ifsc: 'HDFC0001234',
};

/** A bare order to bind against — the engine owns the real confirm/accept path. */
async function seedOrder(pool: Pool, customerId: string): Promise<string> {
  const q = await pool.query(
    `INSERT INTO p2p_quote
       (user_id, side, reference_rate, customer_rate, markup_bps, usdt_amount,
        inr_amount, authoritative_side, platform_fee_usdt, provider, expires_at)
     VALUES ($1,'SELL','96.00','97.00',100,'100','9700','CRYPTO','3','mock', now() + interval '1 hour')
     RETURNING id`,
    [customerId],
  );
  const o = await pool.query(
    `INSERT INTO p2p_order (quote_id, customer_id, status, idempotency)
     VALUES ($1, $2, 'AWAITING_MERCHANT', $3) RETURNING id`,
    [(q.rows[0] as { id: string }).id, customerId, `idem-${Math.random()}`],
  );
  return (o.rows[0] as { id: string }).id;
}

beforeAll(() => {
  t = makeTestDb();
}, 30000);

beforeEach(async () => {
  await t.reset();
  instructions = new PaymentInstructionService(t.db);
  methods = new PaymentMethodService(t.db, new AuditService(t.db));
  payeeId = await seedUser(t.pool, 'payee@example.test');
});

afterAll(async () => {
  await t.close();
});

it('freezes the payee’s default method onto the order', async () => {
  await methods.add(payeeId, BANK);
  const orderId = await seedOrder(t.pool, payeeId);

  const bound = await instructions.bind(orderId, payeeId);
  expect(bound.orderId).toBe(orderId);
  expect(bound.type).toBe('BANK');
  expect(bound.accountNumber).toBe('50100123456789');
  expect(bound.ifsc).toBe('HDFC0001234');
});

it('binds a specifically chosen method', async () => {
  await methods.add(payeeId, BANK);
  const upi = await methods.add(payeeId, {
    type: 'UPI',
    label: 'GPay',
    holderName: 'Aarav Sharma',
    upiVpa: 'aarav@okhdfcbank',
  });
  const orderId = await seedOrder(t.pool, payeeId);

  const bound = await instructions.bind(orderId, payeeId, { methodId: upi.id });
  expect(bound.type).toBe('UPI');
  expect(bound.upiVpa).toBe('aarav@okhdfcbank');
});

it('refuses to bind when the payee has no method (422)', async () => {
  const orderId = await seedOrder(t.pool, payeeId);
  await expect(instructions.bind(orderId, payeeId)).rejects.toBeInstanceOf(
    UnprocessableEntityException,
  );
});

it('refuses a method the payee does not own (422)', async () => {
  const strangerId = await seedUser(t.pool, 'stranger@example.test');
  const theirs = await methods.add(strangerId, BANK);
  const orderId = await seedOrder(t.pool, payeeId);
  await expect(
    instructions.bind(orderId, payeeId, { methodId: theirs.id }),
  ).rejects.toBeInstanceOf(UnprocessableEntityException);
});

it('is immutable: removing the source method does not change the snapshot', async () => {
  const m = await methods.add(payeeId, BANK);
  const orderId = await seedOrder(t.pool, payeeId);
  await instructions.bind(orderId, payeeId);

  await methods.remove(payeeId, m.id);

  const row = await t.pool.query(
    `SELECT account_number, ifsc FROM order_payment_instruction WHERE order_id = $1`,
    [orderId],
  );
  const snap = row.rows[0] as { account_number: string; ifsc: string };
  expect(snap.account_number).toBe('50100123456789');
  expect(snap.ifsc).toBe('HDFC0001234');
});

it('is idempotent: binding twice keeps one instruction', async () => {
  await methods.add(payeeId, BANK);
  const orderId = await seedOrder(t.pool, payeeId);

  const first = await instructions.bind(orderId, payeeId);
  const second = await instructions.bind(orderId, payeeId);
  expect(second).toEqual(first);

  const count = await t.pool.query(
    `SELECT count(*)::int AS n FROM order_payment_instruction WHERE order_id = $1`,
    [orderId],
  );
  expect((count.rows[0] as { n: number }).n).toBe(1);
});

/**
 * UPI QR pay (scan-and-pay): the rupees go to a shop that has no account
 * here. There is no user to resolve a stored method against, so the
 * instruction is built straight from what the QR said rather than from
 * `payment_method` (PRD §7.8).
 */
it('binds an external payee — a shop with no account here', async () => {
  const orderId = await seedOrder(t.pool, payeeId);

  const bound = await instructions.bind(orderId, payeeId, {
    externalPayee: {
      upiVpa: 'shop@okhdfcbank',
      holderName: 'Raj Kirana Store',
    },
  });

  expect(bound.payeeUserId).toBeNull();
  expect(bound.type).toBe('UPI');
  expect(bound.upiVpa).toBe('shop@okhdfcbank');
  expect(bound.holderName).toBe('Raj Kirana Store');
  expect(bound.accountNumber).toBeNull();
  expect(bound.ifsc).toBeNull();
});

it('lower-cases the external VPA — VPAs are case-insensitive', async () => {
  const orderId = await seedOrder(t.pool, payeeId);

  const bound = await instructions.bind(orderId, payeeId, {
    externalPayee: {
      upiVpa: 'Shop@OkHDFCBank',
      holderName: 'Raj Kirana Store',
    },
  });

  expect(bound.upiVpa).toBe('shop@okhdfcbank');
});

/**
 * Defence in depth (not `parseUpiQr`'s trust boundary, which already
 * checked this): `bind` is the one place every path to this immutable row
 * passes through, so it refuses a shape no VPA can have rather than
 * freezing it onto an order a human will be told to pay.
 */
it('refuses an external payee whose VPA has no usable shape', async () => {
  const orderId = await seedOrder(t.pool, payeeId);

  await expect(
    instructions.bind(orderId, payeeId, {
      externalPayee: { upiVpa: 'not-a-vpa', holderName: 'Raj Kirana Store' },
    }),
  ).rejects.toThrow(BadRequestException);

  const count = await t.pool.query(
    `SELECT count(*)::int AS n FROM order_payment_instruction WHERE order_id = $1`,
    [orderId],
  );
  expect((count.rows[0] as { n: number }).n).toBe(0);
});

it('caps an external payee’s claimed name at 120 characters', async () => {
  const orderId = await seedOrder(t.pool, payeeId);
  const longName = 'A'.repeat(200);

  const bound = await instructions.bind(orderId, payeeId, {
    externalPayee: { upiVpa: 'shop@okhdfcbank', holderName: longName },
  });

  expect(bound.holderName).toBe('A'.repeat(120));
});

it('refuses to bind both a stored method and an external payee', async () => {
  // A real, bindable method — so if the guard were removed, this call would
  // otherwise *succeed* down the stored-method path, and the test would
  // have to be failing for the guard's reason rather than a database error.
  const mine = await methods.add(payeeId, BANK);
  const orderId = await seedOrder(t.pool, payeeId);

  await expect(
    instructions.bind(orderId, payeeId, {
      methodId: mine.id,
      externalPayee: {
        upiVpa: 'shop@okhdfcbank',
        holderName: 'Raj Kirana Store',
      },
    }),
  ).rejects.toThrow(BadRequestException);
  await expect(
    instructions.bind(orderId, payeeId, {
      methodId: mine.id,
      externalPayee: {
        upiVpa: 'shop@okhdfcbank',
        holderName: 'Raj Kirana Store',
      },
    }),
  ).rejects.toThrow(/never both/);

  // Nothing was frozen onto the order by either rejected attempt.
  const count = await t.pool.query(
    `SELECT count(*)::int AS n FROM order_payment_instruction WHERE order_id = $1`,
    [orderId],
  );
  expect((count.rows[0] as { n: number }).n).toBe(0);
});

/**
 * The shop's own QR, kept so the merchant can be shown the identical code
 * rather than a lossy one rebuilt from the VPA alone — a regenerated QR
 * drops the merchant parameters (`mc`, `tr`, `sign`) and scans as a plain
 * transfer instead of a merchant payment.
 */
it('stores the scanned QR payload beside the external payee', async () => {
  const orderId = await seedOrder(t.pool, payeeId);
  const payload =
    'upi://pay?pa=shop@okhdfcbank&pn=Raj%20Kirana&mc=5411&tr=TR123&sign=abc';

  const bound = await instructions.bind(orderId, payeeId, {
    externalPayee: {
      upiVpa: 'shop@okhdfcbank',
      holderName: 'Raj Kirana Store',
      qrPayload: payload,
    },
  });

  expect(bound.qrPayload).toBe(payload);
});

/**
 * Defence in depth, like the VPA shape check above: a payload whose own
 * `pa` is a different shop would put a QR on the merchant's screen that
 * pays somebody other than the payee frozen beside it. The row still binds
 * — the payment is good, the VPA line is what it always was — but the
 * contradicting QR is not kept.
 */
it('drops a QR payload that names a different shop than the payee', async () => {
  const orderId = await seedOrder(t.pool, payeeId);

  const bound = await instructions.bind(orderId, payeeId, {
    externalPayee: {
      upiVpa: 'shop@okhdfcbank',
      holderName: 'Raj Kirana Store',
      qrPayload: 'upi://pay?pa=someone-else@okaxis&pn=Not%20The%20Shop',
    },
  });

  expect(bound.upiVpa).toBe('shop@okhdfcbank');
  expect(bound.qrPayload).toBeNull();
});

it('drops a QR payload that is not a UPI QR at all', async () => {
  const orderId = await seedOrder(t.pool, payeeId);

  const bound = await instructions.bind(orderId, payeeId, {
    externalPayee: {
      upiVpa: 'shop@okhdfcbank',
      holderName: 'Raj Kirana Store',
      qrPayload: 'https://example.test/not-a-qr',
    },
  });

  expect(bound.qrPayload).toBeNull();
});

it('binds a stored method with no QR payload', async () => {
  await methods.add(payeeId, BANK);
  const orderId = await seedOrder(t.pool, payeeId);

  const bound = await instructions.bind(orderId, payeeId);

  expect(bound.qrPayload).toBeNull();
});
