/**
 * The seam between a recharge screen and the vendor's *catalogue* host
 * (`docs/vendor/a1topup/OBSERVED-API.md`, "The plan host").
 *
 * A third port rather than a method on `RechargeProvider`, because it is a
 * different host, a different credential and a different failure meaning.
 * Nothing here moves money or can: every call is a read, and every one of
 * them is allowed to fail without the recharge path noticing. A screen that
 * cannot reach this host falls back to what it did before plans existed — a
 * manual operator picker and a typed amount — which is why no method here is
 * on the purchase path and none of them is awaited before a debit.
 *
 * **The circle code on this host is not the circle code on the recharge
 * host.** They are two unrelated numberings of the same thirty-odd circles:
 * `02` is Punjab here and West Bengal there, and this host answers codes like
 * `101` that the recharge host's table has no room for. The type below calls
 * it `planCircleCode` for that reason and it must never reach
 * `PlaceRechargeRequest.circleCode` — the recharge call keeps `0` and lets
 * A1Topup resolve the circle itself, exactly as it did before detection
 * existed. `planFetch` is the only consumer of this value.
 */
export const PLAN_PROVIDER = Symbol('PLAN_PROVIDER');

/**
 * Who a mobile number belongs to.
 *
 * `operatorCode` is null when the vendor names an operator we do not sell —
 * BSNL is the live case, because the vendor detects the brand while our table
 * splits it into `BT` (top-up) and `BR` (special tariff) and nothing in a
 * detection says which product was meant. The screen shows `operatorName` and
 * leaves the picker alone rather than pre-selecting a guess.
 */
export interface DetectedMobileOperator {
  /** Our/the vendor's recharge code, when it is one we sell. */
  operatorCode: string | null;
  /** What the vendor called the operator, always present. */
  operatorName: string;
  /** For `mobilePlans` and nothing else. Never a recharge parameter. */
  planCircleCode: string;
  circleName: string;
  /**
   * True when this answer came from the vendor sandbox because the live
   * plan host refused this machine's IP. Sample data, not the number's
   * real operator.
   */
  sample?: boolean;
}

/**
 * Who a DTH card belongs to, and what is on it.
 *
 * `subscriberName` and `balanceInr` come from a second call and are null when
 * the vendor served the brand but not the account — the brand is the part the
 * screen needs to recharge, so a missing balance degrades the panel rather
 * than the purchase.
 */
export interface DetectedDthOperator {
  operatorCode: string | null;
  operatorName: string;
  subscriberName: string | null;
  /** The subscriber's balance *with their DTH operator*, not with us. */
  balanceInr: string | null;
  /** From `dthBasicInfo`, when the vendor returns it. */
  registeredMobile?: string | null;
  address?: string | null;
  /** From `dthInfoWithLastRecharge`, when that live-only call answers. */
  lastRechargeDate?: string | null;
  /** See `DetectedMobileOperator.sample`. */
  sample?: boolean;
}

/**
 * One prepaid plan, as a screen needs it.
 *
 * `amountInr` is a string by the time it leaves here even though the vendor
 * sends `rs` as a JSON number — `inrFromProvider` is what makes that
 * crossing, so a plan price gets the same refusal a Rooter price does.
 */
export interface RechargePlan {
  amountInr: string;
  validity: string | null;
  description: string | null;
}

/**
 * The vendor groups plans under headings of its own invention — `Recommended
 * Packs`, `Top DATA Packs`, `Truly Unlimited` — and they vary by operator.
 * Carried through as data rather than mapped onto an enum of ours: a heading
 * we have never seen must reach the screen, not be dropped by a `switch`.
 */
export interface PlanCategory {
  name: string;
  plans: RechargePlan[];
}

/** What the vendor's plan subscription has left. For the admin panel. */
export interface PlanApiUsage {
  planName: string;
  billingCycle: string | null;
  endDate: string | null;
  daysLeft: number | null;
  dailyHitLimit: number | null;
  hitsUsedToday: number | null;
  hitsLeftToday: number | null;
}

export type BillService = 'electricity' | 'fastag' | 'postpaid';

export interface BillOperator {
  code: string;
  name: string;
  service: BillService;
}

export interface FetchedBill {
  operatorCode: string;
  consumerNumber: string;
  customerName: string | null;
  dueAmountInr: string | null;
  dueDate: string | null;
  billDate: string | null;
  /** FASTag and some boards also return a standing balance. */
  balanceInr: string | null;
  billNumber: string | null;
  billPeriod: string | null;
}

/** Plan-host circle. `code` stays a string so `02` is not turned into `2`. */
export interface PlanCircle {
  code: string;
  name: string;
}

export interface ROffer {
  /** Vendor sends this as a string. Kept as sent after the money check. */
  priceInr: string;
  text: string;
}

export interface DthPackSummary {
  language: string;
  packCount: string;
}

export interface DthPlanSummary {
  operatorName: string;
  packs: DthPackSummary[];
}

export interface PlanProvider {
  /** `operatorCircleFetch`. */
  detectMobile(number: string): Promise<DetectedMobileOperator>;
  /** `dthOperatorCheck`, plus `dthInfoCheck` for the name and balance. */
  detectDth(number: string): Promise<DetectedDthOperator>;
  /** `planFetch`. Cached — see `A1PlanAdapter`. */
  mobilePlans(
    operatorCode: string,
    planCircleCode: string,
  ): Promise<PlanCategory[]>;
  /** `usageStatus`. Free on the vendor's side, quota included. */
  usage(): Promise<PlanApiUsage>;
  /** `operatorList`. Free, and the authority for bill and postpaid codes. */
  billOperators(service: BillService): Promise<BillOperator[]>;
  /** `circleList`. Free. Not in the sandbox. */
  circles(): Promise<PlanCircle[]>;
  /** `rofferCheck`. Counts against the daily quota; not wallet-charged. */
  roffers(operatorCode: string, mobile: string): Promise<ROffer[]>;
  /** `dthPlanFetch`. Language and pack counts, no rupee prices. */
  dthPlans(operatorCode: string): Promise<DthPlanSummary>;
  /** Live-only bill fetch. A successful lookup is billed by the vendor. */
  fetchBill(
    service: BillService,
    operatorCode: string,
    consumerNumber: string,
    optional1?: string,
    optional2?: string,
    optional3?: string,
  ): Promise<FetchedBill>;
}

/**
 * The vendor could not answer, and it is not the customer's fault.
 *
 * Covers our configuration (`Authentication fail`, a missing parameter), the
 * account (`Insufficient balance`, `Daily limit reached`) and the transport.
 * Every one of them is a 503 to the screen, because every one of them means
 * *we* cannot show plans right now while the recharge itself would work fine.
 *
 * Deliberately **not** `RechargeFault`: that type means money may have moved
 * and the order must not be refunded. Nothing on this host can move money, so
 * sharing the type would put a plan lookup inside the settlement machinery's
 * most dangerous branch.
 */
export class PlanLookupUnavailable extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = 'PlanLookupUnavailable';
  }
}

/**
 * The vendor answered, and the answer is "no such subscriber".
 *
 * `Invalid DTH number` is the observed case. The customer mistyped, so this
 * is theirs to fix and the screen says so — distinct from the above, which
 * says nothing to the customer and quietly hides the panel.
 */
export class PlanLookupNotFound extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanLookupNotFound';
  }
}
