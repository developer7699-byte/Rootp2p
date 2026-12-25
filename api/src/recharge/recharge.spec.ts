import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Decimal } from '../money/money';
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
import { MockRechargeAdapter } from './mock-recharge.adapter';
import {
  customerSafeReason,
  NOT_FOUND_GRACE_MS,
  RechargeSettlementService,
} from './recharge-settlement.service';
import { RechargeService } from './recharge.service';
import type { BillOperator, BillService } from './plan.port';
import type { ProviderRecharge, RechargeProvider } from './recharge.port';
import { RechargeFault, RechargeRejection } from './recharge.port';

/**
 * The money. Real Postgres throughout — PRD §5 rule 4: the behaviour under
 * test is the database's row locking, and a mocked one proves nothing.
 *
 * The arithmetic is pinned to figures that can be checked by hand.
 * ₹299 at ₹104.30/USDT truncates to 2.866730584851390220 USDT (`usdtAmount`).
 * A 2% commission makes the vendor's `debited` ₹293.02, which at the same
 * rate truncates to 2.809396932885905081 (`EXTERNAL`). `REVENUE` is the
 * subtraction of those two — never a third division — landing on
 * 0.057333651965485139. The three legs sum to zero exactly, which is the
 * whole reason revenue is computed by subtraction.
 */
const RATE = '104.30';
const AMOUNT = '299';
const USDT_AMOUNT = '2.866730584851390220';
const EXTERNAL_LEG = '2.809395973154362416';
const REVENUE_LEG = '0.057334611697027804';

/** Ends in 1, so the sandbox settles it Success immediately. */
const NUMBER_OK = '9876543211';
/** Ends in 8: Pending first, then Success. */
const NUMBER_PENDING_OK = '9876543218';
/** Ends in 9: Failure immediately. */
const NUMBER_FAIL = '9876543219';

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let capabilities: CapabilityService;
let notifications: NotificationService;
let rates: RateService;
let provider: MockRechargeAdapter;
let recharges: RechargeService;
let settlement: RechargeSettlementService;
let userId: string;
let accountId: string;
let clock: number;

const billCatalog: Pick<{ billOperators(service: BillService): Promise<BillOperator[]> }, 'billOperators'> = {
  async billOperators(service) {
    if (service === 'electricity') {
      return [
        { code: 'BESCOM', name: 'BESCOM', service },
        { code: 'MSEDC', name: 'MSEDC Maharashtra', service },
      ];
    }
    if (service === 'postpaid') {
      return [{ code: 'PAT', name: 'Airtel Postpaid', service }];
    }
    return [{ code: 'ICF', name: 'ICICI Bank FASTag', service }];
  },
};

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
  capabilities = new CapabilityService(t.db);
  notifications = new NotificationService(t.db);
}, 30000);

function build(p: RechargeProvider = provider) {
  const settings = fixedSettings();
  const rateProvider = new MockRateProvider();
  rateProvider.next(RATE);
  rates = new RateService(rateProvider, settings);
  recharges = new RechargeService(
    t.db,
    rates,
    capabilities,
    posting,
    accounts,
    new AuditService(t.db),
    billCatalog,
  );
  settlement = new RechargeSettlementService(t.db, p, posting, notifications);
}

beforeEach(async () => {
  await t.reset();
  await t.pool.query(
    `INSERT INTO asset (symbol, name, decimals, kind)
     VALUES ('USDT', 'Tether USD', 18, 'CRYPTO')`,
  );
  clock = 1_000_000;
  provider = new MockRechargeAdapter({
    now: () => clock,
    pendingResolvesAfterMs: 60_000,
  });
  build();

  userId = await seedUser(t.pool, 'recharger@example.test');
  accountId = await accounts.ensureAccount(userId, 'USDT');
  await capabilities.grant(userId, 'UTILITY', {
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

const buy = (over: Partial<Parameters<RechargeService['buy']>[0]> = {}) =>
  recharges.buy({
    userId,
    operatorCode: 'A',
    number: NUMBER_OK,
    amountInr: AMOUNT,
    shownUsdt: USDT_AMOUNT,
    idempotencyKey: 'buy-1',
    ...over,
  });

/**
 * USDT is `NUMERIC(38,18)`, and `BalanceService` answers at that scale —
 * `0.000000000000000000`, not `0` — once an account has any entries. Both
 * sides are padded to it rather than trimmed, so an expectation never
 * accidentally passes because two differently-written forms of the same
 * figure happened to trim alike.
 */
const usdt18 = (v: string) => new Decimal(v).toFixed(18);
const bucket = async (b: 'AVAILABLE' | 'LOCKED') =>
  usdt18(await balances.balance(accountId, b));

const rowFor = async (id: string) =>
  (
    await t.db
      .select()
      .from(schema.rechargeOrder)
      .where(eq(schema.rechargeOrder.id, id))
      .limit(1)
  )[0];

describe('buying a recharge', () => {
  it('locks exactly what the screen quoted, and nothing reaches the provider yet', async () => {
    const order = await buy();

    expect(order.usdtAmount).toBe(USDT_AMOUNT);
    expect(order.status).toBe('PENDING');
    expect(await bucket('LOCKED')).toBe(usdt18(USDT_AMOUNT));
    expect(await bucket('AVAILABLE')).toBe(usdt18('97.13326941514860978'));

    // The purchase only posts the journal and writes the row. The clock is
    // what drives an order to the vendor, so a crash between the two is
    // always recoverable.
    const row = await rowFor(order.id);
    expect(row.submittedAt).toBeNull();
    expect(row.providerTxId).toBeNull();
  });

  it('never puts the cost on a browser-facing shape', () => {
    // 2026-12-05 rule 3. The row carries `providerCostInr` because the
    // settlement journal cannot split LOCKED without it; no read path does.
    return buy().then((order) => {
      expect(order).not.toHaveProperty('providerCostInr');
      expect(Object.keys(order)).not.toContain('providerCostInr');
    });
  });

  it('returns the first order on a replayed Idempotency-Key, charging once', async () => {
    const first = await buy();
    const second = await buy();

    expect(second.id).toBe(first.id);
    expect(await bucket('LOCKED')).toBe(usdt18(USDT_AMOUNT));
  });

  it('refuses a replay from a different account rather than leaking it', async () => {
    await buy();
    const otherId = await seedUser(t.pool, 'other@example.test');
    await accounts.ensureAccount(otherId, 'USDT');
    await capabilities.grant(otherId, 'UTILITY', {
      actorId: null,
      reason: 'test',
    });
    await expect(buy({ userId: otherId })).rejects.toThrow(
      /already been used for a different account/,
    );
  });

  it('refuses without an Idempotency-Key, because a retry would recharge twice', async () => {
    await expect(buy({ idempotencyKey: '  ' })).rejects.toThrow(
      /Idempotency-Key/,
    );
  });

  it('refuses an account without the UTILITY capability', async () => {
    // A per-user DENY overrides the role grant — the mechanism a risk hold
    // already uses, so recharge needs no machinery of its own (Q9).
    await capabilities.deny(userId, 'UTILITY', {
      actorId: null,
      reason: 'risk hold',
    });
    await expect(buy()).rejects.toThrow(/UTILITY capability/);
    expect(await bucket('LOCKED')).toBe(usdt18('0'));
  });
});

describe('what is refused before any money moves', () => {
  const unchanged = async () => {
    expect(await bucket('LOCKED')).toBe(usdt18('0'));
    expect(await bucket('AVAILABLE')).toBe(usdt18('100'));
  };

  it('refuses an operator this app does not sell', async () => {
    // Neither a mobile/DTH code nor a row on the live biller list.
    await expect(buy({ operatorCode: 'GASBOARD' })).rejects.toThrow(
      /not an operator this app supports/,
    );
    await unchanged();
  });

  it('refuses a number that is not a mobile number', async () => {
    await expect(buy({ number: '12345' })).rejects.toThrow(/Mobile number/);
    await unchanged();
  });

  it('accepts a DTH card number that would fail the mobile rule', async () => {
    // The five brands issue different shapes, so the DTH rule is loose where
    // the mobile rule is strict. A brand that states its own format is held
    // to it on top — Tata Play is ten digits from a leading 1.
    const order = await buy({ operatorCode: 'TTV', number: '1234567890' });
    expect(order.serviceType).toBe('DTH');
  });

  it('refuses an Airtel card sent to Tata Play, before any money moves', async () => {
    // A1Plan validates this itself and the recharge host does not. Observed
    // live on 2026-12-25: ATV cards lead with 3, TTV cards with 1, and
    // sending one brand the other's number is refused outright.
    await expect(
      buy({ operatorCode: 'TTV', number: '3001234567' }),
    ).rejects.toThrow(/Tata Play subscriber ID starts with 1/);
    await unchanged();
  });

  it('refuses a Tata Play card sent to Airtel Digital TV', async () => {
    await expect(
      buy({ operatorCode: 'ATV', number: '1234567890' }),
    ).rejects.toThrow(/Airtel Digital TV customer ID starts with 3/);
    await unchanged();
  });

  it('refuses a circle against a DTH operator rather than dropping it', async () => {
    await expect(
      buy({ operatorCode: 'TTV', number: '1234567890', circleCode: '5' }),
    ).rejects.toThrow(/no telecom circle/);
    await unchanged();
  });

  it('refuses anything under the vendor floor', async () => {
    await expect(
      buy({ amountInr: '9', shownUsdt: '0.0862896' }),
    ).rejects.toThrow(/smallest recharge/);
    await unchanged();
  });

  it('refuses paise, which no operator sells', async () => {
    await expect(buy({ amountInr: '299.50' })).rejects.toThrow(/whole number/);
    await unchanged();
  });

  it('refuses when the rate moved under the customer', async () => {
    await expect(buy({ shownUsdt: '2.50' })).rejects.toThrow(/price moved/);
    await unchanged();
  });

  it('accepts a USDT figure that drifted inside the tolerance band', async () => {
    // The rate ticks between render and tap; an exact match would bounce
    // nearly every real recharge.
    const order = await buy({ shownUsdt: '2.866800000000000000' });
    expect(order.usdtAmount).toBe(USDT_AMOUNT);
  });
});

describe('settling', () => {
  it('splits LOCKED into EXTERNAL and REVENUE, by subtraction', async () => {
    const order = await buy();
    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('COMPLETED');
    expect(await bucket('LOCKED')).toBe(usdt18('0'));

    const legs = await t.db
      .select()
      .from(schema.ledgerEntry)
      .innerJoin(
        schema.ledgerTransaction,
        eq(schema.ledgerTransaction.id, schema.ledgerEntry.transactionId),
      )
      .where(
        eq(
          schema.ledgerTransaction.idempotency,
          `recharge-complete:${order.id}`,
        ),
      );

    const byType = Object.fromEntries(
      legs.map((l) => [l.ledger_entry.accountType, l.ledger_entry.amount]),
    );
    expect(byType.LOCKED).toBe(USDT_AMOUNT);
    expect(byType.EXTERNAL).toBe(EXTERNAL_LEG);
    expect(byType.REVENUE).toBe(REVENUE_LEG);

    // The reason revenue is a subtraction and never a second division.
    const sum = [EXTERNAL_LEG, REVENUE_LEG]
      .map((n) => BigInt(n.replace('.', '')))
      .reduce((a, b) => a + b, 0n);
    expect(sum).toBe(BigInt(USDT_AMOUNT.replace('.', '')));
  });

  it('freezes the cost onto the row only once the vendor has said it', async () => {
    const order = await buy();
    expect((await rowFor(order.id)).providerCostInr).toBeNull();
    await settlement.advance(order.id);
    // 2% of ₹299 is ₹5.98, so `debited` is ₹293.02.
    expect((await rowFor(order.id)).providerCostInr).toBe('293.02');
  });

  it('refunds the exact USDT that was debited, never a re-quote', async () => {
    const order = await buy({ number: NUMBER_FAIL });
    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('FAILED');
    expect(await bucket('LOCKED')).toBe(usdt18('0'));
    expect(await bucket('AVAILABLE')).toBe(usdt18('100'));
  });

  it('holds the money LOCKED while the vendor says Pending', async () => {
    // Rule 6. The vendor's own instruction for this state is "do not
    // resend", and refunding a recharge that later succeeds pays twice.
    const order = await buy({ number: NUMBER_PENDING_OK });
    const held = await settlement.advance(order.id);

    expect(held.status).toBe('PROCESSING');
    expect(await bucket('LOCKED')).toBe(usdt18(USDT_AMOUNT));
    expect(await bucket('AVAILABLE')).toBe(usdt18('97.13326941514860978'));

    clock += 61_000;
    const settled = await settlement.advance(order.id);
    expect(settled.status).toBe('COMPLETED');
    expect(await bucket('LOCKED')).toBe(usdt18('0'));
  });

  it('is terminal once terminal, even if the vendor contradicts itself', async () => {
    const order = await buy();
    await settlement.advance(order.id);
    const again = await settlement.advance(order.id);
    expect(again.status).toBe('COMPLETED');
    // One journal, not two.
    expect(await bucket('AVAILABLE')).toBe(usdt18('97.13326941514860978'));
  });
});

describe('a recharge is not safely retryable', () => {
  /**
   * The failure this whole `submitted_at` column exists to prevent. A
   * timeout leaves us not knowing whether the phone was credited, and the
   * vendor refuses a repeated `orderid` — so a blind second `place` would
   * come back a refusal and refund a customer whose recharge may have
   * landed.
   */
  it('never places twice: after a timeout it reads the order back instead', async () => {
    const calls = { place: 0, read: 0 };
    const flaky: RechargeProvider = {
      place: () => {
        calls.place++;
        return Promise.reject(new RechargeFault('timed out', 'UNREACHABLE'));
      },
      read: (): Promise<ProviderRecharge> => {
        calls.read++;
        return Promise.resolve({
          providerTxId: '9000001',
          state: 'SUCCESS',
          operatorRef: 'OP1',
          costInr: '293.02',
        });
      },
      balanceInr: () => Promise.resolve('10000.00'),
    };
    build(flaky);

    const order = await buy();

    // First sweep: the call times out. Money stays exactly where it was.
    const first = await settlement.advance(order.id);
    expect(first.status).toBe('PENDING');
    expect(await bucket('LOCKED')).toBe(usdt18(USDT_AMOUNT));
    expect(calls).toEqual({ place: 1, read: 0 });

    // `submitted_at` was committed before the call went out, so the next
    // sweep reads rather than places.
    expect((await rowFor(order.id)).submittedAt).not.toBeNull();

    const second = await settlement.advance(order.id);
    expect(second.status).toBe('COMPLETED');
    expect(calls).toEqual({ place: 1, read: 1 });
  });

  it('refunds when the vendor refuses the request outright', async () => {
    const refusing: RechargeProvider = {
      place: () =>
        Promise.reject(new RechargeRejection('rotated token', 'INVALID_TOKEN')),
      read: () => Promise.reject(new Error('never called')),
      balanceInr: () => Promise.resolve('0'),
    };
    build(refusing);

    const order = await buy();
    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('FAILED');
    // `PLATFORM_ERROR`, not `INVALID_TOKEN`: this test asserted the raw reason
    // until 2026-12-17, which is the leak itself written down as correct.
    // `errorCode` reaches a browser, and a rotated token of ours is not
    // something to name on a customer's receipt. The real reason is logged.
    expect(settled.errorCode).toBe('PLATFORM_ERROR');
    expect(await bucket('AVAILABLE')).toBe(usdt18('100'));
  });

  it('leaves the money locked when the fault is ours, not the recharge failing', async () => {
    // `Low Balance` and `Invalid IP` arrive from the vendor as an ordinary
    // Failure. Refunding on them would refund every in-flight recharge the
    // moment our float ran dry.
    const broke: RechargeProvider = {
      place: () =>
        Promise.reject(new RechargeFault('our float is empty', 'LOW_BALANCE')),
      read: () => Promise.reject(new Error('never called')),
      balanceInr: () => Promise.resolve('0'),
    };
    build(broke);

    const order = await buy();
    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('PENDING');
    expect(await bucket('LOCKED')).toBe(usdt18(USDT_AMOUNT));
  });

  it('settles at zero commission when the vendor never reports a cost', async () => {
    // Observed against the real A1Topup sandbox on 2026-12-17: `commission=1`
    // returns no commission block at all, on `/api` or `/status`, ever. The
    // old behaviour here — hold at PROCESSING and wait for the next sweep to
    // carry the figure — was correct for a one-off gap and a permanent hang
    // against a host that never sends one, with the customer's funds locked
    // forever.
    //
    // So the whole locked amount becomes the cost: EXTERNAL takes it all,
    // REVENUE is zero and `nonZero` drops the leg. Nothing is overstated —
    // the customer paid the amount and the phone received the amount — and
    // understated revenue is recoverable as a compensating entry, which stuck
    // customer funds are not.
    const costless: RechargeProvider = {
      place: () =>
        Promise.resolve({
          providerTxId: '9000002',
          state: 'SUCCESS' as const,
          operatorRef: 'OP2',
          costInr: null,
        }),
      read: () =>
        Promise.resolve({
          providerTxId: '9000002',
          state: 'SUCCESS' as const,
          operatorRef: 'OP2',
          costInr: null,
        }),
      balanceInr: () => Promise.resolve('10000.00'),
    };
    build(costless);

    const order = await buy();
    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('COMPLETED');
    expect(await bucket('LOCKED')).toBe(usdt18('0'));

    // Left NULL rather than written as the full amount. Writing it would make
    // "the vendor never told us" indistinguishable from a genuine
    // zero-commission recharge, and this column is what the reconciliation
    // query reads: status = 'COMPLETED' AND provider_cost_inr IS NULL.
    expect((await rowFor(order.id)).providerCostInr).toBeNull();

    const legs = await t.db
      .select()
      .from(schema.ledgerEntry)
      .innerJoin(
        schema.ledgerTransaction,
        eq(schema.ledgerTransaction.id, schema.ledgerEntry.transactionId),
      )
      .where(
        eq(
          schema.ledgerTransaction.idempotency,
          `recharge-complete:${order.id}`,
        ),
      );
    const byType = Object.fromEntries(
      legs.map((l) => [l.ledger_entry.accountType, l.ledger_entry.amount]),
    );
    expect(byType.LOCKED).toBe(USDT_AMOUNT);
    expect(byType.EXTERNAL).toBe(USDT_AMOUNT);
    // Dropped by `nonZero`, so the journal is two legs and still balances.
    expect(byType.REVENUE).toBeUndefined();
  });

  it('holds for a human when the cost exceeds what the customer paid', async () => {
    // Impossible by construction on this provider — `debited` is the amount
    // less a commission — so if it happens their arithmetic is wrong and no
    // money should move until somebody looks.
    const inverted: RechargeProvider = {
      place: () =>
        Promise.resolve({
          providerTxId: '9000003',
          state: 'SUCCESS' as const,
          operatorRef: 'OP3',
          costInr: '400.00',
        }),
      read: () => Promise.reject(new Error('never called')),
      balanceInr: () => Promise.resolve('10000.00'),
    };
    build(inverted);

    const order = await buy();
    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('MANUAL_REVIEW');
    expect(await bucket('LOCKED')).toBe(usdt18(USDT_AMOUNT));
  });
});

describe('the poller claim', () => {
  it('lists everything not yet terminal, oldest first', async () => {
    const a = await buy({ idempotencyKey: 'k-a' });
    const b = await buy({ idempotencyKey: 'k-b', number: NUMBER_PENDING_OK });
    await settlement.advance(a.id);

    const pending = await settlement.pending(20);
    expect(pending.map((r) => r.id)).toEqual([b.id]);
  });
});

it('reports balances at the ledger column scale, which `bucket` normalises', async () => {
  // Pinning the thing the helper above papers over, so the normalisation is
  // a documented convenience rather than a hidden assumption.
  await buy();
  expect(await balances.balance(accountId, 'LOCKED')).toBe(USDT_AMOUNT);
  expect(await balances.balance(accountId, 'AVAILABLE')).toMatch(
    /^\d+\.\d{18}$/,
  );
});

/**
 * `GET /v1/recharge/quote`. A recharge has no catalogue and no packs — the
 * customer types a free amount — so without this a screen would have to
 * divide money in a browser, and PRD §5.1 says a JavaScript number never
 * holds money.
 *
 * The figures are not re-derived here. Every assertion is against the
 * constants already pinned at the top of this file, because the one property
 * worth proving is that `quote()` and `buy()` answer from a single source
 * rather than two implementations that happen to agree.
 */
describe('quoting an amount before the customer commits', () => {
  it('returns the same usdt figure buy() debits for that amount', async () => {
    const q = await recharges.quote(AMOUNT);

    // `299.00`, not `299`: the order row stores `inrString(amount)` too, so a
    // quote that spelled the rupee amount differently would change spelling
    // between the quote and the receipt that follows it.
    expect(q.amountInr).toBe('299.00');
    expect(q.rateInr).toBe(RATE);
    expect(q.usdtAmount).toBe(USDT_AMOUNT);
    expect(q.minAmountInr).toBe('10');

    // The claim above, proven rather than asserted: the order buy() writes
    // carries the figure the quote promised.
    const order = await buy();
    expect(order.usdtAmount).toBe(q.usdtAmount);
    expect(order.rateInr).toBe(q.rateInr);
  });

  it('refuses an amount below the floor with the message buy() gives', async () => {
    await expect(recharges.quote('9')).rejects.toThrow(
      'The smallest recharge is ₹10.',
    );
  });

  it('refuses a paise amount', async () => {
    await expect(recharges.quote('99.50')).rejects.toThrow(
      'A recharge is a whole number of rupees.',
    );
  });

  it('answers a non-numeric amount as a 400, never a 500', async () => {
    await expect(recharges.quote('abc')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('answers an empty amount as a 400', async () => {
    await expect(recharges.quote('')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('reports pricing unavailable when the feed is down', async () => {
    const deadProvider = new MockRateProvider();
    deadProvider.next('0');
    const deadRates = new RateService(deadProvider, fixedSettings());
    const withDeadFeed = new RechargeService(
      t.db,
      deadRates,
      capabilities,
      posting,
      accounts,
      new AuditService(t.db),
      billCatalog,
    );

    await expect(withDeadFeed.quote(AMOUNT)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

/**
 * `Transaction not found`: the refusal that must not refund straight away.
 *
 * Observed against the real sandbox on 2026-12-17. The adapter raises it as a
 * fault so a submission still in flight is never refunded out from under a
 * recharge that then lands — but a fault alone would hold the money forever,
 * so this one reason is time-boxed against `submitted_at`.
 */
describe('an order A1Topup has no record of', () => {
  /** Places as Pending — so `submitted_at` is set and the order stays
   *  non-terminal — and then cannot find it on read-back. */
  const amnesiac: RechargeProvider = {
    place: () =>
      Promise.resolve({
        providerTxId: '9000009',
        state: 'PENDING' as const,
        operatorRef: null,
        costInr: null,
      }),
    read: () =>
      Promise.reject(
        new RechargeFault(
          'A1Topup has no record of this order.',
          'NOT_FOUND',
        ),
      ),
    balanceInr: () => Promise.resolve('10000.00'),
  };

  async function backdateSubmission(orderId: string, ms: number) {
    await t.pool.query(
      `UPDATE recharge_order SET submitted_at = now() - ($2::bigint * interval '1 millisecond') WHERE id = $1`,
      [orderId, ms],
    );
  }

  it('holds the funds locked while it is still inside the grace window', async () => {
    build(amnesiac);
    const order = await buy();
    await settlement.advance(order.id); // places, Pending, submitted_at set
    await backdateSubmission(order.id, NOT_FOUND_GRACE_MS / 2);

    const held = await settlement.advance(order.id);

    expect(held.status).not.toBe('FAILED');
    expect(await bucket('LOCKED')).toBe(usdt18(USDT_AMOUNT));
  });

  it('refunds once it has stayed unknown past the grace window', async () => {
    build(amnesiac);
    const order = await buy();
    await settlement.advance(order.id);
    await backdateSubmission(order.id, NOT_FOUND_GRACE_MS + 60_000);

    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('FAILED');
    expect(await bucket('LOCKED')).toBe(usdt18('0'));
    expect(await bucket('AVAILABLE')).toBe(usdt18('100'));
  });

  it('keeps every other fault waiting indefinitely, with no grace to expire', async () => {
    // Only NOT_FOUND is time-boxed. A low float or an unwhitelisted IP is
    // fixed by a human in minutes and must never refund a recharge that may
    // already have reached the operator, however long it takes.
    const broke: RechargeProvider = {
      ...amnesiac,
      read: () =>
        Promise.reject(
          new RechargeFault('Our float is empty.', 'LOW_BALANCE'),
        ),
    };
    build(broke);
    const order = await buy();
    await settlement.advance(order.id);
    await backdateSubmission(order.id, NOT_FOUND_GRACE_MS * 10);

    const held = await settlement.advance(order.id);

    expect(held.status).not.toBe('FAILED');
    expect(await bucket('LOCKED')).toBe(usdt18(USDT_AMOUNT));
  });
});

/**
 * `errorCode` is the one field on a failed recharge that a customer reads, and
 * until 2026-12-17 it was the vendor's `opid` written verbatim.
 *
 * `publicRechargeOrder` withholds `operatorRef` off a COMPLETED order on the
 * grounds that the vendor overloads it with reasons naming our float and our
 * IP — then passed `errorCode` straight through, which on a vendor `Failure`
 * *was* that same string. Observed values that reached a browser: `Sandbox:
 * recharge failed at operator`, `Invalid Amount`, `Duplicate orderid`.
 * `FAULT_REASONS` only intercepts four known strings, against a plain-text
 * contract the vendor can change without telling anyone.
 */
describe('what a customer is told when a recharge fails', () => {
  const rejectingWith = (opid: string): RechargeProvider => ({
    place: () =>
      Promise.resolve({
        providerTxId: '9000010',
        state: 'FAILURE' as const,
        operatorRef: opid,
        costInr: null,
      }),
    read: () => Promise.reject(new Error('never called')),
    balanceInr: () => Promise.resolve('10000.00'),
  });

  it.each([
    'Sandbox: recharge failed at operator',
    'Invalid Amount',
    'Duplicate orderid',
    'Low Balance on account 44102',
    'RJ0317161622000269New',
  ])('never puts the vendor string %p in errorCode', async (opid) => {
    build(rejectingWith(opid));
    const order = await buy({ number: NUMBER_FAIL });
    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('FAILED');
    expect(settled.errorCode).not.toBe(opid);
    expect(settled.errorCode).toBe('OPERATOR_REJECTED');
  });

  it('does not name our own configuration to a customer', async () => {
    // A rotated token is our problem. "INVALID_TOKEN" on a customer's receipt
    // tells them nothing they can act on and names our infrastructure.
    const refusing: RechargeProvider = {
      place: () =>
        Promise.reject(
          new RechargeRejection('A1Topup refused the token.', 'INVALID_TOKEN'),
        ),
      read: () => Promise.reject(new Error('never called')),
      balanceInr: () => Promise.resolve('10000.00'),
    };
    build(refusing);
    const order = await buy();
    const settled = await settlement.advance(order.id);

    expect(settled.status).toBe('FAILED');
    expect(settled.errorCode).not.toMatch(/token/i);
    expect(settled.errorCode).toBe('PLATFORM_ERROR');
  });

  it('says a recharge never reached the operator when it never did', async () => {
    expect(customerSafeReason('NOT_FOUND')).toBe('NOT_DELIVERED');
  });

  it('still refunds whatever the reason was', async () => {
    build(rejectingWith('Duplicate orderid'));
    const order = await buy({ number: NUMBER_FAIL });
    await settlement.advance(order.id);
    expect(await bucket('AVAILABLE')).toBe(usdt18('100'));
  });
});

/**
 * Quoting is browsing, and browsing must not move the deviation baseline.
 *
 * `RateService.quote('SELL')` sets `lastGood` as a side effect; that baseline
 * is what `assertWithinBound` measures the next tick against, and it is the
 * guard standing between a bad feed and a customer trading at a nonsense
 * price. `catalogue.service.ts` carries an explicit comment that it uses
 * `indicative()` precisely so "browsing cannot move the deviation baseline a
 * real purchase's `quote('SELL')` checks against — only a purchase itself may
 * do that".
 *
 * The recharge quote is browsing — unauthenticated-adjacent, not money-gated,
 * and fired on every debounced keystroke in an amount field. It must read the
 * rate without ratcheting the baseline forward.
 */
describe('quoting does not move the rate deviation baseline', () => {
  it('leaves the baseline where the last purchase left it', async () => {
    // maxDeviationBps defaults to 2000 (20%).
    const provider = new MockRateProvider();
    provider.next('100.00');
    const rates = new RateService(provider, fixedSettings());
    const service = new RechargeService(
      t.db,
      rates,
      capabilities,
      posting,
      accounts,
      new AuditService(t.db),
      billCatalog,
    );

    // A purchase sets the baseline to 100. Only a purchase may.
    await rates.quote('SELL');

    // Quoting at 119 is inside the band from 100, so it is served...
    provider.next('119.00');
    expect((await service.quote(AMOUNT)).rateInr).toBe('119.00');

    // ...but it must not have become the new baseline. 140 is 17.6% from 119
    // and would pass if the quote had ratcheted it; it is 40% from 100 and
    // must be refused.
    provider.next('140.00');
    await expect(rates.quote('SELL')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('electricity and FASTag payments', () => {
  it('quotes paise only when the amount is a bill', async () => {
    await expect(recharges.quote('99.50')).rejects.toThrow(
      'A recharge is a whole number of rupees.',
    );
    const bill = await recharges.quote('99.50', 'ELECTRICITY');
    expect(bill.amountInr).toBe('99.50');
    const tag = await recharges.quote('150.25', 'FASTAG');
    expect(tag.amountInr).toBe('150.25');
  });

  it('accepts a live biller code and refuses one that is not on the list', async () => {
    const quoted = await recharges.quote('1247.60', 'ELECTRICITY');
    const order = await buy({
      operatorCode: 'BESCOM',
      number: '1234567890',
      amountInr: '1247.60',
      shownUsdt: quoted.usdtAmount,
      idempotencyKey: 'bill-ok',
    });
    expect(order.serviceType).toBe('ELECTRICITY');
    expect(order.operatorName).toBe('BESCOM');
    expect(order.amountInr).toBe('1247.60');

    await expect(
      buy({
        operatorCode: 'NOPE',
        number: '1234567890',
        amountInr: '20',
        shownUsdt: USDT_AMOUNT,
        idempotencyKey: 'bill-bad',
      }),
    ).rejects.toThrow('is not an operator this app supports');
  });

  it('refuses MSEDC until the billing unit and cycle are filled', async () => {
    const before = await bucket('AVAILABLE');
    await expect(
      buy({
        operatorCode: 'MSEDC',
        number: '1234567890',
        amountInr: '200',
        shownUsdt: USDT_AMOUNT,
        idempotencyKey: 'msedc-missing',
      }),
    ).rejects.toThrow('needs Billing unit');
    expect(await bucket('AVAILABLE')).toBe(before);

    const quoted = await recharges.quote('200', 'ELECTRICITY');
    const order = await buy({
      operatorCode: 'MSEDC',
      number: '1234567890',
      amountInr: '200',
      shownUsdt: quoted.usdtAmount,
      value1: '4412',
      value2: '07',
      idempotencyKey: 'msedc-ok',
    });
    expect(order.operatorCode).toBe('MSEDC');

    const [row] = await t.db
      .select()
      .from(schema.rechargeOrder)
      .where(eq(schema.rechargeOrder.id, order.id));
    expect(row.value1).toBe('4412');
    expect(row.value2).toBe('07');
  });

  it('accepts a FASTag issuer and a vehicle number', async () => {
    const quoted = await recharges.quote('200.50', 'FASTAG');
    const order = await buy({
      operatorCode: 'ICF',
      number: 'KA01AB1234',
      amountInr: '200.50',
      shownUsdt: quoted.usdtAmount,
      idempotencyKey: 'fastag-ok',
    });
    expect(order.serviceType).toBe('FASTAG');
    expect(order.number).toBe('KA01AB1234');
  });

  it('accepts a postpaid operator and a bill amount in paise', async () => {
    const quoted = await recharges.quote('470.46', 'POSTPAID');
    const order = await buy({
      operatorCode: 'PAT',
      number: '9876543210',
      amountInr: '470.46',
      shownUsdt: quoted.usdtAmount,
      idempotencyKey: 'postpaid-ok',
    });
    expect(order.serviceType).toBe('POSTPAID');
    expect(order.amountInr).toBe('470.46');
  });
});
