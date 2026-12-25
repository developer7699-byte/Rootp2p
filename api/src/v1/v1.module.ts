import { Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { DRIZZLE } from '../ledger/account.service';
import { LedgerModule } from '../ledger/ledger.module';
import { CapabilityModule } from '../capability/capability.module';
import { AuditModule } from '../audit/audit.module';
import { EmailOtpService } from '../auth/v1/email-otp.service';
import { GoogleOauthService } from '../auth/v1/google-oauth.service';
import { MfaService } from '../auth/v1/mfa.service';
import { SecurityFactorService } from '../auth/v1/security-factor.service';
import { SessionService } from '../auth/v1/session.service';
import { MoneyGateGuard } from '../auth/v1/money-gate.guard';
import { AdminGuard } from '../auth/v1/admin.guard';
import { StaffGuard } from '../auth/v1/staff.guard';
import { AdminReadService } from './admin-read.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettingsModule } from '../settings/settings.module';
import { V1Controller } from './v1.controller';
import { ReferralModule } from '../referral/referral.module';
import { V1Service } from './v1.service';

/**
 * A thin HTTP surface over the v1 services, so M0–M2 can be exercised by hand
 * and end to end. The prototype controllers are untouched.
 */
@Module({
  imports: [
    LedgerModule,
    CapabilityModule,
    AuditModule,
    SettingsModule,
    NotificationsModule,
    ReferralModule,
  ],
  controllers: [V1Controller],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    V1Service,
    EmailOtpService,
    GoogleOauthService,
    MfaService,
    SecurityFactorService,
    SessionService,
    MoneyGateGuard,
    AdminGuard,
    StaffGuard,
    AdminReadService,
  ],
  exports: [EmailOtpService, SecurityFactorService],
})
export class V1Module {}
