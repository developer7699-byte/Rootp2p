import {
  inrFromProvider,
  inrFromProviderString,
} from '../store/provider-money';
import { findOperator } from './operators';
import { maskRegisteredMobile, maskSubscriberName } from './pii';
import {
  PlanLookupNotFound,
  PlanLookupUnavailable,
  type DetectedDthOperator,
  type DetectedMobileOperator,
  type BillOperator,
  type BillService,
  type DthPack,
  type DthPackPrice,
  type DthPlanSummary,
  type FetchedBill,
  type PlanApiUsage,
  type PlanCategory,
  type PlanCircle,
  type PlanProvider,
  type RechargePlan,
  type ROffer,
} from './plan.port';

/**
 * A1Topup's plan host (`docs/vendor/a1topup/OBSERVED-API.md`, "The plan
 * host"). Observed first-hand against the sandbox on 2026-12-24; every
 * literal below was read off the wire rather than transcribed.
 *
 * Three things about this host that the recharge host does not do:
 *
 * **`ERROR` is the success flag and `STATUS` is not.** `planFetch` answers
 * `"STATUS":"0"` on a perfectly good plan list while `operatorCircleFetch`
 * answers `"STATUS":"1"` on its own success. Branching on `STATUS` would read
 * every successful plan fetch as a failure. `dthInfoCheck` and `dthBasicInfo`
 * go further and use a lowercase `"error"` key with no `STATUS` at all, which
 * is why `errorFlag` looks for both spellings.
 *
 * **It validates its parameters**, where the recharge sandbox answered
 * `Success` to `operatorcode=ZZZ` and could prove nothing. A bad operator or
 * a circle code from the wrong table is refused here, which is what makes the
 * sandbox a real test surface.
 *
 * **Money arrives as a JSON number** (`"rs":299`), the opposite of the
 * recharge host's strings — except in `rofferCheck` and `Balance`, which are
 * strings again. Both go through `provider-money.ts`.
 */

/** The published sandbox. Public credentials, sample data, no whitelist. */
export const PLAN_SANDBOX_BASE_URL = 'https://a1planapi.com/sandbox_api';
export const PLAN_LIVE_BASE_URL = 'https://a1planapi.com/planapi';

/**
 * The vendor publishes these, so they are not a secret and are not treated as
 * one. They select the sample-data sandbox, which charges nothing and
 * whitelists nobody — the point being that a deploy with no plan credential
 * configured still shows plans rather than silently losing the feature, and
 * says in the boot log that they are samples.
 */
export const PLAN_SANDBOX_USERNAME = 'sandbox';
export const PLAN_SANDBOX_PWD = 'sandbox123';

/**
 * Short, because every one of these calls sits between a customer typing a
 * number and the screen reacting. The recharge adapter can afford thirty
 * seconds for a payment; a plan list cannot, and has a fallback — the manual
 * picker and the amount box — where a payment does not.
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Two hours (round `recharge-plan-api-2026-12-24` Q4, answered "cache for
 * every 2 hours put this in env in hours").
 *
 * `planFetch` is charged per hit against the vendor wallet *and* against a
 * daily quota, so an uncached plan list bills us once per customer, once per
 * retry and once per back-button. Cached per operator-and-circle it bills us
 * at most once per pair per window — roughly six operators by thirty circles,
 * whatever the traffic.
 *
 * In process memory rather than a table: the worst a restart or a second
 * instance can cost is one extra hit per pair per window, which is cheaper
 * than a migration and a cache-invalidation story. The same reasoning
 * `CoinDcxRateProvider` applies to its 15-second rate cache.
 */
const DEFAULT_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * Bodies that mean "no plans today", all of them ours or the vendor's and
 * none of them the customer's. Matched on a lowercased `Message`, because a
 * plain-text contract is not a stable one.
 */
const UNAVAILABLE_MESSAGES: ReadonlyArray<{ match: string; reason: string }> = [
  { match: 'authentication fail', reason: 'INVALID_CREDENTIALS' },
  // The vendor's own spelling, on both of its hosts. A wire literal, not prose.
  { match: 'paramenter is missing', reason: 'MISSING_PARAMETER' },
  { match: 'parameter is missing', reason: 'MISSING_PARAMETER' },
  { match: 'daily limit reached', reason: 'DAILY_LIMIT' },
  // Two different meters, two different meanings. The subscription quota
  // running out is `daily limit reached`; this is the prepaid **wallet** that
  // bill fetch and KYC debit per call, and it is empty while the quota is
  // untouched. Observed live on 2026-12-25, and it must be matched before the
  // shorter string below or it reads as the wrong fault.
  { match: 'insufficient wallet balance', reason: 'VENDOR_WALLET_EMPTY' },
  { match: 'insufficient balance', reason: 'LOW_BALANCE' },
  { match: 'invalid circle code', reason: 'INVALID_CIRCLE' },
  { match: 'not enabled on the plan api', reason: 'OPERATOR_NOT_ENABLED' },
  { match: 'invalid operator code', reason: 'INVALID_OPERATOR' },
  // Asking the sandbox for a live-only endpoint (`circleList`, bill fetch).
  { match: 'unknown sandbox endpoint', reason: 'NOT_IN_SANDBOX' },
  { match: 'no active subscription', reason: 'NO_SUBSCRIPTION' },
  { match: 'not whitelisted', reason: 'IP_NOT_WHITELISTED' },
];

/** The customer mistyped. The only message on this host that is theirs. */
const NOT_FOUND_MESSAGES: readonly string[] = [
  'invalid dth number',
  'invalid mobile number',
  'record not found',
  // The vendor validates a DTH card against the brand's own format and says
  // so in the customer's terms: `Customer Id Starts with 3 and is 10 digits
  // long`. Theirs to fix, so it is a 404 and not a 503.
  'customer id starts with',
];

export interface A1PlanAdapterOptions {
  baseUrl?: string;
  username?: string;
  pwd?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  now?: () => number;
}

export class A1PlanAdapter implements PlanProvider {
  private readonly baseUrl: string;
  private readonly username: string;
  private readonly pwd: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly now: () => number;

  /** Keyed `operatorCode:planCircleCode`, successes only. */
  private readonly plans = new Map<
    string,
    { value: PlanCategory[]; at: number }
  >();

  /** Free vendor call. Cached so opening the bill screen does not refetch. */
  private billers: { value: BillOperator[]; at: number } | null = null;
  private circleCache: { value: PlanCircle[]; at: number } | null = null;
  private readonly dthPlanCache = new Map<
    string,
    { value: DthPlanSummary; at: number }
  >();

  constructor(opts: A1PlanAdapterOptions = {}) {
    this.baseUrl = (opts.baseUrl?.trim() || PLAN_SANDBOX_BASE_URL).replace(
      /\/+$/,
      '',
    );
    // Unlike `A1TopupAdapter`, this does not fail closed without a credential:
    // the vendor's sandbox credentials are published, so the no-credential
    // path is a working sandbox rather than a broken adapter.
    this.username = opts.username?.trim() || PLAN_SANDBOX_USERNAME;
    this.pwd = opts.pwd?.trim() || PLAN_SANDBOX_PWD;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.cacheTtlMs = opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.now = opts.now ?? Date.now;
  }

  async detectMobile(number: string): Promise<DetectedMobileOperator> {
    const json = await this.get('operatorCircleFetch', { mobileno: number });

    const operatorName = str(json.Operator);
    const planCircleCode = str(json.CircleCode);
    if (!operatorName || !planCircleCode) {
      throw new PlanLookupUnavailable(
        'A1Topup detected no operator or circle for that number.',
        'INCOMPLETE_DETECTION',
      );
    }

    return {
      operatorCode: sellableCode(str(json.OpCode), 'MOBILE'),
      operatorName,
      // A string from wire to screen and never parsed: `02` is Punjab and `2`
      // is not, so a leading zero is data.
      planCircleCode,
      circleName: str(json.Circle) || 'Unknown',
    };
  }

  async detectDth(number: string): Promise<DetectedDthOperator> {
    const json = await this.get('dthOperatorCheck', { dthnumber: number });

    const operatorName = str(json.DthName);
    if (!operatorName) {
      throw new PlanLookupUnavailable(
        'A1Topup detected no DTH operator for that card.',
        'INCOMPLETE_DETECTION',
      );
    }
    const operatorCode = sellableCode(str(json.DthOpCode), 'DTH');

    return {
      operatorCode,
      operatorName,
      ...(await this.dthAccount(number, operatorCode)),
    };
  }

  /**
   * What the vendor knows about a card, or nulls.
   *
   * **One call, not two.** This used to ask `dthInfoWithLastRecharge` and
   * then `dthBasicInfo`, on the belief that the registered mobile only came
   * from the second. Probed live on 2026-12-25, the first already carries
   * `Rmn` — along with `Monthly` and `Next Recharge Date` — so the second was
   * a billed hit per DTH number for a field we already had.
   *
   * **There is no last-recharge date on this host.** The endpoint is named
   * for one and does not return one: run against the same card,
   * `dthInfoWithLastRecharge` and `dthInfoCheck` answer byte-identical
   * payloads. What exists is `Next Recharge Date`, which is a different and
   * more useful fact, and it is what the screen now shows.
   *
   * A failing lookup must not take the brand down with it: the brand is what
   * the recharge needs and the rest is what the panel would merely like.
   */
  private async dthAccount(
    number: string,
    operatorCode: string | null,
  ): Promise<{
    subscriberName: string | null;
    balanceInr: string | null;
    registeredMobile: string | null;
    monthlyRentInr: string | null;
    nextRechargeDate: string | null;
  }> {
    const empty = {
      subscriberName: null,
      balanceInr: null,
      registeredMobile: null,
      monthlyRentInr: null,
      nextRechargeDate: null,
    };
    if (!operatorCode) return empty;

    const read = async (endpoint: string) => {
      const json = await this.get(endpoint, {
        mobileno: number,
        operatorcode: operatorCode,
      });
      return (json.DATA ?? {}) as Record<string, unknown>;
    };

    let data: Record<string, unknown>;
    try {
      // Live-only; the sandbox answers `Unknown sandbox endpoint`, which is
      // the whole reason the second attempt exists rather than a richer body.
      data = await read('dthInfoWithLastRecharge');
    } catch {
      try {
        data = await read('dthInfoCheck');
      } catch {
        // Quota exhausted, the card refused, or the operator's own system
        // down (`error:"3"`). The brand still stands.
        return empty;
      }
    }

    return {
      // Masked here, at the boundary, so no caller downstream ever holds the
      // real values. `pii.ts` says why this is not the controller's job.
      subscriberName: maskSubscriberName(named(data.Name)),
      balanceInr: balanceText(data.Balance),
      registeredMobile: maskRegisteredMobile(named(data.Rmn)),
      // The standing monthly rental. Money, so it crosses the same boundary
      // the balance does rather than being printed as sent.
      monthlyRentInr: balanceText(data.Monthly),
      nextRechargeDate: dated(data['Next Recharge Date']),
      // `data.Address`, `City`, `District`, `State` and `PIN Code` are read
      // deliberately nowhere: see `pii.ts`. A third party's address confirms
      // nothing about a viewing card.
    };
  }

  async mobilePlans(
    operatorCode: string,
    planCircleCode: string,
  ): Promise<PlanCategory[]> {
    const key = `${operatorCode}:${planCircleCode}`;
    const hit = this.plans.get(key);
    if (hit && this.now() - hit.at < this.cacheTtlMs) return hit.value;

    const json = await this.get('planFetch', {
      operatorcode: operatorCode,
      circle: planCircleCode,
    });

    const value = toCategories(json.RDATA);
    this.plans.set(key, { value, at: this.now() });
    return value;
  }

  async billOperators(service: BillService): Promise<BillOperator[]> {
    const all = await this.allBillOperators();
    return all.filter((row) => row.service === service);
  }

  async fetchBill(
    service: BillService,
    operatorCode: string,
    consumerNumber: string,
    optional1?: string,
    optional2?: string,
    optional3?: string,
  ): Promise<FetchedBill> {
    const billers = await this.billOperators(service);
    if (!billers.some((row) => row.code === operatorCode)) {
      throw new PlanLookupUnavailable(
        'That biller is not on the vendor list.',
        'INVALID_OPERATOR',
      );
    }

    const endpoint =
      service === 'electricity'
        ? 'electricityBillFetch'
        : service === 'postpaid'
          ? 'postpaidBillFetch'
          : 'fastagBillFetch';
    const params: Record<string, string> =
      service === 'electricity'
        ? { operatorcode: operatorCode, billnumber: consumerNumber }
        : service === 'postpaid'
          ? { operatorcode: operatorCode, mobileno: consumerNumber }
          : { operatorcode: operatorCode, vehicleno: consumerNumber };
    if (service === 'electricity') {
      if (optional1?.trim()) params.optional1 = optional1.trim();
      if (optional2?.trim()) params.optional2 = optional2.trim();
      if (optional3?.trim()) params.optional3 = optional3.trim();
    }

    const json = await this.get(endpoint, params);
    const details = (json.BILLDEATILS ?? json.BILLDETAILS ?? {}) as Record<
      string,
      unknown
    >;

    return {
      operatorCode,
      consumerNumber,
      customerName: maskSubscriberName(named(details.Name)),
      dueAmountInr: moneyText(details.DueAmount),
      dueDate: dated(details.DueDate),
      billDate: dated(details.BillDate),
      balanceInr: moneyText(details.Balance),
      billNumber: named(details.BillNumber),
      billPeriod: named(details.BillPeriod),
    };
  }

  async circles(): Promise<PlanCircle[]> {
    if (
      this.circleCache &&
      this.now() - this.circleCache.at < this.cacheTtlMs
    ) {
      return this.circleCache.value;
    }
    const json = await this.get('circleList', {});
    const rows = Array.isArray(json.RDATA) ? json.RDATA : [];
    const value: PlanCircle[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const record = row as Record<string, unknown>;
      // Text only. A JSON number would already have dropped the leading zero
      // that makes `02` Punjab rather than a different circle.
      const code =
        typeof record.CircleCode === 'string' ? record.CircleCode.trim() : '';
      const name = str(record.Circle);
      if (!code || !name) continue;
      value.push({ code, name });
    }
    this.circleCache = { value, at: this.now() };
    return value;
  }

  async roffers(operatorCode: string, mobile: string): Promise<ROffer[]> {
    const json = await this.get('rofferCheck', {
      operatorcode: operatorCode,
      mobileno: mobile,
    });
    const rows = Array.isArray(json.RDATA) ? json.RDATA : [];
    const offers: ROffer[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const record = row as Record<string, unknown>;
      const price = record.price;
      const text = str(record.ofrtext);
      if (typeof price !== 'string' || !text) continue;
      try {
        offers.push({
          priceInr: inrFromProviderString(price, 'A1Topup'),
          text,
        });
      } catch {
        // A price that is not money cannot be offered as a recharge amount.
      }
    }
    return offers;
  }

  async dthPlans(operatorCode: string): Promise<DthPlanSummary> {
    const hit = this.dthPlanCache.get(operatorCode);
    if (hit && this.now() - hit.at < this.cacheTtlMs) return hit.value;

    const json = await this.get('dthPlanFetch', { operatorcode: operatorCode });
    const rdata = json.RDATA;
    const packs: DthPlanSummary['packs'] = [];
    if (rdata && typeof rdata === 'object' && !Array.isArray(rdata)) {
      for (const rows of Object.values(rdata as Record<string, unknown>)) {
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const record = row as Record<string, unknown>;
          const language = str(record.Language);
          const packCount =
            str(record.PackCount) ||
            (typeof record.PackCount === 'number' &&
            Number.isFinite(record.PackCount)
              ? String(record.PackCount)
              : '');
          if (!language || !packCount) continue;
          // `Details` is absent on the sandbox and present live. A language
          // group with no priced pack is still carried: the count is what the
          // screen showed before prices existed, and losing it would make a
          // sandbox deploy worse than it is today.
          packs.push({
            language,
            packCount,
            packs: toDthPacks(record.Details),
          });
        }
      }
    }
    const value = {
      operatorName: str(json.Operator) || operatorCode,
      packs,
    };
    this.dthPlanCache.set(operatorCode, { value, at: this.now() });
    return value;
  }

  private async allBillOperators(): Promise<BillOperator[]> {
    if (this.billers && this.now() - this.billers.at < this.cacheTtlMs) {
      return this.billers.value;
    }

    const json = await this.get('operatorList', {});
    const rows = Array.isArray(json.RDATA) ? json.RDATA : [];
    const value: BillOperator[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const record = row as Record<string, unknown>;
      const service = str(record.Service).toLowerCase();
      if (
        service !== 'electricity' &&
        service !== 'fastag' &&
        service !== 'postpaid'
      ) {
        continue;
      }
      const code = str(record.OpCode);
      const name = str(record.Name);
      if (!code || !name) continue;
      value.push({ code, name, service });
    }

    this.billers = { value, at: this.now() };
    return value;
  }

  async usage(): Promise<PlanApiUsage> {
    const json = await this.get('usageStatus', {});
    return {
      planName: str(json.PlanName) || 'Unknown',
      billingCycle: str(json.BillingCycle) || null,
      endDate: str(json.EndDate) || null,
      daysLeft: num(json.DaysLeft),
      dailyHitLimit: num(json.DailyHitLimit),
      hitsUsedToday: num(json.HitsUsedToday),
      hitsLeftToday: num(json.HitsLeftToday),
    };
  }

  /**
   * One request, parsed and classified.
   *
   * Every failure is raised rather than returned, so no caller can forget to
   * look — the same rule `A1TopupAdapter.get` follows, for the same reason.
   */
  private async get(
    endpoint: string,
    params: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    const url = new URL(`${this.baseUrl}/${endpoint}`);
    // Credentials travel in the query string because that is the only form
    // this host accepts. They land in access logs at every hop, exactly as
    // the recharge token does, and rotate under the same release gate.
    url.searchParams.set('username', this.username);
    url.searchParams.set('pwd', this.pwd);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new PlanLookupUnavailable(
        `The A1Topup plan host could not be reached (${errName(err)}).`,
        'UNREACHABLE',
      );
    }

    const body = await res.text();

    // A real status code here, unlike the recharge host: an unknown path
    // under `/planapi/` answers 404 with an HTML page. The vendor's own
    // refusals still arrive as 200s and are read out of the body below.
    if (!res.ok) {
      throw new PlanLookupUnavailable(
        `The A1Topup plan host answered HTTP ${res.status}.`,
        `HTTP_${res.status}`,
      );
    }

    let json: Record<string, unknown>;
    try {
      json = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw new PlanLookupUnavailable(
        'The A1Topup plan host answered something that is not JSON.',
        'UNPARSEABLE',
      );
    }

    if (errorFlag(json) !== '0') {
      const message = str(json.Message) || str(json.MESSAGE) || body.trim();
      // `error:"3"` with `DOWN` is the DTH operator's own system, not ours and
      // not the customer's. Observed live for Tata Play on 2026-12-25.
      if (/^down$/i.test(message.trim())) {
        throw new PlanLookupUnavailable(
          'That operator is not answering right now.',
          'OPERATOR_DOWN',
        );
      }
      const lowered = message.toLowerCase();

      if (NOT_FOUND_MESSAGES.some((m) => lowered.includes(m))) {
        throw new PlanLookupNotFound(
          `A1Topup does not recognise that number: ${message}`,
        );
      }
      for (const { match, reason } of UNAVAILABLE_MESSAGES) {
        if (lowered.includes(match)) {
          throw new PlanLookupUnavailable(
            `A1Topup refused the plan lookup: ${message}`,
            reason,
          );
        }
      }
      throw new PlanLookupUnavailable(
        `A1Topup refused the plan lookup: ${message}`,
        'REFUSED',
      );
    }

    return json;
  }
}

/**
 * `ERROR` on most endpoints, lowercase `error` on the DTH account calls.
 * Returned as a string because the vendor sends `"0"` and nothing guarantees
 * it will not one day send `0`.
 */
function errorFlag(json: Record<string, unknown>): string {
  const flag = json.ERROR ?? json.error;
  if (typeof flag === 'string') return flag.trim();
  if (typeof flag === 'number') return String(flag);
  // No flag at all is not a success. The one shape that reaches here is an
  // unrecognised body that happened to parse as JSON.
  return 'missing';
}

/**
 * A detected code, but only if it is a code we actually sell.
 *
 * BSNL is the live case and it is not hypothetical: the vendor detects the
 * brand, while `operators.ts` splits BSNL into `BT` (top-up) and `BR`
 * (special tariff) because they are different products and the vendor infers
 * neither from the other. Returning null makes the screen show the name and
 * leave the picker alone, which is the honest outcome — a pre-selected guess
 * would be a recharge delivered to the wrong product with no error from
 * anyone.
 */
function sellableCode(code: string, service: 'MOBILE' | 'DTH'): string | null {
  if (!code) return null;
  const operator = findOperator(code);
  return operator && operator.service === service ? operator.code : null;
}

/**
 * `RDATA` into categories.
 *
 * The keys are the vendor's own headings and they vary by operator, so they
 * are carried as data. A row that is not a plan — a missing or unparseable
 * `rs` — is dropped rather than failing the list: one malformed entry must not
 * cost a customer the other twenty, and `inrFromProvider` is what decides
 * whether a figure is money at all.
 */
function toCategories(rdata: unknown): PlanCategory[] {
  if (!rdata || typeof rdata !== 'object' || Array.isArray(rdata)) return [];

  const categories: PlanCategory[] = [];
  for (const [name, rows] of Object.entries(rdata as Record<string, unknown>)) {
    if (!Array.isArray(rows)) continue;

    const plans: RechargePlan[] = [];
    for (const row of rows) {
      const plan = toPlan(row);
      if (plan) plans.push(plan);
    }
    if (plans.length > 0) categories.push({ name, plans });
  }
  return categories;
}

function toPlan(row: unknown): RechargePlan | null {
  if (!row || typeof row !== 'object') return null;
  const { rs, validity, desc } = row as Record<string, unknown>;

  let amountInr: string;
  try {
    // `rs` is a JSON number on this host. The DTH pack summary has no `rs` at
    // all, which is why `dthPlanFetch` is not wired to a screen — see the
    // vendor file.
    amountInr =
      typeof rs === 'string'
        ? inrFromProviderString(rs, 'A1Topup')
        : inrFromProvider(rs);
  } catch {
    return null;
  }

  return {
    amountInr,
    validity: str(validity) || null,
    description: str(desc) || null,
  };
}

/**
 * `Details` into priced packs.
 *
 * A pack whose every price fails the money check is dropped rather than shown
 * priceless: a DTH pack with no rupee figure is exactly what Q3 rejected, and
 * one malformed row must not cost the customer the other fourteen.
 */
function toDthPacks(details: unknown): DthPack[] {
  if (!Array.isArray(details)) return [];

  const packs: DthPack[] = [];
  for (const row of details) {
    if (!row || typeof row !== 'object') continue;
    const record = row as Record<string, unknown>;
    const name = str(record.PlanName);
    if (!name) continue;

    const pricing = toDthPricing(record.PricingList);
    if (pricing.length === 0) continue;

    packs.push({
      name,
      channels: named(record.Channels),
      hdChannels: named(record.HdChannels),
      pricing,
    });
  }
  return packs;
}

function toDthPricing(list: unknown): DthPackPrice[] {
  if (!Array.isArray(list)) return [];

  const pricing: DthPackPrice[] = [];
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const record = row as Record<string, unknown>;
    const duration = str(record.Month);
    // Observed live as `"\u20b9449"` — the rupee sign is glued to the figure,
    // so it is stripped before the money boundary sees it rather than after.
    const amount = str(record.Amount).replace(/[^0-9.]/g, '');
    if (!duration || !amount) continue;
    try {
      pricing.push({
        amountInr: inrFromProviderString(amount, 'A1Topup'),
        duration,
      });
    } catch {
      // Not money, so not a price we can put a customer in front of.
    }
  }
  return pricing;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Vendor blanks and the literal `NA` are absence, not a name or a date. */
function named(value: unknown): string | null {
  const text = str(value);
  if (!text || /^na$/i.test(text)) return null;
  return text;
}

function dated(value: unknown): string | null {
  return named(value);
}

function balanceText(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    return inrFromProviderString(value, 'A1Topup');
  } catch {
    return null;
  }
}

/** The vendor's due amount, kept as the digits it sent. */
function moneyText(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^\d+(?:\.\d{1,2})?$/.test(trimmed) ? trimmed : null;
}

/** A count, not money — `DaysLeft` and the hit figures are plain integers. */
function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** A name, never a message — a message may carry anything the thrower chose. */
function errName(err: unknown): string {
  const name = (err as { name?: unknown })?.name;
  return typeof name === 'string' && name !== '' ? name : 'unknown error';
}
