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

export type ServiceType = 'MOBILE' | 'DTH'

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
  /** DTH only. What the vendor knows about the card. */
  subscriberName?: string | null
  /** DTH only. The subscriber's balance with their DTH operator, not with us. */
  balanceInr?: string | null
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

export async function fetchQuote(amountInr: string): Promise<RechargeQuote> {
  const query = new URLSearchParams({ amountInr })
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
    }),
  })
}

/** The caller's own recharges, newest first. */
export async function fetchMyRecharges(): Promise<RechargeOrder[]> {
  return api<RechargeOrder[]>('/recharge/orders')
}





/** One recharge. Someone else's id answers 404, never 403 — the row carries a
 *  phone number, and a 403 would confirm the id exists. */
export async function fetchRecharge(orderId: string): Promise<RechargeOrder> {
  return api<RechargeOrder>(`/recharge/orders/${orderId}`)
}
