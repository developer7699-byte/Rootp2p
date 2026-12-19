import { Inject, Injectable } from '@nestjs/common';
import { Decimal, inr, inrString, usdtString } from '../money/money';
import {
  CatalogueService,
  usdtForInr,
  type BrowseResult,
} from './catalogue.service';
import type { Pack, PackForOrder, Product } from './fulfilment.port';
import {
  customOptionIdFor,
  optionIdFor,
  parseOptionId,
  VAULT_STOCK_READER,
  type VaultOption,
  type VaultStockReader,
} from './vault.port';

/**
 * Everything the purchase path needs to sell one option, from both sources
 * at once.
 *
 * Deliberately not a `PackForOrder`. A `PackForOrder` describes a provider
 * pack, and the router's whole job is that an option may be served by the
 * vault, by the provider, or by either — so the two views travel side by
 * side and the router picks. `provider` is null when the provider cannot
 * serve this option at all (it never carried it, or it cannot be asked just
 * now); `vaultAvailable` is zero when our own stock cannot.
 */
export interface OptionForOrder {
  optionId: string;
  /**
   * The vault brand this option would be claimed from, or null when we hold
   * no stock of it at all. Null is the router's own signal that there is
   * nothing of ours to try — it never has to ask the vault to find out.
   */
  vaultBrandId: string | null;
  brandSlug: string;
  faceValueInr: string;
  /** The customer price, already capped the same way `browse` capped it. */
  priceInr: string;
  label: string;
  productName: string;
  requiresUid: boolean;
  uidLabel: string | null;
  vaultAvailable: number;
  provider: PackForOrder | null;
}

/**
 * The storefront: the catalogue and our own vault, merged into one shelf.
 *
 * This is a layer above `CatalogueService` rather than a change inside it,
 * for a reason that is not only about wiring. `VaultService` calls
 * `catalogue.browse()` to read **the provider's** price when it prices a new
 * batch (rule 17). If `browse()` were the merged view, the vault would be
 * pricing its own stock against a figure its own stock had already moved,
 * and the first batch loaded would drag every later batch's default price
 * with it. `CatalogueService.browse()` therefore stays the provider's view,
 * permanently, and the merge lives here.
 *
 * Nothing in the response says which source serves an option. That is the
 * point of the merge (decision rule 2): a customer buys a card and gets a
 * working code, and whose shelf it came off is our business.
 */
@Injectable()
export class StorefrontService {
  constructor(
    private readonly catalogue: CatalogueService,
    @Inject(VAULT_STOCK_READER) private readonly vault: VaultStockReader,
  ) {}

  async browse(now: number = Date.now()): Promise<BrowseResult> {
    const base = await this.catalogue.browse(now);
    const stock = await this.vault.stockFor(now);
    const rate = await this.catalogue.indicativeRate();

    const byBrand = groupBySlug(stock);

    const merged = base.products.map((product) => {
      // `syncFromCatalogue` sets `slug = product.keyword`, so a shared brand
      // is found by the keyword alone — no registry read on a browse path.
      const options = byBrand.get(product.keyword) ?? [];
      byBrand.delete(product.keyword);
      return this.mergeProduct(product, options, rate);
    });

    // Whatever is left is a brand the provider has never carried. It renders
    // as a tile of its own, which is the outage this slice was argued from:
    // when the provider is UNREACHABLE `base.products` is empty and these
    // are the entire shelf, rather than the shelf being empty.
    const vaultOnly = [...byBrand.values()].map((options) =>
      this.vaultOnlyProduct(options, rate),
    );

    return { ...base, products: [...merged, ...vaultOnly] };
  }

  /**
   * One option, resolved for the purchase path.
   *
   * The provider half is read **live** (`packForOrder`), never from the
   * browse cache, for the reason `CatalogueService.packForOrder` already
   * gives: a cost served from a 30-minute-old catalogue is a cost the
   * settlement journal would split on after the provider changed it. The
   * vault half is read live too, because stock moves on every sale.
   */
  /**
   * Server-computed quote for a custom-amount voucher on a provider product
   * with `allowCustom: true`. Keeps all rupee and USDT math strictly
   * server-side (PRD §5.1) with zero cost fields exposed.
   */
  async customQuote(
    keyword: string,
    amountInr: string,
    now: number = Date.now(),
  ): Promise<{
    optionId: string;
    label: string;
    faceValueInr: string;
    priceInr: string;
    usdtAmount: string | null;
  } | null> {
    const cleanKeyword = keyword.trim().toLowerCase();
    const cleanAmount = amountInr.trim();
    if (!cleanKeyword || !/^\d+$/.test(cleanAmount)) return null;
    const pack = await this.catalogue.customPackForOrder(
      cleanKeyword,
      cleanAmount,
      now,
    );
    if (!pack) return null;
    const rate = await this.catalogue.indicativeRate();
    const usdtAmount = rate
      ? usdtString(usdtForInr(inr(pack.priceInr), rate))
      : null;
    return {
      optionId: customOptionIdFor(cleanKeyword, cleanAmount),
      label: pack.label,
      faceValueInr: pack.faceValueInr,
      priceInr: pack.priceInr,
      usdtAmount,
    };
  }

  async packForOption(
    optionId: string,
    now: number = Date.now(),
  ): Promise<OptionForOrder | null> {
    const parsed = parseOptionId(optionId);
    if (!parsed) return null;
    const { brandSlug, faceValueInr, packId, isCustom } = parsed;

    const face = this.parseFace(faceValueInr);
    if (!face) return null;

    if (isCustom) {
      const provider = await this.catalogue.customPackForOrder(
        brandSlug,
        face.toFixed(0),
        now,
      );
      if (!provider) return null;
      return {
        optionId: customOptionIdFor(brandSlug, face.toFixed(0)),
        vaultBrandId: null,
        brandSlug,
        faceValueInr: provider.faceValueInr,
        priceInr: provider.priceInr,
        label: provider.label,
        productName: provider.productName,
        requiresUid: provider.requiresUid,
        uidLabel: provider.uidLabel,
        vaultAvailable: 0,
        provider,
      };
    }

    // A pinned packId (used when a product sells multiple distinct plans at
    // the same face value, e.g. youtube-premium Student vs Premium Lite at
    // ₹89) must resolve to that exact provider pack and must not silently
    // substitute an unrelated generic vault card for the same face value.
    const stock =
      packId !== null
        ? undefined
        : (await this.vault.stockFor(now)).find(
            (o) => o.brandSlug === brandSlug && inr(o.faceValueInr).eq(face),
          );

    // The cached catalogue is used only to turn an option into a pack id —
    // identity, which does not go stale the way a price does. Read through
    // `productByKeyword` rather than `browse` deliberately: `browse` hides
    // top-ups while `giftcard.topupsEnabled` is off, and an option the
    // purchase path must refuse by name is an option it first has to be
    // able to resolve. The pack itself is then fetched live.
    const cached = await this.catalogue.productByKeyword(brandSlug, now);
    const cachedPack =
      packId !== null
        ? cached?.packs.find(
            (p) => p.packId === packId && inr(p.faceValueInr).eq(face),
          )
        : cached?.packs.find((p) => inr(p.faceValueInr).eq(face));
    const provider =
      cachedPack?.packId == null
        ? null
        : await this.catalogue.packForOrder(cachedPack.packId, now);

    if (!stock && !provider) return null;

    const priceInr = cheapest(stock?.priceInr, provider?.priceInr);
    if (!priceInr) return null;

    return {
      optionId: optionIdFor(brandSlug, inrString(face), packId),
      vaultBrandId: stock?.brandId ?? null,
      brandSlug,
      faceValueInr: inrString(face),
      priceInr,
      label: provider?.label ?? label(face),
      productName: provider?.productName ?? stock!.brandName,
      requiresUid: provider?.requiresUid ?? false,
      uidLabel: provider?.uidLabel ?? null,
      vaultAvailable: stock?.available ?? 0,
      provider,
    };
  }

  /** A brand both sources carry: the union of their denominations. */
  private mergeProduct(
    product: Product,
    options: VaultOption[],
    rate: Decimal | null,
  ): Product {
    const unmatched = new Set(options);

    // Count how many provider packs share each normalized face value. When a
    // product sells multiple distinct plans at the same face value (e.g.
    // youtube-premium Student ₹89 vs Premium Lite ₹89), pin each pack to its
    // real provider packId so optionIds never collide and every purchase hits
    // the exact plan endpoint.
    const faceCounts = new Map<string, number>();
    for (const pack of product.packs) {
      const key = inrString(inr(pack.faceValueInr));
      faceCounts.set(key, (faceCounts.get(key) ?? 0) + 1);
    }

    const packs = product.packs.map((pack) => {
      const face = inr(pack.faceValueInr);
      const hasCollision = (faceCounts.get(inrString(face)) ?? 0) > 1;
      const match = hasCollision
        ? undefined
        : options.find((o) => inr(o.faceValueInr).eq(face));
      if (match) unmatched.delete(match);

      // Rule 17 caps a vault price at the provider's when the stock is
      // loaded, but the provider's price moves afterwards and rule 12 still
      // sends the sale to the vault — so the cap is re-applied here, on
      // every render. Only the price is capped; the sale still comes from
      // whichever source rule 12 picks.
      const priceInr = cheapest(match?.priceInr, pack.priceInr)!;

      return this.priced(
        {
          ...pack,
          priceInr,
          inStock: pack.inStock || (match?.available ?? 0) > 0,
        },
        product.keyword,
        rate,
        hasCollision ? pack.packId : null,
      );
    });

    // A denomination only we hold, on a brand the provider also carries.
    const extra = [...unmatched].map((o) =>
      this.priced(vaultPack(o), product.keyword, rate),
    );

    return { ...product, packs: [...packs, ...extra] };
  }

  /** A brand the provider has never carried. */
  private vaultOnlyProduct(
    options: VaultOption[],
    rate: Decimal | null,
  ): Product {
    const [first] = options;
    return {
      productId: null,
      keyword: first.brandSlug,
      name: first.brandName,
      category: first.category,
      requiresUid: false,
      uidLabel: null,
      packs: options.map((o) =>
        this.priced(vaultPack(o), first.brandSlug, rate),
      ),
    };
  }

  /**
   * Stamps the option id on, and recomputes the indicative USDT figure from
   * the merged price.
   *
   * Recomputed rather than carried through from `CatalogueService`, because
   * a capped price makes the figure that service computed wrong — it was
   * derived from the provider's price, which is no longer the one being
   * shown. One rate for the whole response, so every pack in a render either
   * gets a figure or none of them do; a null rate is never a fallback
   * number.
   */
  private priced(
    pack: Pack,
    brandSlug: string,
    rate: Decimal | null,
    packIdOverride?: number | null,
  ): Pack {
    return {
      ...pack,
      optionId: optionIdFor(brandSlug, pack.faceValueInr, packIdOverride),
      usdtAmount: rate
        ? usdtString(usdtForInr(inr(pack.priceInr), rate))
        : null,
    };
  }

  private parseFace(faceValueInr: string): Decimal | null {
    try {
      return inr(faceValueInr);
    } catch {
      return null;
    }
  }
}

/** Our own label, built from the face value — never the provider's string. */
function label(face: Decimal): string {
  return `₹${inrString(face)}`;
}

function vaultPack(option: VaultOption): Pack {
  return {
    packId: null,
    label: label(inr(option.faceValueInr)),
    faceValueInr: option.faceValueInr,
    priceInr: option.priceInr,
    inStock: option.available > 0,
  };
}

/** The lower of two rupee prices, with either side possibly absent. */
function cheapest(a: string | undefined, b: string | undefined): string | null {
  if (a === undefined) return b ?? null;
  if (b === undefined) return a;
  return inr(a).lte(inr(b)) ? a : b;
}

function groupBySlug(options: VaultOption[]): Map<string, VaultOption[]> {
  const byBrand = new Map<string, VaultOption[]>();
  for (const option of options) {
    const list = byBrand.get(option.brandSlug);
    if (list) list.push(option);
    else byBrand.set(option.brandSlug, [option]);
  }
  return byBrand;
}
