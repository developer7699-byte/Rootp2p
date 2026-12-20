import { api, ApiError } from '@/lib/api'

/** One priced pack within a product. Mirrors `Pack`
 *  (api/src/store/fulfilment.port.ts). Money is strings — the markup is
 *  already applied server-side, in `customerPriceInr`.
 *
 *  `usdtAmount` is the indicative USDT figure `CatalogueService.browse()`
 *  computes off `RateService.indicative()` — never derived here. `null`
 *  means the rate feed could not be trusted for this render, not that it is
 *  free; buying is disabled whenever it is null. */
export type GiftCardPack = {
  /** Null for a denomination only the in-house vault holds: the provider
   *  never packaged it, so there is no provider pack id. Addressing is by
   *  `optionId` for exactly this reason. */
  packId: number | null
  /** `<brandSlug>:<faceValueInr>` — how a purchase names what it is buying,
   *  whichever source ends up serving it. The screen never builds one; it
   *  passes back what the catalogue gave it. */
  optionId: string
  label: string
  faceValueInr: string
  priceInr: string
  inStock: boolean
  usdtAmount: string | null
}

/** Mirrors `Product` (api/src/store/fulfilment.port.ts). Browser-safe:
 *  carries no cost field. */
export type GiftCardProduct = {
  /** Null for a brand only the in-house vault carries. */
  productId: number | null
  keyword: string
  name: string
  category: string
  requiresUid: boolean
  uidLabel: string | null
  /** Whether the provider accepts a customer-entered whole-rupee voucher amount. */
  allowCustom?: boolean
  /** Minimum allowed custom rupee amount (e.g. `"10.00"`), when `allowCustom` is true. */
  minCustomInr?: string | null
  /** Maximum allowed custom rupee amount (e.g. `"10000.00"`), when `allowCustom` is true. */
  maxCustomInr?: string | null
  /** The player ID this customer last used for this game, for a `requiresUid`
   *  product — offered back so they need not retype it, because retyping is
   *  where the one unrecoverable mistake in this product happens. Null for a
   *  voucher, and for a game they have not bought before. */
  lastGamingUid?: string | null
  packs: GiftCardPack[]
}

export type ProviderReachability = 'OK' | 'GRACE' | 'UNREACHABLE'

/** Mirrors `StoreController.browse()` — `GET /v1/store/catalogue`. */
export type Catalogue = {
  products: GiftCardProduct[]
  reachability: ProviderReachability
  isStale: boolean
  recommendedProductIds?: number[]
}

/** Mirrors `StoreController.recommendations()` — `GET /v1/store/recommendations`. */
export type StoreRecommendations = {
  products: GiftCardProduct[]
  productIds: number[]
  reachability: ProviderReachability
  isStale: boolean
  refreshesAt: string
}

/** Mirrors `PublicGiftCardOrder` (api/src/store/purchase.service.ts). Money
 *  is strings; dates arrive as ISO strings. Never carries a code — see
 *  `revealVoucher`. */
export type GiftCardOrder = {
  id: string
  displayId?: string
  source: string
  productId: number | null
  productName: string
  packId: number | null
  packLabel: string
  faceValueInr: string
  priceInr: string
  rateInr: string
  usdtAmount: string
  status:
    | 'PENDING'
    | 'PROCESSING'
    | 'COMPLETED'
    | 'FAILED'
    | 'MANUAL_REVIEW'
    /** Tier 3: broadcast to merchant desks, funds locked, nothing delivered. */
    | 'SOURCING'
    /** Tier 3: a clock ran out and the customer was refunded in full. */
    | 'CANCELLED'
  errorCode: string | null
  /** The player ID collected at purchase. **Not** proof this was a top-up:
   *  Rooter asks for one on `free-fire-diamonds`, which it delivers as a
   *  Google Play redeem code. Gate on {@link GiftCardOrder.hasCode}. */
  gamingUid?: string | null
  /** How the provider delivered it — `VOUCHER`, `DIRECT_TOPUP`, `DRY_RUN`,
   *  `UNKNOWN`, or null before settlement. For wording only. */
  deliveryType?: string | null
  /** Whether a code was sealed and can be fetched from the reveal route.
   *  **The only thing a screen should test** before offering a reveal or
   *  saying there is nothing to show. Optional so an older response that
   *  omits it is treated as "no code" rather than crashing. */
  hasCode?: boolean
  /** ISO expiry date of the issued vault/sourced card, or null when undated or provider-fulfilled. */
  expiresAt?: string | null
  createdAt: string
  updatedAt: string
}

const GAMING_NAME_PATTERN =
  /(steam|playstation|psn|xbox|roblox|valorant|razer|pokemon|bgmi|free.?fire|cod|call.?of.?duty|google.?play|nintendo|riot|pubg|ea.?play|fortnite|minecraft|unipin|league.?of.?legends)/i

/** Shared classification so Gift Cards and Game Top-Up stay mutually exclusive. */
export function isGamingProduct(
  product: Pick<GiftCardProduct, 'name' | 'keyword' | 'category' | 'requiresUid'>,
): boolean {
  if (product.requiresUid) return true
  if (product.category.toLowerCase().includes('gam')) return true
  return GAMING_NAME_PATTERN.test(`${product.name} ${product.keyword}`)
}

export function isGamingOrder(
  order: Pick<GiftCardOrder, 'productName' | 'gamingUid'>,
): boolean {
  if (order.gamingUid) return true
  return GAMING_NAME_PATTERN.test(order.productName)
}

/** Whether this order owes the customer a code — the browser-side twin of
 *  `owesCode()` in `api/src/store/fulfilment.port.ts`, and deliberately the
 *  same three-step rule so a screen and the route it posts to can never
 *  disagree about whether to ask for one.
 *
 *  Distinct from {@link isGamingOrder} on purpose: that one sorts an order
 *  into a tab, where a Free Fire purchase is a gaming order however it
 *  arrived. This one asks what was actually delivered. Rooter collects a UID
 *  for `free-fire-diamonds` and hands back a Google Play redeem code, so an
 *  order can be both gaming *and* owed a code. Falls back to the player ID
 *  only when the provider reported no delivery type at all. */
export function orderOwesCode(order: {
  deliveryType?: string | null
  gamingUid?: string | null
}): boolean {
  if (order.deliveryType === 'DIRECT_TOPUP') return false
  if (order.deliveryType === 'VOUCHER' || order.deliveryType === 'DRY_RUN') return true
  return !order.gamingUid
}

/** What the screen displayed when the shopper tapped buy. Mirrors
 *  `BuyGiftCardDto` — both figures are the server-computed strings the
 *  catalogue handed back, passed through untouched. */
export type BuyGiftCardInput = {
  optionId: string
  shownPriceInr: string
  shownUsdt: string
  /** The player ID, for a game top-up. The server requires one for a
   *  `requiresUid` pack and refuses one for any other. */
  gamingUid?: string
}

/** The owner-only reveal. Mirrors `StoreController.reveal()` —
 *  `GET /v1/store/orders/:id/code`. `pin` is null whenever the provider
 *  issued a code without one (`settlement.service.ts` seals `observed.pin`
 *  exactly as it arrives), so every screen has to render the no-PIN case
 *  rather than print "null" next to a real code. */
export type VoucherCode = {
  code: string
  pin: string | null
  /** ISO expiry date of the issued vault/sourced card, or null when undated or provider-fulfilled. */
  expiresAt?: string | null
}

/**
 * Thrown instead of a bare `ApiError` when `POST /v1/store/orders` refuses a
 * purchase because the price moved under the shopper between the catalogue
 * rendering and the tap (`PurchaseService.buy`'s exact-match rupee check, or
 * its USDT tolerance band). The server's 409 body carries a discriminating
 * `code: 'PRICE_CHANGED'` plus whichever current figures it has in hand,
 * alongside the human-readable message — see `priceChanged()` in
 * `purchase.service.ts`. Both figures are the server's own strings, read
 * off the body untouched: no arithmetic happens on either side.
 */
export class PriceChangedError extends Error {
  readonly newPriceInr: string | null
  readonly newUsdt: string | null

  constructor(message: string, figures: { newPriceInr: string | null; newUsdt: string | null }) {
    super(message)
    this.name = 'PriceChangedError'
    this.newPriceInr = figures.newPriceInr
    this.newUsdt = figures.newUsdt
  }
}

/** The body shape `priceChanged()` puts on the wire. Only `code` is load
 *  bearing here; `priceInr` / `usdtAmount` are whichever figures that throw
 *  site had — never both are guaranteed. */
type PriceChangedBody = {
  code?: string
  priceInr?: string
  usdtAmount?: string
}

function asPriceChanged(err: ApiError): PriceChangedError | null {
  const body = err.body as PriceChangedBody | undefined
  if (body?.code !== 'PRICE_CHANGED') return null
  return new PriceChangedError(err.message, {
    newPriceInr: body.priceInr ?? null,
    newUsdt: body.usdtAmount ?? null,
  })
}

export async function fetchCatalogue(): Promise<Catalogue> {
  return api<Catalogue>('/store/catalogue')
}

export type CustomVoucherQuote = {
  optionId: string
  label: string
  faceValueInr: string
  priceInr: string
  usdtAmount: string | null
}

/** Server-priced quote for a custom-amount voucher (`GET /v1/store/custom-quote`). */
export async function fetchCustomQuote(
  keyword: string,
  amount: string,
): Promise<CustomVoucherQuote> {
  const params = new URLSearchParams({ keyword, amount })
  return api<CustomVoucherQuote>(`/store/custom-quote?${params.toString()}`)
}

export async function fetchRecommendations(): Promise<StoreRecommendations> {
  return api<StoreRecommendations>('/store/recommendations')
}

/** The `Idempotency-Key` is the caller's to own, the same way
 *  `requestWithdrawal` takes one: the key must survive a retry of the same
 *  intent, because a POST that timed out in flight may already have locked
 *  the shopper's USDT, and minting a fresh key here would make the retry a
 *  second purchase and a second debit. A 409 that names a moved price comes
 *  back as `PriceChangedError`, not a bare `ApiError`, so the screen can
 *  catch it, read the new figures and offer one more tap. */
export async function buyGiftCard(
  input: BuyGiftCardInput,
  idempotencyKey: string,
): Promise<GiftCardOrder> {
  try {
    return await api<GiftCardOrder>('/store/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        optionId: input.optionId,
        shownPriceInr: input.shownPriceInr,
        shownUsdt: input.shownUsdt,
        ...(input.gamingUid ? { gamingUid: input.gamingUid } : {}),
      }),
    })
  } catch (err) {
    if (err instanceof ApiError) {
      const priceChanged = asPriceChanged(err)
      if (priceChanged) throw priceChanged
    }
    throw err
  }
}

/** The caller's own orders, newest first. Never carries a code. */
export async function fetchMyVouchers(): Promise<GiftCardOrder[]> {
  return api<GiftCardOrder[]>('/store/orders')
}

export async function revealVoucher(orderId: string): Promise<VoucherCode> {
  return api<VoucherCode>(`/store/orders/${orderId}/code`)
}

/**
 * Customer-facing discount percentage computed strictly from browser-safe
 * `faceValueInr` and `priceInr` (never from hidden provider cost/discount
 * fields). Rounded down to a whole integer so the UI never over-promises;
 * returns `null` when there is no positive discount (>= 1%).
 */
export function packDiscountPercent(
  pack: Pick<GiftCardPack, 'faceValueInr' | 'priceInr'>,
): number | null {
  const face = Number(pack.faceValueInr)
  const price = Number(pack.priceInr)
  if (!Number.isFinite(face) || !Number.isFinite(price) || face <= 0) return null
  if (price >= face) return null
  const pct = Math.floor(((face - price) / face) * 100 + 1e-9)
  return pct >= 1 ? pct : null
}

/** Highest positive customer discount across in-stock packs, or `null`. */
export function maxDiscountPercent(
  packs: ReadonlyArray<Pick<GiftCardPack, 'faceValueInr' | 'priceInr' | 'inStock'>>,
): number | null {
  let best: number | null = null
  for (const pack of packs) {
    if (!pack.inStock) continue
    const pct = packDiscountPercent(pack)
    if (pct !== null && (best === null || pct > best)) best = pct
  }
  return best
}

/** Consistent date + 12-hour time string (e.g. `21 Dec 2026, 12:00 PM`). */
export function formatOrderDateTime(iso?: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date
    .toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
    .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase())
}

/** Formatted expiry date for a voucher/gift card (e.g. `31 Dec 2027`). */
export function formatVoucherExpiry(
  iso?: string | null,
): { dateText: string; isExpired: boolean } | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return {
    dateText: date.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }),
    isExpired: date.getTime() <= Date.now(),
  }
}
