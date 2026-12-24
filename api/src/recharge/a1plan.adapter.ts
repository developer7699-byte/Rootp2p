import {
  inrFromProvider,
  inrFromProviderString,
} from '../store/provider-money';
import { findOperator } from './operators';
import {
  PlanLookupNotFound,
  PlanLookupUnavailable,
  type DetectedDthOperator,
  type DetectedMobileOperator,
  type BillOperator,
  type BillService,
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
   * The subscriber's name and standing balance, or nulls.
   *
   * A second call, and a failing one must not take the brand down with it:
   * the brand is what the recharge needs and the balance is what the panel
   * would merely like. Needs a code we recognise, because the vendor requires
   * `operatorcode` here and the detection may have named a brand we do not
   * sell.
   */
  private async dthAccount(
    number: string,
    operatorCode: string | null,
  ): Promise<{
    subscriberName: string | null;
    balanceInr: string | null;
    registeredMobile: string | null;
    address: string | null;
    lastRechargeDate: string | null;
  }> {
    const empty = {
      subscriberName: null,
      balanceInr: null,
      registeredMobile: null,
      address: null,
      lastRechargeDate: null,
    };
    if (!operatorCode) return empty;

    let subscriberName: string | null = null;
    let balanceInr: string | null = null;
    let lastRechargeDate: string | null = null;
    let registeredMobile: string | null = null;
    let address: string | null = null;

    try {
      // Live-only. The sandbox answers `Unknown sandbox endpoint`, and a
      // failed extra call must not hide the brand we already know.
      const json = await this.get('dthInfoWithLastRecharge', {
        mobileno: number,
        operatorcode: operatorCode,
      });
      const data = (json.DATA ?? {}) as Record<string, unknown>;
      subscriberName = named(data.Name);
      balanceInr = balanceText(data.Balance);
      lastRechargeDate =
        dated(data.LastRechargeDate) ||
        dated(data['Last Recharge']) ||
        dated(data.LastRecharge) ||
        null;
    } catch {
      try {
        const json = await this.get('dthInfoCheck', {
          mobileno: number,
          operatorcode: operatorCode,
        });
        const data = (json.DATA ?? {}) as Record<string, unknown>;
        subscriberName = named(data.Name);
        balanceInr = balanceText(data.Balance);
      } catch {
        // Quota exhausted or the card was refused. The brand still stands.
      }
    }

    try {
      const json = await this.get('dthBasicInfo', {
        mobileno: number,
        operatorcode: operatorCode,
      });
      const data = (json.DATA ?? {}) as Record<string, unknown>;
      subscriberName = subscriberName ?? named(data.Name);
      registeredMobile = named(data.Rmn);
      address = named(data.Address);
    } catch {
      // Same rule: basic info is extra, not the detection.
    }

    return {
      subscriberName,
      balanceInr,
      registeredMobile,
      address,
      lastRechargeDate,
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
      customerName: named(details.Name),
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
          packs.push({ language, packCount });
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
