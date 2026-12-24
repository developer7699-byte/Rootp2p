import {
  A1PlanAdapter,
  PLAN_LIVE_BASE_URL,
  PLAN_SANDBOX_BASE_URL,
} from './a1plan.adapter';
import { PlanLookupUnavailable } from './plan.port';
import { CIRCLES } from './operators';

/**
 * The adapter against the **real A1Topup plan sandbox**.
 *
 * Everything in `a1plan.adapter.spec.ts` runs against stubbed bodies. This
 * file runs against the host, and exists because the recharge half of this
 * integration shipped on transcription alone and the first real probe found a
 * divergence that would have locked every customer's funds forever
 * (`docs/vendor/a1topup/OBSERVED-API.md`).
 *
 * **Needs no credential of ours.** The sandbox's `sandbox`/`sandbox123` are
 * the vendor's own published credentials, it serves sample data, it bills
 * nothing and it whitelists nobody. What it needs is a network, so it is
 * **skipped unless `A1PLAN_SANDBOX=1`** — an offline CI stays green and a
 * developer who wants real coverage asks for it.
 *
 * Run it with:
 *
 *   cd api && A1PLAN_SANDBOX=1 npx jest src/recharge/a1plan.sandbox.spec.ts
 */

const enabled = process.env.A1PLAN_SANDBOX?.trim() === '1';
const describeLive = enabled ? describe : describe.skip;

/** Sample data, but keyed off the number — these answer differently. */
const AIRTEL_PUNJAB = '9876543210';
const DTH_CARD = '3012763522';

describeLive('A1PlanAdapter against the real plan sandbox', () => {
  // Never the live host. Live is charged per hit against a real wallet and a
  // real daily quota, and a stray A1PLAN_BASE_URL in a developer's
  // environment must not be able to point this suite at it.
  const baseUrl = PLAN_SANDBOX_BASE_URL;

  beforeAll(() => {
    expect(baseUrl).not.toBe(PLAN_LIVE_BASE_URL);
  });

  const adapter = () => new A1PlanAdapter({ baseUrl });

  it('detects a mobile operator and circle', async () => {
    const detected = await adapter().detectMobile(AIRTEL_PUNJAB);

    expect(detected.operatorName).toBeTruthy();
    expect(detected.planCircleCode).toMatch(/^[0-9]{1,3}$/);
    // The code we sell is one of ours, or null — never an invention.
    if (detected.operatorCode !== null) {
      expect(detected.operatorCode).toMatch(/^(A|RC|V|I|BT|BR)$/);
    }
  }, 20_000);

  it('the circle code it answers is NOT a recharge-host circle code', async () => {
    /**
     * The finding this whole file exists to keep true.
     *
     * `CIRCLES` in operators.ts is the *recharge* host's table (0–27, where
     * `2` is West Bengal). This host answers a different numbering — `02` is
     * Punjab, and `101` is a real answer — so a detected code passed to
     * `/recharge/api?circlecode=` is one vendor's table fed to the other
     * vendor's endpoint, with a mis-delivered recharge at the end of it.
     *
     * Both halves are asserted: that this host answers codes ours has no room
     * for, and that this host refuses the codes ours does use.
     */
    const detected = await adapter().detectMobile('8125943396');
    const ours = new Set(CIRCLES.map((c) => c.code));

    expect(ours.has(detected.planCircleCode)).toBe(false);

    // `13` is Andhra Pradesh on the recharge host. Here it is not a circle.
    await expect(adapter().mobilePlans('A', '13')).rejects.toMatchObject({
      reason: 'INVALID_CIRCLE',
    });
  }, 30_000);

  it('serves prepaid plans with real prices, grouped under its own headings', async () => {
    const detected = await adapter().detectMobile(AIRTEL_PUNJAB);
    const categories = await adapter().mobilePlans(
      detected.operatorCode ?? 'A',
      detected.planCircleCode,
    );

    expect(categories.length).toBeGreaterThan(0);
    for (const category of categories) {
      expect(category.name).toBeTruthy();
      for (const plan of category.plans) {
        // Money leaves this adapter as a string with the INR scale, whatever
        // the vendor's wire type.
        expect(plan.amountInr).toMatch(/^[0-9]+\.[0-9]{2}$/);
      }
    }
  }, 30_000);

  it('detects a DTH brand and the subscriber’s standing balance', async () => {
    const detected = await adapter().detectDth(DTH_CARD);

    expect(detected.operatorName).toBeTruthy();
    expect(detected.operatorCode).toMatch(/^(ATV|TTV|VTV|STV|DTV)$/);
    // Round `recharge-plan-api-2026-12-24` Q2 put this on the screen, so it
    // is worth knowing the day it stops arriving.
    expect(detected.balanceInr).toMatch(/^[0-9]+\.[0-9]{2}$/);
    expect(detected.subscriberName).toBeTruthy();
  }, 30_000);

  it('refuses a DTH operator on the prepaid plan endpoint', async () => {
    // Observed: `planFetch` serves mobile only, so there is no path by which
    // a DTH operator reaches a prepaid plan list even if a screen asked.
    await expect(adapter().mobilePlans('ATV', '49')).rejects.toMatchObject({
      reason: 'OPERATOR_NOT_ENABLED',
    });
  }, 20_000);

  it('still has no prices anywhere in the DTH pack summary', async () => {
    /**
     * Round Q3 turns on this: DTH keeps the free amount box because
     * `dthPlanFetch` answers a language-and-count summary with no rupee
     * figure in it. The call is reached directly because the port
     * deliberately does not expose it — there is nothing a screen could do
     * with the answer. If the vendor ever starts sending prices, this fails
     * and Q3 is worth asking again.
     */
    const json = await callDirect(adapter(), 'dthPlanFetch', {
      operatorcode: 'ATV',
    });
    const rows = Object.values(
      (json.RDATA ?? {}) as Record<string, unknown>,
    ).flatMap((v) => (Array.isArray(v) ? v : []));

    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).not.toHaveProperty('rs');
    }
  }, 20_000);

  it('reports the plan and the quota left today', async () => {
    const usage = await adapter().usage();

    expect(usage.planName).toBeTruthy();
    expect(usage.dailyHitLimit).toBeGreaterThan(0);
    expect(usage.hitsLeftToday).not.toBeNull();
  }, 20_000);

  it('refuses a bad credential rather than answering', async () => {
    const wrong = new A1PlanAdapter({ baseUrl, username: 'sandbox', pwd: 'nope' });
    await expect(wrong.detectMobile(AIRTEL_PUNJAB)).rejects.toMatchObject({
      name: 'PlanLookupUnavailable',
      reason: 'INVALID_CREDENTIALS',
    });
  }, 20_000);

  it.each([
    ['limit', 'DAILY_LIMIT'],
    ['nobalance', 'LOW_BALANCE'],
  ])(
    'reaches the %s failure state, which no other means can produce',
    async (pwd, reason) => {
      // The sandbox keys these off the password. Without them the quota and
      // float failures would only ever be seen in production.
      const degraded = new A1PlanAdapter({ baseUrl, username: 'sandbox', pwd });
      await expect(degraded.mobilePlans('A', '49')).rejects.toMatchObject({
        reason,
      });
    },
    20_000,
  );

  it('answers nothing for a live-only endpoint, and says so', async () => {
    // `circleList` and `operatorList` are free on live and absent here. They
    // are the first thing to pull once the client's credential lands.
    await expect(
      callDirect(adapter(), 'circleList', {}),
    ).rejects.toBeInstanceOf(PlanLookupUnavailable);
  }, 20_000);
});

/**
 * An endpoint the port does not expose, for the two assertions above that are
 * about the *vendor* rather than about our mapping. Nothing in `src/` reaches
 * past the port this way.
 */
function callDirect(
  adapter: A1PlanAdapter,
  endpoint: string,
  params: Record<string, string>,
): Promise<Record<string, unknown>> {
  return (
    adapter as unknown as {
      get(e: string, p: Record<string, string>): Promise<Record<string, unknown>>;
    }
  )['get'](endpoint, params);
}
