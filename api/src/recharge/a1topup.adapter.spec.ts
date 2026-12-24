import {
  A1TopupAdapter,
  LIVE_BASE_URL,
  SANDBOX_BASE_URL,
  toRechargeState,
} from './a1topup.adapter';
import { RechargeFault, RechargeRejection } from './recharge.port';

/**
 * The wire mapping, against stubbed responses.
 *
 * Every body below is copied from `docs/vendor/a1topup/OBSERVED-API.md`, and
 * as of 2026-12-17 those bodies are **observed** rather than transcribed: a
 * working token arrived and `probe.sh --recharge` was run against the real
 * sandbox. Reconciling the fixtures found one divergence, which
 * `a1topup.sandbox.spec.ts` now pins against the live host — the sandbox
 * returns **no commission block at all**, so the `debited` in the fixtures
 * below is the published contract that live is expected to honour, not
 * something this host has ever sent.
 */

const TOKEN = 'a1t_test_token';

function stubFetch(body: string, init: { ok?: boolean; status?: number } = {}) {
  const fn = jest.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    text: () => Promise.resolve(body),
  });
  global.fetch = fn;
  return fn;
}

function adapter() {
  return new A1TopupAdapter({ token: TOKEN });
}

const PLACE = {
  operatorCode: 'A',
  circleCode: '0',
  number: '9800000000',
  amountInr: '10',
  externalOrderId: '11111111-1111-1111-1111-111111111111',
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe('A1TopupAdapter wiring', () => {
  it('refuses to be built without a token, while the app is still wiring', () => {
    // Fails closed at construction the way SecretBox does. An adapter built
    // with no credential starts fine and then answers `Authentication fail!`
    // to every recharge, and no screen can explain why.
    expect(() => new A1TopupAdapter({ token: '  ' })).toThrow(/needs a token/);
  });

  it('defaults to the sandbox, never to live', async () => {
    const fn = stubFetch(JSON.stringify({ txid: '1', status: 'Pending' }));
    await adapter().place(PLACE);
    const url = String((fn.mock.calls[0] as [URL])[0]);
    expect(url).toContain(SANDBOX_BASE_URL);
    expect(url).not.toContain(LIVE_BASE_URL);
  });

  it('always asks for the commission block, because the journal needs it', async () => {
    const fn = stubFetch(JSON.stringify({ txid: '1', status: 'Pending' }));
    await adapter().place(PLACE);
    const url = new URL(String((fn.mock.calls[0] as [URL])[0]));
    expect(url.searchParams.get('commission')).toBe('1');
    expect(url.searchParams.get('format')).toBe('json');
    expect(url.searchParams.get('token')).toBe(TOKEN);
    expect(url.searchParams.get('orderid')).toBe(PLACE.externalOrderId);
  });

  it('sends biller extras only when the order has them', async () => {
    const fn = stubFetch(JSON.stringify({ txid: '1', status: 'Pending' }));
    await adapter().place({ ...PLACE, value1: '4412', value2: '07' });
    const url = new URL(String((fn.mock.calls[0] as [URL])[0]));
    expect(url.searchParams.get('value1')).toBe('4412');
    expect(url.searchParams.get('value2')).toBe('07');

    const plain = stubFetch(JSON.stringify({ txid: '1', status: 'Pending' }));
    await adapter().place(PLACE);
    const plainUrl = new URL(String((plain.mock.calls[0] as [URL])[0]));
    expect(plainUrl.searchParams.has('value1')).toBe(false);
    expect(plainUrl.searchParams.has('value2')).toBe(false);
  });
});

describe('errors that arrive as HTTP 200', () => {
  /**
   * The whole reason this adapter never reads `res.ok` for the vendor's own
   * errors. An adapter that branched on status code would see success here.
   */
  it('reads a rejected token out of a 200 body', async () => {
    stubFetch('Authentication fail! Invalid token');
    await expect(adapter().place(PLACE)).rejects.toMatchObject({
      name: 'RechargeRejection',
      reason: 'INVALID_TOKEN',
    });
  });

  it("matches the vendor's own spelling of 'Paramenter is missing'", async () => {
    // Their typo, kept verbatim: this is a wire literal, not prose.
    stubFetch('Paramenter is missing');
    await expect(adapter().place(PLACE)).rejects.toBeInstanceOf(
      RechargeRejection,
    );
  });
});

describe("failures that are ours, not the customer's", () => {
  /**
   * The vendor reports four of its own problems as an ordinary `Failure`
   * with the reason in `opid` — the field that otherwise carries the
   * operator's reference. Believing those would refund every in-flight
   * recharge the moment our float ran dry.
   */
  it.each([
    ['Low Balance', 'LOW_BALANCE'],
    ['Invalid IP 203.0.113.9', 'INVALID_IP'],
    ['Operator Down', 'OPERATOR_DOWN'],
    ['Service Unavailable', 'SERVICE_UNAVAILABLE'],
    ['Transaction not found', 'NOT_FOUND'],
  ])(
    'treats opid %p as a fault, not a failed recharge',
    async (opid, reason) => {
      stubFetch(JSON.stringify({ txid: '5804', status: 'Failure', opid }));
      await expect(adapter().place(PLACE)).rejects.toMatchObject({
        name: 'RechargeFault',
        reason,
      });
    },
  );

  /**
   * Observed 2026-12-17: `/status` for an `orderid` the vendor has never seen
   * answers `Failure` with `Transaction not found` and `txid` `"0"`.
   *
   * It reads like a refusal and must not be treated as one. A submission
   * still in flight, or landed but not yet recorded, read back as "not found"
   * and refunded is the one path that pays a customer and credits their phone
   * — the anti-goal the three-phase claim exists to prevent. Whether enough
   * time has passed to call it genuinely absent is the settlement service's
   * question, because `submitted_at` is its column.
   */
  it('raises a fault, not a rejection, for an order A1Topup has never seen', async () => {
    stubFetch(
      JSON.stringify({
        txid: '0',
        status: 'Failure',
        opid: 'Transaction not found',
        number: '',
        amount: '',
        orderid: 'never-placed',
      }),
    );
    await expect(adapter().read('never-placed')).rejects.toBeInstanceOf(
      RechargeFault,
    );
  });

  it('still refuses a repeated orderid permanently', async () => {
    // Our orderid is the row id, which exists exactly once. A duplicate means
    // a resubmit `submitted_at` should already have prevented — a bug to find,
    // not a condition to wait out. No grace for this one.
    stubFetch(
      JSON.stringify({
        txid: '0',
        status: 'Failure',
        opid: 'Duplicate orderid',
        orderid: PLACE.externalOrderId,
      }),
    );
    const res = await adapter().place(PLACE);
    expect(res.state).toBe('FAILURE');
  });

  it('still reports a genuine operator rejection as a failure', async () => {
    // A real opid means the operator looked at it and said no. That refunds.
    const res = await (async () => {
      stubFetch(
        JSON.stringify({ txid: '5804', status: 'Failure', opid: 'RJ0317161' }),
      );
      return adapter().place(PLACE);
    })();
    expect(res.state).toBe('FAILURE');
    expect(res.operatorRef).toBe('RJ0317161');
  });

  it('never calls a timeout a failure — the phone may have been credited', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
      );
    await expect(adapter().place(PLACE)).rejects.toMatchObject({
      name: 'RechargeFault',
      reason: 'UNREACHABLE',
    });
  });
});

describe('reading an outcome back', () => {
  it('parses a Success with its commission block', async () => {
    stubFetch(
      JSON.stringify({
        txid: '5804',
        status: 'Success',
        opid: 'RJ0317161622000269New',
        number: '9800000000',
        amount: '10',
        orderid: '485668',
        commission: '0.10',
        debited: '9.90',
        balance: '1532.60',
      }),
    );
    const res = await adapter().read(PLACE.externalOrderId);
    expect(res).toEqual({
      providerTxId: '5804',
      state: 'SUCCESS',
      operatorRef: 'RJ0317161622000269New',
      // `debited` is the cost — amount less their commission — and is the
      // only figure the COMPLETED journal can split LOCKED on.
      costInr: '9.90',
    });
  });

  it('accepts a Pending with no cost yet, because that is a real answer', async () => {
    stubFetch(JSON.stringify({ txid: '5804', status: 'Pending' }));
    const res = await adapter().read(PLACE.externalOrderId);
    expect(res.state).toBe('PENDING');
    expect(res.costInr).toBeNull();
  });

  it('refuses a cost that does not round-trip through NUMERIC(20,2)', async () => {
    stubFetch(
      JSON.stringify({ txid: '1', status: 'Success', debited: '9.9001' }),
    );
    await expect(adapter().read(PLACE.externalOrderId)).rejects.toBeInstanceOf(
      RangeError,
    );
  });

  it('refuses a negative cost rather than inverting the revenue leg', async () => {
    stubFetch(
      JSON.stringify({ txid: '1', status: 'Success', debited: '-5.00' }),
    );
    await expect(adapter().read(PLACE.externalOrderId)).rejects.toBeInstanceOf(
      RangeError,
    );
  });

  it('will not settle an order it cannot identify', async () => {
    stubFetch(JSON.stringify({ status: 'Success', debited: '9.90' }));
    await expect(adapter().read(PLACE.externalOrderId)).rejects.toMatchObject({
      reason: 'NO_TXID',
    });
  });

  it('treats a non-JSON body as a fault, never as an outcome', async () => {
    stubFetch('<html>maintenance</html>');
    await expect(adapter().read(PLACE.externalOrderId)).rejects.toMatchObject({
      reason: 'UNPARSEABLE',
    });
  });
});

describe('toRechargeState', () => {
  it.each([
    ['Success', 'SUCCESS'],
    ['Failure', 'FAILURE'],
    ['Pending', 'PENDING'],
    ['success', 'SUCCESS'],
    ['  Pending ', 'PENDING'],
  ])('maps %p to %p', (wire, expected) => {
    expect(toRechargeState(wire)).toBe(expected);
  });

  /**
   * The important one. A vendor that gains a fourth status tomorrow must not
   * have it arrive disguised as a failure — that would refund a customer
   * whose recharge is still running.
   */
  it('refuses a status it does not know rather than guessing', () => {
    expect(() => toRechargeState('Reversed')).toThrow(RechargeFault);
    expect(() => toRechargeState(undefined)).toThrow(RechargeFault);
  });
});

describe('balance', () => {
  it('parses the bare number the vendor answers with', async () => {
    stubFetch('1542.50\n');
    expect(await adapter().balanceInr()).toBe('1542.50');
  });
});
