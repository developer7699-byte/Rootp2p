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
  /** Null means this desk has no opinion; the platform's bounds apply. */
  minOrderUsdt: string | null
  maxOrderUsdt: string | null
  /** What the platform itself allows, so the screen can show the range
   *  the desk is narrowing. A desk can never widen past these. */
  platformMinUsdt: string
  platformMaxUsdt: string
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
  /** Null when nobody has rated the desk — never render this as 0.00. */
  averageRating: string | null
  ratingCount: number
  /** Percent to one place, null when the desk was never assigned an order. */
  completionRate: string | null
  /**
   * The desk's gift-card sourcing side, deliberately apart from the P2P
   * figures above. Two different trades with two different risks: summing
   * them into one "volume" would describe a business the desk is not
   * running. Optional so an engine that predates this field reads as zero
   * rather than crashing the screen.
   */
  giftCard?: {
    deliveredJobs: number
    payoutUsdt: string
    todayPayoutUsdt: string
    /** Still bonded against delivered cards whose complaint window is open. */
    bondHeldUsdt: string
  }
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

/**
 * The order sizes this desk takes (`PATCH /p2p/merchant/desk/limits`).
 *
 * In USDT, because that is what the engine compares and what the desk bonds.
 * The screen used to ask for rupees, which no check anywhere used.
 *
 * `null` clears a limit back to the platform's own bound; omitting a field
 * leaves it as it is. A bound wider than the platform's is refused rather
 * than stored — no quote outside that range can exist to match it.
 */
export async function setDeskLimits(limits: {
  minOrderUsdt?: string | null
  maxOrderUsdt?: string | null
}): Promise<MerchantDesk> {
  return api<MerchantDesk>('/p2p/merchant/desk/limits', {
    method: 'PATCH',
    body: JSON.stringify(limits),
  })
}

/** A desk is "open" when it is taking at least one side. */
export function isDeskOpen(desk: MerchantDesk | null | undefined): boolean {
  if (!desk || desk.status !== 'ACTIVE') return false
  return desk.buyEnabled || desk.sellEnabled
}

/** One rupee settlement for this desk (`GET /p2p/merchant/settlements`). */
export type MerchantSettlement = {
  id: string
  grossInr: string
  feeInr: string
  netInr: string
  status: string
  createdAt: string
}

/**
 * The desk's settlements, newest first.
 *
 * `/merchant/settlements` used to be the wallet activity list filtered in
 * the browser by `/ESCROW|RELEASE|P2P|SETTLE/i` — a guess at the engine's
 * vocabulary that quietly dropped whatever did not match. These are the
 * `settlement` rows themselves.
 */
export async function fetchMerchantSettlements(): Promise<MerchantSettlement[]> {
  return api<MerchantSettlement[]>('/p2p/merchant/settlements')
}
