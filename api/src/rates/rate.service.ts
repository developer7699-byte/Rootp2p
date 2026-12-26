import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Decimal, inr, inrString } from '../money/money';
import {
  fixedSettings,
  type SettingChange,
  type SettingsReader,
  type SettingsWriter,
} from '../settings/platform-settings';
import type { RateProvider } from './rate.provider';

export interface RateQuote {
  side: 'BUY' | 'SELL';
  /** The mid-market rate the customer rate was derived from. */
  referenceRate: string;
  customerRate: string;
  markupBps: number;
  provider: string;
  takenAt: Date;
}

/** What the admin pricing screen needs to show the state of the engine. */
export interface PricingState {
  manualPricingEnabled: boolean;
  buyPriceInr: string;
  sellPriceInr: string;
  /** Null when the feed is unreachable and nothing good was ever seen. */
  referenceRate: string | null;
  /** Null when manual pricing is off and the feed has nothing to price from. */
  effectiveBuyRate: string | null;
  effectiveSellRate: string | null;
  /** How far each typed price sits from the reference, in basis points. */
  buyDeviationBps: number | null;
  sellDeviationBps: number | null;
  maxDeviationBps: number;
  markupBps: number;
  provider: string;
}

/**
 * Both numbers come from the admin-editable registry, read per quote: a
 * markup change is a commercial decision, not a deploy (PRD §7).
 *
 * Manual pricing lives in that registry too, rather than in a field on this
 * service. It used to be a field, and that was wrong in three ways at once:
 * the override died on restart, two API instances disagreed about the price,
 * and nothing recorded who set it. Registry-backed, it is persistent, shared
 * and audited for free.
 */

@Injectable()
export class RateService {
  private lastGood: Decimal | null = null;

  constructor(
    private readonly provider: RateProvider,
    private readonly settings: SettingsReader & SettingsWriter = fixedSettings(),
  ) {}

  /**
   * PRD §7. An admin may price manually, bounded by the same maximum
   * deviation that guards the feed — a typed input is no more trustworthy
   * than a bad tick.
   *
   * Both prices are written as one unit: a band is only meaningful as a pair,
   * and writing them one at a time would make raising the band depend on
   * which half you typed first.
   */
  async setManualPricing(
    buyPriceInr: string,
    sellPriceInr: string,
    change: SettingChange,
  ): Promise<void> {
    const buy = inr(buyPriceInr);
    const sell = inr(sellPriceInr);

    if (!buy.gt(0) || !sell.gt(0)) {
      throw new BadRequestException(
        'A manual buy and sell price must both be above zero.',
      );
    }
    if (sell.gt(buy)) {
      throw new BadRequestException(
        `A sell price of ₹${inrString(sell)} above the buy price of ₹${inrString(buy)} is a crossed spread: the platform would lose money on every round trip.`,
      );
    }

    // Bounded against the market, not against each other. A tidy band typed a
    // decimal point out is still a tidy band.
    const reference = await this.referenceOrNull();
    for (const [label, price] of [
      ['buy', buy],
      ['sell', sell],
    ] as const) {
      const breach = await this.deviationBreach(price, reference);
      if (breach) {
        throw new BadRequestException(
          `That ${label} price is too far from the market: ${breach}`,
        );
      }
    }

    await this.settings.setMany(
      {
        'rate.manualPricingEnabled': 1,
        'rate.buyPriceInr': inrString(buy),
        'rate.sellPriceInr': inrString(sell),
      },
      change,
    );
  }

  /** Hand pricing back to the feed. The prices keep their last values. */
  async clearManualPricing(change: SettingChange): Promise<void> {
    await this.settings.setMany({ 'rate.manualPricingEnabled': 0 }, change);
  }

  /** What the admin pricing screen reads. */
  async pricingState(): Promise<PricingState> {
    const [manual, markupBps, maxDeviationBps] = await Promise.all([
      this.manual(),
      this.settings.integer('rate.markupBps'),
      this.settings.integer('rate.maxDeviationBps'),
    ]);

    const reference = await this.referenceOrNull();
    const deviation = (price: Decimal): number | null =>
      reference && reference.gt(0) && price.gt(0)
        ? Number(
            price.minus(reference).div(reference).times(10_000).toFixed(0),
          )
        : null;

    const buy = inr(await this.settings.money('rate.buyPriceInr'));
    const sell = inr(await this.settings.money('rate.sellPriceInr'));

    const factor = new Decimal(markupBps).div(10_000);
    const fromFeed = (side: 'BUY' | 'SELL') =>
      reference
        ? inrString(
            inr(
              (side === 'BUY'
                ? reference.times(new Decimal(1).plus(factor))
                : reference.times(new Decimal(1).minus(factor))
              ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
            ),
          )
        : null;

    return {
      manualPricingEnabled: manual !== null,
      buyPriceInr: inrString(buy),
      sellPriceInr: inrString(sell),
      referenceRate: reference ? inrString(reference) : null,
      effectiveBuyRate: manual ? inrString(manual.buy) : fromFeed('BUY'),
      effectiveSellRate: manual ? inrString(manual.sell) : fromFeed('SELL'),
      buyDeviationBps: manual ? deviation(manual.buy) : null,
      sellDeviationBps: manual ? deviation(manual.sell) : null,
      maxDeviationBps,
      markupBps,
      provider: manual ? 'admin-manual' : this.provider.name,
    };
  }

  /**
   * The admin-typed band, or null when manual pricing is off.
   *
   * A band that is on but unset (either price at zero) is treated as off
   * rather than as a price of ₹0 — the alternative is quoting a free USDT.
   */
  private async manual(): Promise<{ buy: Decimal; sell: Decimal } | null> {
    if ((await this.settings.integer('rate.manualPricingEnabled')) !== 1) {
      return null;
    }
    const buy = inr(await this.settings.money('rate.buyPriceInr'));
    const sell = inr(await this.settings.money('rate.sellPriceInr'));
    return buy.gt(0) && sell.gt(0) ? { buy, sell } : null;
  }

  /**
   * A read-only mid rate, for an indicative "≈ ₹" display (PRD §13.5).
   *
   * Unlike {@link quote}, it never assigns `lastGood`: a dashboard or activity
   * read must not move the §7 deviation baseline that protects real quotes,
   * and this service is a shared singleton that pricing also depends on. It
   * still honours an admin override and still rejects a non-positive or
   * out-of-bound tick, because an estimate built on a bad feed is still wrong.
   */
  async indicative(): Promise<string> {
    const manual = await this.manual();
    if (manual) {
      // The midpoint of the band, which is what this used to return when the
      // override *was* a mid. Keeps every "≈ ₹" display consistent with the
      // price the customer will actually be offered.
      return inrString(
        inr(
          manual.buy
            .plus(manual.sell)
            .div(2)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        ),
      );
    }

    const mid = inr(await this.provider.midRate());

    if (!mid.gt(0)) {
      throw new ServiceUnavailableException(
        'Pricing is unavailable: the feed returned a non-positive rate.',
      );
    }

    await this.assertWithinBound(mid, this.lastGood); // never writes lastGood

    return inrString(mid);
  }

  async quote(side: 'BUY' | 'SELL'): Promise<RateQuote> {
    const manual = await this.manual();

    if (manual) {
      const customer = side === 'BUY' ? manual.buy : manual.sell;
      // The snapshot still records what the market was, so a settled order can
      // always be read back against the day it was priced. With the feed down
      // the band's own midpoint stands in — better than no reference at all.
      const reference =
        (await this.referenceOrNull()) ??
        manual.buy.plus(manual.sell).div(2);

      return {
        side,
        referenceRate: inrString(
          inr(reference.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)),
        ),
        customerRate: inrString(customer),
        markupBps: this.realisedMarkupBps(side, reference, customer),
        provider: 'admin-manual',
        takenAt: new Date(),
      };
    }

    const mid = inr(await this.provider.midRate());

    if (!mid.gt(0)) {
      throw new ServiceUnavailableException(
        'Pricing is unavailable: the feed returned a non-positive rate.',
      );
    }

    await this.assertWithinBound(mid, this.lastGood);
    this.lastGood = mid;

    const markupBps = await this.settings.integer('rate.markupBps');
    const factor = new Decimal(markupBps).div(10_000);
    const customer =
      side === 'SELL'
        ? mid.times(new Decimal(1).minus(factor))
        : mid.times(new Decimal(1).plus(factor));

    return {
      side,
      referenceRate: inrString(mid),
      customerRate: inrString(
        inr(customer.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)),
      ),
      markupBps,
      provider: this.provider.name,
      takenAt: new Date(),
    };
  }

  /**
   * The markup a typed price actually realised, in basis points.
   *
   * This is derived rather than read from `rate.markupBps`, and that matters
   * for money, not tidiness. `QuoteService` books the platform's sell-side cut
   * as `usdtAmount × markupBps / 10000`, which is only the truth because the
   * customer rate was `mid × (1 − markupBps/10000)`. Under a typed band the
   * spread is whatever was typed, so reading the setting would credit REVENUE
   * an amount the trade never earned for as long as manual pricing stayed on.
   */
  private realisedMarkupBps(
    side: 'BUY' | 'SELL',
    reference: Decimal,
    customer: Decimal,
  ): number {
    if (!reference.gt(0)) return 0;

    const spread =
      side === 'SELL' ? reference.minus(customer) : customer.minus(reference);
    const bps = spread.div(reference).times(10_000);

    // A band sitting the wrong side of the market earns nothing rather than a
    // negative credit to REVENUE, which would be a debit and a different
    // journal entirely.
    return bps.gt(0) ? Number(bps.toFixed(0)) : 0;
  }

  /**
   * What a typed price is bounded against: the live feed, or the last rate
   * that priced an order if the feed is unreachable (Q4). Null when neither
   * exists, in which case there is nothing to deviate from and the typed price
   * stands — the same stance `assertWithinBound` has always taken on the first
   * tick of a cold process.
   */
  private async referenceOrNull(): Promise<Decimal | null> {
    try {
      const mid = inr(await this.provider.midRate());
      if (mid.gt(0)) return mid;
    } catch {
      // Fall through to the last known good.
    }
    return this.lastGood;
  }


  /**
   * Fails closed. The deviation bound is what stops a bad feed tick of ₹1,000
   * promising ₹97,000 on a 100 USDT sell. On a breach the system reports
   * pricing as unavailable rather than guessing at a safer number — a guess
   * here is still a price someone can trade against.
   */
  private async assertWithinBound(
    candidate: Decimal,
    baseline: Decimal | null,
  ): Promise<void> {
    const breach = await this.deviationBreach(candidate, baseline);
    if (breach) {
      throw new ServiceUnavailableException(`Pricing is unavailable: ${breach}`);
    }
  }

  /**
   * The bound itself, as a message rather than an exception, because the two
   * callers owe the client different answers. A bad feed tick means pricing
   * **fails closed** and is unavailable (PRD §7) — nobody can act on it. A
   * price an admin just typed is a bad request they can correct, and telling
   * them the service is unavailable would send them looking for an outage.
   */
  private async deviationBreach(
    candidate: Decimal,
    baseline: Decimal | null,
  ): Promise<string | null> {
    if (!baseline || !baseline.gt(0)) return null; // nothing to deviate from

    const maxDeviationBps = await this.settings.integer('rate.maxDeviationBps');
    const move = candidate.minus(baseline).abs().div(baseline).times(10_000);

    return move.gt(maxDeviationBps)
      ? `${inrString(candidate)} deviates ${move.toFixed(0)}bps from the last known good rate ${inrString(baseline)}, beyond the ${maxDeviationBps}bps bound.`
      : null;
  }
}
