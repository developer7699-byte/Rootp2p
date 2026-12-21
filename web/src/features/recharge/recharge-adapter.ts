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

export async function fetchOperators(): Promise<OperatorTables> {
  return api<OperatorTables>('/recharge/operators')
}

export async function fetchQuote(amountInr: string): Promise<RechargeQuote> {
  const query = new URLSearchParams({ amountInr })
  return api<RechargeQuote>(`/recharge/quote?${query}`)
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

export type ConnectionType = 'PREPAID' | 'POSTPAID'

export type OperatorLookupResult = {
  number: string
  operatorCode: string
  operatorName: string
  circleCode: string | null
  circleName: string | null
  connectionType: ConnectionType
}

export type PostpaidBillResult = {
  number: string
  operatorCode: string
  status: 'DUE' | 'NO_BILL_DUE'
  amountInr: string | null
  dueDate: string | null
  customerName: string | null
  billPeriod: string | null
}

export type RechargePlanItem = {
  id: string
  amountInr: string
  category: string
  validity: string | null
  data: string | null
  dailyData: string | null
  calls: string | null
  sms: string | null
  benefits: string[]
  description: string | null
  popular?: boolean
}

export type RechargePlansResult = {
  operatorCode: string
  circleCode: string | null
  plans: RechargePlanItem[]
}

export async function lookupMobileNumber(number: string): Promise<OperatorLookupResult> {
  const query = new URLSearchParams({ number })
  return api<OperatorLookupResult>(`/recharge/lookup?${query}`)
}

export async function fetchPostpaidBill(
  number: string,
  operatorCode: string,
): Promise<PostpaidBillResult> {
  const query = new URLSearchParams({ number, operatorCode })
  return api<PostpaidBillResult>(`/recharge/bill?${query}`)
}

export async function fetchRechargePlans(params: {
  operatorCode: string
  circleCode?: string | null
  connectionType?: ConnectionType
}): Promise<RechargePlansResult> {
  const query = new URLSearchParams({
    operatorCode: params.operatorCode,
    ...(params.circleCode ? { circleCode: params.circleCode } : {}),
    ...(params.connectionType ? { connectionType: params.connectionType } : {}),
  })
  return api<RechargePlansResult>(`/recharge/plans?${query}`)
}

/** One recharge. Someone else's id answers 404, never 403 — the row carries a
 *  phone number, and a 403 would confirm the id exists. */
export async function fetchRecharge(orderId: string): Promise<RechargeOrder> {
  return api<RechargeOrder>(`/recharge/orders/${orderId}`)
}
