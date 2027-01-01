import { api } from '@/lib/api'

export type Side = 'BUY' | 'SELL'

/** Where the rupees go, frozen onto the order. Mirrors the engine's
 *  `PayeeInstruction` (api/src/p2p/order-feed.service.ts). */
export type PayeeInstruction = {
  payeeUserId: string
  type: 'BANK' | 'UPI'
  holderName: string
  accountNumber: string | null
  ifsc: string | null
  upiVpa: string | null
  /** The shop's own QR payload on a scan-and-pay order, null everywhere else. */
  qrPayload?: string | null
}

/** A price, snapshotted by the engine (`p2pQuote` row). Money is strings;
 *  dates arrive as ISO strings. */
export type QuoteSnapshot = {
  id: string
  side: Side
  usdtAmount: string
  inrAmount: string
  customerRate: string
  referenceRate: string
  markupBps: number
  platformFeeUsdt: string
  expiresAt: string
}

/** One order as a party to it sees it. Mirrors the engine's `OrderDetail`. */
export type OrderDetail = {
  orderId: string
  /** The short readable code the server owns; what every panel shows. */
  displayId: string
  status: string
  side: Side
  usdtAmount: string
  inrAmount: string
  customerRate: string
  platformFeeUsdt: string
  role: 'CUSTOMER' | 'MERCHANT'
  merchantUserId: string | null
  utr: string | null
  payeeInstruction: PayeeInstruction | null
  broadcastAt: string | null
  updatedAt: string
}

/** `side` plus exactly one of `usdtAmount` / `inrAmount`. */
export async function createQuote(input: {
  side: Side
  usdtAmount?: string
  inrAmount?: string
}): Promise<QuoteSnapshot> {
  return api<QuoteSnapshot>('/p2p/quotes', { method: 'POST', body: JSON.stringify(input) })
}

/**
 * The created order row as `POST /p2p/orders` returns it (the engine's
 * `p2pOrder` row, keyed by `id`) — NOT the `OrderDetail` shape that the
 * GET read surface returns (which keys by `orderId`). Navigate with `id`.
 */
export type ConfirmedOrder = { id: string; status: string }

/** Money mutation: the server requires an Idempotency-Key. */
export async function confirmOrder(
  input: { quoteId: string; paymentMethodId?: string },
  idempotencyKey: string,
): Promise<ConfirmedOrder> {
  return api<ConfirmedOrder>('/p2p/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  })
}

/** The newest page, which is all a dashboard or a summary card ever wants. */
export async function fetchOrders(): Promise<OrderDetail[]> {
  return api<OrderDetail[]>('/p2p/orders')
}

/**
 * One page of orders, oldest edge first requested.
 *
 * `after` is the last row already rendered, not an offset: the list is
 * ordered by `updatedAt` and re-sorts whenever an order moves, so an offset
 * would skip rows and repeat others while a merchant is paging. The engine
 * takes the same pair back as `before`/`beforeId`.
 */
export async function fetchOrdersPage(params: {
  limit: number
  after?: Pick<OrderDetail, 'orderId' | 'updatedAt'>
}): Promise<OrderDetail[]> {
  const q = new URLSearchParams({ limit: String(params.limit) })
  if (params.after) {
    q.set('before', params.after.updatedAt)
    q.set('beforeId', params.after.orderId)
  }
  return api<OrderDetail[]>(`/p2p/orders?${q.toString()}`)
}

/**
 * The dispute on my own order, or null when there is none.
 *
 * Deliberately narrower than the admin's `GET /admin/disputes/:id`: it
 * carries no counterparty name and no payment proof, and the penalty is
 * only ever reported to the party it was taken from (PRD §13.5).
 */
export type PartyDispute = {
  id: string
  displayId: string
  orderDisplayId: string
  status: string
  reason: string
  /** True when I am the one who raised it. */
  openedByMe: boolean
  outcome: string | null
  counterpartyAmount: string | null
  /** Taken from my own bond. Null when nothing was — never render a 0. */
  penaltyAmount: string | null
  resolutionReason: string | null
  resolvedAt: string | null
  createdAt: string
}

export async function fetchOrderDispute(id: string): Promise<PartyDispute | null> {
  return api<PartyDispute | null>(`/p2p/orders/${id}/dispute`)
}

export async function fetchOrder(id: string): Promise<OrderDetail> {
  return api<OrderDetail>(`/p2p/orders/${id}`)
}

export async function submitUtr(id: string, utr: string): Promise<OrderDetail> {
  return api<OrderDetail>(`/p2p/orders/${id}/utr`, {
    method: 'POST',
    body: JSON.stringify({ utr }),
  })
}

/** Money mutation: the server requires an Idempotency-Key. */
export async function confirmReceipt(id: string, idempotencyKey: string): Promise<OrderDetail> {
  return api<OrderDetail>(`/p2p/orders/${id}/confirm`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
  })
}

export async function openDispute(id: string, reason: string): Promise<unknown> {
  return api<unknown>(`/p2p/orders/${id}/dispute`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

/**
 * Rate the desk that served a settled order (2026-12-29).
 *
 * One per order — a second attempt is refused by a unique index, so there
 * is deliberately no edit path: offering one would lie.
 */
export async function submitOrderReview(
  id: string,
  rating: number,
  comment?: string,
): Promise<{ id: string }> {
  return api<{ id: string }>(`/p2p/orders/${id}/review`, {
    method: 'POST',
    body: JSON.stringify(comment?.trim() ? { rating, comment: comment.trim() } : { rating }),
  })
}
