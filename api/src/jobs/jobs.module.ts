import { Logger, Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { CHAIN_SERVICES, type ChainServices } from '../chain/chain.module';
import { P2pModule } from '../p2p/p2p.module';
import { EmailOtpService } from '../auth/v1/email-otp.service';
import { DeliveryService } from '../notifications/delivery.service';
import { V1Module } from '../v1/v1.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TimeoutService } from '../p2p/timeout.service';
import { RechargeModule } from '../recharge/recharge.module';
import { RechargeSettlementService } from '../recharge/recharge-settlement.service';
import { StoreModule } from '../store/store.module';
import { errorName, StoreSettlementService } from '../store/settlement.service';
import { SourcingService } from '../store/sourcing.service';
import { VaultService } from '../store/vault.service';
import { RateAlertService } from '../rate-alerts/rate-alert.service';
import { RateAlertsModule } from '../rate-alerts/rate-alerts.module';
import { JobsService, type JobTargets } from './jobs.service';

const log = new Logger('JobsModule');

/**
 * The slice of a settlement service a sweep actually needs. Both
 * `StoreSettlementService` and `RechargeSettlementService` satisfy it, which
 * is what lets `sweepStoreOrders` serve them both — the two are different
 * tables and different journals, but "list what is unfinished, advance each
 * one, never let one failure cost the rest their turn" is the same loop.
 */
interface StoreSettlement {
  pending(limit: number): Promise<Array<{ id: string }>>;
  advance(orderId: string): Promise<unknown>;
}

interface StoreOrderLogger {
  error(message: string): void;
}

/**
 * `JobTargets.pollStoreOrders`'s real work (`settlement.service.ts` has the
 * full story on why submission lives inside `advance`). A rejection on one
 * order — a provider timeout, a network error, a row that cannot be
 * submitted — must not cost every order behind it its turn this tick:
 * isolated here, logged, and the sweep moves on.
 *
 * No backoff, no circuit breaker, no escalation on a repeatedly-failing
 * order. A real operational gap, but nobody has decided how many failures
 * justify an alert, so this only ever logs and retries on the next sweep.
 */
export async function sweepStoreOrders(
  settlement: StoreSettlement,
  logger: StoreOrderLogger,
  /** What the log line calls these rows. The loop is identical either way. */
  label = 'Store order',
): Promise<void> {
  // Twenty, not fifty. Since the signed callback became the settling path
  // this sweep catches stragglers — an order whose webhook never arrived, or
  // one still unsubmitted — and a batch that size keeps one tick short enough
  // that it cannot still be running when the next fires.
  const orders = await settlement.pending(20);
  for (const order of orders) {
    try {
      await settlement.advance(order.id);
    } catch (err) {
      // The name, never the message: `advance()` runs database statements,
      // and a Drizzle error's message embeds the bound parameters it was
      // given — `provider_cost_inr` among them. The order id is what makes
      // the failure findable; the message would only make the log a second
      // home for the cost book.
      logger.error(
        `${label} ${order.id} could not be advanced (${errorName(err)}).`,
      );
    }
  }
}

/**
 * Nothing in §6.9 or §8.2 happens unless something calls it. This is that
 * something — and it is deliberately the only place that knows how often.
 */
@Module({
  imports: [
    ScheduleModule.forRoot(),
    P2pModule,
    NotificationsModule,
    V1Module,
    StoreModule,
    RechargeModule,
    RateAlertsModule,
  ],
  providers: [
    {
      provide: JobsService,
      useFactory: (
        chain: ChainServices | null,
        timeouts: TimeoutService,
        delivery: DeliveryService,
        otp: EmailOtpService,
        settlement: StoreSettlementService,
        sourcing: SourcingService,
        vault: VaultService,
        recharges: RechargeSettlementService,
        rateAlerts: RateAlertService,
      ) => {
        const targets: JobTargets = {
          // The order clocks need no chain, and they are the ones that
          // return escrowed funds — they run wherever the API runs.
          expireOrders: async () => {
            await timeouts.sweep();
          },
          // Tier 3's clocks: an order nobody took, a desk that missed its
          // window, a delivered code whose complaint window has passed.
          sweepGiftCardSourcing: async () => {
            await sourcing.sweep(Date.now());
          },
          vaultHousekeeping: async () => {
            await vault.housekeep();
          },
          scanDeposits: async () => {
            if (chain?.watcher) await chain.watcher.scanOnce();
          },
          sweepDeposits: async () => {
            if (!chain?.sweeps) return;
            if (chain.watcher) await chain.watcher.scanOnce();
            // BSC finalizes faster than an RPC round-trip; allow a small lag
            // after scanning so the sweeper does not skip every tick.
            await chain.sweeps.sweepOnce({ maxBlockLag: 20n });
          },
          // A process with no chain configured cannot broadcast, and an
          // approved withdrawal simply waits for one that can.
          sendPayouts: async () => {
            if (chain?.payouts) await chain.payouts.sendApproved();
          },
          // PRD §13.1. The service logs the drift itself; a process with no
          // chain has nothing to reconcile against and stays quiet.
          reconcile: async () => {
            if (chain?.reconciliation) await chain.reconciliation.check();
          },
          deliverNotifications: async () => {
            await delivery.deliverOnce();
          },
          purgeOtpChallenges: async () => {
            await otp.purgeOlderThan();
          },
          sweepRateAlerts: async () => {
            await rateAlerts.sweep();
          },
          pollStoreOrders: () => sweepStoreOrders(settlement, log),
          // The same loop over a different table. Unlike the store sweep this
          // one is the settling path rather than a safety net, because
          // A1Topup's callback is unsigned and settles nothing.
          pollRechargeOrders: () =>
            sweepStoreOrders(recharges, log, 'Recharge'),
        };
        return new JobsService(targets, {
          // Off unless asked for, so a migration or a script never starts
          // watching a chain by accident.
          enabled: process.env.JOBS_ENABLED === 'true',
        });
      },
      inject: [
        CHAIN_SERVICES,
        TimeoutService,
        DeliveryService,
        EmailOtpService,
        StoreSettlementService,
        SourcingService,
        VaultService,
        RechargeSettlementService,
        RateAlertService,
      ],
    },
  ],
  exports: [JobsService],
})
export class JobsModule {}
