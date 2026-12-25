import { api } from '@/lib/api'
import type { OrderDetail, Side } from '../customer/orders-adapter'

/** One open order in the merchant feed. Mirrors the engine's `FeedOrder`
 *  (api/src/p2p/order-feed.service.ts); money is strings, dates ISO strings. */
export type FeedOrder = {
  orderId: string
  side: Side
  usdtAmount: string
  inrAmount: string
  customerRate: string
  platformFeeUsdt: string
  broadcastAt: string
  expiresAt: string
  obligationUsdt: string
}

/** The merchant's desk. Mirrors the engine's `MerchantDesk`. */
export type MerchantDesk = {
  id: string
  deskName: string
  status: string
  buyEnabled: boolean
  sellEnabled: boolean
}

export async function fetchMerchantFeed(): Promise<FeedOrder[]> {
  return api<FeedOrder[]>('/p2p/merchant/feed')
}

/** Money mutation: the server requires an Idempotency-Key. */
export async function acceptOrder(
  id: string,
  idempotencyKey: string,
  paymentMethodId?: string,
): Promise<OrderDetail> {
  return api<OrderDetail>(`/p2p/orders/${id}/accept`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    ...(paymentMethodId ? { body: JSON.stringify({ paymentMethodId }) } : {}),
  })
}

export async function fetchDesk(): Promise<MerchantDesk | null> {
  return api<MerchantDesk | null>('/p2p/merchant/desk')
}

/** Mirrors `MerchantStatsService.forUser()` (`GET /v1/p2p/merchant/stats`).
 *  Money fields are strings from PostgreSQL; format via dp2/grp2. */
export type MerchantStats = {
  completedTrades: number
  settledUsdt: string
  settledInr: string
  platformFeesPaidUsdt: string
  todaySettledUsdt: string
  todaySettledInr: string
}

export async function fetchMerchantStats(): Promise<MerchantStats> {
  return api<MerchantStats>('/p2p/merchant/stats')
}

export async function openDesk(deskName: string): Promise<MerchantDesk> {
  return api<MerchantDesk>('/p2p/merchant/desk', {
    method: 'POST',
    body: JSON.stringify({ deskName }),
  })
}

/**
 * Pause or resume the desk, per side (`PATCH /p2p/merchant/desk/availability`).
 *
 * The merchant's own switch. `status` is the platform's — the dispute tracker
 * sets it INACTIVE after enough defaults — and the engine refuses to reopen a
 * desk it stopped, so a 403 here means the platform is holding the desk, not
 * the merchant.
 *
 * An omitted side keeps what is stored rather than closing it.
 */
export async function setDeskAvailability(sides: {
  buyEnabled?: boolean
  sellEnabled?: boolean
}): Promise<MerchantDesk> {
  return api<MerchantDesk>('/p2p/merchant/desk/availability', {
    method: 'PATCH',
    body: JSON.stringify(sides),
  })
}

/** A desk is "open" when it is taking at least one side. */
export function isDeskOpen(desk: MerchantDesk | null | undefined): boolean {
  if (!desk || desk.status !== 'ACTIVE') return false
  return desk.buyEnabled || desk.sellEnabled
}
