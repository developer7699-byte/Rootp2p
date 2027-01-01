import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import { NotificationService } from '../notifications/notification.service';
import { usdt, usdtString } from '../money/money';
import type { ChainClient, TransferLog } from './chain.types';

type Db = NodePgDatabase<typeof schema>;

export interface WatcherConfig {
  tokenAddress: string;
  networkCode: string;
  /**
   * The hot wallet, from configuration and never from `wallet_address`.
   * Giving it a row there would have `SweepService` sweep it into itself with
   * a key derived off the deposit path, and `ReconciliationService` count its
   * balance twice. Empty leaves float uncredited, which is a drift alert, not
   * a crash — so it is a string, not an option.
   */
  hotWalletAddress: string;
  /** Blocks per `eth_getLogs`. A long outage must not become one huge query. */
  maxBlockRange: bigint;
  /**
   * Where a watcher with no cursor begins. Defaults to the current finalized
   * head, which is right only while no deposit address holds anything — see
   * `cursor`. Set it to recover from an outage, or to start a watcher on a
   * database that has already taken deposits.
   */
  startBlock?: bigint;
}

export interface ScanResult {
  from: bigint;
  to: bigint;
  credited: string[];
}

export interface CatchUpResult extends ScanResult {
  chunks: number;
}

/**
 * Finds deposits and credits them (PRD §8.2).
 *
 * It reads **at the finalized head and never at the chain head**. On BSC that
 * is not a preference: `eth_getLogs` returns incomplete results at the head,
 * so ERC-20 deposits are silently missed — and finality here is deterministic
 * (BEP-126), so waiting for it is both faster and a stronger guarantee than
 * counting confirmations.
 *
 * Because every log it acts on is already final, a credit goes straight to
 * AVAILABLE. Nothing posts to PENDING: a ledger entry written from a head
 * read would be money recorded from a source the PRD says cannot be trusted.
 */
@Injectable()
export class DepositWatcherService {
  private readonly log = new Logger(DepositWatcherService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly chain: ChainClient,
    private readonly posting: PostingService,
    private readonly config: WatcherConfig,
    private readonly notifications?: NotificationService,
  ) {}

  /**
   * One scan at a time. The deposit job and the sweep job both used to call
   * `scanOnce`, and a catch-up that runs for minutes would otherwise overlap
   * itself and race the cursor.
   */
  private scanTail: Promise<void> = Promise.resolve();

  async scanOnce(): Promise<ScanResult> {
    return this.withScanLock(() => this.scanOnceUnlocked());
  }

  /**
   * Walks every unscanned finalized block, `maxBlockRange` at a time.
   *
   * One 500-block pass every 45 seconds is enough while the watcher is
   * current. After an outage it is how a deposit sits on-chain for hours
   * while the in-app wallet stays empty: 600,000 blocks behind takes most of
   * a day at that pace. Catch-up keeps the same chunk size and the same
   * cursor rule — it never jumps a block — and simply does not wait 45
   * seconds between chunks.
   *
   * The target is the head **as it stood when this started**, read once.
   * Re-reading it after every chunk means chasing it: a chunk costs a round
   * trip, BSC finalizes another block or two inside that round trip, and the
   * loop goes again for them — several extra `eth_getLogs` every 45 seconds,
   * for ever, against a metered endpoint. Blocks that arrive mid-catch-up
   * are not lost; they are simply the next tick's work, which is the same
   * 45 seconds every ordinary deposit already waits.
   */
  async catchUp(): Promise<CatchUpResult> {
    return this.withScanLock(async () => {
      // Read once, before the first chunk. Everything finalized by now gets
      // scanned in this call, however far behind the cursor is.
      const target = await this.chain.finalizedBlockNumber();
      let last: ScanResult = { from: 0n, to: 0n, credited: [] };
      const credited: string[] = [];
      let chunks = 0;

      for (;;) {
        last = await this.scanOnceUnlocked();
        chunks += 1;
        credited.push(...last.credited);

        if (last.from > last.to) break;
        if (last.to >= target) break;

        if (chunks === 1 || chunks % 20 === 0) {
          this.log.log(
            `Deposit watcher catching up: scanned through block ${last.to}, ` +
              `${target - last.to} blocks still behind.`,
          );
        }
      }

      if (chunks > 1) {
        this.log.log(
          `Deposit watcher caught up at block ${last.to} after ${chunks} scans.`,
        );
      }

      return { from: last.from, to: last.to, credited, chunks };
    });
  }

  private async withScanLock<T>(work: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.scanTail;
    this.scanTail = previous.catch(() => undefined).then(() => next);
    await previous.catch(() => undefined);
    try {
      return await work();
    } finally {
      release();
    }
  }

  private async scanOnceUnlocked(): Promise<ScanResult> {
    const networkId = await this.networkId();
    const finalized = await this.chain.finalizedBlockNumber();
    const cursor = await this.cursor(networkId, finalized);

    const from = cursor + 1n;
    if (from > finalized) return { from, to: cursor, credited: [] };

    const to =
      finalized - cursor > this.config.maxBlockRange
        ? cursor + this.config.maxBlockRange
        : finalized;

    const addresses = await this.ownedAddresses(networkId);
    const credited: string[] = [];

    const hot = this.config.hotWalletAddress.toLowerCase();
    // The hot wallet is watched alongside the deposit addresses, and watched
    // even when there are none yet: a fresh environment with no users can
    // still be holding float.
    const watched = addresses.map((a) => a.address);
    if (hot) watched.push(this.config.hotWalletAddress);

    if (watched.length) {
      const logs = await this.chain.transferLogs(
        from,
        to,
        this.config.tokenAddress,
        watched,
      );

      const owner = new Map(
        addresses.map((a) => [a.address.toLowerCase(), a.accountId]),
      );

      for (const log of logs) {
        const accountId = owner.get(log.to.toLowerCase());
        if (accountId) {
          if (await this.credit(log, accountId, networkId)) {
            credited.push(`${log.txHash}:${log.logIndex}`);
          }
          continue;
        }

        // Into the hot wallet. A sweep is already on the books as the deposit
        // that funded it, so crediting it again would open drift of exactly
        // the amount swept; anything else is platform float arriving.
        if (
          hot &&
          log.to.toLowerCase() === hot &&
          !owner.has(log.from.toLowerCase())
        ) {
          if (await this.creditTreasury(log)) {
            credited.push(`${log.txHash}:${log.logIndex}`);
          }
        }
      }
    }

    // Only now. A cursor that advances past a block whose credits threw is a
    // deposit nobody will ever look for again.
    await this.advance(networkId, to);
    return { from, to, credited };
  }

  /** Re-scan from a known point. Safe: crediting is idempotent per log. */
  async resetCursorTo(block: bigint): Promise<void> {
    await this.advance(await this.networkId(), block);
  }

  /**
   * One journal per log, keyed by the transaction and log index — derived
   * from the chain itself, so a re-scan after a restart collides by
   * construction rather than by the watcher remembering what it did.
   */
  private async credit(
    log: TransferLog,
    accountId: string,
    networkId: string,
  ): Promise<boolean> {
    const amount = usdtString(usdt(log.amount));

    // One transaction for the journal, the deposit row and the notification.
    // A receipt that survives a rolled-back credit describes money the user
    // does not have; a credit with no receipt is money that arrived silently.
    const credited = await this.db.transaction(async (tx) => {
      const result = await this.posting.post(
        {
          idempotencyKey: `deposit:${log.txHash}:${log.logIndex}`,
          memo: `deposit ${log.txHash}`,
          lines: [
            {
              accountId,
              accountType: 'AVAILABLE',
              direction: 'CREDIT',
              amount,
              assetSymbol: 'USDT',
            },
            {
              accountType: 'EXTERNAL',
              direction: 'DEBIT',
              amount,
              assetSymbol: 'USDT',
            },
          ],
        },
        tx,
      );

      // A re-scan replays the same log. The journal is idempotent by
      // construction; the notification has to be told not to repeat.
      if (result.replayed) return false;

      await tx
        .insert(schema.deposit)
        .values({
          accountId,
          networkId,
          amount,
          status: 'CREDITED',
          txHash: log.txHash,
          logIndex: log.logIndex,
          blockNumber: log.blockNumber,
        })
        .onConflictDoNothing();

      // wallet_account -> wallet -> user: the account holds no user id itself.
      const [owner] = await tx
        .select({ userId: schema.wallet.userId })
        .from(schema.walletAccount)
        .innerJoin(
          schema.wallet,
          eq(schema.wallet.id, schema.walletAccount.walletId),
        )
        .where(eq(schema.walletAccount.id, accountId))
        .limit(1);

      if (owner && this.notifications) {
        await this.notifications.post(
          {
            userId: owner.userId,
            type: 'DEPOSIT',
            title: 'Deposit credited',
            body: `${amount} USDT is now available in your wallet.`,
            email: true,
          },
          tx,
        );
      }

      return true;
    });

    if (!credited) return false;

    this.log.log(`Credited ${amount} USDT from ${log.txHash}`);
    return true;
  }

  /**
   * USDT the platform sent itself, credited to TREASURY (PRD §8.3).
   *
   * This exists for reconciliation, not for the dashboard. Platform-owned
   * USDT arriving in the hot wallet lifts the chain side of
   * `ReconciliationService.check()` and not the ledger side, so an unrecorded
   * top-up permanently widens a drift alert that then describes nothing. The
   * amount is the chain's own and the key is the chain's own identifiers, so
   * a re-scan after a restart collides by construction — the same property
   * the deposit path relies on.
   *
   * No `deposit` row and no notification: that table is a user's receipt and
   * this is not a user's money.
   */
  private async creditTreasury(log: TransferLog): Promise<boolean> {
    const amount = usdtString(usdt(log.amount));

    const credited = await this.db.transaction(async (tx) => {
      const result = await this.posting.post(
        {
          idempotencyKey: `treasury-topup:${log.txHash}:${log.logIndex}`,
          memo: `hot wallet top-up ${log.txHash}`,
          lines: [
            {
              accountType: 'TREASURY',
              direction: 'CREDIT',
              amount,
              assetSymbol: 'USDT',
            },
            {
              accountType: 'EXTERNAL',
              direction: 'DEBIT',
              amount,
              assetSymbol: 'USDT',
            },
          ],
        },
        tx,
      );

      if (result.replayed) return false;

      // Written here rather than through AuditService, which takes no
      // transaction handle: an audit row that survived a rolled-back credit
      // would describe custody that never changed. `actorId` is null because
      // the watcher is not a person.
      await tx.insert(schema.auditLog).values({
        actorId: null,
        action: 'TREASURY_TOPUP',
        entity: 'ledger_transaction',
        entityId: result.id,
        reason: `${amount} USDT arrived in the hot wallet from ${log.from} in ${log.txHash}`,
      });

      return true;
    });

    if (!credited) return false;

    this.log.log(`Credited ${amount} USDT of platform float from ${log.txHash}`);
    return true;
  }

  private async ownedAddresses(
    networkId: string,
  ): Promise<{ address: string; accountId: string }[]> {
    return this.db
      .select({
        address: schema.walletAddress.address,
        accountId: schema.walletAddress.accountId,
      })
      .from(schema.walletAddress)
      .where(eq(schema.walletAddress.networkId, networkId));
  }

  private async cursor(networkId: string, finalized: bigint): Promise<bigint> {
    const [row] = await this.db
      .select({ block: schema.chainCursor.lastScannedBlock })
      .from(schema.chainCursor)
      .where(eq(schema.chainCursor.networkId, networkId))
      .limit(1);

    if (row) return BigInt(row.block);

    if (this.config.startBlock !== undefined) {
      return this.config.startBlock < 0n ? 0n : this.config.startBlock;
    }

    // First run, and nobody said where to begin. Starting at zero would scan
    // the chain from genesis; the block before the finalized head means the
    // first scan still covers it.
    //
    // That default is safe only while no deposit address is holding anything.
    // A balance sitting at an address this watcher has never scanned is money
    // whose arriving block is about to fall behind the cursor forever — and
    // the sweep would then move it into the hot wallet, uncredited and no
    // longer attributable to the address it came from. There is no safe guess
    // at how far back to look, so it refuses rather than guessing.
    await this.assertNoUnscannedHoldings(networkId);

    const start = finalized - 1n;
    return start < 0n ? 0n : start;
  }

  private async assertNoUnscannedHoldings(networkId: string): Promise<void> {
    for (const { address } of await this.ownedAddresses(networkId)) {
      const held = await this.chain.tokenBalance(
        this.config.tokenAddress,
        address,
      );
      if (usdt(held).gt(0)) {
        throw new Error(
          `Deposit address ${address} already holds ${held} and this watcher has no cursor, so the block that delivered it is unknown. Set BSC_START_BLOCK to a block at or before that deposit and restart; the credit is idempotent, so re-scanning cannot double-credit.`,
        );
      }
    }
  }

  private async advance(networkId: string, block: bigint): Promise<void> {
    await this.db
      .insert(schema.chainCursor)
      .values({ networkId, lastScannedBlock: block })
      .onConflictDoUpdate({
        target: schema.chainCursor.networkId,
        set: { lastScannedBlock: block, updatedAt: new Date() },
      });
  }

  private async networkId(): Promise<string> {
    const [row] = await this.db
      .select({ id: schema.blockchainNetwork.id })
      .from(schema.blockchainNetwork)
      .where(eq(schema.blockchainNetwork.code, this.config.networkCode))
      .limit(1);

    if (!row) {
      throw new Error(
        `No blockchain_network row for "${this.config.networkCode}".`,
      );
    }
    return row.id;
  }
}
