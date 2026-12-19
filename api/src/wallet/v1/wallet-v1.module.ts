import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { AuditService } from '../../audit/audit.service';
import { EmailOtpService } from '../../auth/v1/email-otp.service';
import { MfaService } from '../../auth/v1/mfa.service';
import { SecurityFactorService } from '../../auth/v1/security-factor.service';
import { V1Module } from '../../v1/v1.module';
import { CapabilityModule } from '../../capability/capability.module';
import { CapabilityService } from '../../capability/capability.service';
import { resolveNetwork } from '../../chain/chain.config';
import { CHAIN_SERVICES, type ChainServices } from '../../chain/chain.module';
import { DbService } from '../../db/db.service';
import { AccountService, DRIZZLE } from '../../ledger/account.service';
import { LedgerModule } from '../../ledger/ledger.module';
import { PostingService } from '../../ledger/posting.service';
import { RateModule } from '../../rates/rate.module';
import { PlatformSettingsService } from '../../settings/platform-settings.service';
import { SettingsModule } from '../../settings/settings.module';
import { ActivityService } from './activity.service';
import { AllowlistService } from './allowlist.service';
import { AdminWithdrawalController } from './admin-withdrawal.controller';
import { WalletV1Controller } from './wallet-v1.controller';
import { WithdrawalService } from './withdrawal.service';
import { DisplayIdModule } from '../../common/display-id.module';

/**
 * Withdrawals and the address allowlist (PRD §8.4).
 *
 * Built with factories rather than constructor injection because both
 * services depend on `SettingsReader` — an interface, so that a unit test can
 * supply the two numbers it cares about without a database. Nest cannot
 * inject an interface, so the wiring names the implementation here, once.
 */
@Module({
  imports: [
    DisplayIdModule,
    LedgerModule,
    CapabilityModule,
    AuditModule,
    SettingsModule,
    RateModule,
    V1Module,
  ],
  controllers: [WalletV1Controller, AdminWithdrawalController],
  providers: [
    {
      provide: DRIZZLE,
      useFactory: (db: DbService) => db.db,
      inject: [DbService],
    },
    {
      provide: MfaService,
      useFactory: (db: DbService) => new MfaService(db.db),
      inject: [DbService],
    },
    {
      provide: SecurityFactorService,
      useFactory: (
        db: DbService,
        mfa: MfaService,
        emailOtp: EmailOtpService,
      ) => new SecurityFactorService(db.db, mfa, emailOtp),
      inject: [DbService, MfaService, EmailOtpService],
    },
    {
      provide: ActivityService,
      useFactory: (db: DbService) => new ActivityService(db.db),
      inject: [DbService],
    },
    {
      provide: AllowlistService,
      useFactory: (
        db: DbService,
        securityFactor: SecurityFactorService,
        audit: AuditService,
        settings: PlatformSettingsService,
        chain: ChainServices | null,
      ) =>
        new AllowlistService(
          db.db,
          securityFactor,
          audit,
          settings,
          chain?.networkCode ?? resolveNetwork().networkCode,
        ),
      inject: [
        DbService,
        SecurityFactorService,
        AuditService,
        PlatformSettingsService,
        CHAIN_SERVICES,
      ],
    },
    {
      provide: WithdrawalService,
      useFactory: (
        db: DbService,
        allowlist: AllowlistService,
        securityFactor: SecurityFactorService,
        capabilities: CapabilityService,
        posting: PostingService,
        accounts: AccountService,
        audit: AuditService,
        settings: PlatformSettingsService,
      ) =>
        new WithdrawalService(
          db.db,
          allowlist,
          securityFactor,
          capabilities,
          posting,
          accounts,
          audit,
          settings,
        ),
      inject: [
        DbService,
        AllowlistService,
        SecurityFactorService,
        CapabilityService,
        PostingService,
        AccountService,
        AuditService,
        PlatformSettingsService,
      ],
    },
  ],
  exports: [AllowlistService, WithdrawalService, ActivityService],
})
export class WalletV1Module {}
