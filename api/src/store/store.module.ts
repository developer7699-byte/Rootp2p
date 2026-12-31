import { Module } from '@nestjs/common';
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
import { PlatformSettingsService } from '../settings/platform-settings.service';
import { SettingsModule } from '../settings/settings.module';
import { BrandRegistryService } from './brand-registry.service';
import { CatalogueService } from './catalogue.service';
import { CODE_FINGERPRINT, CodeFingerprint } from './code-fingerprint';
import { ENGINE_ADMIN, EngineAdminClient } from './engine-admin.client';
import {
  FULFILMENT_PROVIDER,
  type FulfilmentProvider,
} from './fulfilment.port';
import { MockFulfilmentAdapter } from './mock-fulfilment.adapter';
import { PurchaseService } from './purchase.service';
import { RooterAdapter } from './rooter.adapter';
import { SecretBox } from './secret-box';
import { StoreSettlementService } from './settlement.service';
import { StoreController } from './store.controller';
import { ReplacementService } from './replacement.service';
import { SourcingService } from './sourcing.service';
import { StorefrontService } from './storefront.service';
import { VaultService } from './vault.service';
import { VAULT_STOCK_READER } from './vault.port';
import { DisplayIdModule } from '../common/display-id.module';

/**
 * Selected by environment, never by build (2026-12-05 rule 2): a demo and a
 * test must exercise the same adapter a production deploy would pick, not a
 * stand-in swapped in at compile time. Rooter's own deployment has answered
 * Railway's own 404 since 2026-12-10 — `ROOTER_BASE_URL` simply is not set
 * anywhere today — which is exactly why the mock is what actually runs, and
 * the day the provider comes back nothing here needs to change.
 */
function makeFulfilmentProvider(): FulfilmentProvider {
  const baseUrl = process.env.ROOTER_BASE_URL;
  if (!baseUrl) return new MockFulfilmentAdapter();
  return new RooterAdapter({
    baseUrl,
    secret: process.env.ROOTER_WEBSITE_SECRET ?? '',
  });
}

/**
 * The engine's admin API, or nothing.
 *
 * `null` when `ROOTER_BASE_URL` is unset, which is the same condition that
 * selects the mock fulfilment adapter: there is no engine to administer, and
 * the admin screen's engine controls answer 503 saying exactly that.
 *
 * When there *is* an engine, the admin secret is required and its absence
 * throws here, while the application is still wiring itself. That is
 * deliberate and it is the whole reason this is a factory: a proxy built
 * without a credential starts fine and then answers 403 to every control, and
 * no screen can explain why.
 */
function makeEngineAdminClient(): EngineAdminClient | null {
  const baseUrl = process.env.ROOTER_BASE_URL;
  if (!baseUrl) return null;
  return new EngineAdminClient({
    baseUrl,
    adminSecret: process.env.ROOTER_ADMIN_SECRET ?? '',
  });
}

/**
 * The digital store (docs/decisions/2026-12-05-phase-2-store-and-recharge.md).
 *
 * Built with factories, the same shape `WalletV1Module` uses, and for the
 * same reason: `CatalogueService` and `PurchaseService` both take a
 * `SettingsReader` behind a *defaulted* constructor parameter. A one-argument
 * wiring (`new CatalogueService(provider)`) compiles fine and silently ships
 * a 0bps markup — the exact silent failure that let this slice's markup
 * apply on purchase but not on listing. Naming the implementation here,
 * once, with an explicit `inject` array, is what makes that mistake
 * impossible rather than merely unlikely; Nest cannot inject an interface,
 * so there is no decorator-based alternative.
 */
@Module({
  imports: [DisplayIdModule, 
    LedgerModule,
    CapabilityModule,
    AuditModule,
    SettingsModule,
    RateModule,
    NotificationsModule,
  ],
  controllers: [StoreController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    { provide: FULFILMENT_PROVIDER, useFactory: makeFulfilmentProvider },
    { provide: ENGINE_ADMIN, useFactory: makeEngineAdminClient },
    {
      // Secrets are not settings (PRD / 2026-12-05 rule): the key list comes
      // only from the environment, never from `system_setting` or an admin
      // screen. `SecretBox` itself fails closed at construction if it is
      // missing or malformed — see secret-box.ts.
      provide: SecretBox,
      useFactory: () => new SecretBox(process.env.GIFTCARD_ENCRYPTION_KEYS),
    },
    {
      // A second, separate secret from GIFTCARD_ENCRYPTION_KEYS above —
      // same custody rule (environment only, never a settings table or an
      // admin screen), different key, so compromising one never also
      // compromises the other. `CodeFingerprint` fails closed at
      // construction the same way `SecretBox` does — see code-fingerprint.ts.
      provide: CODE_FINGERPRINT,
      useFactory: () =>
        new CodeFingerprint(process.env.GIFTCARD_FINGERPRINT_KEY),
    },
    {
      provide: CatalogueService,
      useFactory: (
        provider: FulfilmentProvider,
        rates: RateService,
        settings: PlatformSettingsService,
      ) => new CatalogueService(provider, rates, settings),
      inject: [FULFILMENT_PROVIDER, RateService, PlatformSettingsService],
    },
    {
      // The storefront is the merge, and it depends on the vault through
      // `VAULT_STOCK_READER` rather than on `VaultService` directly. That
      // indirection is what keeps the dependency acyclic: `VaultService`
      // consumes `CatalogueService`, so a catalogue that knew about the
      // vault would close the loop. See vault.port.ts.
      provide: VAULT_STOCK_READER,
      useExisting: VaultService,
    },
    {
      provide: StorefrontService,
      useFactory: (catalogue: CatalogueService, vault: VaultService) =>
        new StorefrontService(catalogue, vault),
      inject: [CatalogueService, VaultService],
    },
    {
      // Store slice 3 (the vault): one row per brand, synced from the same
      // catalogue CatalogueService reads — see brand-registry.service.ts for
      // why neither of them may delete from what they carry.
      provide: BrandRegistryService,
      useFactory: (db: DbService, provider: FulfilmentProvider) =>
        new BrandRegistryService(db.db, provider),
      inject: [DbService, FULFILMENT_PROVIDER],
    },
    {
      provide: PurchaseService,
      useFactory: (
        db: DbService,
        storefront: StorefrontService,
        vault: VaultService,
        rates: RateService,
        capabilities: CapabilityService,
        posting: PostingService,
        accounts: AccountService,
        audit: AuditService,
        notifications: NotificationService,
        settings: PlatformSettingsService,
      ) =>
        new PurchaseService(
          db.db,
          storefront,
          vault,
          rates,
          capabilities,
          posting,
          accounts,
          audit,
          notifications,
          settings,
        ),
      inject: [
        DbService,
        StorefrontService,
        VaultService,
        RateService,
        CapabilityService,
        PostingService,
        AccountService,
        AuditService,
        NotificationService,
        PlatformSettingsService,
      ],
    },
    {
      provide: ReplacementService,
      useFactory: (
        db: DbService,
        vault: VaultService,
        posting: PostingService,
        audit: AuditService,
        notifications: NotificationService,
      ) => new ReplacementService(db.db, vault, posting, audit, notifications),
      inject: [
        DbService,
        VaultService,
        PostingService,
        AuditService,
        NotificationService,
      ],
    },
    {
      provide: SourcingService,
      useFactory: (
        db: DbService,
        posting: PostingService,
        accounts: AccountService,
        capabilities: CapabilityService,
        secretBox: SecretBox,
        fingerprint: CodeFingerprint,
        audit: AuditService,
        notifications: NotificationService,
        settings: PlatformSettingsService,
      ) =>
        new SourcingService(
          db.db,
          posting,
          accounts,
          capabilities,
          secretBox,
          fingerprint,
          audit,
          notifications,
          settings,
        ),
      inject: [
        DbService,
        PostingService,
        AccountService,
        CapabilityService,
        SecretBox,
        CODE_FINGERPRINT,
        AuditService,
        NotificationService,
        PlatformSettingsService,
      ],
    },
    {
      provide: StoreSettlementService,
      useFactory: (
        db: DbService,
        provider: FulfilmentProvider,
        secretBox: SecretBox,
        posting: PostingService,
        notifications: NotificationService,
        capabilities: CapabilityService,
        audit: AuditService,
        settings: PlatformSettingsService,
      ) =>
        new StoreSettlementService(
          db.db,
          provider,
          secretBox,
          posting,
          notifications,
          // Trimmed and emptied to null: an env var set to the empty string
          // is the same as unset, and the engine's SSRF guard alerts on a
          // callback_url it cannot resolve.
          process.env.STORE_CALLBACK_URL?.trim() || null,
          // Both for the router-to-desk fallback, and both the same
          // instances `SourcingService` above is given: the service that
          // broadcasts and the service that serves the broadcast must read
          // one set of windows and one approval list.
          capabilities,
          // The same audit service every other tier 3 step writes through,
          // so a broadcast sits in one trail beside the accept and the
          // delivery it leads to.
          audit,
          settings,
        ),
      inject: [
        DbService,
        FULFILMENT_PROVIDER,
        SecretBox,
        PostingService,
        NotificationService,
        CapabilityService,
        AuditService,
        PlatformSettingsService,
      ],
    },
    {
      // Store slice 3 (the vault): loading stock in bulk (Task 5). Shares
      // the same `BrandRegistryService`, `CatalogueService`, `SecretBox` and
      // `CODE_FINGERPRINT` this module already wires rather than
      // constructing a second copy of any of them.
      provide: VaultService,
      useFactory: (
        db: DbService,
        registry: BrandRegistryService,
        catalogue: CatalogueService,
        secretBox: SecretBox,
        fingerprint: CodeFingerprint,
        audit: AuditService,
        settings: PlatformSettingsService,
        notifications: NotificationService,
      ) =>
        new VaultService(
          db.db,
          registry,
          catalogue,
          secretBox,
          fingerprint,
          audit,
          settings,
          notifications,
        ),
      inject: [
        DbService,
        BrandRegistryService,
        CatalogueService,
        SecretBox,
        CODE_FINGERPRINT,
        AuditService,
        PlatformSettingsService,
        NotificationService,
      ],
    },
  ],
  // `StoreSettlementService` is exported for Task 9's polling clock,
  // `BrandRegistryService` for Task 5's loader, and `VaultService` for
  // Task 6's HTTP surface — all three import this module rather than
  // re-wiring the provider (and, for settlement, the secret box) a second
  // time.
  exports: [
    CatalogueService,
    PurchaseService,
    StoreSettlementService,
    BrandRegistryService,
    VaultService,
    // Exported for JobsModule, which walks tier 3's clocks.
    SourcingService,
    ENGINE_ADMIN,
  ],
})
export class StoreModule {}
