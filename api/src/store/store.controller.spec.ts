import {
  INestApplication,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import { AccountService } from '../ledger/account.service';
import { EmailModule } from '../auth/v1/email.module';
import { CapabilityService } from '../capability/capability.service';
import { DbModule } from '../db/db.module';
import { PostingService } from '../ledger/posting.service';
import { RATE_PROVIDER } from '../rates/rate.module';
import { MockRateProvider } from '../rates/rate.provider';
import { ENGINE_ADMIN } from './engine-admin.client';
import { StoreSettlementService } from './settlement.service';
import { StoreModule } from './store.module';

function data<T = Record<string, unknown>>(res: { body: unknown }): T {
  return (res.body as { data: T }).data;
}

interface EngineCall {
  method: string;
  args: unknown[];
}

/**
 * The engine's admin client, recorded rather than called. `EngineAdminClient`
 * itself is proven against a stubbed `fetch` in its own spec; what these tests
 * are about is the guard, the audit row and the reason code in front of it.
 */
class StubEngine {
  readonly calls: EngineCall[] = [];
  /** Makes the next call reject, as an unreachable engine does. */
  failNext: Error | null = null;

  private record(method: string, ...args: unknown[]): Promise<unknown> {
    this.calls.push({ method, args });
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      return Promise.reject(err);
    }
    return Promise.resolve({ ok: true, method });
  }

  health = () => this.record('health');
  resolveOrder = (id: string, body: unknown) =>
    this.record('resolveOrder', id, body);
  pause = (reason: string) => this.record('pause', reason);
  resume = () => this.record('resume');
  alerts = (unacknowledgedOnly: boolean) =>
    this.record('alerts', unacknowledgedOnly);
  ackAlert = (alertId: number) => this.record('ackAlert', alertId);
  sync = (keyword?: string) => this.record('sync', keyword);
  stock = () => this.record('stock');
  setProductActive = (keyword: string, isActive: boolean) =>
    this.record('setProductActive', keyword, isActive);
  margin = () => this.record('margin');
  setMargin = (body: unknown) => this.record('setMargin', body);

  lastCall(): EngineCall | undefined {
    return this.calls[this.calls.length - 1];
  }
}

const engine = new StubEngine();

/**
 * The store's HTTP surface (Task 10). Built like the other controller e2e
 * suites — a real Postgres, real guards — but users and their JWTs are
 * minted directly rather than walked through `/auth/register` + MFA enrol,
 * because the guards under test (`MoneyGateGuard`, `AdminGuard`) only ever
 * read the database, never the registration flow that produced it.
 */
describe('the store over http', () => {
  let app: INestApplication;
  let moduleFixture: TestingModule;
  let pool: Pool;
  let http: App;
  let jwt: JwtService;
  const accessSecret =
    process.env.JWT_ACCESS_SECRET ?? 'development_only_access_secret';

  let buyerId: string;
  let strangerId: string;
  let adminId: string;
  let completedOrderId: string;
  let heldOrderId: string;
  let heldProviderOrderId: string;
  let revealedCode: string;

  function authHeader(userId: string): { Authorization: string } {
    return {
      Authorization: `Bearer ${jwt.sign({ sub: userId }, { secret: accessSecret, expiresIn: '1h' })}`,
    };
  }

  async function seedUser(
    email: string,
    opts: { verified?: boolean; mfa?: boolean } = {},
  ): Promise<string> {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO "user" (email, password_hash, display_name, status, email_verified_at, mfa_enrolled_at)
       VALUES ($1, 'x', 'Store Test', 'ACTIVE', $2, $3) RETURNING id`,
      [email, opts.verified ? new Date() : null, opts.mfa ? new Date() : null],
    );
    return res.rows[0].id;
  }

  /** Buys through the real route, so the purchase test coverage this suite
   * leans on is the same HTTP surface being tested, not a service bypass. */
  async function buy(
    userId: string,
    optionId: string,
    shownPriceInr: string,
    shownUsdt: string,
    idempotencyKey: string,
  ): Promise<string> {
    const res = await request(http)
      .post('/v1/store/orders')
      .set(authHeader(userId))
      .set('Idempotency-Key', idempotencyKey)
      .send({ optionId, shownPriceInr, shownUsdt })
      .expect(201);
    return data<{ id: string }>(res).id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ??
      'postgresql://fundfusion:fundfusion_dev_only@localhost:5433/fundfusion_test';
    // A process that can seal codes but not open them destroys money
    // silently (secret-box.ts), so this is required at construction. Any
    // 32-byte key does for a test; what matters is that it round-trips.
    process.env.GIFTCARD_ENCRYPTION_KEYS = `test-key:${Buffer.alloc(32, 7).toString('base64')}`;
    // Rooter has returned Railway's own 404 since 2026-12-10. Absence of
    // this variable is what selects the mock adapter in `store.module.ts` —
    // deleting it rather than trusting the shell's environment proves this
    // suite exercises that path on purpose, not by accident.
    delete process.env.ROOTER_BASE_URL;

    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(`TRUNCATE TABLE notification, gift_card_order, audit_log,
      system_setting, user_capability, role_capability, ledger_entry,
      ledger_transaction, wallet_address, wallet_account, wallet,
      blockchain_network, asset, user_role, "user", role
      RESTART IDENTITY CASCADE`);
    await pool.query(
      `INSERT INTO asset (symbol, name, decimals, kind) VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
    );
    await pool.query(
      `INSERT INTO role (name) VALUES ('SUPER_ADMIN') ON CONFLICT (name) DO NOTHING`,
    );

    moduleFixture = await Test.createTestingModule({
      imports: [DbModule, EmailModule, StoreModule],
    })
      // `ROOTER_BASE_URL` is deleted above, so the real factory would answer
      // `null` here and every proxy route would be a 503. Overridden rather
      // than pointed at a live engine: these tests are about our guard, our
      // audit row and our reason code, not about the engine's HTTP.
      .overrideProvider(ENGINE_ADMIN)
      .useValue(engine)
      .compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer() as App;
    jwt = new JwtService({});

    // Pin the feed so the USDT figures this suite computes by hand
    // (comments below) match whatever `PurchaseService` derives at submit.
    moduleFixture.get<MockRateProvider>(RATE_PROVIDER).next('97.00');

    buyerId = await seedUser(`buyer${Date.now()}@example.test`, {
      verified: true,
      mfa: true,
    });
    strangerId = await seedUser(`stranger${Date.now()}@example.test`, {
      verified: true,
      mfa: true,
    });
    // Deliberately no MFA: the admin route carries no `@RequiresMoneyGate()`,
    // so an admin account with no authenticator must still reach it.
    adminId = await seedUser(`admin${Date.now()}@example.test`, {
      verified: true,
      mfa: false,
    });
    await pool.query(
      `INSERT INTO user_role (user_id, role_id) SELECT $1, id FROM role WHERE name = 'SUPER_ADMIN'`,
      [adminId],
    );

    const capabilities = moduleFixture.get(CapabilityService);
    const accounts = moduleFixture.get(AccountService);
    const posting = moduleFixture.get(PostingService);

    await capabilities.grant(buyerId, 'GIFT_CARD', {
      actorId: null,
      reason: 'store controller spec setup',
    });
    const buyerAccountId = await accounts.ensureAccount(buyerId, 'USDT');
    await posting.post({
      idempotencyKey: 'store-controller-spec-fund',
      memo: 'opening balance',
      lines: [
        {
          accountId: buyerAccountId,
          accountType: 'AVAILABLE',
          direction: 'CREDIT',
          amount: '1000',
          assetSymbol: 'USDT',
        },
        {
          accountType: 'EXTERNAL',
          direction: 'DEBIT',
          amount: '1000',
          assetSymbol: 'USDT',
        },
      ],
    });

    // google-play:500.00 (mock-fulfilment.adapter.ts): priceInr
    // 495.00 with the default 0bps giftcard markup, 495.00 / 97.00 truncates
    // to 5.103092783505154639 USDT (payoutDown, 18 places).
    completedOrderId = await buy(
      buyerId,
      'google-play:500.00',
      '495.00',
      '5.103092783505154639',
      'store-spec-complete',
    );
    const settlement = moduleFixture.get(StoreSettlementService);
    // The first advance only submits the order to the provider (a real
    // create call always answers PENDING); the second reads back what the
    // mock decided — COMPLETED, for an ordinary option.
    await settlement.advance(completedOrderId);
    await settlement.advance(completedOrderId);

    // mock-terminal:5000.00 (MOCK_HELD_PACK_ID, mock-fulfilment.adapter.ts): always lands in
    // MANUAL_REVIEW on its second advance. priceInr 4900.00 / 97.00 truncates
    // to 50.515463917525773195 USDT.
    heldOrderId = await buy(
      buyerId,
      'mock-terminal:5000.00',
      '4900.00',
      '50.515463917525773195',
      'store-spec-held',
    );
    await settlement.advance(heldOrderId);
    await settlement.advance(heldOrderId);

    // The id the engine knows this order by. A resolve addressed with our own
    // id would resolve nothing on its side.
    const held = await pool.query<{ provider_order_id: string }>(
      `SELECT provider_order_id FROM gift_card_order WHERE id = $1`,
      [heldOrderId],
    );
    heldProviderOrderId = held.rows[0].provider_order_id;

    const revealed = await request(http)
      .get(`/v1/store/orders/${completedOrderId}/code`)
      .set(authHeader(buyerId))
      .expect(200);
    revealedCode = data<{ code: string }>(revealed).code;
  }, 60000);

  afterAll(async () => {
    await pool?.end();
    await app?.close();
  });

  it('never returns a cost field or a provider label from the catalogue', async () => {
    const res = await request(http)
      .get('/v1/store/catalogue')
      .set(authHeader(buyerId))
      .expect(200);

    const body = data<{
      products: unknown[];
      reachability: string;
      isStale: boolean;
      recommendedProductIds: number[];
    }>(res);
    expect(body.products.length).toBeGreaterThan(0);
    expect(body.reachability).toBe('OK');
    expect(Array.isArray(body.recommendedProductIds)).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(
      /payable|margin|profit|discount_percent|costInr/i,
    );
  });

  it('serves store recommendations ranked without cost fields', async () => {
    const res = await request(http)
      .get('/v1/store/recommendations')
      .set(authHeader(buyerId))
      .expect(200);

    const body = data<{
      products: Array<{ productId: number }>;
      productIds: number[];
      reachability: string;
      isStale: boolean;
      refreshesAt: string;
    }>(res);
    expect(body.reachability).toBe('OK');
    expect(body.productIds.length).toBeGreaterThan(0);
    expect(body.products.map((p) => p.productId)).toEqual(body.productIds);
    expect(new Date(body.refreshesAt).toString()).not.toBe('Invalid Date');
    expect(JSON.stringify(res.body)).not.toMatch(
      /payable|margin|profit|discount_percent|costInr/i,
    );
  });

  it('submits a provider purchase immediately instead of waiting for the sweep', async () => {
    const res = await request(http)
      .post('/v1/store/orders')
      .set(authHeader(buyerId))
      .set('Idempotency-Key', 'store-spec-immediate-submit')
      .send({
        optionId: 'google-play:500.00',
        shownPriceInr: '495.00',
        shownUsdt: '5.103092783505154639',
      })
      .expect(201);

    const orderId = data<{ id: string; status: string }>(res).id;
    const row = await pool.query<{
      provider_order_id: string | null;
      status: string;
    }>(`SELECT provider_order_id, status FROM gift_card_order WHERE id = $1`, [
      orderId,
    ]);
    expect(row.rows[0].provider_order_id).toBeTruthy();
    // The mock, like Rooter, accepts the order as PENDING. What must not
    // happen is the row sitting unsubmitted until the next sweep.
    expect(row.rows[0].status).toBe('PENDING');
  });

  it('refuses a purchase with no Idempotency-Key', async () => {
    await request(http)
      .post('/v1/store/orders')
      .set(authHeader(buyerId))
      .send({
        optionId: 'google-play:500.00',
        shownPriceInr: '495.00',
        shownUsdt: '5.1',
      })
      .expect(400);
  });

  it('never includes a code in the order list', async () => {
    const res = await request(http)
      .get('/v1/store/orders')
      .set(authHeader(buyerId))
      .expect(200);

    const body = JSON.stringify(res.body);
    expect(body).not.toContain(revealedCode);
    expect(body).not.toMatch(/providerCostInr|secretCiphertext/i);
    const rows = data<Array<{ id: string }>>(res);
    expect(rows.map((r) => r.id)).toEqual(
      expect.arrayContaining([completedOrderId, heldOrderId]),
    );
  });

  it('reveals the code to its owner', async () => {
    const res = await request(http)
      .get(`/v1/store/orders/${completedOrderId}/code`)
      .set(authHeader(buyerId))
      .expect(200);

    const body = data<{ code: string; pin: string }>(res);
    expect(body.code).toMatch(/^MOCK-/);
    expect(body.pin).toMatch(/^PIN-/);
  });

  it("refuses to reveal another user's code", async () => {
    await request(http)
      .get(`/v1/store/orders/${completedOrderId}/code`)
      .set(authHeader(strangerId))
      .expect(404);
  });

  it('refuses to reveal a code before the order completed', async () => {
    await request(http)
      .get(`/v1/store/orders/${heldOrderId}/code`)
      .set(authHeader(buyerId))
      .expect(409);
  });

  it('refuses the held queue to a non-admin', async () => {
    await request(http)
      .get('/v1/admin/store/held')
      .set(authHeader(buyerId))
      .expect(403);
  });

  /**
   * The other half of the held queue: a complaint about a desk-sourced code.
   *
   * `SourcingService.resolveComplaint` had no route at all, which left the
   * one ending nothing else can reach. A complaint leaves the order
   * `MANUAL_REVIEW` with its sourcing row still `DELIVERED`, and `sweep`'s
   * bond release requires `COMPLETED` — so the desk's bond stayed frozen
   * indefinitely and the customer got no answer from anybody.
   *
   * The money outcomes are proven against the service in `sourcing.spec.ts`,
   * where a real desk can accept and deliver. What is proven here is the one
   * thing that spec cannot say: that an admin can reach it, and that nobody
   * else can.
   */
  describe('resolving a sourced-card complaint', () => {
    it('refuses it to a non-admin', async () => {
      await request(http)
        .post(`/v1/admin/store/orders/${heldOrderId}/complaint`)
        .set(authHeader(buyerId))
        .send({ outcome: 'DISMISS', reason: 'not mine to decide' })
        .expect(403);
    });

    it('is reachable by an admin, and refuses an order with no held bond', async () => {
      // 409, not 404: the route exists and the guard let the admin through —
      // this order simply never went to the desks. A missing route answered
      // 404 here for the whole of this feature's life.
      const res = await request(http)
        .post(`/v1/admin/store/orders/${heldOrderId}/complaint`)
        .set(authHeader(adminId))
        .send({ outcome: 'REFUND', reason: 'customer says the code is dead' })
        .expect(409);

      expect(JSON.stringify(res.body)).toMatch(/bond/i);
    });

    it('refuses an outcome it does not recognise', async () => {
      await request(http)
        .post(`/v1/admin/store/orders/${heldOrderId}/complaint`)
        .set(authHeader(adminId))
        .send({ outcome: 'MAYBE', reason: 'undecided' })
        .expect(400);
    });

    it('refuses a decision with no reason', async () => {
      await request(http)
        .post(`/v1/admin/store/orders/${heldOrderId}/complaint`)
        .set(authHeader(adminId))
        .send({ outcome: 'DISMISS' })
        .expect(400);
    });
  });

  it('lists the held order for an admin, with no code', async () => {
    const res = await request(http)
      .get('/v1/admin/store/held')
      .set(authHeader(adminId))
      .expect(200);

    const rows = data<Array<{ id: string }>>(res);
    expect(rows.map((r) => r.id)).toContain(heldOrderId);
    expect(rows.map((r) => r.id)).not.toContain(completedOrderId);
    expect(JSON.stringify(res.body)).not.toMatch(
      /providerCostInr|secretCiphertext|MOCK-|PIN-/i,
    );
  });

  /**
   * A game top-up read back. The delivery was a credit to a player's account,
   * so there is no code to reveal and the ID is what the screen shows in its
   * place — and the ID the customer last used is offered back on the next
   * purchase, because retyping it is where the unrecoverable mistake happens.
   */
  describe('a game top-up', () => {
    // free-fire:100.00 (Free Fire Diamonds, mock-fulfilment.adapter.ts):
    // priceInr 99.00 at the default 0bps markup, 99.00 / 97.00 truncates to
    // 1.020618556701030927 USDT.
    const TOPUP_OPTION_ID = 'free-fire:100.00';
    const TOPUP_PRICE = '99.00';
    const TOPUP_USDT = '1.020618556701030927';
    const TOPUP_UID = '1700000001';
    let topupOrderId: string;

    beforeAll(async () => {
      await pool.query(
        `INSERT INTO system_setting (key, value) VALUES ('giftcard.topupsEnabled', $1)
         ON CONFLICT (key) DO UPDATE SET value = $1`,
        [JSON.stringify({ value: 1 })],
      );

      const res = await request(http)
        .post('/v1/store/orders')
        .set(authHeader(buyerId))
        .set('Idempotency-Key', 'store-spec-topup')
        .send({
          optionId: TOPUP_OPTION_ID,
          shownPriceInr: TOPUP_PRICE,
          shownUsdt: TOPUP_USDT,
          gamingUid: TOPUP_UID,
        })
        .expect(201);
      topupOrderId = data<{ id: string }>(res).id;

      const settlement = moduleFixture.get(StoreSettlementService);
      await settlement.advance(topupOrderId); // submits
      await settlement.advance(topupOrderId); // reads back: COMPLETED, no code
    }, 30000);

    it('shows the player ID on the order, where a voucher shows none', async () => {
      const res = await request(http)
        .get('/v1/store/orders')
        .set(authHeader(buyerId))
        .expect(200);

      const orders = data<{ id: string; gamingUid: string | null }[]>(res);
      expect(orders.find((o) => o.id === topupOrderId)?.gamingUid).toBe(
        TOPUP_UID,
      );
      expect(
        orders.find((o) => o.id === completedOrderId)?.gamingUid,
      ).toBeNull();
    });

    it('answers 409 on the reveal route, naming the account it went to', async () => {
      // Not "has not finished settling yet": it settled, there is simply
      // nothing to hand over.
      const res = await request(http)
        .get(`/v1/store/orders/${topupOrderId}/code`)
        .set(authHeader(buyerId))
        .expect(409);

      expect((res.body as { message: string }).message).toContain(TOPUP_UID);
    });

    /**
     * The regression, end to end over HTTP.
     *
     * Rooter sells `free-fire-diamonds` as a Google Play redeem code and asks
     * for a player UID anyway, so a real order carries both a UID and a code.
     * The reveal route used to refuse any order with a UID, which meant the
     * customer paid, the code was sealed into their own row, and the product
     * then told them there was none and to go look in the game.
     *
     * Settled through `settleFrom` rather than the mock provider: the mock
     * ties "needs a UID" to "delivers no code", which is exactly the
     * conflation under test, so it cannot produce this shape.
     */
    it('reveals the code when a UID-bearing order was delivered as a voucher', async () => {
      const res = await request(http)
        .post('/v1/store/orders')
        .set(authHeader(buyerId))
        .set('Idempotency-Key', 'store-spec-topup-voucher')
        .send({
          optionId: TOPUP_OPTION_ID,
          shownPriceInr: TOPUP_PRICE,
          shownUsdt: TOPUP_USDT,
          gamingUid: TOPUP_UID,
        })
        .expect(201);
      const orderId = data<{ id: string }>(res).id;

      const settlement = moduleFixture.get(StoreSettlementService);
      // The purchase route submits immediately, so this read is the provider
      // id the callback will name. Advancing again would let the mock finish
      // the top-up before this voucher callback lands.
      const submitted = await pool.query<{ provider_order_id: string }>(
        `SELECT provider_order_id FROM gift_card_order WHERE id = $1`,
        [orderId],
      );
      await settlement.settleFrom(orderId, {
        providerOrderId: submitted.rows[0].provider_order_id,
        state: 'COMPLETED',
        deliveryType: 'VOUCHER',
        code: 'GPRC-49U3L4340Y6G9RA2',
        pin: null,
        errorCode: null,
      });

      const revealed = await request(http)
        .get(`/v1/store/orders/${orderId}/code`)
        .set(authHeader(buyerId))
        .expect(200);
      expect(data<{ code: string }>(revealed).code).toBe(
        'GPRC-49U3L4340Y6G9RA2',
      );

      // And the list says there is one to fetch, so the screen can offer it.
      const list = await request(http)
        .get('/v1/store/orders')
        .set(authHeader(buyerId))
        .expect(200);
      const order = data<
        { id: string; hasCode: boolean; deliveryType: string | null }[]
      >(list).find((o) => o.id === orderId);
      expect(order?.hasCode).toBe(true);
      expect(order?.deliveryType).toBe('VOUCHER');
    }, 30000);

    it('marks the genuine top-up as having no code to fetch', async () => {
      const list = await request(http)
        .get('/v1/store/orders')
        .set(authHeader(buyerId))
        .expect(200);
      const order = data<{ id: string; hasCode: boolean }[]>(list).find(
        (o) => o.id === topupOrderId,
      );
      expect(order?.hasCode).toBe(false);
    });

    /** The shape these tests read off a catalogue response. */
    type CatalogueProduct = {
      productId: number;
      requiresUid: boolean;
      lastGamingUid: string | null;
    };

    it('offers the ID back on the catalogue, for that product only', async () => {
      const res = await request(http)
        .get('/v1/store/catalogue')
        .set(authHeader(buyerId))
        .expect(200);

      const { products } = data<{ products: CatalogueProduct[] }>(res);
      expect(products.find((p) => p.productId === 3)?.lastGamingUid).toBe(
        TOPUP_UID,
      );
      // Another product the same customer has bought, and a voucher at that.
      expect(products.find((p) => p.productId === 1)?.lastGamingUid).toBeNull();
    });

    it('does not offer one customer’s ID to another', async () => {
      const res = await request(http)
        .get('/v1/store/catalogue')
        .set(authHeader(strangerId))
        .expect(200);

      const { products } = data<{ products: CatalogueProduct[] }>(res);
      expect(products.find((p) => p.productId === 3)?.lastGamingUid).toBeNull();
    });

    it('does not offer an ID from an order that failed', async () => {
      // An ID that came back INVALID_UID is a known-bad value: offering it
      // would hand the customer back the mistake they already made.
      await pool.query(
        `INSERT INTO gift_card_order
           (user_id, account_id, source, product_id, product_name, product_keyword,
            pack_id, pack_label, face_value_inr, price_inr, provider_cost_inr,
            rate_inr, usdt_amount, gaming_uid, status, error_code, idempotency)
         SELECT $1, account_id, 'PROVIDER', 3, 'Free Fire Diamonds', 'free-fire',
                5, '₹100', '100.00', '99.00', '96.00', '97.00',
                $2, $3, 'FAILED', 'INVALID_UID', 'store-spec-topup-failed'
           FROM gift_card_order WHERE id = $4`,
        [buyerId, TOPUP_USDT, '1700000999', topupOrderId],
      );

      const res = await request(http)
        .get('/v1/store/catalogue')
        .set(authHeader(buyerId))
        .expect(200);

      const { products } = data<{ products: CatalogueProduct[] }>(res);
      expect(products.find((p) => p.productId === 3)?.lastGamingUid).toBe(
        TOPUP_UID,
      );
    });
  });

  describe('the engine admin proxy', () => {
    beforeEach(() => {
      engine.calls.length = 0;
      engine.failNext = null;
    });

    async function auditRows(action: string): Promise<
      Array<{
        reason: string;
        entity_id: string | null;
        actor_id: string | null;
      }>
    > {
      const res = await pool.query<{
        reason: string;
        entity_id: string | null;
        actor_id: string | null;
      }>(
        `SELECT reason, entity_id, actor_id FROM audit_log WHERE action = $1`,
        [action],
      );
      return res.rows;
    }

    it('writes an audit row before forwarding a resolve', async () => {
      // A privileged action that then failed is still a privileged action
      // that was attempted, and the record of it is the only thing that
      // survives the failure.
      engine.failNext = new ServiceUnavailableException('engine is down');

      await request(http)
        .post(`/v1/admin/store/orders/${heldOrderId}/resolve`)
        .set(authHeader(adminId))
        .send({
          status: 'FAILED',
          note: 'provider never delivered',
          reason: 'provider never delivered',
        })
        .expect(503);

      const rows = await auditRows('STORE_ORDER_RESOLVE');
      expect(rows).toHaveLength(1);
      expect(rows[0].actor_id).toBe(adminId);
      expect(rows[0].reason).toBe('provider never delivered');
    });

    it('refuses a mutation with no reason code', async () => {
      await request(http)
        .post('/v1/admin/store/engine/pause')
        .set(authHeader(adminId))
        .send({})
        .expect(400);

      expect(engine.calls).toHaveLength(0);
      await expect(auditRows('STORE_ENGINE_PAUSE')).resolves.toEqual([]);
    });

    it('does not post our refund journal on a resolve', async () => {
      // The engine's resolve fires its signed callback, and `settleFrom` is
      // what moves our money. Refunding here as well would post twice
      // against the same order.
      const before = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ledger_transaction`,
      );

      await request(http)
        .post(`/v1/admin/store/orders/${heldOrderId}/resolve`)
        .set(authHeader(adminId))
        .send({
          status: 'FAILED',
          note: 'out of stock',
          reason: 'out of stock',
        })
        .expect(201);

      const after = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ledger_transaction`,
      );
      expect(after.rows[0].n).toBe(before.rows[0].n);
      const row = await pool.query<{ status: string }>(
        `SELECT status FROM gift_card_order WHERE id = $1`,
        [heldOrderId],
      );
      expect(row.rows[0].status).toBe('MANUAL_REVIEW');
    });

    it('resolves by the provider order id, not our own', async () => {
      // The engine knows the order by the id it issued. Sending ours would
      // resolve nothing, or worse, something else.
      await request(http)
        .post(`/v1/admin/store/orders/${heldOrderId}/resolve`)
        .set(authHeader(adminId))
        .send({
          status: 'COMPLETED',
          code: 'HAND-DELIVERED-1',
          note: 'delivered by hand',
          reason: 'delivered by hand',
        })
        .expect(201);

      const call = engine.lastCall()!;
      expect(call.method).toBe('resolveOrder');
      expect(call.args[0]).toBe(heldProviderOrderId);
      expect(call.args[1]).toMatchObject({
        status: 'COMPLETED',
        code: 'HAND-DELIVERED-1',
      });
    });

    it('refuses to resolve an order the engine is not holding', async () => {
      // A COMPLETED order has already settled on both sides. Forwarding a
      // resolve for it would ask the engine to re-settle something terminal,
      // and the callback it fired would arrive at a `settleFrom` that
      // correctly ignores it — a request with no possible effect, which is
      // worse than a refusal because it looks like it worked.
      await request(http)
        .post(`/v1/admin/store/orders/${completedOrderId}/resolve`)
        .set(authHeader(adminId))
        .send({ status: 'FAILED', note: 'n', reason: 'already settled' })
        .expect(409);

      expect(engine.calls).toHaveLength(0);
    });

    it('refuses to resolve an order the merchant desks are holding', async () => {
      // A held order is not always the engine's. A router failure broadcasts
      // to tier 3 and leaves the order SOURCING, and a terminal report that
      // arrives afterwards parks it on this very queue — an ordinary pair of
      // overlapping sweeps is enough to do it.
      //
      // Forwarding that to the engine resolves nothing here: the signed
      // callback it fires comes back through `settleFrom`, where the sourcing
      // guard holds the order again and writes nothing. The admin would get
      // 200 and no change, with nothing on the screen saying why, so it is
      // refused here and the refusal names where the order actually is.
      const sourcedHeldId = await buy(
        buyerId,
        'mock-terminal:5000.00',
        '4900.00',
        '50.515463917525773195',
        'store-spec-sourced-held',
      );
      const settlement = moduleFixture.get(StoreSettlementService);
      await settlement.advance(sourcedHeldId);
      await settlement.advance(sourcedHeldId);
      await pool.query(
        `INSERT INTO gift_card_sourcing (order_id, accept_deadline_at)
         VALUES ($1, now() + interval '5 minutes')`,
        [sourcedHeldId],
      );

      const res = await request(http)
        .post(`/v1/admin/store/orders/${sourcedHeldId}/resolve`)
        .set(authHeader(adminId))
        .send({ status: 'FAILED', note: 'n', reason: 'desk is sourcing it' })
        .expect(409);

      expect(JSON.stringify(res.body)).toMatch(/desk/i);
      expect(engine.calls).toHaveLength(0);
    });

    it('passes the keyword through to a single-product sync', async () => {
      await request(http)
        .post('/v1/admin/store/sync')
        .set(authHeader(adminId))
        .send({ keyword: 'flipkart', reason: 'price moved' })
        .expect(201);
      expect(engine.lastCall()).toMatchObject({
        method: 'sync',
        args: ['flipkart'],
      });

      await request(http)
        .post('/v1/admin/store/sync')
        .set(authHeader(adminId))
        .send({ reason: 'weekly refresh' })
        .expect(201);
      expect(engine.lastCall()).toMatchObject({
        method: 'sync',
        args: [undefined],
      });
    });

    it('answers 503 when the engine is down', async () => {
      engine.failNext = new ServiceUnavailableException('engine is down');

      await request(http)
        .get('/v1/admin/store/engine/health')
        .set(authHeader(adminId))
        .expect(503);
    });

    it('reads the engine health, the alerts and the stock report', async () => {
      // Reads write no audit row — measured as a delta, because other tests
      // in this describe have already written rows of their own and
      // `audit_log` is truncated once, in beforeAll.
      const before = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log`,
      );

      await request(http)
        .get('/v1/admin/store/engine/health')
        .set(authHeader(adminId))
        .expect(200);
      expect(engine.lastCall()).toMatchObject({ method: 'health' });

      await request(http)
        .get('/v1/admin/store/alerts')
        .set(authHeader(adminId))
        .expect(200);
      expect(engine.lastCall()).toMatchObject({
        method: 'alerts',
        args: [true],
      });

      await request(http)
        .get('/v1/admin/store/stock')
        .set(authHeader(adminId))
        .expect(200);
      expect(engine.lastCall()).toMatchObject({ method: 'stock' });

      await request(http)
        .get('/v1/admin/store/margin')
        .set(authHeader(adminId))
        .expect(200);
      expect(engine.lastCall()).toMatchObject({ method: 'margin' });

      const after = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log`,
      );
      expect(after.rows[0].n).toBe(before.rows[0].n);
    });

    it('pauses with the reason and resumes, auditing both', async () => {
      await request(http)
        .post('/v1/admin/store/engine/pause')
        .set(authHeader(adminId))
        .send({ reason: 'provider price feed is wrong' })
        .expect(201);
      expect(engine.lastCall()).toMatchObject({
        method: 'pause',
        args: ['provider price feed is wrong'],
      });

      await request(http)
        .post('/v1/admin/store/engine/resume')
        .set(authHeader(adminId))
        .send({ reason: 'feed is back' })
        .expect(201);
      expect(engine.lastCall()).toMatchObject({ method: 'resume' });

      await expect(auditRows('STORE_ENGINE_PAUSE')).resolves.toHaveLength(1);
      await expect(auditRows('STORE_ENGINE_RESUME')).resolves.toHaveLength(1);
    });

    it('acknowledges an alert by its numeric id', async () => {
      await request(http)
        .post('/v1/admin/store/alerts/7/ack')
        .set(authHeader(adminId))
        .send({ reason: 'seen and handled' })
        .expect(201);

      expect(engine.lastCall()).toMatchObject({
        method: 'ackAlert',
        args: [7],
      });
      await expect(auditRows('STORE_ALERT_ACK')).resolves.toHaveLength(1);
    });

    it('toggles a product', async () => {
      await request(http)
        .patch('/v1/admin/store/products/free-fire')
        .set(authHeader(adminId))
        .send({ isActive: true, reason: 'drift cleared' })
        .expect(200);

      expect(engine.lastCall()).toMatchObject({
        method: 'setProductActive',
        args: ['free-fire', true],
      });
      await expect(auditRows('STORE_PRODUCT_TOGGLE')).resolves.toHaveLength(1);
    });

    it('sets a global margin and a per-product override', async () => {
      await request(http)
        .post('/v1/admin/store/margin')
        .set(authHeader(adminId))
        .send({ marginPercent: 2.5, reason: 'margin review' })
        .expect(201);
      expect(engine.lastCall()).toMatchObject({
        method: 'setMargin',
        args: [{ marginPercent: 2.5 }],
      });

      await request(http)
        .post('/v1/admin/store/margin')
        .set(authHeader(adminId))
        .send({
          marginPercent: 3,
          productKeyword: 'swiggy',
          reason: 'swiggy cost moved',
        })
        .expect(201);
      expect(engine.lastCall()).toMatchObject({
        method: 'setMargin',
        args: [{ marginPercent: 3, productKeyword: 'swiggy' }],
      });

      await expect(auditRows('STORE_MARGIN_SET')).resolves.toHaveLength(2);
    });

    it('refuses a margin outside the engine’s own bound', async () => {
      for (const marginPercent of [-1, 50.1]) {
        await request(http)
          .post('/v1/admin/store/margin')
          .set(authHeader(adminId))
          .send({ marginPercent, reason: 'out of range' })
          .expect(400);
      }
      expect(engine.calls).toHaveLength(0);
    });

    it('refuses a resolution status the engine does not accept', async () => {
      await request(http)
        .post(`/v1/admin/store/orders/${heldOrderId}/resolve`)
        .set(authHeader(adminId))
        .send({ status: 'MANUAL_REVIEW', note: 'n', reason: 'r' })
        .expect(400);

      expect(engine.calls).toHaveLength(0);
    });

    it('refuses every proxy route to a non-admin', async () => {
      // Looped over the route list so a route added later without the guard
      // fails here rather than shipping open.
      const routes: Array<['get' | 'post' | 'patch', string]> = [
        ['get', '/v1/admin/store/engine/health'],
        ['post', '/v1/admin/store/engine/pause'],
        ['post', '/v1/admin/store/engine/resume'],
        ['get', '/v1/admin/store/alerts'],
        ['post', '/v1/admin/store/alerts/1/ack'],
        ['post', '/v1/admin/store/sync'],
        ['get', '/v1/admin/store/stock'],
        ['patch', '/v1/admin/store/products/flipkart'],
        ['get', '/v1/admin/store/margin'],
        ['post', '/v1/admin/store/margin'],
        ['post', `/v1/admin/store/orders/${heldOrderId}/resolve`],
      ];

      for (const [method, path] of routes) {
        await request(http)
          [method](path)
          .set(authHeader(buyerId))
          .send({ reason: 'not an admin' })
          .expect(403);
      }
      expect(engine.calls).toHaveLength(0);
    });

    /**
     * Resolving a held top-up. The requirement that a COMPLETED resolution
     * carry a code belongs to vouchers only: a top-up has no code to type, and
     * demanding one would leave a held top-up unresolvable as delivered — the
     * customer's money locked with no way out but a compensating journal.
     */
    describe('resolving a held top-up', () => {
      let heldTopupId: string;
      let heldTopupProviderOrderId: string;

      beforeAll(async () => {
        // mock-terminal:5000.00 always lands in MANUAL_REVIEW. Written as a
        // top-up by freezing a player ID onto it, which is exactly what
        // distinguishes one at every later decision.
        heldTopupId = await buy(
          buyerId,
          'mock-terminal:5000.00',
          '4900.00',
          '50.515463917525773195',
          'store-spec-held-topup',
        );
        const settlement = moduleFixture.get(StoreSettlementService);
        await settlement.advance(heldTopupId);
        await settlement.advance(heldTopupId);
        await pool.query(
          `UPDATE gift_card_order SET gaming_uid = $1 WHERE id = $2`,
          ['1700000777', heldTopupId],
        );
        const r = await pool.query<{ provider_order_id: string }>(
          `SELECT provider_order_id FROM gift_card_order WHERE id = $1`,
          [heldTopupId],
        );
        heldTopupProviderOrderId = r.rows[0].provider_order_id;
      }, 30000);

      it('lists the player ID on the held queue, so an operator knows which account to check', async () => {
        const res = await request(http)
          .get('/v1/admin/store/held')
          .set(authHeader(adminId))
          .expect(200);

        const rows = data<{ id: string; gamingUid: string | null }[]>(res);
        expect(rows.find((r) => r.id === heldTopupId)?.gamingUid).toBe(
          '1700000777',
        );
        expect(rows.find((r) => r.id === heldOrderId)?.gamingUid).toBeNull();
      });

      it('accepts a COMPLETED resolution with no code', async () => {
        await request(http)
          .post(`/v1/admin/store/orders/${heldTopupId}/resolve`)
          .set(authHeader(adminId))
          .send({
            status: 'COMPLETED',
            note: 'diamonds confirmed in the account',
            reason: 'provider held it; delivery verified by hand',
          })
          .expect(201);

        expect(engine.lastCall()).toMatchObject({
          method: 'resolveOrder',
          args: [heldTopupProviderOrderId, { status: 'COMPLETED' }],
        });
      });

      it('carries the player ID into the audit row', async () => {
        const res = await pool.query<{ new_value: { gamingUid?: string } }>(
          `SELECT new_value FROM audit_log
            WHERE action = 'STORE_ORDER_RESOLVE' AND entity_id = $1
            ORDER BY created_at DESC LIMIT 1`,
          [heldTopupId],
        );
        expect(res.rows[0].new_value.gamingUid).toBe('1700000777');
      });

      it('refuses a code sent for a top-up resolution', async () => {
        await request(http)
          .post(`/v1/admin/store/orders/${heldTopupId}/resolve`)
          .set(authHeader(adminId))
          .send({
            status: 'COMPLETED',
            code: 'THERE-IS-NO-CODE',
            note: 'n',
            reason: 'a top-up has nothing to type here',
          })
          .expect(400);
      });

      it('still refuses a COMPLETED resolution of a held voucher with no code', async () => {
        await request(http)
          .post(`/v1/admin/store/orders/${heldOrderId}/resolve`)
          .set(authHeader(adminId))
          .send({
            status: 'COMPLETED',
            note: 'delivered by hand',
            reason: 'resolving as delivered with nothing to deliver',
          })
          .expect(400);
      });
    });
  });

  /**
   * Store slice 3 (the vault), Task 6. `withMoney` (rule 18) and the
   * reveal/void/batch mutations (rule 16, rule 19) are what this guard
   * split exists to prove — see `StoreController`'s own comment on why the
   * vault's two reads sit behind `StaffGuard` and every mutation behind
   * `AdminGuard`.
   */
  describe('the vault', () => {
    const vaultBrandSlug = `vault-http-test-${Date.now()}`;
    let supportId: string;
    let vaultCardId: string;

    beforeAll(async () => {
      await pool.query(
        `INSERT INTO role (name) VALUES ('SUPPORT') ON CONFLICT (name) DO NOTHING`,
      );
      supportId = await seedUser(`vaultsupport${Date.now()}@example.test`, {
        verified: true,
        mfa: false,
      });
      await pool.query(
        `INSERT INTO user_role (user_id, role_id) SELECT $1, id FROM role WHERE name = 'SUPPORT'`,
        [supportId],
      );

      const loaded = await request(http)
        .post('/v1/admin/store/vault/batches')
        .set(authHeader(adminId))
        .send({
          brandSlug: vaultBrandSlug,
          brandName: 'Vault HTTP Test Brand',
          brandCategory: 'Shopping',
          faceValueInr: '500.00',
          costInr: '433.21',
          codes: 'VAULTHTTP1',
        })
        .expect(201);
      expect(data<{ loaded: number }>(loaded).loaded).toBe(1);

      const list = await request(http)
        .get('/v1/admin/store/vault')
        .query({ brandSlug: vaultBrandSlug })
        .set(authHeader(adminId))
        .expect(200);
      vaultCardId = data<{ cards: { id: string }[] }>(list).cards[0].id;
    }, 30000);

    it('serves a SUPPORT caller the list with no money columns and no totals', async () => {
      const res = await request(http)
        .get('/v1/admin/store/vault')
        .query({ brandSlug: vaultBrandSlug })
        .set(authHeader(supportId))
        .expect(200);

      const body = data<{
        cards: Record<string, unknown>[];
        totals?: unknown;
      }>(res);
      expect(body.cards.length).toBeGreaterThan(0);
      expect(body.totals).toBeUndefined();
      for (const card of body.cards) {
        expect(card).not.toHaveProperty('costInr');
        expect(card).not.toHaveProperty('priceInr');
        expect(card).not.toHaveProperty('marginInr');
      }
      expect(JSON.stringify(res.body)).not.toContain('433.21');
    });

    it('serves a SUPER_ADMIN caller the money columns', async () => {
      const res = await request(http)
        .get('/v1/admin/store/vault')
        .query({ brandSlug: vaultBrandSlug })
        .set(authHeader(adminId))
        .expect(200);

      const body = data<{
        cards: { costInr?: string; priceInr?: string; marginInr?: string }[];
        totals?: { costInr: string; priceInr: string; marginInr: string };
      }>(res);
      expect(body.totals).toBeDefined();
      expect(body.cards[0].costInr).toBe('433.21');
      expect(body.cards[0].priceInr).toBeDefined();
      expect(body.cards[0].marginInr).toBeDefined();
    });

    it('serves the summary to a SUPPORT caller, who still gets no totals', async () => {
      const res = await request(http)
        .get('/v1/admin/store/vault')
        .query({ brandSlug: vaultBrandSlug })
        .set(authHeader(supportId))
        .expect(200);

      const body = data<{
        summary: { count: number; faceValueInr: string };
        totals?: unknown;
      }>(res);
      expect(body.summary.count).toBeGreaterThan(0);
      expect(body.summary.faceValueInr).toMatch(/^\d+\.\d{2}$/);
      expect(body.totals).toBeUndefined();
    });

    it('pages the list, and counts the rows the page left behind', async () => {
      // Its own brand: a page of 1 proves nothing against a brand that only
      // ever had one card.
      const pagedSlug = `${vaultBrandSlug}-paged`;
      await request(http)
        .post('/v1/admin/store/vault/batches')
        .set(authHeader(adminId))
        .send({
          brandSlug: pagedSlug,
          brandName: 'Vault Paging Test Brand',
          brandCategory: 'Shopping',
          faceValueInr: '500.00',
          costInr: '400.00',
          codes: 'VAULTPAGE1\nVAULTPAGE2\nVAULTPAGE3',
        })
        .expect(201);

      const first = await request(http)
        .get('/v1/admin/store/vault')
        .query({ brandSlug: pagedSlug, limit: 2 })
        .set(authHeader(adminId))
        .expect(200);
      const firstBody = data<{
        cards: { id: string }[];
        summary: { count: number; faceValueInr: string };
      }>(first);
      expect(firstBody.cards).toHaveLength(2);
      expect(firstBody.summary).toEqual({
        count: 3,
        faceValueInr: '1500.00',
      });

      const second = await request(http)
        .get('/v1/admin/store/vault')
        .query({ brandSlug: pagedSlug, limit: 2, offset: 2 })
        .set(authHeader(adminId))
        .expect(200);
      const secondBody = data<{ cards: { id: string }[] }>(second);
      expect(secondBody.cards).toHaveLength(1);
      expect(firstBody.cards.map((c) => c.id)).not.toContain(
        secondBody.cards[0].id,
      );
    });

    it('refuses a limit or an offset that is not a whole number', async () => {
      await request(http)
        .get('/v1/admin/store/vault')
        .query({ limit: 'all' })
        .set(authHeader(adminId))
        .expect(400);

      await request(http)
        .get('/v1/admin/store/vault')
        .query({ limit: 0 })
        .set(authHeader(adminId))
        .expect(400);

      await request(http)
        .get('/v1/admin/store/vault')
        .query({ offset: -1 })
        .set(authHeader(adminId))
        .expect(400);
    });

    it('counts the sellable stock beside each brand, at either staff role', async () => {
      for (const actor of [adminId, supportId]) {
        const res = await request(http)
          .get('/v1/admin/store/vault/brands')
          .set(authHeader(actor))
          .expect(200);

        const brand = data<
          { slug: string; sellable: number; lowStockThreshold: number }[]
        >(res).find((b) => b.slug === vaultBrandSlug);
        expect(brand?.sellable).toBe(1);
        expect(brand?.lowStockThreshold).toBeDefined();
        expect(JSON.stringify(res.body)).not.toContain('433.21');
      }
    });

    it('refuses a customer the vault list', async () => {
      await request(http)
        .get('/v1/admin/store/vault')
        .set(authHeader(buyerId))
        .expect(403);
    });

    it('refuses a SUPPORT caller the reveal, the void and the batch load', async () => {
      await request(http)
        .post(`/v1/admin/store/vault/${vaultCardId}/reveal`)
        .set(authHeader(supportId))
        .send({ reason: 'trying anyway' })
        .expect(403);

      await request(http)
        .post(`/v1/admin/store/vault/${vaultCardId}/void`)
        .set(authHeader(supportId))
        .send({ reason: 'trying anyway' })
        .expect(403);

      await request(http)
        .post('/v1/admin/store/vault/batches')
        .set(authHeader(supportId))
        .send({
          brandSlug: vaultBrandSlug,
          faceValueInr: '500.00',
          costInr: '400.00',
          codes: 'SHOULDNOTLOAD1',
        })
        .expect(403);
    });

    describe('the brand low-stock threshold', () => {
      it('refuses a SUPPORT caller', async () => {
        await request(http)
          .patch(`/v1/admin/store/vault/brands/${vaultBrandSlug}`)
          .set(authHeader(supportId))
          .send({ lowStockThreshold: 7, reason: 'trying anyway' })
          .expect(403);
      });

      it('lets a SUPER_ADMIN set it, with an audit row', async () => {
        const res = await request(http)
          .patch(`/v1/admin/store/vault/brands/${vaultBrandSlug}`)
          .set(authHeader(adminId))
          .send({
            lowStockThreshold: 7,
            reason: 'this brand moves faster than the default assumed',
          })
          .expect(200);

        expect(data<{ lowStockThreshold: number }>(res).lowStockThreshold).toBe(
          7,
        );

        const rows = await pool.query<{ reason: string }>(
          `SELECT * FROM audit_log
            WHERE action = 'VAULT_BRAND_LOW_STOCK_THRESHOLD_SET' AND entity_id = $1
            ORDER BY created_at DESC LIMIT 1`,
          [vaultBrandSlug],
        );
        expect(rows.rows).toHaveLength(1);
        expect(rows.rows[0].reason).toBe(
          'this brand moves faster than the default assumed',
        );
      });

      // Pins the fix for the "false audit row" finding: a mutation that
      // 404s for an unknown slug must leave no audit trail claiming it
      // happened.
      it('404s for an unknown slug and writes no audit row', async () => {
        const unknownSlug = `${vaultBrandSlug}-does-not-exist`;

        await request(http)
          .patch(`/v1/admin/store/vault/brands/${unknownSlug}`)
          .set(authHeader(adminId))
          .send({ lowStockThreshold: 3, reason: 'should never land' })
          .expect(404);

        const rows = await pool.query(
          `SELECT * FROM audit_log
            WHERE action = 'VAULT_BRAND_LOW_STOCK_THRESHOLD_SET' AND entity_id = $1`,
          [unknownSlug],
        );
        expect(rows.rows).toHaveLength(0);
      });
    });
  });
});
