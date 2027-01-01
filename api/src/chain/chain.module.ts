import { DynamicModule, Logger, Module } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AccountService } from '../ledger/account.service';
import { LedgerModule } from '../ledger/ledger.module';
import { PostingService } from '../ledger/posting.service';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { PayoutService } from '../wallet/v1/payout.service';
import { PlatformSettingsService } from '../settings/platform-settings.service';
import { SettingsModule } from '../settings/settings.module';
import { chainConfigFrom, type ChainConfig } from './chain.config';
import { CustodyReadService } from './custody-read.service';
import { hotAccount } from './derivation';
import { NotificationService } from '../notifications/notification.service';
import { DepositWatcherService } from './deposit-watcher.service';
import { HdWalletService } from './hd-wallet.service';
import { ReconciliationService } from './reconciliation.service';
import { SweepService } from './sweep.service';
import { ViemChainClient } from './viem-chain.client';
import { ViemSigner } from './viem-signer';

export const CHAIN_CONFIG = Symbol('CHAIN_CONFIG');
export const CHAIN_CLIENT = Symbol('CHAIN_CLIENT');
export const CHAIN_SERVICES = Symbol('CHAIN_SERVICES');

/** What the rest of the system can use once a chain is configured. */
export interface ChainServices {
  networkCode: string;
  chainId: number;
  wallets: HdWalletService;
  /** Null until a token contract exists to watch for. */
  watcher: DepositWatcherService | null;
  /** Null until a token contract exists for a sweep to move. */
  sweeps: SweepService | null;
  /** Null until a token contract exists to pay out. */
  payouts: PayoutService | null;
  /** Null until a token contract exists to reconcile against. */
  reconciliation: ReconciliationService | null;
  /** Null until a token contract exists to hold. */
  custody: CustodyReadService | null;
}

/**
 * Whether this process has everything it needs to talk to a chain.
 *
 * A deployment without these values is a legitimate state — CI runs the whole
 * ledger and engine suite with no chain at all — and it must be a quiet
 * absence rather than a crash on boot. What is *not* legitimate is half a
 * configuration: an endpoint without a seed would derive no addresses while
 * cheerfully watching for deposits to them.
 */
export function isChainConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const keys = ['BSC_RPC_HTTP_URL', 'BSC_RPC_WS_URL', 'BSC_HD_SEED'];
  const present = keys.filter((k) => env[k]?.trim());
  if (present.length === 0) return false;
  if (present.length === keys.length) return true;

  throw new Error(
    `Chain configuration is incomplete: missing ${keys.filter((k) => !env[k]?.trim()).join(', ')}. Half a chain configuration watches for deposits to addresses it cannot derive.`,
  );
}

/**
 * The token is a separate question from the chain.
 *
 * Deposit addresses are derived from the seed alone, so they can exist — and
 * be shown to a user — before any token contract does. On testnet there is
 * no official Tether at all and the stand-in has to be deployed first
 * (DEPENDENCIES §2.4), so this is the ordinary state of a fresh environment,
 * not a misconfiguration.
 */
export function isTokenConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.USDT_CONTRACT_ADDRESS?.trim());
}

/**
 * The chain seam (PRD §8.1). Everything above reads `ChainClient` and
 * `Signer`, so the provider underneath — or a third-party custodian later —
 * changes without the ledger changing.
 */
@Module({})
export class ChainModule {
  static register(): DynamicModule {
    if (!isChainConfigured()) {
      new Logger(ChainModule.name).warn(
        'No chain configuration; deposits, sweeps and withdrawals are inactive in this process.',
      );
      return {
        module: ChainModule,
        global: true,
        providers: [{ provide: CHAIN_SERVICES, useValue: null }],
        exports: [CHAIN_SERVICES],
      };
    }

    return {
      module: ChainModule,
      // Global because two callers need it — the scheduler and the wallet's
      // HTTP surface — and registering it twice would build two signers,
      // each holding its own copy of the custody keys.
      global: true,
      imports: [LedgerModule, SettingsModule, AuditModule],
      providers: [
        {
          provide: CHAIN_CONFIG,
          useFactory: () => {
            const config = chainConfigFrom();
            const logger = new Logger(ChainModule.name);
            const message = `Chain configured: ${config.networkName} (${config.networkCode}, chainId ${config.chainId}).`;
            if (config.isMainnet) logger.warn(message);
            else logger.log(message);
            return config;
          },
        },
        {
          provide: CHAIN_CLIENT,
          useFactory: (config: ChainConfig) => new ViemChainClient(config),
          inject: [CHAIN_CONFIG],
        },
        {
          provide: HdWalletService,
          useFactory: (
            db: DbService,
            accounts: AccountService,
            config: ChainConfig,
          ) =>
            new HdWalletService(db.db, accounts, {
              seedPhrase: process.env.BSC_HD_SEED ?? '',
              networkCode: config.networkCode,
            }),
          inject: [DbService, AccountService, CHAIN_CONFIG],
        },
        {
          provide: DepositWatcherService,
          useFactory: (
            db: DbService,
            client: ViemChainClient,
            posting: PostingService,
            config: ChainConfig,
          ): DepositWatcherService | null =>
            config.usdtAddress
              ? new DepositWatcherService(
                  db.db,
                  client,
                  posting,
                  {
                    tokenAddress: config.usdtAddress,
                    networkCode: config.networkCode,
                    hotWalletAddress: hotAccount(process.env.BSC_HD_SEED ?? '')
                      .address,
                    maxBlockRange: 5000n,
                    startBlock: config.startBlock,
                  },
                  new NotificationService(db.db),
                )
              : null,
          inject: [DbService, CHAIN_CLIENT, PostingService, CHAIN_CONFIG],
        },
        {
          provide: SweepService,
          useFactory: (
            db: DbService,
            client: ViemChainClient,
            settings: PlatformSettingsService,
            config: ChainConfig,
          ): SweepService | null => {
            // A sweep moves a token. Without one there is nothing to move,
            // which is the ordinary state of a fresh testnet environment.
            if (!config.usdtAddress) return null;

            const seedPhrase = process.env.BSC_HD_SEED ?? '';
            return new SweepService(
              db.db,
              client,
              new ViemSigner({
                httpUrl: config.httpUrl,
                seedPhrase,
                tokenAddress: config.usdtAddress,
                chain: config.chain,
              }),
              settings,
              {
                tokenAddress: config.usdtAddress,
                hotWalletAddress: hotAccount(seedPhrase).address,
                networkCode: config.networkCode,
              },
            );
          },
          inject: [
            DbService,
            CHAIN_CLIENT,
            PlatformSettingsService,
            CHAIN_CONFIG,
          ],
        },
        {
          provide: PayoutService,
          useFactory: (
            db: DbService,
            client: ViemChainClient,
            posting: PostingService,
            audit: AuditService,
            settings: PlatformSettingsService,
            config: ChainConfig,
          ): PayoutService | null =>
            config.usdtAddress
              ? new PayoutService(
                  db.db,
                  new ViemSigner({
                    httpUrl: config.httpUrl,
                    seedPhrase: process.env.BSC_HD_SEED ?? '',
                    tokenAddress: config.usdtAddress,
                    chain: config.chain,
                  }),
                  posting,
                  audit,
                  client,
                  settings,
                  config.usdtAddress,
                )
              : null,
          inject: [
            DbService,
            CHAIN_CLIENT,
            PostingService,
            AuditService,
            PlatformSettingsService,
            CHAIN_CONFIG,
          ],
        },
        {
          provide: ReconciliationService,
          useFactory: (
            db: DbService,
            client: ViemChainClient,
            settings: PlatformSettingsService,
            config: ChainConfig,
          ): ReconciliationService | null =>
            config.usdtAddress
              ? new ReconciliationService(db.db, client, settings, {
                  tokenAddress: config.usdtAddress,
                  networkCode: config.networkCode,
                  hotWalletAddress: hotAccount(process.env.BSC_HD_SEED ?? '')
                    .address,
                })
              : null,
          inject: [
            DbService,
            CHAIN_CLIENT,
            PlatformSettingsService,
            CHAIN_CONFIG,
          ],
        },
        {
          provide: CustodyReadService,
          useFactory: (
            client: ViemChainClient,
            reconciliation: ReconciliationService | null,
            settings: PlatformSettingsService,
            config: ChainConfig,
          ): CustodyReadService | null => {
            // No token means nothing to hold and nothing to reconcile. The
            // route says so rather than drawing zeros.
            if (!config.usdtAddress || !reconciliation) return null;

            return new CustodyReadService(
              client,
              new ViemSigner({
                httpUrl: config.httpUrl,
                seedPhrase: process.env.BSC_HD_SEED ?? '',
                tokenAddress: config.usdtAddress,
                chain: config.chain,
              }),
              reconciliation,
              settings,
              {
                tokenAddress: config.usdtAddress,
                networkCode: config.networkCode,
              },
            );
          },
          inject: [
            CHAIN_CLIENT,
            ReconciliationService,
            PlatformSettingsService,
            CHAIN_CONFIG,
          ],
        },
        {
          provide: CHAIN_SERVICES,
          useFactory: (
            config: ChainConfig,
            wallets: HdWalletService,
            watcher: DepositWatcherService | null,
            sweeps: SweepService | null,
            payouts: PayoutService | null,
            reconciliation: ReconciliationService | null,
            custody: CustodyReadService | null,
          ): ChainServices | null => ({
            networkCode: config.networkCode,
            chainId: config.chainId,
            wallets,
            watcher,
            sweeps,
            payouts,
            reconciliation,
            custody,
          }),
          inject: [
            CHAIN_CONFIG,
            HdWalletService,
            DepositWatcherService,
            SweepService,
            PayoutService,
            ReconciliationService,
            CustodyReadService,
          ],
        },
      ],
      exports: [
        CHAIN_CONFIG,
        CHAIN_CLIENT,
        CHAIN_SERVICES,
        HdWalletService,
        DepositWatcherService,
        SweepService,
        PayoutService,
        ReconciliationService,
        CustodyReadService,
      ],
    };
  }
}
