import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RechargeController } from './recharge.controller';
import {
  PlanLookupNotFound,
  PlanLookupUnavailable,
  type DetectedDthOperator,
  type DetectedMobileOperator,
  type DthPlanSummary,
  type FetchedBill,
  type PlanApiUsage,
  type PlanCategory,
  type PlanProvider,
} from './plan.port';
import type { RechargeProvider } from './recharge.port';
import type { RechargeService } from './recharge.service';

/**
 * The three routes that reach the plan host, at the controller.
 *
 * Instantiated directly rather than through `Test.createTestingModule`, the
 * way `wallet-v1.controller.spec.ts` does: none of these routes touches the
 * database, and what is under test is the validation that happens *before* a
 * paid vendor call and the HTTP shape that comes back after one. The guards
 * are proven in `admin-guard.spec.ts` and the wire mapping in
 * `a1plan.adapter.spec.ts`.
 */

const DETECTED_MOBILE: DetectedMobileOperator = {
  operatorCode: 'A',
  operatorName: 'AIRTEL',
  planCircleCode: '02',
  circleName: 'Punjab',
};

const DETECTED_DTH: DetectedDthOperator = {
  operatorCode: 'ATV',
  operatorName: 'AIRTEL DTH',
  subscriberName: 'MR Milind .',
  balanceInr: '278.25',
};

const USAGE: PlanApiUsage = {
  planName: 'GOLD',
  billingCycle: 'monthly',
  endDate: '2026-12-31',
  daysLeft: 7,
  dailyHitLimit: 10000,
  hitsUsedToday: 342,
  hitsLeftToday: 9658,
};

const CATEGORIES: PlanCategory[] = [
  {
    name: 'Recommended Packs',
    plans: [{ amountInr: '299.00', validity: '28 days', description: null }],
  },
];

class StubPlans implements PlanProvider {
  calls: string[] = [];
  failWith: Error | null = null;

  detectMobile(number: string): Promise<DetectedMobileOperator> {
    this.calls.push(`detectMobile:${number}`);
    return this.answer(DETECTED_MOBILE);
  }
  detectDth(number: string): Promise<DetectedDthOperator> {
    this.calls.push(`detectDth:${number}`);
    return this.answer(DETECTED_DTH);
  }
  mobilePlans(
    operatorCode: string,
    planCircleCode: string,
  ): Promise<PlanCategory[]> {
    this.calls.push(`mobilePlans:${operatorCode}:${planCircleCode}`);
    return this.answer(CATEGORIES);
  }
  usage(): Promise<PlanApiUsage> {
    this.calls.push('usage');
    return this.answer(USAGE);
  }
  billOperators(): Promise<never[]> {
    return Promise.resolve([]);
  }
  circles(): Promise<Array<{ code: string; name: string }>> {
    this.calls.push('circles');
    return this.answer([{ code: '02', name: 'PUNJAB' }]);
  }
  roffers(
    operatorCode: string,
    mobile: string,
  ): Promise<Array<{ priceInr: string; text: string }>> {
    this.calls.push(`roffers:${operatorCode}:${mobile}`);
    return this.answer([{ priceInr: '29.00', text: '2GB data' }]);
  }
  dthPlans(operatorCode: string): Promise<DthPlanSummary> {
    this.calls.push(`dthPlans:${operatorCode}`);
    return this.answer({
      operatorName: 'AIRTEL DTH',
      packs: [
        {
          language: 'Hindi',
          packCount: '1',
          packs: [
            {
              name: 'Hindi Family Kids Sports HD',
              channels: '100 Channels',
              hdChannels: '1 HD Channels',
              pricing: [{ amountInr: '449.00', duration: '1 Months' }],
            },
          ],
        },
      ],
    });
  }
  fetchBill(): Promise<FetchedBill> {
    this.calls.push('fetchBill');
    return this.answer({
      operatorCode: 'MSEDC',
      consumerNumber: '000012345678',
      customerName: 'Raj C.',
      dueAmountInr: '1240.00',
      dueDate: '2027-01-10',
      billDate: '2026-12-20',
      balanceInr: null,
      billNumber: 'MS-99812',
      billPeriod: 'Dec 2026',
    });
  }

  private answer<T>(value: T): Promise<T> {
    if (this.failWith) return Promise.reject(this.failWith);
    return Promise.resolve(value);
  }
}

class StubRecharge implements Pick<RechargeProvider, 'balanceInr'> {
  failWith: Error | null = null;
  balanceInr(): Promise<string> {
    return this.failWith
      ? Promise.reject(this.failWith)
      : Promise.resolve('10000.00');
  }
}

let plans: StubPlans;
let provider: StubRecharge;
let controller: RechargeController;

function data<T>(res: unknown): T {
  return (res as { data: T }).data;
}

beforeEach(() => {
  plans = new StubPlans();
  provider = new StubRecharge();
  controller = new RechargeController(
    {} as RechargeService,
    provider as unknown as RechargeProvider,
    plans,
  );
});

describe('GET /v1/recharge/detect', () => {
  it('detects a mobile number', async () => {
    const res = await controller.detect('9876543210', 'MOBILE');

    expect(data(res)).toEqual(DETECTED_MOBILE);
    expect(plans.calls).toEqual(['detectMobile:9876543210']);
  });

  it('defaults to mobile when no service is named', async () => {
    await controller.detect('9876543210');
    expect(plans.calls).toEqual(['detectMobile:9876543210']);
  });

  it('routes a DTH card to the DTH lookup', async () => {
    const res = await controller.detect('3012763522', 'dth');

    // Round Q2: the brand, the subscriber and what is on the card.
    expect(data(res)).toEqual(DETECTED_DTH);
    expect(plans.calls).toEqual(['detectDth:3012763522']);
  });

  it.each([
    ['', 'MOBILE'],
    ['12345', 'MOBILE'],
    // Ten digits but starting below 6 — not an Indian mobile number.
    ['1234567890', 'MOBILE'],
    ['98765432101', 'MOBILE'],
    ['123', 'DTH'],
  ])('refuses %s without spending a vendor hit', async (number, service) => {
    await expect(controller.detect(number, service)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // The cost guard. Every detection is billed, so a number `operators.ts`
    // can already reject must never reach the vendor to be rejected again.
    expect(plans.calls).toEqual([]);
  });

  it('answers 503 when the lookup cannot happen, so the screen falls back', async () => {
    plans.failWith = new PlanLookupUnavailable('quota', 'DAILY_LIMIT');
    await expect(controller.detect('9876543210')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('answers 404 for a number the vendor does not recognise', async () => {
    // The one failure on this host that is the customer's to fix.
    plans.failWith = new PlanLookupNotFound('Invalid DTH number');
    await expect(controller.detect('3012763522', 'DTH')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('never leaks a vendor message, which can carry our credentials back', async () => {
    plans.failWith = new PlanLookupUnavailable(
      'Authentication fail for username=fundfusion&pwd=hunter2',
      'INVALID_CREDENTIALS',
    );
    await expect(controller.detect('9876543210')).rejects.toThrow(
      /Operator lookup is unavailable/,
    );
    await expect(controller.detect('9876543210')).rejects.not.toThrow(
      /hunter2/,
    );
  });
});

describe('GET /v1/recharge/plans', () => {
  it('serves the vendor’s own categories', async () => {
    const res = await controller.plans('A', '49');

    expect(data<{ categories: PlanCategory[] }>(res).categories).toEqual(
      CATEGORIES,
    );
    expect(plans.calls).toEqual(['mobilePlans:A:49']);
  });

  it('accepts a three-digit circle code our own table has no room for', async () => {
    /**
     * The regression this route exists to survive. `CIRCLES` in operators.ts
     * is the *recharge* host's table and runs 0–27; the plan host answers
     * `101`. Validating this parameter against our table — the obvious
     * mistake — would reject a perfectly good detection.
     */
    await controller.plans('A', '101');
    expect(plans.calls).toEqual(['mobilePlans:A:101']);
  });

  it.each([
    ['ATV', '49', 'a DTH operator, which the vendor serves no plans for'],
    ['ZZZ', '49', 'an operator we do not sell'],
    ['', '49', 'no operator at all'],
    ['A', '', 'no circle'],
    ['A', '1234', 'a circle code longer than any this host answers'],
    ['A', 'AP', 'a circle name where a code belongs'],
  ])('refuses %s / %s — %s', async (operatorCode, circle) => {
    await expect(controller.plans(operatorCode, circle)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(plans.calls).toEqual([]);
  });

  it('answers 503 rather than an empty list when the vendor refuses', async () => {
    // An empty list reads as "this operator sells nothing", which is a lie a
    // screen would render as a plan list with nothing in it.
    plans.failWith = new PlanLookupUnavailable('no float', 'LOW_BALANCE');
    await expect(controller.plans('A', '49')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('GET /v1/admin/recharge/balance', () => {
  it('shows the float and the plan quota together', async () => {
    const res = await controller.balance();

    expect(data(res)).toEqual({ balanceInr: '10000.00', plan: USAGE });
    expect(plans.calls).toEqual(['usage']);
  });

  it('keeps the float when the plan host is down, and names the reason', async () => {
    // Two hosts, two credentials, two independent failures. A dead plan host
    // must not hide a float that is about to run out — that is the failure
    // this panel exists to catch.
    plans.failWith = new PlanLookupUnavailable('expired', 'NO_SUBSCRIPTION');
    const res = await controller.balance();

    expect(data(res)).toEqual({
      balanceInr: '10000.00',
      plan: null,
      problems: { plan: 'NO_SUBSCRIPTION' },
    });
  });

  it('keeps the plan quota when the recharge host is down', async () => {
    provider.failWith = Object.assign(new Error('unreachable'), {
      reason: 'UNREACHABLE',
    });
    const res = await controller.balance();

    expect(data(res)).toEqual({
      balanceInr: null,
      plan: USAGE,
      problems: { float: 'UNREACHABLE' },
    });
  });

  it('reports both as unavailable rather than failing the panel', async () => {
    provider.failWith = new Error('no reason on this one');
    plans.failWith = new PlanLookupUnavailable('quota', 'DAILY_LIMIT');
    const res = await controller.balance();

    expect(data(res)).toEqual({
      balanceInr: null,
      plan: null,
      problems: { float: 'UNAVAILABLE', plan: 'DAILY_LIMIT' },
    });
  });
});

describe('GET /v1/recharge/circles', () => {
  it('keeps a leading-zero circle code as the vendor sent it', async () => {
    const res = await controller.circles();

    expect(data<{ circles: Array<{ code: string }> }>(res).circles).toEqual([
      { code: '02', name: 'PUNJAB' },
    ]);
    expect(plans.calls).toEqual(['circles']);
  });
});

describe('GET /v1/recharge/roffers', () => {
  it('asks only for a mobile operator and a valid number', async () => {
    const res = await controller.roffers('A', '9876543210');

    expect(data<{ offers: Array<{ priceInr: string }> }>(res).offers).toEqual([
      { priceInr: '29.00', text: '2GB data' },
    ]);
    expect(plans.calls).toEqual(['roffers:A:9876543210']);
  });

  it('refuses a DTH operator before spending a vendor hit', async () => {
    await expect(
      controller.roffers('ATV', '9876543210'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(plans.calls).toEqual([]);
  });
});

describe('GET /v1/recharge/dth-plans', () => {
  it('serves the priced packs the live host returns', async () => {
    const res = await controller.dthPlans('ATV');

    // Round `recharge-plan-api-2026-12-24` Q3 said DTH has no prices. That
    // was the sandbox talking; live carries a `PricingList`.
    expect(data(res)).toEqual({
      operatorName: 'AIRTEL DTH',
      packs: [
        {
          language: 'Hindi',
          packCount: '1',
          packs: [
            {
              name: 'Hindi Family Kids Sports HD',
              channels: '100 Channels',
              hdChannels: '1 HD Channels',
              pricing: [{ amountInr: '449.00', duration: '1 Months' }],
            },
          ],
        },
      ],
    });
    expect(plans.calls).toEqual(['dthPlans:ATV']);
  });

  it('refuses a mobile operator before spending a vendor hit', async () => {
    await expect(controller.dthPlans('A')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(plans.calls).toEqual([]);
  });
});

describe('what the screen is told when a lookup fails', () => {
  it('names an empty vendor wallet as its own reason, not a generic outage', async () => {
    // The live message is `Insufficient wallet balance.` — the prepaid wallet
    // bill fetch debits, which is a different meter from the daily quota.
    // The screen needs the difference: this one clears on a top-up, with no
    // deploy, and everything else needs someone on call.
    plans.failWith = new PlanLookupUnavailable(
      'A1Topup refused the plan lookup: Insufficient wallet balance.',
      'VENDOR_WALLET_EMPTY',
    );

    await expect(
      controller.bill('electricity', 'MSEDC', '000012345678'),
    ).rejects.toMatchObject({
      response: { code: 'VENDOR_WALLET_EMPTY' },
    });
  });

  it('still refuses to pass the vendor’s own words through', async () => {
    plans.failWith = new PlanLookupUnavailable(
      'Authentication fail for username=fundfusion&pwd=hunter2',
      'INVALID_CREDENTIALS',
    );

    await expect(
      controller.bill('electricity', 'MSEDC', '000012345678'),
    ).rejects.not.toThrow(/hunter2/);
  });
});

describe('GET /v1/recharge/roffers', () => {
  it('refuses Jio before spending a vendor hit on a guaranteed refusal', async () => {
    // Live: `rofferCheck` with `operatorcode=RC` answers
    // "Only Check Airtel ,Idea And Voda".
    await expect(controller.roffers('RC', '9876543210')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(plans.calls).toEqual([]);
  });

  it('allows the three brands the vendor actually serves', async () => {
    for (const code of ['A', 'I', 'V']) {
      await expect(controller.roffers(code, '9876543210')).resolves.toBeDefined();
    }
    expect(plans.calls).toHaveLength(3);
  });
});
