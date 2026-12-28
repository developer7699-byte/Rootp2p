import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';

/** What the scheduler drives. Each one is already idempotent on its own. */
export interface JobTargets {
  scanDeposits(): Promise<void>;
  expireOrders(): Promise<void>;
  sweepDeposits(): Promise<void>;
  /**
   * PRD §8.2. Broadcasts every withdrawal already approved. Nothing else
   * does: approval only reserves the money, and the payout is what moves it.
   */
  sendPayouts(): Promise<void>;
  /** PRD §13.1. Daily, because it reads every deposit address from the chain. */
  reconcile(): Promise<void>;
  /** PRD §10. Drains the email copies the money transactions queued. */
  deliverNotifications(): Promise<void>;
  /** PRD §13.1. Drops spent sign-in challenges past the retention window. */
  purgeOtpChallenges(): Promise<void>;
  /** Fires every price alert the rate has crossed, and disarms it. */
  sweepRateAlerts(): Promise<void>;
  /**
   * 2026-12-05 rule 9. Until the provider webhook has a signing secret, this
   * is the only thing that ever moves a gift card order off PENDING — so it
   * carries the settlement for every order the sweep reads, one at a time.
   */
  pollStoreOrders(): Promise<void>;
  /**
   * The recharge equivalent of `pollStoreOrders`, and a harder requirement.
   *
   * A1Topup's callback carries no signature at all, so it is only ever a
   * doorbell — this sweep calling `/status` is the sole authority on whether
   * a recharge happened. Where `pollStoreOrders` is a safety net behind a
   * signed webhook, this one is the settling path itself.
   */
  pollRechargeOrders(): Promise<void>;
  /**
   * Tier 3's three clocks: an order nobody took, a desk that missed its
   * delivery window, and a delivered code whose complaint window has passed.
   * Only ever refunds or releases — a clock never advances money to anyone
   * (PRD §6.9).
   */
  sweepGiftCardSourcing(): Promise<void>;
  /**
   * The vault's daily tidy: mark stock that has gone past selling, and warn
   * a SUPER_ADMIN before a brand runs out. Marks, never destroys (rule 19).
   */
  vaultHousekeeping(): Promise<void>;
}

export interface JobsConfig {
  /**
   * Off for tests, migrations and one-off scripts. A process that only meant
   * to run a migration should not start watching a chain.
   */
  enabled: boolean;
}

interface JobLogger {
  error(message: string): void;
}

/**
 * The clocks (PRD §6.9, §8.2, §8.3).
 *
 * Every job here fails silently when it stops: a watcher that died looks
 * exactly like a chain with no deposits, and an expiry sweep that died looks
 * exactly like a desk with no stale orders. So each run is logged on failure
 * and never allowed to overlap itself — two watchers scanning one range race
 * for the same journal keys, and two sweeps can spend the same gas twice.
 */
@Injectable()
export class JobsService {
  private readonly running = new Set<string>();

  constructor(
    private readonly targets: JobTargets,
    private readonly config: JobsConfig,
    private readonly log: JobLogger = new Logger(JobsService.name),
  ) {}

  /**
   * Finality is 1–2 s, but every pass is an `eth_getLogs` against a metered
   * endpoint (docs/DEPENDENCIES.md §2.1) and a slower scan costs a customer
   * only waiting — so this is the interval a deposit waits on.
   */
  @Interval(45_000)
  scanDeposits(): Promise<void> {
    return this.run('deposits', () => this.targets.scanDeposits());
  }

  /** PRD §6.9's windows are minutes; checking every half minute is enough. */
  @Interval(30_000)
  expireOrders(): Promise<void> {
    return this.run('orders', () => this.targets.expireOrders());
  }

  /**
   * Tier 3's windows are minutes and a customer is watching one of them, so
   * this runs at the same cadence as the P2P clocks rather than the slower
   * housekeeping ones.
   */
  @Interval(30_000)
  sweepGiftCardSourcing(): Promise<void> {
    return this.run('giftcard-sourcing', () =>
      this.targets.sweepGiftCardSourcing(),
    );
  }

  /**
   * Nobody is waiting on this. The claim query applies the expiry floor
   * itself, so a card crossing it stops selling the same instant — this run
   * only brings the stored status and the stock counts into line with what
   * the claim would already do.
   */
  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  vaultHousekeeping(): Promise<void> {
    return this.run('vault', () => this.targets.vaultHousekeeping());
  }

  /** Sweeping is housekeeping, not a user-facing clock. */
  @Cron(CronExpression.EVERY_5_MINUTES)
  sweepDeposits(): Promise<void> {
    return this.run('sweeps', () => this.targets.sweepDeposits());
  }

  /**
   * PRD §8.2. The only thing that broadcasts an approved withdrawal, so a
   * user-facing cadence rather than a housekeeping one: until this runs the
   * money is debited, locked, and going nowhere.
   */
  @Interval(30_000)
  sendPayouts(): Promise<void> {
    return this.run('payouts', () => this.targets.sendPayouts());
  }

  /**
   * PRD §10. The in-app copy was delivered the moment its journal committed;
   * this is only the email leg, and a receipt is not a countdown.
   */
  @Interval(15_000)
  deliverNotifications(): Promise<void> {
    return this.run('notifications', () => this.targets.deliverNotifications());
  }

  /**
   * PRD §13.1. Daily is generous: the table grows by a row per sign-in and
   * the window is measured in weeks.
   */
  /**
   * A price alert is news, not a countdown, and the rate provider is a
   * third party we pay per call. A minute is close enough to "now" for
   * somebody watching a price, and sixty times an hour is a cost we can
   * state.
   */
  @Interval(60_000)
  sweepRateAlerts(): Promise<void> {
    return this.run('rate-alerts', () => this.targets.sweepRateAlerts());
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  purgeOtpChallenges(): Promise<void> {
    return this.run('otp-purge', () => this.targets.purgeOtpChallenges());
  }

  /**
   * The safety net, no longer the normal path.
   *
   * Since the engine came in-house we hold the signing secret, so an order
   * settles from its signed callback within a second of the engine finishing
   * (`InternalController.orderCallback`). This sweep stays **enabled
   * regardless**, and that is the whole point of it: a `ROOTER_WEBHOOK_SECRET`
   * that does not match the engine's fails *silently* — every callback is
   * refused with a 401 the engine logs and we never see — and this clock is
   * what makes that a delay of a minute rather than an order stuck in PENDING
   * with the customer's USDT locked behind it.
   *
   * Fifteen seconds, not a minute. The purchase now submits immediately and
   * the signed callback still settles the ordinary case, but this clock is
   * what starts an order whose immediate submit failed and what reads back
   * an order whose callback never arrived. A minute on that path is the wait
   * the customer sees as a gift card that never shows up.
   */
  @Interval(15_000)
  pollStoreOrders(): Promise<void> {
    return this.run('store-orders', () => this.targets.pollStoreOrders());
  }

  /**
   * Every thirty seconds, not sixty.
   *
   * `pollStoreOrders` can settle from the signed callback, and its own sweep
   * is the faster safety net behind that. Recharge has no such callback — A1Topup's is unsigned and
   * therefore believed about nothing — so this interval *is* how fast a
   * customer learns their recharge landed, and their money sits in `LOCKED`
   * until it does.
   *
   * Thirty seconds rather than fifteen because a pending recharge resolves in
   * about a minute at the operator, so a faster clock would only mean more
   * `/status` calls returning `Pending`.
   */
  @Interval(30_000)
  pollRechargeOrders(): Promise<void> {
    return this.run('recharge-orders', () => this.targets.pollRechargeOrders());
  }

  /**
   * PRD §13.1 and §13.3. Daily rather than often: it reads every deposit
   * address from the chain, and §15 item 7 measures a clean run in days.
   * The report itself logs the drift — this only has to make sure the
   * question gets asked.
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  reconcile(): Promise<void> {
    return this.run('reconciliation', () => this.targets.reconcile());
  }

  private async run(name: string, work: () => Promise<void>): Promise<void> {
    if (!this.config.enabled) return;
    if (this.running.has(name)) return;

    this.running.add(name);
    try {
      await work();
    } catch (err) {
      // Never rethrow: an unhandled rejection in a timer takes the process
      // down, and the next tick is the recovery path.
      this.log.error(
        `Scheduled job "${name}" failed: ${(err as Error).message}`,
      );
    } finally {
      this.running.delete(name);
    }
  }
}
