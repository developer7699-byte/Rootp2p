import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { platformConfig } from './config/platform.config';
import { DbModule } from './db/db.module';
import { DisplayIdModule } from './common/display-id.module';
import { LedgerModule } from './ledger/ledger.module';
import { CapabilityModule } from './capability/capability.module';
import { AuditModule } from './audit/audit.module';
import { V1Module } from './v1/v1.module';
import { P2pModule } from './p2p/p2p.module';
import { SettingsModule } from './settings/settings.module';
import { EmailModule } from './auth/v1/email.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SupportModule } from './support/support.module';
import { ReferralModule } from './referral/referral.module';
import { FeedbackModule } from './feedback/feedback.module';
import { GiftCardApiModule } from './gift-card-api/gift-card-api.module';
import { RateAlertsModule } from './rate-alerts/rate-alerts.module';
import { JobsModule } from './jobs/jobs.module';
import { InternalModule } from './internal/internal.module';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { HealthController } from './health.controller';
import { ChainModule } from './chain/chain.module';
import { DisputesModule } from './disputes/disputes.module';
import { WalletV1Module } from './wallet/v1/wallet-v1.module';
import { PaymentModule } from './payment/payment.module';
import { PayModule } from './pay/pay.module';
import { RechargeModule } from './recharge/recharge.module';
import { StoreModule } from './store/store.module';
import { RequestContextMiddleware } from './common/request-context.middleware';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [platformConfig] }),
    /**
     * PRD §13.5: API rate limiting and OTP rate limiting.
     *
     * 120 requests a minute is the ordinary API budget. The credential
     * routes override it with a much smaller one of their own (`@Throttle`
     * in `v1.controller.ts`), because one of them mails a code and all of
     * them are where a brute force starts. The guard below is what makes
     * either limit real — the module on its own limits nothing, which is the
     * state this file was in until M7.
     */
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    DbModule,
    LedgerModule,
    DisplayIdModule,
    ChainModule.register(),
    CapabilityModule,
    AuditModule,
    V1Module,
    P2pModule,
    DisputesModule,
    EmailModule,
    NotificationsModule,
    SupportModule,
    ReferralModule,
    FeedbackModule,
    GiftCardApiModule,
    RateAlertsModule,
    SettingsModule,
    JobsModule,
    WalletV1Module,
    PaymentModule,
    PayModule,
    StoreModule,
    RechargeModule,
    InternalModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule implements NestModule {
  /** Every route, so no request is untraceable (PRD §13.3). */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
