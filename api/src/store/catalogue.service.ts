import {
  inr,
  inrString,
  payableUp,
  payoutDown,
  usdt,
  usdtString,
  Decimal,
} from '../money/money';
import { RateService } from '../rates/rate.service';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import type {
  FulfilmentProvider,
  Catalogue,
  PackForOrder,
  Product,
} from './fulfilment.port';

export type ProviderReachability = 'OK' | 'GRACE' | 'UNREACHABLE';

/** Browser-safe: `products` is already filtered and carries no cost field. */
export interface BrowseResult {
  products: Product[];
  reachability: ProviderReachability;
  isStale: boolean;
  servedAt: Date;
}

/**
 * The one function in the system that turns a provider price into the price
 * a customer is quoted, and the reason it is exported rather than private:
 * the listing path and the purchase path must not be able to disagree. A
 * markup applied at `buy` but not at `browse` would show every shopper the
 * raw price, then refuse the purchase on the price echo, then re-render the
 * same raw price — an unbreakable refusal loop that only appears the day an
 * operator sets the setting away from its default.
 *
 * `giftcard.markupBps` is deliberately not `rate.markupBps`. A provider gift
 * card already carries its margin inside the price it quotes, so applying
 * the P2P rate markup on top would charge the customer twice for the same
 * spread. Rounding is UP, the standard for a payable, so the platform is
 * never short by a sub-paisa.
 */
export function customerPriceInr(
  providerPriceInr: string,
  markupBps: number,
): string {
  const factor = new Decimal(1).plus(new Decimal(markupBps).div(10_000));
  return inrString(
    inr(payableUp(inr(providerPriceInr).times(factor), 2).value),
  );
}

/**
 * `payoutDown(priceInr / rate, 18)` — the identical formula and rounding
 * direction `PurchaseService.usdtFor` applies at submit time (it calls this
 * same function). A catalogue figure and the amount a purchase actually
 * locks therefore agree to the digit whenever the rate has not moved
 * between the two, which is the whole point of showing one before the tap.
 */
export function usdtForInr(priceInr: Decimal, rate: Decimal): Decimal {
  return usdt(payoutDown(priceInr.div(rate), 18).value);
}

const CACHE_TTL_MS = 60_000;
const GRACE_MS = 30 * 60_000;

/**
 * The seam that absorbed the 2026-12-10 outage: the provider's deployment
 * vanished mid-afternoon, every path including `/openapi.json` started
 * answering Railway's own 404, and it is still down. Browsing survives that
 * for 30 minutes on the last catalogue this service managed to fetch; buying
 * does not, because a PackForOrder served from a stale catalogue could carry
 * a cost figure the provider has since changed.
 *
 * Cache lives in an instance field, the same shape as `RateService.lastGood`
 * — the plan's "Redis is already in use" was wrong (nothing in `api/src`
 * reads `REDIS_URL`), and a single API instance (`p2p.gateway.ts:51`) needs
 * nothing more than process memory.
 */
export class CatalogueService {
  private cached: Catalogue | null = null;
  /** When the last fetch attempt (success or failure) happened — gates the 60s TTL. */
  private lastAttemptAt: number | null = null;
  /** When the provider last answered successfully — the grace window runs from here. */
  private lastSuccessAt: number | null = null;
  /** Flips true the instant a fetch fails; cleared the instant one succeeds. */
  private failed = false;

  constructor(
    private readonly provider: FulfilmentProvider,
    private readonly rates: RateService,
    private readonly settings: SettingsReader = fixedSettings(),
  ) {}

  async browse(now: number = Date.now()): Promise<BrowseResult> {
    await this.ensureFresh(now);

    const reachability = this.reachability(now);
    const markupBps = await this.settings.integer('giftcard.markupBps');
    /**
     * Game top-ups are sold only while this is on, and while it is off they
     * are not merely unbuyable but invisible — one switch for both, so a
     * customer can never meet a tile the screen cannot complete (round
     * `store-slice2-topups-r3` Q2). The purchase path refuses a `requiresUid`
     * pack on the same setting, because pack ids are small sequential
     * integers and a capability holder can post one this filter never served.
     */
    const topupsEnabled =
      (await this.settings.integer('giftcard.topupsEnabled')) > 0;
    // One rate for the whole response: every pack in this render either
    // gets an indicative USDT figure or none of them do, which is what lets
    // the browser disable buying for the render as a whole rather than
    // pack-by-pack.
    const rate = await this.indicativeRate();
    const products =
      reachability === 'UNREACHABLE'
        ? []
        : (this.cached?.products ?? [])
            .filter((p) => topupsEnabled || !p.requiresUid)
            .map((p) => this.priced(p, markupBps, rate));

    // Two different facts, both folded into one flag the browser can act on:
    // our own reachability (could we reach the provider just now?) and the
    // provider's own `sync_status.is_stale` on the catalogue it last handed
    // us (is *its* sync fresh?). A provider that is perfectly reachable but
    // whose own sync has fallen behind must still show stale — reachability
    // alone would silently hide that.
    const isStale = reachability !== 'OK' || Boolean(this.cached?.isStale);

    return { products, reachability, isStale, servedAt: new Date(now) };
  }

  /**
   * The cached product carrying this keyword, or null.
   *
   * **Identity, not display.** Unlike `browse`, this applies neither the
   * `giftcard.topupsEnabled` filter nor the reachability gate: an option id
   * has to be resolvable to the pack it names even when the screen would not
   * show that product right now, because the purchase path repeats the
   * top-up gate itself and must be able to say *which* product it is
   * refusing. A price is never served from here — only an id, which is the
   * one thing about a catalogue entry that does not go stale. The live
   * `packForOrder` call is still what confirms a price.
   */
  async productByKeyword(
    keyword: string,
    now: number = Date.now(),
  ): Promise<Product | null> {
    await this.ensureFresh(now);
    return this.cached?.products.find((p) => p.keyword === keyword) ?? null;
  }

  async packForOrder(
    packId: number,
    now: number = Date.now(),
  ): Promise<PackForOrder | null> {
    // Same freshness check as browse(): a provider that has gone quiet since
    // the last browse must still be caught here, not just where browsing
    // happens to have last looked.
    await this.ensureFresh(now);
    if (this.reachability(now) === 'UNREACHABLE') return null;

    // The attempt is still made during GRACE — a provider can recover inside
    // the window, and a shopper who can be served should be. What must not
    // happen is the failure escaping: the adapter throws a plain `Error`,
    // which is not an `HttpException`, so Nest would answer 500 and report a
    // dead provider as our own fault. `null` is the one answer this method's
    // caller already knows how to turn into the 503 it has ready.
    const pack = await this.providerPack(packId);
    if (!pack) return null;

    // Through the same function `browse()` used, so the figure the purchase
    // echoes against is by construction the figure the screen showed.
    // `costInr` is untouched: it is what we pay, not what we charge.
    const markupBps = await this.settings.integer('giftcard.markupBps');
    return { ...pack, priceInr: customerPriceInr(pack.priceInr, markupBps) };
  }

  /**
   * Resolves a custom-amount voucher live against the provider, applying the
   * same `giftcard.markupBps` as fixed packs so quote and buy never disagree.
   */
  async customPackForOrder(
    keyword: string,
    amountInr: string,
    now: number = Date.now(),
  ): Promise<PackForOrder | null> {
    await this.ensureFresh(now);
    if (this.reachability(now) === 'UNREACHABLE') return null;
    if (!this.provider.customPackForOrder) return null;

    let pack: PackForOrder | null = null;
    try {
      pack = await this.provider.customPackForOrder(keyword, amountInr);
    } catch {
      return null;
    }
    if (!pack) return null;

    const markupBps = await this.settings.integer('giftcard.markupBps');
    return { ...pack, priceInr: customerPriceInr(pack.priceInr, markupBps) };
  }

  /**
   * The live per-pack read, with the provider's own failure turned into
   * `null`. Nothing is swallowed that a caller could act on differently: a
   * pack the provider does not sell and a provider that cannot be asked are
   * both "no price can be confirmed right now", and the purchase path
   * refuses both the same way.
   */
  private async providerPack(packId: number): Promise<PackForOrder | null> {
    try {
      return await this.provider.packForOrder(packId);
    } catch {
      return null;
    }
  }

  /** A product with every pack repriced for the customer. Never mutates the cache. */
  private priced(
    product: Product,
    markupBps: number,
    rate: Decimal | null,
  ): Product {
    return {
      ...product,
      packs: product.packs.map((pack) => {
        const priceInr = customerPriceInr(pack.priceInr, markupBps);
        return {
          ...pack,
          priceInr,
          usdtAmount: rate ? usdtString(usdtForInr(inr(priceInr), rate)) : null,
        };
      }),
    };
  }

  /**
   * A read-only look at the rate for catalogue display.
   * `RateService.indicative()` never writes `lastGood`, so browsing cannot
   * move the deviation baseline a real purchase's `quote('SELL')` checks
   * against — only a purchase itself may do that. `null` here, not a
   * fallback rate, is what lets `browse()` serve a render with no USDT
   * figure at all rather than a wrong one.
   */
  /**
   * Public because `StorefrontService` recomputes every pack's USDT figure
   * off the merged price and must use the same rate this service used, so a
   * render cannot show two packs priced at two different instants.
   */
  async indicativeRate(): Promise<Decimal | null> {
    try {
      const mid = inr(await this.rates.indicative());
      return mid.gt(0) ? mid : null;
    } catch {
      return null;
    }
  }

  /**
   * The first failed fetch flips this away from OK immediately — the grace
   * period below governs what `browse()` serves, never what is reported.
   */
  reachability(now: number = Date.now()): ProviderReachability {
    if (!this.failed) return 'OK';
    if (this.lastSuccessAt !== null && now - this.lastSuccessAt <= GRACE_MS)
      return 'GRACE';
    return 'UNREACHABLE';
  }

  private async ensureFresh(now: number): Promise<void> {
    if (
      this.lastAttemptAt !== null &&
      now - this.lastAttemptAt < CACHE_TTL_MS
    ) {
      return; // still within the 60s TTL, whether the last attempt succeeded or not
    }

    try {
      this.cached = await this.provider.catalogue();
      this.lastAttemptAt = now;
      this.lastSuccessAt = now;
      this.failed = false;
    } catch {
      // Keep the last good catalogue in `this.cached` untouched. Record the
      // attempt so the outage doesn't retry on every single call, but leave
      // `lastSuccessAt` alone — it's the clock the grace period reads.
      this.lastAttemptAt = now;
      this.failed = true;
    }
  }
}
