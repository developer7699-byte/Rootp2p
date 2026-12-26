import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { Pool } from 'pg';
import verifyUPI from 'validate-upi-id';
import { AppModule } from './../src/app.module';
import { timeCounter, totpCode } from './../src/auth/v1/totp';
import { usdt, usdtString } from './../src/money/money';

/**
 * The VPA lookup is the only untrusted I/O on this path (PRD §7.8), stubbed
 * exactly as `pay.service.spec.ts` stubs it. Everything else here is the real
 * engine: real Postgres, real ledger, real row locking — nothing else in this
 * suite is mocked.
 */
jest.mock('validate-upi-id', () => jest.fn());
const lookup = verifyUPI as unknown as jest.Mock;

function data<T = Record<string, unknown>>(res: { body: unknown }): T {
  return (res.body as { data: T }).data;
}

const CODE = '246810';

/** A registered, verified, authenticator-enrolled account with a session. */
interface Party {
  userId: string;
  token: string;
  secret: string;
  email: string;
}

/**
 * Drives a full UPI QR payment through the real engine (Task 11).
 *
 * Every piece of this feature has its own unit tests; nothing before this
 * has driven the whole path — resolve, pay, accept, UTR, confirm — through a
 * live HTTP server and a live Postgres instance in one go. That is the only
 * place the seams between the eight tasks that built this show up.
 */
describe('UPI QR pay, end to end (e2e)', () => {
  let app: INestApplication;
  let pool: Pool;
  let http: App;

  beforeAll(async () => {
    process.env.OTP_STATIC_DEV = CODE;
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ??
      'postgresql://fundfusion:fundfusion_dev_only@localhost:5433/fundfusion_test';

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`TRUNCATE TABLE audit_log, system_setting, user_capability,
      role_capability, session, otp_challenge, ledger_entry, ledger_transaction,
      merchant_assignment, payment_proof, p2p_order, p2p_quote, merchant_profile,
      withdrawal, withdrawal_address, deposit, chain_cursor,
      wallet_address, wallet_account, wallet, blockchain_network, asset,
      user_role, "user", role
      RESTART IDENTITY CASCADE`);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer() as App;

    await request(http).post('/api/v1/admin/seed').expect(201);

    // Disagrees with the QR's own claimed name on purpose (same discipline as
    // `pay.service.spec.ts`): a test that used the same name both ways could
    // not tell a correct implementation from one that trusted the sticker.
    lookup.mockResolvedValue({
      vpaValid: true,
      payeeAccountName: 'Verified Shop Name',
    });
  }, 90000);

  afterAll(async () => {
    await pool?.end();
    await app?.close();
  });

  async function signUp(name: string): Promise<Party> {
    const email = `${name}${Date.now()}@example.test`;
    const registered = await request(http)
      .post('/api/v1/auth/register')
      .send({ email, password: 'Example!Demo1', displayName: name })
      .expect(201);
    const userId = data<{ userId: string }>(registered).userId;

    const verified = await request(http)
      .post('/api/v1/auth/register/verify')
      .send({ email, code: CODE })
      .expect(201);
    const token = data<{ accessToken: string }>(verified).accessToken;

    const begun = await request(http)
      .post('/api/v1/auth/mfa/begin')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const secret = data<{ secret: string }>(begun).secret;

    await request(http)
      .post('/api/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: totpCode(secret, timeCounter(Date.now())) })
      .expect(201);

    return { userId, token, secret, email };
  }

  async function becomeMerchant(userId: string, desk: string) {
    await pool.query(
      `INSERT INTO merchant_profile (user_id, desk_name, status, buy_enabled, sell_enabled)
       VALUES ($1, $2, 'ACTIVE', true, true)`,
      [userId, desk],
    );
    await pool.query(
      `INSERT INTO user_role (user_id, role_id)
       SELECT $1, id FROM role WHERE name = 'MERCHANT'`,
      [userId],
    );
  }

  /** An opening balance, posted as a journal like every other movement. */
  async function fund(party: Party, amount: string) {
    // The wallet account is created on first use, and reading a balance is
    // a first use. Nothing else here would create it.
    await asUser(party, 'get', '/api/v1/wallet/balances').expect(200);

    const account = await pool.query(
      `SELECT wa.id FROM wallet_account wa
         JOIN wallet w ON w.id = wa.wallet_id
        WHERE w.user_id = $1`,
      [party.userId],
    );
    const accountId = (account.rows[0] as { id: string } | undefined)?.id;
    if (!accountId) throw new Error(`no wallet account for ${party.userId}`);

    const tx = await pool.query(
      `INSERT INTO ledger_transaction (reference, memo, idempotency, fingerprint)
       VALUES (gen_random_uuid()::text, 'opening balance', $1, $1) RETURNING id`,
      [`fund-${party.userId}`],
    );
    const txId = (tx.rows[0] as { id: string }).id;
    await pool.query(
      `INSERT INTO ledger_entry (transaction_id, account_id, account_type, direction, amount, asset_symbol)
       VALUES ($1, $2, 'AVAILABLE', 'CREDIT', $3, 'USDT'),
              ($1, NULL, 'EXTERNAL', 'DEBIT', $3, 'USDT')`,
      [txId, accountId, amount],
    );
  }

  function asUser(party: Party, method: 'post' | 'get', path: string) {
    return request(http)
      [method](path)
      .set('Authorization', `Bearer ${party.token}`);
  }

  async function addBankMethod(party: Party, accountNumber: string): Promise<string> {
    const res = await asUser(party, 'post', '/api/v1/wallet/payment-methods')
      .send({
        type: 'BANK',
        label: 'Primary',
        holderName: 'Account Holder',
        accountNumber,
        ifsc: 'HDFC0001234',
      })
      .expect(201);
    return data<{ id: string }>(res).id;
  }

  async function availableBalance(party: Party): Promise<string> {
    const res = await asUser(party, 'get', '/api/v1/wallet/balances').expect(
      200,
    );
    return data<{ AVAILABLE: string }>(res).AVAILABLE;
  }

  /**
   * The product's central promise (brief point 1): a customer may scan a
   * shop's QR and pay it out of their USDT balance with no payment method on
   * the platform at all. If any step along this path forced one onto them,
   * it would show up right here as a 422 `NO_PAYMENT_METHOD` the brief says
   * must never happen on this route.
   */
  it('pays a shop by QR with no payment method, and the money lands correctly', async () => {
    const customer = await signUp('qrcustomer');
    const merchant = await signUp('qrmerchant');
    await becomeMerchant(merchant.userId, 'qr-desk');
    await fund(customer, '1000');
    await fund(merchant, '1000');
    const merchantMethodId = await addBankMethod(merchant, '60100987654321');

    // The customer has, and keeps, no payment method of their own.
    const before = await asUser(
      customer,
      'get',
      '/api/v1/wallet/payment-methods',
    ).expect(200);
    expect(data<unknown[]>(before)).toEqual([]);

    const payeeRes = await asUser(customer, 'post', '/api/v1/pay/payee')
      .send({
        payload: 'upi://pay?pa=shop@okaxis&pn=Not%20The%20Real%20Name',
      })
      .expect(201);
    const resolved = data<{
      vpa: string;
      payeeName: string | null;
      verifiedName: string;
    }>(payeeRes);
    expect(resolved.vpa).toBe('shop@okaxis');
    expect(resolved.payeeName).toBe('Not The Real Name');
    // The customer reads the verifier's answer, never the QR's own claim.
    expect(resolved.verifiedName).toBe('Verified Shop Name');

    const createRes = await asUser(customer, 'post', '/api/v1/pay/payments')
      .set('Idempotency-Key', 'qr-pay-1')
      .send({ vpa: 'shop@okaxis', amountInr: '500' })
      .expect(201);
    const payment = data<{
      id: string;
      status: string;
      amountInr: string;
      usdtAmount: string;
    }>(createRes);
    expect(payment.status).toBe('AWAITING_MERCHANT');
    expect(payment.amountInr).toBe('500.00');
    expect(typeof payment.usdtAmount).toBe('string');

    const orderId = payment.id;

    // Snapshot right before the merchant bonds — the bond that follows and
    // the bond that comes back at settlement cancel exactly, so this is a
    // valid baseline for the net settlement credit asserted below.
    const merchantBefore = await availableBalance(merchant);

    await asUser(merchant, 'post', `/api/v1/p2p/orders/${orderId}/accept`)
      .set('Idempotency-Key', 'qr-accept-1')
      .send({ paymentMethodId: merchantMethodId })
      .expect(201);

    await asUser(merchant, 'post', `/api/v1/p2p/orders/${orderId}/utr`)
      .send({ utr: 'UTR-QR-0001' })
      .expect(201);

    // The customer confirms receipt, standing in for the shop — which has no
    // account here to confirm with (PRD §7.8, `SettlementService.parties`).
    await asUser(customer, 'post', `/api/v1/p2p/orders/${orderId}/confirm`)
      .set('Idempotency-Key', 'qr-confirm-1')
      .expect(201);

    const detailRes = await asUser(
      customer,
      'get',
      `/api/v1/pay/payments/${orderId}`,
    ).expect(200);
    const detail = data<{
      status: string;
      paidBy: { holderName: string; upiVpa: string | null } | null;
      utr: string | null;
    }>(detailRes);
    expect(detail.status).toBe('COMPLETED');
    expect(detail.paidBy?.holderName).toBe('Account Holder');
    expect(detail.utr).toBe('UTR-QR-0001');

    // The settlement amount, read off the frozen quote this order settled
    // against — not recomputed from a current rate (PRD §7's "the snapshot
    // is law"), and matching exactly what `sellLegs` credited the merchant.
    const quoteRow = await pool.query(
      `SELECT q.usdt_amount, q.platform_fee_usdt
         FROM p2p_quote q JOIN p2p_order o ON o.quote_id = q.id
        WHERE o.id = $1`,
      [orderId],
    );
    const { usdt_amount, platform_fee_usdt } = quoteRow.rows[0] as {
      usdt_amount: string;
      platform_fee_usdt: string;
    };
    const settlementAmount = usdtString(
      usdt(usdt_amount).minus(usdt(platform_fee_usdt)),
    );

    const merchantAfter = await availableBalance(merchant);
    expect(usdtString(usdt(merchantAfter).minus(usdt(merchantBefore)))).toBe(
      settlementAmount,
    );

    // The customer's escrow is gone, not merely moved somewhere else.
    const customerBalRes = await asUser(
      customer,
      'get',
      '/api/v1/wallet/balances',
    ).expect(200);
    expect(data<{ LOCKED: string }>(customerBalRes).LOCKED).toBe(
      '0.000000000000000000',
    );

    // Still none — nothing on this path ever asked the customer for one.
    const after = await asUser(
      customer,
      'get',
      '/api/v1/wallet/payment-methods',
    ).expect(200);
    expect(data<unknown[]>(after)).toEqual([]);
  }, 30000);

  /**
   * The brief's second proof (point 2): an ordinary sell — the path every
   * live trade runs through — still completes on the same engine this
   * feature's plumbing (the external-payee bind, the PAYER role) now sits on.
   */
  it('still completes an ordinary sell, with a customer payee of its own', async () => {
    const customer = await signUp('plaincustomer');
    const merchant = await signUp('plainmerchant');
    await becomeMerchant(merchant.userId, 'plain-desk');
    await fund(customer, '1000');
    await fund(merchant, '1000');
    await addBankMethod(customer, '50100123456789');

    const quoteRes = await asUser(customer, 'post', '/api/v1/p2p/quotes')
      .send({ side: 'SELL', usdtAmount: '50' })
      .expect(201);
    const quoteId = data<{ id: string }>(quoteRes).id;

    const orderRes = await asUser(customer, 'post', '/api/v1/p2p/orders')
      .set('Idempotency-Key', 'plain-order-1')
      .send({ quoteId })
      .expect(201);
    const order = data<{ id: string; status: string }>(orderRes);
    expect(order.status).toBe('AWAITING_MERCHANT');

    await asUser(merchant, 'post', `/api/v1/p2p/orders/${order.id}/accept`)
      .set('Idempotency-Key', 'plain-accept-1')
      .send({})
      .expect(201);

    await asUser(merchant, 'post', `/api/v1/p2p/orders/${order.id}/utr`)
      .send({ utr: 'UTR-PLAIN-0001' })
      .expect(201);

    await asUser(customer, 'post', `/api/v1/p2p/orders/${order.id}/confirm`)
      .set('Idempotency-Key', 'plain-confirm-1')
      .expect(201);

    const detail = await asUser(
      customer,
      'get',
      `/api/v1/p2p/orders/${order.id}`,
    ).expect(200);
    expect(data<{ status: string }>(detail).status).toBe('COMPLETED');

    // Not a QR payment: the `pay` read model's join can never match it.
    const notFound = await asUser(
      customer,
      'get',
      `/api/v1/pay/payments/${order.id}`,
    ).expect(404);
    expect(JSON.stringify(notFound.body)).toMatch(/does not exist/i);
  }, 30000);
});
