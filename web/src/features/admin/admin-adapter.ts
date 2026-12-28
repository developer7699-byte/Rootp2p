import { api } from '@/lib/api'
import type { Side } from '../customer/orders-adapter'
import type { GiftCardOrder } from '../store/store-adapter'

/** Money metrics PRD §13.3 asks for. Mirrors `AdminReadService.overview()`.
 *  Money fields are strings; render via dp2/grp2. */
export type AdminDailyTrendPoint = {
  date: string
  label: string
  volumeInr: string
  revenueUsdt: string
  ordersCount: number
}

export type AdminOverview = {
  ordersByStatus: Record<string, number>
  escrowLockedUsdt: string
  bondedUsdt: string
  revenueUsdt: string
  openDisputes: number
  dailyTrend?: AdminDailyTrendPoint[]
}

/** Mirrors `AdminReadService.users()`. Dates arrive as ISO strings. */
export type AdminUser = {
  /** The short readable code the server owns; what every panel shows. */
  displayId: string
  id: string
  email: string
  displayName: string
  status: string
  roles?: string[]
  emailVerifiedAt: string | null
  mfaEnrolledAt: string | null
  createdAt: string
}

/** Mirrors `AdminReadService.orders()`. Money is strings, dates ISO strings. */
export type AdminOrderRow = {
  /** The short readable code the server owns; what every panel shows. */
  displayId: string
  orderId: string
  status: string
  side: Side
  usdtAmount: string
  inrAmount: string
  customerRate: string
  platformFeeUsdt: string
  customerId: string
  buyerName: string | null
  merchantUserId: string | null
  merchantName: string | null
  broadcastAt: string | null
  createdAt: string
}

/** Mirrors `AdminReadService.ledger()` — journal entries, newest first.
 *  `amount` is a string; a balance is derived, never read from a column. */
export type AdminLedgerEntry = {
  /** The short readable code the server owns; what every panel shows. */
  displayId: string
  id: string
  transactionId: string
  accountId: string
  accountType: string
  direction: string
  amount: string
  assetSymbol: string
  memo: string
  idempotency: string
  at: string
}

/** Mirrors the `audit_log` row (`v1.auditTrail()`). */
export type AdminAuditEntry = {
  /** The short readable code the server owns; what every panel shows. */
  displayId: string
  id: string
  actorId: string | null
  action: string
  entity: string
  entityId: string
  oldValue: unknown
  newValue: unknown
  ipAddress: string | null
  reason: string | null
  createdAt: string
}

export async function fetchOverview(): Promise<AdminOverview> {
  return api<AdminOverview>('/admin/overview')
}

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  return api<AdminUser[]>('/admin/users')
}

export async function fetchAdminOrders(): Promise<AdminOrderRow[]> {
  return api<AdminOrderRow[]>('/admin/orders')
}

export async function fetchAdminLedger(): Promise<AdminLedgerEntry[]> {
  return api<AdminLedgerEntry[]>('/admin/ledger')
}

export async function fetchAdminAudit(): Promise<AdminAuditEntry[]> {
  return api<AdminAuditEntry[]>('/admin/audit')
}

/** Mirrors `DisputeView` (dispute row + joined order/quote fields). Money is
 *  strings. Resolve is a separate, money-moving mutation — not wired here. */
export type AdminDispute = {
  id: string
  /** The dispute's own DSP code. */
  displayId: string
  orderId: string
  /** The disputed order's ORD code, joined in by the queue. */
  orderDisplayId: string
  status: string
  reason: string
  openedBy: string | null
  outcome: string | null
  resolvedAt: string | null
  createdAt: string
  orderStatus: string
  side: Side
  usdtAmount: string
  inrAmount: string
  customerRate: string
  platformFeeUsdt: string
  customerId: string
  buyerName: string | null
  merchantUserId: string | null
  merchantName: string | null
  utr: string | null
}

export async function fetchDisputes(): Promise<AdminDispute[]> {
  return api<AdminDispute[]>('/admin/disputes')
}


/** PRD §6.10. A closed list, mirroring `ResolveDisputeDto` — RELEASE runs the
 *  settlement that would have happened, REFUND returns the escrow to whoever
 *  escrowed it, and which party that is depends on the order's side. */
export type DisputeOutcome = 'RELEASE' | 'REFUND' | 'SPLIT' | 'REFUND_WITH_PENALTY'

/** Money mutation: the server requires an Idempotency-Key (400 without), and
 *  admits SUPER_ADMIN alone (PRD §9.2). */
export async function resolveDispute(
  id: string,
  input: { outcome: DisputeOutcome; reason: string; counterpartyAmount?: string },
  idempotencyKey: string,
): Promise<AdminDispute> {
  return api<AdminDispute>(`/admin/disputes/${id}/resolve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(input),
  })
}

/** Real capability keys from `api/src/db/schema/enums.ts`. */
export const CAPABILITY_KEYS = [
  'DEPOSIT',
  'WITHDRAW',
  'SEND',
  'P2P_BUY',
  'P2P_SELL',
  'GIFT_CARD',
  'UTILITY',
] as const

export type CapabilityKey = (typeof CAPABILITY_KEYS)[number]

export const CAPABILITY_META: Record<CapabilityKey, { label: string; scope: string; desc: string }> = {
  DEPOSIT: { label: 'Deposit USDT', scope: 'Customer & Merchant', desc: 'On-chain BSC deposit crediting' },
  WITHDRAW: { label: 'Withdraw USDT', scope: 'Customer & Merchant', desc: 'On-chain USDT withdrawal requests' },
  SEND: { label: 'Send / Transfer', scope: 'Customer', desc: 'Internal or outbound crypto transfer' },
  P2P_BUY: { label: 'P2P Buy Orders', scope: 'Customer', desc: 'Place buy quotes & lock INR payment orders' },
  P2P_SELL: { label: 'P2P Sell Orders', scope: 'Customer', desc: 'Sell USDT from wallet escrow for INR' },
  GIFT_CARD: { label: 'Gift Cards Store', scope: 'Customer', desc: 'Purchase gift cards & vouchers' },
  UTILITY: { label: 'Utility & Bills', scope: 'Customer', desc: 'Recharges & utility bill payments' },
}

export async function grantUserCapability(input: {
  userId: string
  capability: CapabilityKey
  reason: string
}): Promise<unknown> {
  return api('/admin/capabilities/grant', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function denyUserCapability(input: {
  userId: string
  capability: CapabilityKey
  reason: string
}): Promise<unknown> {
  return api('/admin/capabilities/deny', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** Mirrors `PlatformSettingsService.SettingView` in `api/src/settings/`. */
export type SettingKind = 'INTEGER' | 'MONEY_USDT'

export type SettingView = {
  value: string | number
  default: string | number
  min: string | number
  max: string | number
  kind: SettingKind
  description: string
}

export type SettingKey =
  | 'rate.markupBps'
  | 'rate.maxDeviationBps'
  | 'quote.ttlSeconds'
  | 'quote.buyFeeBps'
  | 'order.minUsdt'
  | 'order.maxUsdt'
  | 'eligibility.bufferBps'
  | 'order.searchWindowSeconds'
  | 'order.payerWindowSeconds'
  | 'order.receiverWindowSeconds'
  | 'abandonment.concurrentBuyOrderCap'
  | 'abandonment.cooldownBaseSeconds'
  | 'abandonment.forgiven'
  | 'wallet.sweepThresholdUsdt'
  | 'wallet.gasTopUpBnb'
  | 'wallet.gasFloorBnb'
  | 'withdrawal.minUsdt'
  | 'withdrawal.feeUsdt'
  | 'withdrawal.autoApproveUsdt'
  | 'withdrawal.dailyCapUsdt'
  | 'withdrawal.weeklyCapUsdt'
  | 'withdrawal.addressCooldownHours'
  | 'dispute.penaltyBps'
  | 'dispute.defaultsBeforePause'
  | 'giftcard.markupBps'
  | 'giftcard.topupsEnabled'
  | 'giftcard.priceToleranceBps'
  | 'reconciliation.dustToleranceUsdt'

export const SETTING_FAMILIES: { family: string; subtitle: string; keys: SettingKey[] }[] = [
  {
    family: 'Rate & Quote',
    subtitle: 'Customer P2P pricing spreads, rate deviation guardrails & quote expiry',
    keys: ['rate.markupBps', 'rate.maxDeviationBps', 'quote.ttlSeconds', 'quote.buyFeeBps'],
  },
  {
    family: 'Order & Matching Windows',
    subtitle: 'Customer order ticket sizes and live P2P matching / UTR / confirmation timers',
    keys: [
      'order.minUsdt',
      'order.maxUsdt',
      'order.searchWindowSeconds',
      'order.payerWindowSeconds',
      'order.receiverWindowSeconds',
    ],
  },
  {
    family: 'Merchant Desk & Disputes',
    subtitle: 'Merchant collateral buffer, dispute bond penalty & automatic desk pause rules',
    keys: ['eligibility.bufferBps', 'dispute.penaltyBps', 'dispute.defaultsBeforePause'],
  },
  {
    family: 'Customer Abandonment',
    subtitle: 'Concurrent buy caps and progressive cooldowns for abandoned P2P orders',
    keys: ['abandonment.concurrentBuyOrderCap', 'abandonment.cooldownBaseSeconds', 'abandonment.forgiven'],
  },
  {
    family: 'Withdrawals & Risk Caps',
    subtitle: 'Withdrawal minimums, fees, auto-approve ceiling, rolling limits & address cooldown',
    keys: [
      'withdrawal.minUsdt',
      'withdrawal.feeUsdt',
      'withdrawal.autoApproveUsdt',
      'withdrawal.dailyCapUsdt',
      'withdrawal.weeklyCapUsdt',
      'withdrawal.addressCooldownHours',
    ],
  },
  {
    family: 'Custody, Gas & Store',
    subtitle: 'BEP-20 sweep & BNB gas thresholds, ledger reconciliation & gift card store bounds',
    keys: [
      'wallet.sweepThresholdUsdt',
      'wallet.gasTopUpBnb',
      'wallet.gasFloorBnb',
      'reconciliation.dustToleranceUsdt',
      'giftcard.markupBps',
      'giftcard.topupsEnabled',
      'giftcard.priceToleranceBps',
    ],
  },
]

export async function fetchAdminSettings(): Promise<Record<string, SettingView>> {
  return api<Record<string, SettingView>>('/admin/settings')
}

export async function updateAdminSetting(
  key: string,
  input: { value: string | number; reason: string },
): Promise<Record<string, SettingView>> {
  return api<Record<string, SettingView>>(`/admin/settings/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}

/** Mirrors `StoreController.held()` — `GET /v1/admin/store/held`. The
 *  `MANUAL_REVIEW` queue: `GiftCardOrder` plus the one field it omits that an
 *  admin screen legitimately needs, the owning account. Still no cost figure
 *  and no secret column. Resolution is `resolveHeldOrder` below — it used to
 *  be impossible, because the engine was a third party's deployment and we
 *  held no admin secret for it. */
export type AdminHeldOrder = GiftCardOrder & { userId: string }

export async function fetchHeldStoreOrders(): Promise<AdminHeldOrder[]> {
  return api<AdminHeldOrder[]>('/admin/store/held')
}

/* ---------------------------------------------------------------------------
   The fulfilment engine.

   Every call below goes through our own API, never to the engine directly:
   the engine's admin secret stays server-side and each mutation writes an
   audit row before it is forwarded (`StoreController`'s proxy section).
   --------------------------------------------------------------------------- */

/** The engine's own `GET /api/v1/health`, forwarded verbatim.
 *
 *  Snake_case because these are the engine's field names and our API proxies
 *  its payload unchanged — renaming them here would invent a second schema to
 *  keep in step with a service on its own release cadence, and the mismatch
 *  would surface as a silently undefined field on a screen. */
export type EngineHealth = {
  status: string
  version: string
  /** `DRY_RUN` buys nothing. An admin who cannot see this reads a day of
   *  "successful" orders as real, so it is rendered, never assumed. */
  mode: string
  purchases_paused: boolean
  pause_reason: string
  accounts_total: number
  accounts_healthy: number
  catalog_sync_stale: boolean
  last_sync_at: string | null
  unacknowledged_alerts: number
}

export async function fetchEngineHealth(): Promise<EngineHealth> {
  return api<EngineHealth>('/admin/store/engine/health')
}

/** Stops the engine taking new orders. **Queued orders keep their customer's
 *  USDT locked** for as long as the pause lasts, exactly as a held order
 *  does, which is why the screen confirms before calling this. */
export async function pauseEngine(reason: string): Promise<unknown> {
  return api<unknown>('/admin/store/engine/pause', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

export async function resumeEngine(reason: string): Promise<unknown> {
  return api<unknown>('/admin/store/engine/resume', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

/**
 * What to put on screen when an engine call fails.
 *
 * A 503 is the engine being unreachable, which is an operational answer an
 * admin can act on; anything else is our own API refusing, and its message is
 * written for exactly this screen. Never the raw error — a thrown `Error`'s
 * message is a developer's sentence.
 */
export function engineErrorText(err: unknown): string {
  const status = (err as { status?: number } | null)?.status
  if (status === 503) {
    return 'The fulfilment engine could not be reached. Orders already placed still settle on the polling sweep.'
  }
  const message = (err as { message?: string } | null)?.message
  return message && status ? message : 'That engine action could not be completed.'
}

/** What an admin decided about an order the engine was holding. */
export type ResolveHeldOrderInput = {
  /** The engine accepts these two words and no others. */
  status: 'COMPLETED' | 'FAILED'
  /** Required by the screen for a COMPLETED resolution — see the form. */
  code?: string
  pin?: string
  /** Goes on our audit row and on the engine's own order event trail. */
  reason: string
}

/**
 * Resolves an order the engine is holding in MANUAL_REVIEW.
 *
 * Addressed by **our** order id: the API looks the engine's own
 * `provider_order_id` up from the row, because the browser has no business
 * knowing the engine's identifiers.
 *
 * **This call moves no money by itself.** The engine fires its signed
 * callback on the resolution and our API posts the completion or refund
 * journal from that — so the customer's balance changes a moment later, not
 * in this response. The form says so, because an admin who expected it to be
 * instant would report a bug every time it took a second.
 */
export async function resolveHeldOrder(
  orderId: string,
  input: ResolveHeldOrderInput,
): Promise<unknown> {
  return api<unknown>(`/admin/store/orders/${orderId}/resolve`, {
    method: 'POST',
    body: JSON.stringify({
      status: input.status,
      code: input.code,
      pin: input.pin,
      // The engine records a note of its own beside our audit reason. One
      // typed sentence serves both rather than asking for two.
      note: input.reason,
      reason: input.reason,
    }),
  })
}

/* ---------------------------------------------------------------------------
   The engine's operational half (round `rooter-selfhost-r1`, Q4).

   Everything that does not touch a Rooter *account credential*: alerts, the
   catalogue sync, the stock report, per-product enable and the margin.
   Cookie import and the account screens are deliberately absent — that one
   control is the highest-value credential in either system and gets its own
   slice (Q5).

   Every mutation carries a typed `reason`: our API writes the audit row from
   it before it forwards anything, and refuses the call without one.
   --------------------------------------------------------------------------- */

/** One row of the engine's `list_alerts` (`core/runtime.py:167`), proxied
 *  verbatim — snake_case for the same reason `EngineHealth` is. */
export type EngineAlert = {
  id: number
  alert_type: string
  severity: string
  title: string
  message: string
  product_keyword: string | null
  order_id: string | null
  acknowledged: boolean
  created_at: string | null
}

/**
 * The unacknowledged alerts, newest first.
 *
 * The engine already orders by `id desc`, but the sort is repeated here so
 * that "newest first" is a promise this screen keeps rather than one it
 * inherits from another service's query. Ids are monotonic, so they order the
 * rows even when two alerts share a `created_at` second.
 */
export async function fetchEngineAlerts(): Promise<EngineAlert[]> {
  const body = await api<{ alerts: EngineAlert[] }>('/admin/store/alerts')
  return [...(body.alerts ?? [])].sort((a, b) => b.id - a.id)
}

export async function ackEngineAlert(
  alertId: number,
  reason: string,
): Promise<unknown> {
  return api<unknown>(`/admin/store/alerts/${alertId}/ack`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

/** One product in the engine's grouped stock report (`catalog_sync.py:621`). */
export type EngineStockEntry = {
  name: string
  keyword: string
  category: string
  is_active: boolean
  ui_drift_count: number
  /** Set when the engine paused this product itself, after repeated UI drift.
   *  Re-enabling the product is what clears it. */
  auto_paused_reason: string | null
  in_stock_count: number
  oos_count: number
  /** The denominations that are gone, named: "out of stock" on a product with
   *  four packs and one missing would be wrong. */
  oos_packs: string[]
  allow_custom: boolean
  stock_status: string
}

export type EngineStockReport = {
  in_stock: EngineStockEntry[]
  partial: EngineStockEntry[]
  out_of_stock: EngineStockEntry[]
  paused_products: EngineStockEntry[]
  status_by_keyword: Record<string, string>
}

/**
 * The stock report, with every group guaranteed to be an array.
 *
 * Normalised here rather than guarded at each use: the engine is a separate
 * service on its own release cadence, and a group it renames or omits should
 * degrade to an empty group on the screen, not blank the admin panel with a
 * read of `undefined`.
 */
export async function fetchEngineStock(): Promise<EngineStockReport> {
  const body = await api<Partial<EngineStockReport>>('/admin/store/stock')
  return {
    in_stock: body.in_stock ?? [],
    partial: body.partial ?? [],
    out_of_stock: body.out_of_stock ?? [],
    paused_products: body.paused_products ?? [],
    status_by_keyword: body.status_by_keyword ?? {},
  }
}

/**
 * Re-reads the provider's live prices and stock.
 *
 * With a keyword, one product — a few seconds. Without, the whole catalogue,
 * which drives the engine's Chromium across every product page for minutes;
 * the screen confirms before asking for that one.
 *
 * **The answer is not progress.** A full sync returns its counters only once
 * the run has already finished, and `ALREADY_RUNNING` if one was in flight.
 * Freshness is read from the health tile's `last_sync_at`, which is why this
 * returns `unknown` and the screen renders none of it.
 *
 * `keyword` is first and explicitly `undefined`-able rather than optional, so
 * that a caller who means "everything" has to say so.
 */
export async function syncCatalogue(
  keyword: string | undefined,
  reason: string,
): Promise<unknown> {
  return api<unknown>('/admin/store/sync', {
    method: 'POST',
    body: JSON.stringify(keyword ? { keyword, reason } : { reason }),
  })
}

/** Enabling a product is also what clears an auto-pause from UI drift. */
export async function setProductActive(
  keyword: string,
  isActive: boolean,
  reason: string,
): Promise<unknown> {
  return api<unknown>(`/admin/store/products/${encodeURIComponent(keyword)}`, {
    method: 'PATCH',
    body: JSON.stringify({ isActive, reason }),
  })
}

/**
 * One Rooter account the engine drives. Mirrors a row of
 * `list_accounts_summary()` (`account_manager.py:543`).
 *
 * `available_balance` is a figure somebody typed, not a reading — the engine
 * cannot see the real Rooter wallet — so the screen labels it as notional
 * rather than presenting it as money on hand.
 *
 * No field here carries the session itself: `has_session_file` says whether
 * one exists, and that is all an admin screen ever needs to know.
 */
export type EngineAccount = {
  id: number
  is_active: boolean
  is_healthy: boolean
  is_busy: boolean
  is_in_cooldown: boolean
  has_session_file: boolean
  health_note: string
  /** The last figure written, minus what orders in flight have reserved. */
  available_balance: number
  /** The last figure written, before reservations. */
  balance: number
  consecutive_failures: number
  /** When `balance` was last read from Rooter. `null` means never — the
   *  figure is then whatever an operator typed, not a reading. */
  last_health_check_at: string | null
}

export type EngineAccountsReport = {
  purchases_paused: boolean
  pause_reason: string
  accounts: EngineAccount[]
}

export async function fetchEngineAccounts(): Promise<EngineAccountsReport> {
  return api<EngineAccountsReport>('/admin/store/engine/accounts')
}

/**
 * Signs one Rooter account in with a fresh `user_auth` token or an exported
 * cookie JSON.
 *
 * This is also how a dead account comes back: the engine re-verifies the
 * session against Rooter and clears the failure counter and cooldown on
 * success. Nothing else re-checks a session the circuit breaker shut off, so
 * re-importing an unchanged token is a real repair, not a no-op.
 *
 * `cookieOrToken` is a live credential. It goes straight to our API and is
 * never stored on this side — the caller clears its input on success.
 */
export async function importEngineAccountCookie(input: {
  accountId: number
  cookieOrToken: string
  reason: string
}): Promise<unknown> {
  return api<unknown>(
    `/admin/store/engine/accounts/${encodeURIComponent(String(input.accountId))}/cookie`,
    {
      method: 'POST',
      body: JSON.stringify({
        cookieOrToken: input.cookieOrToken,
        reason: input.reason,
      }),
    },
  )
}

/** What `refresh_account_health` answers — the live reading, plus the session
 *  verdict it came with. `balance` is Rooter's own figure as of this call. */
export type EngineAccountCheck = {
  ok: boolean
  account_id: number
  healthy: boolean
  balance: number
  available_balance: number
  reason: string
}

/**
 * Reads one account's **live** Rooter wallet balance.
 *
 * Every other balance on this screen is a stored figure that drifts as orders
 * spend against it. This one opens the engine's browser on shop.rooter.gg and
 * scrapes the real wallet, so it is the only number an admin can trust before
 * a demo. It takes as long as a page load — the button says so.
 */
export async function checkEngineAccount(
  accountId: number,
): Promise<EngineAccountCheck> {
  return api<EngineAccountCheck>(
    `/admin/store/engine/accounts/${encodeURIComponent(String(accountId))}/health-check`,
    { method: 'POST' },
  )
}

/** The engine owns the gift card margin, global and per product (Q2). Our own
 *  `giftcard.markupBps` is zero so the two cannot compound. */
export type EngineMargin = { global_margin_percent: number }

export async function fetchMargin(): Promise<EngineMargin> {
  return api<EngineMargin>('/admin/store/margin')
}

/** The engine's own bound (`SetMarginRequest`: `ge=0.0, le=50.0`). Checked on
 *  the screen so a mistyped figure costs no round trip and the message names
 *  the bound instead of relaying another service's wording. */
export const MARGIN_MIN = 0
export const MARGIN_MAX = 50

export type SetMarginInput = {
  marginPercent: number
  /** Absent sets the global margin; present sets that product's override. */
  productKeyword?: string
}

export async function setMargin(
  input: SetMarginInput,
  reason: string,
): Promise<unknown> {
  return api<unknown>('/admin/store/margin', {
    method: 'POST',
    body: JSON.stringify(
      input.productKeyword
        ? {
            marginPercent: input.marginPercent,
            productKeyword: input.productKeyword,
            reason,
          }
        : { marginPercent: input.marginPercent, reason },
    ),
  })
}

/* ---------------------------------------------------------------------------
   The vault — our own voucher stock (store slice 3).

   Contract: `docs/API-ADMIN-VAULT.md`. Two rules shape every type below.

   Rule 18: `costInr`, `priceInr`, `marginInr` and `totals` are attached by
   the API **only** for a SUPER_ADMIN, and `withMoney` is not a parameter —
   it is derived from the caller's own role, so asking for them is not
   possible and their absence is a normal response, not an error. They are
   optional here for exactly that reason.

   PRD §5.1: every figure is a decimal string, server-computed. Nothing on
   this screen parses one into a number, sums a column, or derives a margin.
   --------------------------------------------------------------------------- */

export type VaultCardStatus = 'AVAILABLE' | 'SOLD' | 'VOIDED' | 'EXPIRED'

export type VaultCard = {
  id: string
  brandSlug: string
  brandName: string
  faceValueInr: string
  /** Up to the first 4 characters of the code, then dashes. Never the code. */
  codeMasked: string
  hasPin: boolean
  expiresAt: string | null
  status: VaultCardStatus
  /** Set the moment anybody revealed this code, and never cleared. */
  exposedAt: string | null
  soldOrderId: string | null
  /** The sold order's GFT code. Null while the card is unsold. */
  soldOrderDisplayId: string | null
  /** The card's own VLT code; what the vault list shows in place of `id`. */
  displayId: string
  createdAt: string
  /** SUPER_ADMIN only — see rule 18 above. */
  costInr?: string
  priceInr?: string
  marginInr?: string
}

export type VaultMoneyTotals = {
  costInr: string
  priceInr: string
  marginInr: string
}

/** Every row the filter matched, not the page `cards` holds. Not privileged:
 *  face value is on every card a SUPPORT agent already reads. */
export type VaultSummary = {
  count: number
  faceValueInr: string
}

export type VaultListPage = {
  cards: VaultCard[]
  summary: VaultSummary
  totals?: VaultMoneyTotals
}

export type VaultBrand = {
  id: string
  slug: string
  name: string
  category: string
  colour: string
  productId: number | null
  lowStockThreshold: number
  /** What a customer could buy of this brand right now — the same predicate
   *  the purchase claim uses, so it can never promise a card the store would
   *  refuse. A count, not money. */
  sellable: number
}

export type VaultFilter = {
  brandSlug?: string
  /** Omitted hides voided cards; it does not show everything. */
  status?: VaultCardStatus
  /** Brand name or slug. Never a code — codes are sealed. */
  q?: string
  limit?: number
  offset?: number
}

export async function fetchVault(filter: VaultFilter): Promise<VaultListPage> {
  const query = new URLSearchParams()
  if (filter.brandSlug) query.set('brandSlug', filter.brandSlug)
  if (filter.status) query.set('status', filter.status)
  if (filter.q?.trim()) query.set('q', filter.q.trim())
  if (filter.limit !== undefined) query.set('limit', String(filter.limit))
  if (filter.offset !== undefined) query.set('offset', String(filter.offset))
  const qs = query.toString()
  return api<VaultListPage>(`/admin/store/vault${qs ? `?${qs}` : ''}`)
}

export async function fetchVaultBrands(): Promise<VaultBrand[]> {
  return api<VaultBrand[]>('/admin/store/vault/brands')
}

/** One pasted line per code, `code` or `code,pin`. The report names the lines
 *  that were refused and why — see `loadVaultBatch`'s caller. */
export type VaultBatch = {
  brandSlug: string
  /** Used only when `brandSlug` names a brand the registry has never seen. */
  brandName?: string
  brandCategory?: string
  faceValueInr: string
  costInr: string
  /** Omitted means rule 17's default, capped at the provider's price. */
  priceInr?: string
  /** Omitted means a card that does not expire. */
  expiresAt?: string
  codes: string
}

export type VaultLoadReport = {
  batchId: string
  loaded: number
  priceInr: string
  rejected: { line: number; reason: string }[]
}

export async function loadVaultBatch(batch: VaultBatch): Promise<VaultLoadReport> {
  // An empty optional is dropped, never sent: the API validates `priceInr` as
  // a number string and `expiresAt` as a date, so `''` is a 400 where absent
  // is the documented default.
  const body: Record<string, string> = {
    brandSlug: batch.brandSlug,
    faceValueInr: batch.faceValueInr,
    costInr: batch.costInr,
    codes: batch.codes,
  }
  if (batch.brandName?.trim()) body.brandName = batch.brandName.trim()
  if (batch.brandCategory?.trim()) body.brandCategory = batch.brandCategory.trim()
  if (batch.priceInr?.trim()) body.priceInr = batch.priceInr.trim()
  if (batch.expiresAt?.trim()) body.expiresAt = batch.expiresAt.trim()
  return api<VaultLoadReport>('/admin/store/vault/batches', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** Rule 19's soft delete: the row stays, flipped to `VOIDED` with the reason.
 *  A sold card is a 409 — it belongs to a customer's order. */
export async function voidVaultCard(id: string, reason: string): Promise<VaultCard> {
  return api<VaultCard>(`/admin/store/vault/${id}/void`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

/** Rule 16. Writes an audit row, stamps `exposedAt` permanently, and hands
 *  back the code **once** — the caller shows it and never caches it. */
export async function revealVaultCard(
  id: string,
  reason: string,
): Promise<{ code: string; pin: string | null }> {
  return api<{ code: string; pin: string | null }>(`/admin/store/vault/${id}/reveal`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

export async function setBrandThreshold(
  slug: string,
  lowStockThreshold: number,
  reason: string,
): Promise<VaultBrand> {
  return api<VaultBrand>(`/admin/store/vault/brands/${slug}`, {
    method: 'PATCH',
    body: JSON.stringify({ lowStockThreshold, reason }),
  })
}

/* ---------------------------------------------------------------------------
   Withdrawal Review Queue (PRD §8.4, `AdminWithdrawalController`)
   --------------------------------------------------------------------------- */

export type AdminWithdrawal = {
  id: string
  /** The short readable code the server owns; what every panel shows. */
  displayId: string
  accountId: string
  /** The wallet account's own ACC code, for the `acct:` line. */
  accountDisplayId: string
  amount: string
  fee: string
  address: string
  status: 'QUEUED' | 'APPROVED' | 'SENT' | 'REJECTED' | string
  idempotencyKey: string | null
  txHash: string | null
  reviewedBy: string | null
  reviewedAt: string | null
  reviewReason: string | null
  createdAt: string
  updatedAt: string
  email: string | null
  networkCode?: string
}

/** Queued withdrawals awaiting review (`StaffGuard` — SUPPORT & SUPER_ADMIN). */
export async function fetchAdminWithdrawals(): Promise<AdminWithdrawal[]> {
  return api<AdminWithdrawal[]>('/admin/withdrawals')
}

/** Clears a queued withdrawal for broadcast (`SUPER_ADMIN` only, PRD §9.4 reason). */
export async function approveWithdrawal(id: string, reason: string): Promise<AdminWithdrawal> {
  return api<AdminWithdrawal>(`/admin/withdrawals/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

/** Returns locked funds via compensating journal (`SUPER_ADMIN` only, PRD §9.4 reason). */
export async function rejectWithdrawal(id: string, reason: string): Promise<AdminWithdrawal> {
  return api<AdminWithdrawal>(`/admin/withdrawals/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}

/** Live A1Topup float (`AdminGuard` — SUPER_ADMIN only). */
export async function fetchAdminRechargeBalance(): Promise<{
  balanceInr: string | null
  plan?: {
    planName: string
    daysLeft: number | null
    hitsLeftToday: number | null
    dailyHitLimit: number | null
  } | null
}> {
  return api('/admin/recharge/balance')
}

/**
 * Hot and gas wallet custody, live from the chain (`GET /admin/custody`,
 * SUPER_ADMIN only). Mirrors `CustodyReport`.
 *
 * Every money field is a string and every comparison — the drift, the clean
 * state — was made by the server. The screen renders; it does not decide
 * (PRD §5.1). A discriminated union rather than a boolean flag, so a payload
 * from an unconfigured chain has no balance fields to read zeros off.
 */
export type AdminCustody =
  | {
      configured: true
      networkCode: string
      hot: { address: string; usdt: string; bnb: string }
      gas: { address: string; bnb: string }
      thresholds: {
        gasFloorBnb: string
        gasTopUpBnb: string
        sweepThresholdUsdt: string
      }
      reconciliation: {
        ledgerUsdt: string
        onChainUsdt: string
        drift: string
        tolerance: string
        unbalancedJournals: string[]
        clean: boolean
      }
    }
  | { configured: false }

export async function fetchAdminCustody(): Promise<AdminCustody> {
  return api<AdminCustody>('/admin/custody')
}

/**
 * Merchant identity document review (`/v1/admin/merchants/...`, 2026-12-29).
 *
 * A desk opened after that date holds a DENY on `P2P_BUY`/`P2P_SELL` until
 * someone here approves it. Without this screen the queue is unreachable
 * and every new merchant stays locked forever — the same hole the admin
 * withdrawal queue was dug out of.
 */
export type PendingDesk = {
  merchantProfileId: string
  deskName: string
  userId: string
  submittedAt: string
}

export type DeskDocuments = {
  deskName: string
  status: string
  /** Signed, short-lived. Never the bytes. */
  aadhaarUrl: string | null
  bankPassbookUrl: string | null
}

export async function fetchMerchantDocQueue(): Promise<PendingDesk[]> {
  return api<PendingDesk[]>('/admin/merchants/documents/queue')
}

export async function fetchMerchantDocs(
  merchantProfileId: string,
): Promise<DeskDocuments> {
  return api<DeskDocuments>(`/admin/merchants/${merchantProfileId}/documents`)
}

export async function reviewMerchantDocs(
  merchantProfileId: string,
  decision: 'APPROVE' | 'REJECT',
  reason: string,
): Promise<{ status: string }> {
  return api<{ status: string }>(
    `/admin/merchants/${merchantProfileId}/review`,
    { method: 'POST', body: JSON.stringify({ decision, reason }) },
  )
}
