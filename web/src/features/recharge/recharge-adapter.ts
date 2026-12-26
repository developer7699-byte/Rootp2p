import { api } from '@/lib/api'

/**
 * Mobile prepaid and DTH recharge — the browser half of
 * `api/src/recharge/`.
 *
 * **Nothing here does arithmetic.** Every rupee and USDT figure is a string
 * the server computed, printed as it arrived (PRD §5.1: a JavaScript number
 * never holds money). A gift card screen gets its `usdtAmount` from the
 * catalogue; a recharge has no catalogue, so `fetchQuote` is where the figure
 * comes from — and it is the same `referenceRate()` the purchase route checks
 * `shownUsdt` against, which is the point of having it.
 */

export type ServiceType = 'MOBILE' | 'DTH' | 'ELECTRICITY' | 'FASTAG' | 'POSTPAID'

/** Mirrors `RechargeOperator` (api/src/recharge/operators.ts). */
export type RechargeOperator = {
  /** The vendor's code. What travels on the wire. */
  code: string
  name: string
  service: ServiceType
  /**
   * What `number` means for this operator, in the customer's own words.
   *
   * **The input's label must come from here**, never from a word the screen
   * picks: every DTH brand names its identifier differently — viewing card
   * number, smart card number, subscriber ID, customer ID — and no single
   * phrase is right for all five.
   */
  numberLabel: string
  /**
   * Whether A1Plan will run an R-Offer lookup for this brand.
   *
   * Only Airtel, Vi and Idea. The vendor reads subscriber offers from HLR and
   * refuses everything else outright, so the button is hidden rather than
   * offered and then failed.
   */
  supportsROffer?: boolean
}

/** Mirrors `RechargeCircle`. Served for completeness; a screen sends none. */
export type RechargeCircle = {
  code: string
  name: string
}

/** Mirrors `RechargeController.operators()` — `GET /v1/recharge/operators`. */
export type OperatorTables = {
  operators: RechargeOperator[]
  circles: RechargeCircle[]
  /** The vendor's floor, echoed so no screen hardcodes it. */
  minAmountInr: string
}

/** Mirrors `RechargeQuote` (api/src/recharge/recharge.service.ts). */
export type RechargeQuote = {
  amountInr: string
  rateInr: string
  usdtAmount: string
  minAmountInr: string
}

export type RechargeStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED'
  | 'MANUAL_REVIEW'

/**
 * What stops the receipt polling. `MANUAL_REVIEW` is terminal for this
 * purpose: the funds are held pending a human, and no further poll moves it.
 */
export const TERMINAL_STATUSES: RechargeStatus[] = [
  'COMPLETED',
  'FAILED',
  'MANUAL_REVIEW',
]

/**
 * Mirrors `PublicRechargeOrder`. Browser-safe by construction: it carries no
 * `providerCostInr` — that is what the vendor took from our float, and the gap
 * between it and `amountInr` is our margin.
 */
export type RechargeOrder = {
  id: string
  displayId?: string
  serviceType: ServiceType
  operatorCode: string
  operatorName: string
  circleCode: string
  number: string
  amountInr: string
  rateInr: string
  usdtAmount: string
  status: RechargeStatus
  /**
   * The operator's own reference, and only ever on a completed recharge. On a
   * failure the server withholds it, because the vendor overloads that field
   * with reasons that can name our float or our IP — `errorCode` carries the
   * customer-safe version.
   */
  operatorRef: string | null
  errorCode: string | null
  createdAt: string
  updatedAt: string
}

/** What the screen showed when the customer tapped pay. Mirrors `BuyRechargeDto`. */
export type BuyRechargeInput = {
  operatorCode: string
  number: string
  amountInr: string
  /**
   * The server's own figure from `fetchQuote`, passed back untouched. It is
   * re-checked there within a 50bps band, so a rate that ticked between the
   * quote and the tap does not bounce the purchase.
   */
  shownUsdt: string
  value1?: string
  value2?: string
}

/**
 * Mirrors `DetectedMobileOperator` / `DetectedDthOperator`
 * (api/src/recharge/plan.port.ts) — `GET /v1/recharge/detect`.
 *
 * **A suggestion, not a decision.** `operatorCode` is null when the vendor
 * names an operator we do not sell (BSNL is the live case: one brand, two
 * products), and even when it is set the picker stays — number portability
 * means detection is occasionally wrong, and a wrong operator is a recharge
 * delivered to the wrong network with no error from anyone.
 */
export type DetectedOperator = {
  operatorCode: string | null
  operatorName: string
  /**
   * **Mobile only, and never a recharge parameter.** This is the plan host's
   * own circle numbering, which is not the recharge host's — `02` is Punjab
   * on one and West Bengal on the other. It goes to `fetchPlans` and nowhere
   * else; `buyRecharge` deliberately sends no circle at all.
   */
  planCircleCode?: string
  circleName?: string
  /** True when the live plan host refused this machine and the answer is sandbox sample data. */
  sample?: boolean
  /** DTH only. What the vendor knows about the card. */
  subscriberName?: string | null
  /** DTH only. The subscriber's balance with their DTH operator, not with us. */
  balanceInr?: string | null
  /** Masked by the API to `XXXXXXX514`. The full number never arrives. */
  registeredMobile?: string | null
  /** Their standing monthly rental with the DTH operator. */
  monthlyRentInr?: string | null
  /** When their operator next expects payment. Not a *last* recharge date. */
  nextRechargeDate?: string | null
}

/** Mirrors `RechargePlan`. `amountInr` is a string the server converted. */
export type RechargePlan = {
  amountInr: string
  validity: string | null
  description: string | null
}

/**
 * Mirrors `PlanCategory`. The names are the vendor's own headings —
 * "Recommended Packs", "Truly Unlimited" — and they vary by operator, so a
 * screen renders whatever arrives rather than mapping them to its own.
 */
export type PlanCategory = {
  name: string
  plans: RechargePlan[]
}

export async function fetchOperators(): Promise<OperatorTables> {
  return api<OperatorTables>('/recharge/operators')
}

export async function fetchQuote(
  amountInr: string,
  service?: ServiceType,
): Promise<RechargeQuote> {
  const query = new URLSearchParams({ amountInr })
  if (service) query.set('service', service)
  return api<RechargeQuote>(`/recharge/quote?${query}`)
}

/**
 * Who a number belongs to.
 *
 * 404 means the vendor does not recognise it and the customer should pick for
 * themselves; 503 means the lookup is down and the screen carries on exactly
 * as it did before detection existed. Neither is worth an error banner — the
 * manual picker is right there either way, which is why callers are expected
 * to treat a failure as "no suggestion" rather than as a broken page.
 */
export async function detectOperator(
  number: string,
  service: ServiceType,
): Promise<DetectedOperator> {
  const query = new URLSearchParams({ number, service })
  return api<DetectedOperator>(`/recharge/detect?${query}`)
}

/**
 * The plans one mobile operator sells in one circle.
 *
 * Mobile only, and that is the vendor's doing: its DTH plan call answers a
 * language-and-pack-count summary with no price in it, so a DTH screen has
 * nothing to show and keeps the amount box (round
 * `recharge-plan-api-2026-12-24` Q3).
 *
 * `planCircleCode` comes from `detectOperator` and from nowhere else.
 */
export type BillService = 'electricity' | 'fastag' | 'postpaid'

export type BillOperator = {
  code: string
  name: string
  service: BillService
  /** Present when this board will not take a payment without the field. */
  value1Label?: string | null
  value2Label?: string | null
}

export type FetchedBill = {
  operatorCode: string
  consumerNumber: string
  customerName: string | null
  dueAmountInr: string | null
  dueDate: string | null
  billDate: string | null
  balanceInr: string | null
  billNumber: string | null
  billPeriod: string | null
}

export type PlanCircle = {
  code: string
  name: string
}

export type ROffer = {
  priceInr: string
  text: string
}

/** One duration of one DTH pack. `amountInr` is a server-made string. */
export type DthPackPrice = { amountInr: string; duration: string }

export type DthPack = {
  name: string
  channels?: string | null
  hdChannels?: string | null
  pricing: DthPackPrice[]
}

export type DthPlanSummary = {
  operatorName: string
  packs: Array<{ language: string; packCount: string; packs: DthPack[] }>
}

export async function fetchBillers(service: BillService): Promise<BillOperator[]> {
  const query = new URLSearchParams({ service })
  const res = await api<{ billers: BillOperator[] }>(`/recharge/billers?${query}`)
  return res.billers
}

export async function fetchBill(
  service: BillService,
  operatorCode: string,
  consumerNumber: string,
  optional1?: string,
  optional2?: string,
  optional3?: string,
): Promise<FetchedBill> {
  const query = new URLSearchParams({ service, operatorCode, consumerNumber })
  if (optional1?.trim()) query.set('optional1', optional1.trim())
  if (optional2?.trim()) query.set('optional2', optional2.trim())
  if (optional3?.trim()) query.set('optional3', optional3.trim())
  return api<FetchedBill>(`/recharge/bill?${query}`)
}

export async function fetchPlanCircles(): Promise<PlanCircle[]> {
  const res = await api<{ circles: PlanCircle[] }>('/recharge/circles')
  return res.circles
}

export async function fetchRoffers(
  operatorCode: string,
  number: string,
): Promise<ROffer[]> {
  const query = new URLSearchParams({ operatorCode, number })
  const res = await api<{ offers: ROffer[] }>(`/recharge/roffers?${query}`)
  return res.offers
}

export async function fetchDthPlans(operatorCode: string): Promise<DthPlanSummary> {
  const query = new URLSearchParams({ operatorCode })
  return api<DthPlanSummary>(`/recharge/dth-plans?${query}`)
}

export async function fetchPlans(
  operatorCode: string,
  planCircleCode: string,
): Promise<PlanCategory[]> {
  const query = new URLSearchParams({ operatorCode, planCircleCode })
  const res = await api<{ categories: PlanCategory[] }>(
    `/recharge/plans?${query}`,
  )
  return res.categories
}

/**
 * The `Idempotency-Key` is the caller's to own, exactly as `buyGiftCard`
 * takes one: a POST that timed out in flight may already have locked the
 * customer's USDT, so a key minted here would make the retry a second
 * recharge and a second debit.
 *
 * `circleCode` is deliberately absent. The server defaults it to `0`, which
 * the vendor accepts as unknown and resolves itself — better than any guess,
 * since number portability broke prefix-to-circle mapping years ago — and a
 * real circle against a DTH operator is refused rather than silently dropped.
 */
export async function buyRecharge(
  input: BuyRechargeInput,
  idempotencyKey: string,
): Promise<RechargeOrder> {
  return api<RechargeOrder>('/recharge/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({
      operatorCode: input.operatorCode,
      number: input.number,
      amountInr: input.amountInr,
      shownUsdt: input.shownUsdt,
      ...(input.value1?.trim() ? { value1: input.value1.trim() } : {}),
      ...(input.value2?.trim() ? { value2: input.value2.trim() } : {}),
    }),
  })
}

/** The caller's own recharges, newest first. */
export async function fetchMyRecharges(offset = 0, limit = 25): Promise<RechargeOrder[]> {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  return api<RechargeOrder[]>(`/recharge/orders?${query}`)
}





/** One recharge. Someone else's id answers 404, never 403 — the row carries a
 *  phone number, and a 403 would confirm the id exists. */
export async function fetchRecharge(orderId: string): Promise<RechargeOrder> {
  return api<RechargeOrder>(`/recharge/orders/${orderId}`)
}
