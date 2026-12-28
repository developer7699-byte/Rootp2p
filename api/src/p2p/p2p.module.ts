import { Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DRIZZLE } from '../ledger/account.service';
import { RateModule } from '../rates/rate.module';
import { SettingsModule } from '../settings/settings.module';
import { PlatformSettingsService } from '../settings/platform-settings.service';
import { RateService } from '../rates/rate.service';
import { AccountService } from '../ledger/account.service';
import { LedgerModule } from '../ledger/ledger.module';
import { PostingService } from '../ledger/posting.service';
import { BalanceService } from '../ledger/balance.service';
import { CapabilityModule } from '../capability/capability.module';
import { CapabilityService } from '../capability/capability.service';
import { PaymentModule } from '../payment/payment.module';
import { PaymentInstructionService } from '../payment/payment-instruction.service';
import { AbandonmentService } from './abandonment.service';
import { AssignmentService } from './assignment.service';
import { EligibilityService } from './eligibility.service';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { MerchantService } from './merchant.service';
import { MerchantStatsService } from './merchant-stats.service';
import { MerchantDocumentService } from './merchant-document.service';
import { MerchantSettlementService } from './merchant-settlement.service';
import { MerchantReviewService } from './merchant-review.service';
import { AdminMerchantReviewController } from './admin-merchant-review.controller';
import { ObjectStore } from '../storage/object-store';
import {
  OBJECT_STORE,
  ObjectStoreModule,
} from '../storage/object-store.module';
import { OrderFeedService } from './order-feed.service';
import { P2pController } from './p2p.controller';
import { P2pGateway } from './p2p.gateway';
import { OrderService } from './order.service';
import { QuoteService } from './quote.service';
import { NotificationService } from '../notifications/notification.service';
import { SettlementService } from './settlement.service';
import { TimeoutService } from './timeout.service';
import { DisplayIdModule } from '../common/display-id.module';

/**
 * The P2P engine (PRD §6). Quotes first: everything downstream settles
 * against the snapshot a quote wrote, never against a current rate.
 */
@Module({
  imports: [
    DisplayIdModule,
    AuditModule,
    RateModule,
    LedgerModule,
    CapabilityModule,
    SettingsModule,
    PaymentModule,
    ObjectStoreModule,
  ],
  controllers: [P2pController, AdminMerchantReviewController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    {
      provide: QuoteService,
      useFactory: (
        db: DbService,
        rates: RateService,
        settings: PlatformSettingsService,
      ) => new QuoteService(db.db, rates, settings),
      inject: [DbService, RateService, PlatformSettingsService],
    },
    {
      provide: AbandonmentService,
      useFactory: (db: DbService, settings: PlatformSettingsService) =>
        new AbandonmentService(db.db, settings),
      inject: [DbService, PlatformSettingsService],
    },
    P2pGateway,
    {
      provide: OrderService,
      useFactory: (
        db: DbService,
        quotes: QuoteService,
        posting: PostingService,
        accounts: AccountService,
        abandonment: AbandonmentService,
        gateway: P2pGateway,
        payees: PaymentInstructionService,
      ) =>
        new OrderService(
          db.db,
          quotes,
          posting,
          accounts,
          abandonment,
          gateway,
          payees,
        ),
      inject: [
        DbService,
        QuoteService,
        PostingService,
        AccountService,
        AbandonmentService,
        P2pGateway,
        PaymentInstructionService,
      ],
    },
    {
      provide: EligibilityService,
      useFactory: (
        db: DbService,
        quotes: QuoteService,
        balances: BalanceService,
        capabilities: CapabilityService,
        accounts: AccountService,
        settings: PlatformSettingsService,
      ) =>
        new EligibilityService(
          db.db,
          quotes,
          balances,
          capabilities,
          accounts,
          settings,
        ),
      inject: [
        DbService,
        QuoteService,
        BalanceService,
        CapabilityService,
        AccountService,
        PlatformSettingsService,
      ],
    },
    {
      provide: MerchantService,
      useFactory: (
        db: DbService,
        capabilities: CapabilityService,
        audit: AuditService,
      ) => new MerchantService(db.db, capabilities, audit),
      inject: [DbService, CapabilityService, AuditService],
    },
    {
      provide: MerchantStatsService,
      useFactory: (db: DbService) => new MerchantStatsService(db.db),
      inject: [DbService],
    },
    {
      provide: MerchantReviewService,
      useFactory: (db: DbService) => new MerchantReviewService(db.db),
      inject: [DbService],
    },
    {
      provide: MerchantSettlementService,
      useFactory: (db: DbService) => new MerchantSettlementService(db.db),
      inject: [DbService],
    },
    {
      provide: MerchantDocumentService,
      useFactory: (
        db: DbService,
        capabilities: CapabilityService,
        objectStore: ObjectStore,
      ) => new MerchantDocumentService(db.db, capabilities, objectStore),
      inject: [DbService, CapabilityService, OBJECT_STORE],
    },
    {
      provide: OrderFeedService,
      useFactory: (
        db: DbService,
        quotes: QuoteService,
        eligibility: EligibilityService,
        settings: PlatformSettingsService,
      ) => new OrderFeedService(db.db, quotes, eligibility, settings),
      inject: [
        DbService,
        QuoteService,
        EligibilityService,
        PlatformSettingsService,
      ],
    },
    {
      provide: AssignmentService,
      useFactory: (
        db: DbService,
        quotes: QuoteService,
        eligibility: EligibilityService,
        posting: PostingService,
        accounts: AccountService,
        settings: PlatformSettingsService,
        payees: PaymentInstructionService,
      ) =>
        new AssignmentService(
          db.db,
          quotes,
          eligibility,
          posting,
          accounts,
          settings,
          payees,
        ),
      inject: [
        DbService,
        QuoteService,
        EligibilityService,
        PostingService,
        AccountService,
        PlatformSettingsService,
        PaymentInstructionService,
      ],
    },
    {
      provide: SettlementService,
      useFactory: (
        db: DbService,
        quotes: QuoteService,
        eligibility: EligibilityService,
        posting: PostingService,
        accounts: AccountService,
      ) =>
        new SettlementService(
          db.db,
          quotes,
          eligibility,
          posting,
          accounts,
          new NotificationService(db.db),
        ),
      inject: [
        DbService,
        QuoteService,
        EligibilityService,
        PostingService,
        AccountService,
      ],
    },
    {
      provide: TimeoutService,
      useFactory: (
        db: DbService,
        posting: PostingService,
        accounts: AccountService,
        settings: PlatformSettingsService,
      ) => new TimeoutService(db.db, posting, accounts, settings),
      inject: [
        DbService,
        PostingService,
        AccountService,
        PlatformSettingsService,
      ],
    },
  ],
  exports: [
    P2pGateway,
    AbandonmentService,
    TimeoutService,
    QuoteService,
    OrderService,
    OrderFeedService,
    MerchantService,
    MerchantStatsService,
    MerchantDocumentService,
    MerchantSettlementService,
    MerchantReviewService,
    EligibilityService,
    AssignmentService,
    SettlementService,
  ],
})
export class P2pModule {}
