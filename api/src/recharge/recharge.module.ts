import { Logger, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { CapabilityModule } from '../capability/capability.module';
import { CapabilityService } from '../capability/capability.service';
import { DbService } from '../db/db.service';
import { AccountService, DRIZZLE } from '../ledger/account.service';
import { LedgerModule } from '../ledger/ledger.module';
import { PostingService } from '../ledger/posting.service';
import { NotificationService } from '../notifications/notification.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { RateModule } from '../rates/rate.module';
import { RateService } from '../rates/rate.service';
import {
  A1PlanAdapter,
  PLAN_SANDBOX_BASE_URL,
  PLAN_SANDBOX_PWD,
  PLAN_SANDBOX_USERNAME,
} from './a1plan.adapter';
import { WhitelistFallbackPlanProvider } from './plan-fallback';
import { A1TopupAdapter, SANDBOX_BASE_URL } from './a1topup.adapter';
import { MockRechargeAdapter } from './mock-recharge.adapter';
import { RechargeController } from './recharge.controller';
import { RechargeSettlementService } from './recharge-settlement.service';
import { PLAN_PROVIDER, type PlanProvider } from './plan.port';
import { RECHARGE_PROVIDER, type RechargeProvider } from './recharge.port';
import { RechargeService } from './recharge.service';
import { DisplayIdModule } from '../common/display-id.module';

const log = new Logger('RechargeModule');

/**
 * Selected by environment, never by build (2026-12-05 rule 2): a demo and a
 * test exercise the same adapter a production deploy would pick, not a
 * stand-in swapped in at compile time.
 *
 * `A1TOPUP_TOKEN` is the switch. Unset selects the mock, which reproduces the
 * sandbox's digit rules — and as of 2026-12-15 that is what actually runs,
 * because the token supplied does not authenticate.
 *
 * **The base URL defaults to the sandbox, deliberately.** Live is one
 * environment variable away and is held shut by release gate 5.4.4 until the
 * token is rotated into the secret manager and the server IP is whitelisted.
 * A default of live would mean a misconfigured deploy spends real money on
 * its first request; a default of sandbox means it spends nothing and says
 * so.
 */
function makeRechargeProvider(): RechargeProvider {
  const token = process.env.A1TOPUP_TOKEN?.trim();
  if (!token) {
    log.warn(
      'A1TOPUP_TOKEN is not set, so recharge runs on the mock adapter. It ' +
        'reproduces the sandbox digit rules and moves no real money.',
    );
    return new MockRechargeAdapter();
  }

  const baseUrl = process.env.A1TOPUP_BASE_URL?.trim() || SANDBOX_BASE_URL;
  if (!baseUrl.includes('/sandbox')) {
    // Not refused — a deliberate production deploy is allowed — but never
    // silent. A line in the boot log is the one chance anyone has to notice
    // that this process can spend money.
    log.warn(
      `A1Topup is pointed at ${baseUrl}, which is not the sandbox. Real ` +
        'money will move. Release gate 5.4.4 requires a rotated token in the ' +
        'secret manager and a whitelisted server IP.',
    );
  }
  return new A1TopupAdapter({ token, baseUrl });
}

/**
 * The plan host, selected by environment like everything else (2026-12-05
 * rule 2) — but with one deliberate difference from `makeRechargeProvider`:
 * **no credential still gives a working adapter**, because the vendor
 * publishes its sandbox credentials and that sandbox serves sample data for
 * free from any IP.
 *
 * So there is no mock. A mock would be a third behaviour to keep honest, and
 * the thing it would stand in for is already free, already reachable and
 * already the real wire shape. What a missing credential costs is accuracy,
 * not function: the plans are samples and the log says so.
 *
 * `A1PLAN_CACHE_HOURS` is the window plan lists are held for (round
 * `recharge-plan-api-2026-12-24` Q4, answered "cache for every 2 hours put
 * this in env in hours"). An unreadable or non-positive value falls back to
 * the default rather than disabling the cache — a typo here would otherwise
 * bill us per customer, which is exactly what the cache exists to stop.
 */
function makePlanProvider(): PlanProvider {
  const username = process.env.A1PLAN_USERNAME?.trim();
  const pwd = process.env.A1PLAN_PWD?.trim();
  const baseUrl = process.env.A1PLAN_BASE_URL?.trim() || PLAN_SANDBOX_BASE_URL;

  if (!username || !pwd) {
    log.warn(
      'A1PLAN_USERNAME / A1PLAN_PWD are not set, so operator detection and ' +
        `plan lists run on the vendor's published sandbox as ` +
        `"${PLAN_SANDBOX_USERNAME}". The plans it serves are sample data, ` +
        'not the operator\'s real catalogue.',
    );
  } else if (baseUrl === PLAN_SANDBOX_BASE_URL) {
    log.warn(
      'A1Topup plan credentials are configured, but the base URL is still ' +
        'the sandbox, so the credentials are unused and the plans are ' +
        'samples. Set A1PLAN_BASE_URL to the live host to use them.',
    );
  } else {
    // Not refused — live is where the real plans are, and no call on this
    // host can move money — but never silent: every hit here is billed
    // against the vendor wallet and the daily quota.
    log.log(
      `A1Topup plan lookups are pointed at ${baseUrl}, which bills per hit.`,
    );
  }

  const live = new A1PlanAdapter({
    baseUrl,
    username,
    pwd,
    cacheTtlMs: cacheWindowMs(),
  });

  // Local machines are usually not on the vendor whitelist. The sandbox is
  // sample data, so this fallback is refused in production: a deploy must
  // not pre-select an operator the live host never confirmed.
  const liveHost = baseUrl !== PLAN_SANDBOX_BASE_URL;
  const fallbackAllowed =
    process.env.NODE_ENV !== 'production' &&
    process.env.A1PLAN_SANDBOX_FALLBACK?.trim() !== '0';
  if (liveHost && username && pwd && fallbackAllowed) {
    log.warn(
      'If the live plan API refuses this IP, operator detection and plans ' +
        'fall back to the vendor sandbox and are marked as sample data.',
    );
    return new WhitelistFallbackPlanProvider(
      live,
      new A1PlanAdapter({
        baseUrl: PLAN_SANDBOX_BASE_URL,
        username: PLAN_SANDBOX_USERNAME,
        pwd: PLAN_SANDBOX_PWD,
        cacheTtlMs: cacheWindowMs(),
      }),
      log,
    );
  }

  return live;
}

/** `A1PLAN_CACHE_HOURS`, in hours because that is the unit it was asked for. */
function cacheWindowMs(): number | undefined {
  const raw = process.env.A1PLAN_CACHE_HOURS?.trim();
  if (!raw) return undefined;

  const hours = Number(raw);
  if (!Number.isFinite(hours) || hours <= 0) {
    log.warn(
      `A1PLAN_CACHE_HOURS is "${raw}", which is not a positive number of ` +
        'hours. Falling back to the default window; an uncached plan list is ' +
        'billed once per customer.',
    );
    return undefined;
  }
  return hours * 60 * 60 * 1000;
}

/**
 * Mobile and DTH recharge (docs/superpowers/specs/2026-12-15-mobile-recharge-
 * a1topup-design.md).
 *
 * Built with factories for the reason `StoreModule`'s doc gives: Nest cannot
 * inject an interface, and naming each implementation here once with an
 * explicit `inject` array is what makes a mis-wiring impossible rather than
 * merely unlikely.
 */
@Module({
  imports: [DisplayIdModule, 
    LedgerModule,
    CapabilityModule,
    AuditModule,
    RateModule,
    NotificationsModule,
  ],
  controllers: [RechargeController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    { provide: RECHARGE_PROVIDER, useFactory: makeRechargeProvider },
    { provide: PLAN_PROVIDER, useFactory: makePlanProvider },
    {
      provide: RechargeService,
      useFactory: (
        db: DbService,
        rates: RateService,
        capabilities: CapabilityService,
        posting: PostingService,
        accounts: AccountService,
        audit: AuditService,
        plans: PlanProvider,
      ) =>
        new RechargeService(
          db.db,
          rates,
          capabilities,
          posting,
          accounts,
          audit,
          plans,
        ),
      inject: [
        DbService,
        RateService,
        CapabilityService,
        PostingService,
        AccountService,
        AuditService,
        PLAN_PROVIDER,
      ],
    },
    {
      provide: RechargeSettlementService,
      useFactory: (
        db: DbService,
        provider: RechargeProvider,
        posting: PostingService,
        notifications: NotificationService,
      ) =>
        new RechargeSettlementService(db.db, provider, posting, notifications),
      inject: [
        DbService,
        RECHARGE_PROVIDER,
        PostingService,
        NotificationService,
      ],
    },
  ],
  // Exported for JobsModule's polling clock and for the callback doorbell in
  // InternalModule, both of which import this module rather than wiring a
  // second copy of the provider.
  exports: [RechargeSettlementService, RECHARGE_PROVIDER, PLAN_PROVIDER],
})
export class RechargeModule {}
