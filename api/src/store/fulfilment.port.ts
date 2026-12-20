/**
 * The seam between the store and whichever gift-card provider fulfils an
 * order. Rooter is the real provider (Task 4); a mock stands in until its
 * deployment is back (Task 3 here) and for every test downstream.
 */
export const FULFILMENT_PROVIDER = Symbol('FULFILMENT_PROVIDER');

export type ProviderOrderState =
  'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'MANUAL_REVIEW';

/** Browser-safe. There is deliberately no cost field on this type. */
export interface Pack {
  /**
   * Null for a denomination only our own vault holds: it was never packaged
   * by the provider, so there is no provider pack to point at. The provider
   * call still addresses a pack by this id, which is why it stays.
   */
  packId: number | null;
  /**
   * How the storefront and the purchase path address this option —
   * `<brandSlug>:<faceValueInr>`, built by `optionIdFor` in `vault.port.ts`.
   *
   * Optional here for the same reason `usdtAmount` is: an adapter returns a
   * provider pack and knows nothing about brands, so the field is stamped on
   * by `StorefrontService` once the pack has been placed under a brand. A
   * pack that reached a browser always carries one.
   */
  optionId?: string;
  /** Our label, built from faceValueInr. Never the provider's. */
  label: string;
  faceValueInr: string;
  priceInr: string;
  inStock: boolean;
  /**
   * An indicative USDT figure for this pack, computed server-side by
   * `CatalogueService` off `RateService.indicative()` — a provider pack and
   * `PackForOrder` carry no rate at all, so it is optional here and only
   * ever set once `browse()` has priced the pack. `null` means the rate
   * feed could not be trusted for this render; never a fallback number.
   */
  usdtAmount?: string | null;
}

export interface Product {
  /**
   * Null for a brand the provider has never carried, whose tile the vault
   * alone puts on the storefront. `giftCardOrder.productId` is nullable for
   * the same reason and says so at greater length.
   */
  productId: number | null;
  keyword: string;
  name: string;
  category: string;
  requiresUid: boolean;
  uidLabel: string | null;
  /** Whether the provider accepts an arbitrary integer rupee amount for this product. */
  allowCustom?: boolean;
  /** Minimum custom rupee value (e.g. `"10.00"`), present when `allowCustom` is true. */
  minCustomInr?: string | null;
  /** Maximum custom rupee value (e.g. `"10000.00"`), present when `allowCustom` is true. */
  maxCustomInr?: string | null;
  packs: Pack[];
}

export interface Catalogue {
  products: Product[];
  isStale: boolean;
  syncedAt: Date | null;
}

/** Server-only: carries the cost the COMPLETED journal splits on. */
export interface PackForOrder extends Pack {
  productId: number;
  productName: string;
  /**
   * The owning product's `keyword`. The engine's create call addresses a
   * product by this string and by nothing else, so it travels down onto the
   * pack the same way `requiresUid` does — the purchase path is handed a bare
   * pack id and has no product to read it from.
   */
  keyword: string;
  costInr: string;
  /**
   * The owning product's `requires_uid`, carried down onto the pack because
   * the purchase path is handed a bare pack id and has no product to read it
   * from. `browse()` already drops UID products from the catalogue, but pack
   * ids are small sequential integers, so the purchase path has to refuse
   * one on its own rather than trust that the screen never offered it.
   */
  requiresUid: boolean;
  /**
   * The owning product's `uid_label` — the game's own name for the ID, like
   * "Free Fire Player UID" or "BGMI Character ID". Carried down for the same
   * reason as `requiresUid`: the purchase path refuses a top-up with no ID
   * and the refusal has to name the field the customer was asked for, in the
   * provider's words rather than ours. Null for a voucher.
   */
  uidLabel: string | null;
  /** True when this option represents a customer-entered custom rupee voucher. */
  isCustom?: boolean;
}

export interface CreateOrderRequest {
  /** Null when `isCustom` is true — custom orders address by keyword + amount. */
  packId: number | null;
  /** The engine's `product_keyword`. Required: it answers 422 without one. */
  productKeyword: string;
  /**
   * The provider's payable price — our cost, frozen onto the order at
   * purchase. The engine echoes this back as the amount it expects to pay
   * and refuses the order if it has drifted beyond its own tolerance, which
   * is the whole point of sending a figure we agreed to rather than letting
   * it re-derive one.
   */
  amountInr: string;
  /** True for custom-amount gift card orders (`POST /api/v1/orders` with `is_custom: true`). */
  isCustom?: boolean;
  externalOrderId: string;
  idempotencyKey: string;
  gamingUid?: string;
  /**
   * Where the engine posts the signed terminal callback. Absent means it
   * posts nowhere and the sweep is the only path; it is never sent empty.
   */
  callbackUrl?: string;
}

/**
 * How the provider actually delivered an order, in its own words
 * (`rooter_client.py` returns exactly these four strings).
 *
 * This exists because **"the order carries a player ID" does not mean "it was
 * a top-up"**. Rooter sells `free-fire-diamonds` as a Google Play redeem code
 * — the pack is literally labelled `100 Diamonds ~ 80 GPRC` — while still
 * asking for a UID, so the engine answers `VOUCHER` *with a code* for an
 * order that has a `gaming_uid`. Inferring the delivery from the UID sealed
 * three such orders with the customer's code locked away unreadably.
 *
 * - `VOUCHER` — a code was captured; it is the delivery.
 * - `DIRECT_TOPUP` — credited into the player's account; there is no code and
 *   there never will be.
 * - `DRY_RUN` — the engine returned before paying. Code-shaped placeholder.
 * - `UNKNOWN` — the engine could not tell, and said so rather than guessing.
 *   Only ever reported alongside `MANUAL_REVIEW`.
 */
export type DeliveryType = 'VOUCHER' | 'DIRECT_TOPUP' | 'DRY_RUN' | 'UNKNOWN';

const DELIVERY_TYPES: readonly string[] = [
  'VOUCHER',
  'DIRECT_TOPUP',
  'DRY_RUN',
  'UNKNOWN',
];

/**
 * Null for anything unrecognised rather than a throw: unlike `status`, no
 * ledger decision switches exhaustively on this, and {@link owesCode} already
 * falls back to the old test when it is absent. A delivery type added in a
 * later engine release should degrade to the previous behaviour, not refuse
 * the settlement of an order the provider has already paid for.
 */
export function toDeliveryType(value: unknown): DeliveryType | null {
  return typeof value === 'string' && DELIVERY_TYPES.includes(value)
    ? (value as DeliveryType)
    : null;
}

/**
 * Whether this order owed the customer a code — the question the settlement
 * guard and the reveal route both actually need.
 *
 * Falls back to the pre-`deliveryType` test (`gamingUid === null`) when the
 * provider did not say. That keeps a null delivery type behaving exactly as
 * this code did before the column existed, so an engine too old to report one
 * settles the way it always has instead of holding customer funds forever.
 */
export function owesCode(
  deliveryType: DeliveryType | null,
  gamingUid: string | null,
): boolean {
  if (deliveryType === 'DIRECT_TOPUP') return false;
  if (deliveryType === 'VOUCHER' || deliveryType === 'DRY_RUN') return true;
  return gamingUid === null;
}

export interface ProviderOrder {
  providerOrderId: string;
  state: ProviderOrderState;
  /**
   * Null when the provider did not report one — an older engine, or a read
   * path that does not serialise it. Never inferred from anything else.
   */
  deliveryType: DeliveryType | null;
  code: string | null;
  pin: string | null;
  errorCode: string | null;
}

export interface FulfilmentProvider {
  catalogue(): Promise<Catalogue>;
  packForOrder(packId: number): Promise<PackForOrder | null>;
  /**
   * Optional: resolves a live custom-amount voucher for a product whose
   * provider entry reports `allowCustom: true`. Returns `null` when custom
   * amounts are unsupported, disabled, or outside `[minCustom, maxCustom]`.
   */
  customPackForOrder?(
    keyword: string,
    amountInr: string,
  ): Promise<PackForOrder | null>;
  createOrder(req: CreateOrderRequest): Promise<ProviderOrder>;
  readOrder(providerOrderId: string): Promise<ProviderOrder>;
}
