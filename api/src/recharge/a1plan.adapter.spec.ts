import {
  A1PlanAdapter,
  PLAN_LIVE_BASE_URL,
  PLAN_SANDBOX_BASE_URL,
} from './a1plan.adapter';
import { PlanLookupNotFound, PlanLookupUnavailable } from './plan.port';

/**
 * The wire mapping, against stubbed responses.
 *
 * Every body below was **observed** against the real sandbox on 2026-12-24
 * and is recorded in `docs/vendor/a1topup/OBSERVED-API.md`. None of it is
 * transcribed from the vendor's guide — the 2026-12-15 recharge slice shipped
 * on transcription alone and the first real probe found a divergence that
 * would have locked every customer's funds forever.
 *
 * `a1plan.sandbox.spec.ts` keeps these fixtures honest against the live host.
 */

function stubFetch(
  body: string | string[],
  init: { ok?: boolean; status?: number } = {},
) {
  const bodies = Array.isArray(body) ? [...body] : [body];
  const fn = jest.fn().mockImplementation(() =>
    Promise.resolve({
      ok: init.ok ?? true,
      status: init.status ?? 200,
      // One body for every call, or a queue consumed in order for the calls
      // that chain — DTH detection is two requests, not one.
      text: () =>
        Promise.resolve(bodies.length > 1 ? bodies.shift()! : bodies[0]),
    }),
  );
  global.fetch = fn;
  return fn;
}

const DETECT_MOBILE = JSON.stringify({
  ERROR: '0',
  STATUS: '1',
  Mobile: '9876543210',
  Operator: 'AIRTEL',
  OpCode: 'A',
  Circle: 'Punjab',
  CircleCode: '02',
  Message: 'Successfully',
});

const PLAN_LIST = JSON.stringify({
  ERROR: '0',
  // Observed: zero on a perfectly good plan list. Branching on this field
  // would read every successful fetch as a failure.
  STATUS: '0',
  Operator: 'Airtel',
  Circle: 'AP',
  RDATA: {
    'Recommended Packs': [
      { rs: 19, validity: '1 day', desc: 'DATA : 1 GB | VALIDITY : 1 day' },
      { rs: 299, validity: '28 days', desc: 'DATA : 1.5 GB/day' },
    ],
    'Top DATA Packs': [],
    'Truly Unlimited': [{ rs: 349, validity: '28 days', desc: 'Unlimited 5G' }],
  },
  MESSAGE: 'Operator Plan Successfully',
});

const DTH_OPERATOR = JSON.stringify({
  ERROR: '0',
  STATUS: '1',
  DthNumber: '301XXXXX22',
  DthName: 'AIRTEL DTH',
  DthOpCode: 'ATV',
  Message: 'Successfully',
});

const DTH_INFO = JSON.stringify({
  error: '0',
  DATA: {
    VC: '3012763522',
    Name: 'MR Milind .',
    Balance: '278.25',
    'PIN Code': '422009',
  },
  Message: 'Offer Successfully Checked',
});

const USAGE = JSON.stringify({
  ERROR: '0',
  STATUS: '1',
  PlanName: 'GOLD',
  BillingCycle: 'monthly',
  StartDate: '2026-12-01',
  EndDate: '2026-12-31',
  DaysLeft: 7,
  DailyHitLimit: 10000,
  HitsUsedToday: 342,
  HitsLeftToday: 9658,
  Message: 'Successfully',
});

const refused = (message: string) =>
  JSON.stringify({ ERROR: '1', STATUS: '0', Message: message });

function urlOf(fn: jest.Mock, call = 0): URL {
  return fn.mock.calls[call][0] as URL;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('A1PlanAdapter wiring', () => {
  it('defaults to the sandbox with the vendor’s published credentials', async () => {
    const fn = stubFetch(DETECT_MOBILE);
    await new A1PlanAdapter().detectMobile('9876543210');

    const url = urlOf(fn);
    expect(url.origin + url.pathname).toBe(
      `${PLAN_SANDBOX_BASE_URL}/operatorCircleFetch`,
    );
    expect(url.pathname).not.toContain('/planapi');
    // Published credentials, not ours. The no-credential path is a working
    // sandbox rather than a broken adapter — unlike the recharge host, where
    // the token is a real secret and the adapter fails closed without it.
    expect(url.searchParams.get('username')).toBe('sandbox');
    expect(url.searchParams.get('pwd')).toBe('sandbox123');
  });

  it('sends the configured credentials against the live host', async () => {
    const fn = stubFetch(DETECT_MOBILE);
    await new A1PlanAdapter({
      baseUrl: PLAN_LIVE_BASE_URL,
      username: 'fundfusion',
      pwd: 'secret',
    }).detectMobile('9876543210');

    const url = urlOf(fn);
    expect(url.origin + url.pathname).toBe(
      `${PLAN_LIVE_BASE_URL}/operatorCircleFetch`,
    );
    expect(url.searchParams.get('username')).toBe('fundfusion');
    expect(url.searchParams.get('pwd')).toBe('secret');
  });
});

describe('detectMobile', () => {
  it('maps the detection and keeps the circle code a string', async () => {
    stubFetch(DETECT_MOBILE);
    const detected = await new A1PlanAdapter().detectMobile('9876543210');

    expect(detected).toEqual({
      operatorCode: 'A',
      operatorName: 'AIRTEL',
      // A leading zero is data on this host: `02` is Punjab and `2` is not.
      planCircleCode: '02',
      circleName: 'Punjab',
    });
  });

  it('answers a three-digit circle code, which our own table has no room for', async () => {
    // Observed. `CIRCLES` in operators.ts runs 0–27, so this value exists only
    // to be handed back to planFetch and must never reach a recharge.
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        STATUS: '1',
        Operator: 'AIRTEL',
        OpCode: 'A',
        Circle: 'Chhattisgarh',
        CircleCode: '101',
      }),
    );
    const detected = await new A1PlanAdapter().detectMobile('8125943396');
    expect(detected.planCircleCode).toBe('101');
  });

  it('names an operator we do not sell without pre-selecting a code for it', async () => {
    // BSNL is the live case: the vendor detects one brand where our table has
    // two products (`BT` top-up, `BR` special tariff) and nothing in a
    // detection says which was meant.
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        STATUS: '1',
        Operator: 'BSNL',
        OpCode: 'B',
        Circle: 'Kerala',
        CircleCode: '95',
      }),
    );
    const detected = await new A1PlanAdapter().detectMobile('9400000000');

    expect(detected.operatorName).toBe('BSNL');
    expect(detected.operatorCode).toBeNull();
  });

  it('refuses a DTH code arriving from a mobile detection', async () => {
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        STATUS: '1',
        Operator: 'AIRTEL DTH',
        OpCode: 'ATV',
        Circle: 'Punjab',
        CircleCode: '02',
      }),
    );
    const detected = await new A1PlanAdapter().detectMobile('9876543210');
    expect(detected.operatorCode).toBeNull();
  });

  it('reads the customer’s mistake apart from everything else', async () => {
    stubFetch(refused('Invalid mobile number'));
    await expect(new A1PlanAdapter().detectMobile('1')).rejects.toBeInstanceOf(
      PlanLookupNotFound,
    );
  });
});

describe('detectDth', () => {
  it('detects the brand and the subscriber’s standing balance', async () => {
    // Live shape, 2026-12-25: one call carries the name, the balance, the
    // registered mobile, the rental and the next due date together.
    const fn = stubFetch([
      DTH_OPERATOR,
      JSON.stringify({
        error: '0',
        DATA: {
          VC: '3012763522',
          Name: 'MR Milind .',
          Rmn: '98XXXXXX10',
          Balance: '278.25',
          Monthly: '168',
          'Next Recharge Date': '2026-10-26',
          Address: 'Sample address',
          'PIN Code': '845420',
        },
      }),
    ]);
    const detected = await new A1PlanAdapter().detectDth('3012763522');

    // Every identifying field is masked here, at the boundary, so nothing
    // downstream can leak what the vendor sent. See `pii.ts`.
    expect(detected).toEqual({
      operatorCode: 'ATV',
      operatorName: 'AIRTEL DTH',
      subscriberName: 'Milind',
      // Their balance with their DTH operator, not with us.
      balanceInr: '278.25',
      registeredMobile: 'XXXXXXXX10',
      monthlyRentInr: '168.00',
      nextRechargeDate: '2026-10-26',
    });
    // The street address is not masked, it is never read: a third party's
    // address confirms nothing about a viewing card.
    expect(JSON.stringify(detected)).not.toContain('Sample address');
    // Two calls, not four. `dthInfoWithLastRecharge` already carries `Rmn`,
    // so the separate `dthBasicInfo` hit it used to cost was buying nothing.
    expect(fn).toHaveBeenCalledTimes(2);
    expect(urlOf(fn, 0).pathname).toContain('dthOperatorCheck');
    expect(urlOf(fn, 1).pathname).toContain('dthInfoWithLastRecharge');
  });

  it('keeps the brand when the account lookup fails', async () => {
    // The brand is what the recharge needs; the balance is what the panel
    // would merely like. A quota error on the second call must not cost the
    // customer the first.
    stubFetch([
      DTH_OPERATOR,
      refused('Daily limit reached'),
      refused('Daily limit reached'),
      refused('Daily limit reached'),
    ]);
    const detected = await new A1PlanAdapter().detectDth('3012763522');

    expect(detected.operatorCode).toBe('ATV');
    expect(detected.subscriberName).toBeNull();
    expect(detected.balanceInr).toBeNull();
  });

  it('does not call the account lookup for a brand we cannot sell', async () => {
    const fn = stubFetch(
      JSON.stringify({
        ERROR: '0',
        STATUS: '1',
        DthName: 'NEW TV',
        DthOpCode: 'NTV',
      }),
    );
    const detected = await new A1PlanAdapter().detectDth('3012763522');

    expect(detected.operatorCode).toBeNull();
    expect(detected.operatorName).toBe('NEW TV');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('tells the customer a card the vendor does not recognise', async () => {
    stubFetch(refused('Invalid DTH number'));
    await expect(new A1PlanAdapter().detectDth('1')).rejects.toBeInstanceOf(
      PlanLookupNotFound,
    );
  });
});

describe('mobilePlans', () => {
  it('groups the vendor’s own headings and turns rs into money', async () => {
    const fn = stubFetch(PLAN_LIST);
    const categories = await new A1PlanAdapter().mobilePlans('A', '49');

    const url = urlOf(fn);
    expect(url.searchParams.get('operatorcode')).toBe('A');
    expect(url.searchParams.get('circle')).toBe('49');

    // An empty heading is dropped; the two with plans survive in order.
    expect(categories.map((c) => c.name)).toEqual([
      'Recommended Packs',
      'Truly Unlimited',
    ]);
    expect(categories[0].plans[0]).toEqual({
      // `rs` arrives as the JSON number 19 and leaves as a string, because a
      // JavaScript number never holds money (PRD §5.1).
      amountInr: '19.00',
      validity: '1 day',
      description: 'DATA : 1 GB | VALIDITY : 1 day',
    });
  });

  it('drops a row whose price is not money, keeping the rest', async () => {
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        RDATA: {
          Packs: [
            { rs: 'free', validity: '1 day' },
            { rs: 299, validity: '28 days' },
          ],
        },
      }),
    );
    const categories = await new A1PlanAdapter().mobilePlans('A', '49');
    expect(categories[0].plans).toEqual([
      { amountInr: '299.00', validity: '28 days', description: null },
    ]);
  });

  it('answers an empty list for rows that carry no price at all', async () => {
    // The shape `dthPlanFetch` answers for all five DTH operators: a
    // language-and-count summary with no rupee figure anywhere. The port does
    // not expose that call for exactly this reason, and a priceless row is
    // dropped here rather than reaching a screen as a free plan.
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        Operator: 'AIRTEL DTH',
        RDATA: { Combo: [{ Language: 'Hindi', PackCount: '12' }] },
      }),
    );
    expect(await new A1PlanAdapter().mobilePlans('ATV', '0')).toEqual([]);
  });

  it('serves the second request from cache and refetches past the window', async () => {
    const fn = stubFetch(PLAN_LIST);
    let clock = 1_000;
    const adapter = new A1PlanAdapter({
      cacheTtlMs: 2 * 60 * 60 * 1000,
      now: () => clock,
    });

    await adapter.mobilePlans('A', '49');
    await adapter.mobilePlans('A', '49');
    // Charged per hit against the vendor wallet and a daily quota, so the
    // second customer in the window must cost nothing.
    expect(fn).toHaveBeenCalledTimes(1);

    // A different circle is a different answer and a different hit.
    await adapter.mobilePlans('A', '02');
    expect(fn).toHaveBeenCalledTimes(2);

    clock += 2 * 60 * 60 * 1000;
    await adapter.mobilePlans('A', '49');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('caches nothing when the vendor refuses', async () => {
    const fn = stubFetch(refused('Daily limit reached'));
    const adapter = new A1PlanAdapter();

    await expect(adapter.mobilePlans('A', '49')).rejects.toThrow();
    await expect(adapter.mobilePlans('A', '49')).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('usage', () => {
  it('reads the plan and the quota left today', async () => {
    stubFetch(USAGE);
    expect(await new A1PlanAdapter().usage()).toEqual({
      planName: 'GOLD',
      billingCycle: 'monthly',
      endDate: '2026-12-31',
      daysLeft: 7,
      dailyHitLimit: 10000,
      hitsUsedToday: 342,
      hitsLeftToday: 9658,
    });
  });
});

describe('failures', () => {
  it.each([
    ['Authentication fail', 'INVALID_CREDENTIALS'],
    ['Paramenter is missing: username', 'MISSING_PARAMETER'],
    [
      'Daily limit reached (2000/2000 hits on Starter). Resets at midnight.',
      'DAILY_LIMIT',
    ],
    ['Insufficient balance', 'LOW_BALANCE'],
    [
      'Invalid circle code. Use /sandbox_api/... with a code from the Circle Code List.',
      'INVALID_CIRCLE',
    ],
    [
      'This operator is not enabled on the Plan API yet. Contact admin.',
      'OPERATOR_NOT_ENABLED',
    ],
    [
      'Unknown sandbox endpoint. Available: operatorCircleFetch, planFetch',
      'NOT_IN_SANDBOX',
    ],
    ['No active subscription. Please subscribe to a plan.', 'NO_SUBSCRIPTION'],
    [
      'This IP address is not whitelisted for your account.',
      'IP_NOT_WHITELISTED',
    ],
  ])('reads %s as %s', async (message, reason) => {
    stubFetch(refused(message));
    await expect(
      new A1PlanAdapter().mobilePlans('A', '49'),
    ).rejects.toMatchObject({
      name: 'PlanLookupUnavailable',
      reason,
    });
  });

  it('treats an unrecognised refusal as unavailable rather than guessing', async () => {
    stubFetch(refused('Something nobody has seen before'));
    await expect(new A1PlanAdapter().usage()).rejects.toMatchObject({
      reason: 'REFUSED',
    });
  });

  it('refuses a body with no error flag at all', async () => {
    // The one shape that reaches here is an unrecognised body that happened
    // to parse. Absence of a flag is not a success.
    stubFetch(JSON.stringify({ Operator: 'AIRTEL' }));
    await expect(
      new A1PlanAdapter().detectMobile('9876543210'),
    ).rejects.toBeInstanceOf(PlanLookupUnavailable);
  });

  it('refuses the 404 HTML an unknown path answers with', async () => {
    stubFetch('<!doctype html><title>404</title>', { ok: false, status: 404 });
    await expect(new A1PlanAdapter().usage()).rejects.toMatchObject({
      reason: 'HTTP_404',
    });
  });

  it('refuses a 200 that is not JSON', async () => {
    stubFetch('Paramenter is missing');
    await expect(new A1PlanAdapter().usage()).rejects.toMatchObject({
      reason: 'UNPARSEABLE',
    });
  });

  it('keeps electricity, FASTag and postpaid rows from the operator list', async () => {
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        STATUS: '1',
        RDATA: [
          { Service: 'mobile', OpCode: 'A', Name: 'Airtel' },
          {
            Service: 'electricity',
            OpCode: 'BESCOM',
            Name: 'BESCOM (Karnataka)',
          },
          { Service: 'fastag', OpCode: 'ICF', Name: 'ICICI Bank FASTag' },
          { Service: 'postpaid', OpCode: 'PAT', Name: 'Airtel Postpaid' },
          { Service: 'gas', OpCode: 'MGL', Name: 'Mahanagar Gas' },
        ],
      }),
    );
    const adapter = new A1PlanAdapter();

    await expect(adapter.billOperators('electricity')).resolves.toEqual([
      { code: 'BESCOM', name: 'BESCOM (Karnataka)', service: 'electricity' },
    ]);
    await expect(adapter.billOperators('fastag')).resolves.toEqual([
      { code: 'ICF', name: 'ICICI Bank FASTag', service: 'fastag' },
    ]);
    await expect(adapter.billOperators('postpaid')).resolves.toEqual([
      { code: 'PAT', name: 'Airtel Postpaid', service: 'postpaid' },
    ]);
  });

  it('keeps circle codes as strings, including a leading zero', async () => {
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        RDATA: [
          { Circle: 'PUNJAB', CircleCode: '02' },
          { Circle: 'DELHI', CircleCode: '10' },
        ],
      }),
    );
    await expect(new A1PlanAdapter().circles()).resolves.toEqual([
      { code: '02', name: 'PUNJAB' },
      { code: '10', name: 'DELHI' },
    ]);
  });

  it('reads R-offer prices as strings', async () => {
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        RDATA: [{ price: '29', ofrtext: '2GB data' }],
      }),
    );
    await expect(
      new A1PlanAdapter().roffers('A', '9876543210'),
    ).resolves.toEqual([{ priceInr: '29.00', text: '2GB data' }]);
  });

  it('prints the vendor bill figures and drops NA blanks', async () => {
    stubFetch([
      JSON.stringify({
        ERROR: '0',
        RDATA: [
          { Service: 'fastag', OpCode: 'ICF', Name: 'ICICI Bank FASTag' },
        ],
      }),
      JSON.stringify({
        ERROR: '0',
        BILLDEATILS: {
          Name: 'NA',
          DueAmount: '100.00',
          DueDate: '2026-08-08',
          BillDate: 'NA',
          Balance: '115',
        },
      }),
    ]);

    await expect(
      new A1PlanAdapter().fetchBill('fastag', 'ICF', 'KA01AB1234'),
    ).resolves.toEqual({
      operatorCode: 'ICF',
      consumerNumber: 'KA01AB1234',
      customerName: null,
      dueAmountInr: '100.00',
      dueDate: '2026-08-08',
      billDate: null,
      balanceInr: '115',
      billNumber: null,
      billPeriod: null,
    });
  });

  it('refuses a biller code the vendor list does not contain', async () => {
    stubFetch(
      JSON.stringify({
        ERROR: '0',
        RDATA: [{ Service: 'electricity', OpCode: 'BESCOM', Name: 'BESCOM' }],
      }),
    );

    await expect(
      new A1PlanAdapter().fetchBill('electricity', 'NOPE', '123456'),
    ).rejects.toMatchObject({ reason: 'INVALID_OPERATOR' });
  });

  it('reads an unreachable host as unavailable, never as an answer', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
      );
    await expect(
      new A1PlanAdapter().detectMobile('9876543210'),
    ).rejects.toMatchObject({
      reason: 'UNREACHABLE',
    });
  });
});
