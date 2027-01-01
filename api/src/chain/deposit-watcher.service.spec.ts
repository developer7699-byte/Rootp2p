import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { PostingService } from '../ledger/posting.service';
import {
  makeTestDb,
  seedAsset,
  seedUser,
  type TestDb,
} from '../ledger/test-db';
import type { ChainClient, TransferLog } from './chain.types';
import { NotificationService } from '../notifications/notification.service';
import { DepositWatcherService } from './deposit-watcher.service';
import { HdWalletService } from './hd-wallet.service';
import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';

const TOKEN = '0x1111111111111111111111111111111111111111';
const NETWORK = 'BSC_TESTNET';
/**
 * Checksummed on purpose. `hotAccount().address` is EIP-55, a `TransferLog.to`
 * arrives in whatever case the node sent, and a comparison that forgets to
 * lowercase one side misses every top-up in silence.
 */
const HOT = '0x71C8e2F1d46788B2c99aF0394A723eF100000000';

/** A scripted chain. The watcher is what is under test, not the network. */
class FakeChain implements ChainClient {
  finalized = 100n;
  logs: TransferLog[] = [];
  ranges: [bigint, bigint][] = [];
  failNextLogs: Error | null = null;

  assertNetwork(): Promise<void> {
    return Promise.resolve();
  }
  nativeBalance(): Promise<string> {
    return Promise.resolve('0');
  }
  tokenHoldings = new Map<string, string>();
  tokenBalance(_token: string, address: string): Promise<string> {
    return Promise.resolve(
      this.tokenHoldings.get(address.toLowerCase()) ?? '0',
    );
  }
  finalizedBlockNumber(): Promise<bigint> {
    return Promise.resolve(this.finalized);
  }
  transferLogs(
    fromBlock: bigint,
    toBlock: bigint,
    _token: string,
    toAddresses: string[],
  ): Promise<TransferLog[]> {
    this.ranges.push([fromBlock, toBlock]);
    if (this.failNextLogs) {
      const err = this.failNextLogs;
      this.failNextLogs = null;
      return Promise.reject(err);
    }
    const owned = new Set(toAddresses.map((a) => a.toLowerCase()));
    return Promise.resolve(
      this.logs.filter(
        (l) =>
          owned.has(l.to.toLowerCase()) &&
          l.blockNumber >= fromBlock &&
          l.blockNumber <= toBlock,
      ),
    );
  }
}

let t: TestDb;
let accounts: AccountService;
let balances: BalanceService;
let posting: PostingService;
let wallets: HdWalletService;
let chain: FakeChain;
let watcher: DepositWatcherService;
let userId: string;
let accountId: string;
let depositAddress: string;

beforeAll(() => {
  t = makeTestDb();
  accounts = new AccountService(t.db);
  balances = new BalanceService(t.db);
  posting = new PostingService(t.db, accounts, balances);
}, 30000);

beforeEach(async () => {
  await t.reset();
  const assetId = await seedAsset(t.pool);
  await t.pool.query(
    `INSERT INTO blockchain_network (asset_id, code, name) VALUES ($1, $2, 'BSC Testnet')`,
    [assetId, NETWORK],
  );
  wallets = new HdWalletService(t.db, accounts, {
    seedPhrase: generateMnemonic(wordlist, 128),
  });
  userId = await seedUser(t.pool, 'depositor@example.test');
  // The §9.1 gate: verified email plus an enrolled authenticator.
  await t.pool.query(
    `UPDATE "user"
        SET email_verified_at = now(),
            mfa_secret = 'AAAAAAAAAAAAAAAA',
            mfa_enrolled_at = now()
      WHERE id = $1`,
    [userId],
  );
  accountId = await accounts.ensureAccount(userId, 'USDT');
  depositAddress = await wallets.addressFor(userId);

  chain = new FakeChain();
  watcher = new DepositWatcherService(
    t.db,
    chain,
    posting,
    {
      tokenAddress: TOKEN,
      networkCode: NETWORK,
      hotWalletAddress: HOT,
      maxBlockRange: 50n,
    },
    new NotificationService(t.db),
  );
});

afterAll(async () => {
  await t.close();
});

function transfer(over: Partial<TransferLog> = {}): TransferLog {
  return {
    from: '0x2222222222222222222222222222222222222222',
    to: depositAddress,
    amount: '100',
    txHash: `0x${'a'.repeat(64)}`,
    logIndex: 0,
    blockNumber: 100n,
    ...over,
  };
}

async function journalsFor(txHash: string): Promise<number> {
  const r = await t.pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ledger_transaction WHERE idempotency LIKE $1`,
    [`deposit:${txHash}%`],
  );
  return r.rows[0].n;
}

async function totalFor(accountType: string): Promise<string> {
  const r = await t.pool.query<{ total: string }>(
    `SELECT COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END), 0)::numeric(38,18)::text AS total
       FROM ledger_entry WHERE account_type = $1 AND asset_symbol = 'USDT'`,
    [accountType],
  );
  return r.rows[0].total;
}

const treasuryTotal = () => totalFor('TREASURY');

describe('crediting a deposit (PRD §8.2)', () => {
  it('credits a finalized transfer to the owner', async () => {
    chain.logs = [transfer()];

    await watcher.scanOnce();

    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '100.000000000000000000',
    );
  });

  it('tells the depositor, in the transaction that credited them', async () => {
    chain.logs = [transfer()];

    await watcher.scanOnce();

    const rows = await t.pool.query<{
      user_id: string;
      type: string;
      email_state: string;
    }>(`SELECT user_id, type, email_state FROM notification`);
    expect(rows.rows).toEqual([
      { user_id: userId, type: 'DEPOSIT', email_state: 'PENDING' },
    ]);
  });

  it('does not tell them twice when the same log is re-scanned', async () => {
    chain.logs = [transfer()];
    await watcher.scanOnce();
    await watcher.resetCursorTo(0n);
    await watcher.scanOnce();

    const rows = await t.pool.query(`SELECT 1 FROM notification`);
    expect(rows.rowCount).toBe(1);
  });

  it('records the deposit against its transaction', async () => {
    chain.logs = [transfer()];

    await watcher.scanOnce();

    const r = await t.pool.query<{
      tx_hash: string;
      status: string;
      amount: string;
    }>(`SELECT tx_hash, status, amount FROM deposit`);
    expect(r.rows[0].tx_hash).toBe(`0x${'a'.repeat(64)}`);
    expect(r.rows[0].status).toBe('CREDITED');
    expect(r.rows[0].amount).toBe('100.000000000000000000');
  });

  /** Review Focus #1. */
  it('credits once when the same block is scanned twice', async () => {
    chain.logs = [transfer()];

    await watcher.scanOnce();
    await watcher.resetCursorTo(99n);
    await watcher.scanOnce();

    expect(await journalsFor(`0x${'a'.repeat(64)}`)).toBe(1);
    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '100.000000000000000000',
    );
  });

  it('treats two transfers in one transaction as two deposits', async () => {
    chain.logs = [
      transfer({ logIndex: 0, amount: '10' }),
      transfer({ logIndex: 1, amount: '15' }),
    ];

    await watcher.scanOnce();

    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '25.000000000000000000',
    );
  });

  it('ignores a transfer to an address we do not own', async () => {
    chain.logs = [
      transfer({ to: '0x3333333333333333333333333333333333333333' }),
    ];

    await watcher.scanOnce();

    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '0.000000000000000000',
    );
  });

  it('credits the external account, so the journal balances', async () => {
    chain.logs = [transfer()];

    await watcher.scanOnce();

    const r = await t.pool.query<{ s: string }>(
      `SELECT COALESCE(SUM(CASE WHEN direction='CREDIT' THEN amount ELSE -amount END),0)::text AS s
         FROM ledger_entry e JOIN ledger_transaction x ON x.id = e.transaction_id
        WHERE x.idempotency LIKE 'deposit:%'`,
    );
    expect(Number(r.rows[0].s)).toBe(0);
  });
});

/** Review Focus #2 — the failure that loses money silently. */
describe('where the watcher reads', () => {
  /**
   * A fresh watcher has nothing behind it: an address only exists once a user
   * asked for one. Starting at genesis would scan years of blocks to find
   * nothing.
   */
  it('starts at the finalized head, not at genesis', async () => {
    chain.finalized = 40_000_000n;

    await watcher.scanOnce();

    expect(chain.ranges[0][0]).toBe(40_000_000n);
  });

  /**
   * The hazard (DEMO.md §5): the watcher was started after a deposit had
   * already landed, so the cursor opened at the finalized head and the block
   * holding that transfer was behind it forever. Money sitting at a deposit
   * address that the watcher has never scanned is the one state where
   * defaulting to the head is destructive, so that is the state it refuses.
   */
  it('refuses to default to the head when an address already holds tokens', async () => {
    chain.tokenHoldings.set(depositAddress.toLowerCase(), '150');

    await expect(watcher.scanOnce()).rejects.toThrow(/BSC_START_BLOCK/);
  });

  it('honours an explicit start block even when an address holds tokens', async () => {
    chain.tokenHoldings.set(depositAddress.toLowerCase(), '150');
    const recovering = new DepositWatcherService(t.db, chain, posting, {
      tokenAddress: TOKEN,
      networkCode: 'BSC_TESTNET',
      hotWalletAddress: HOT,
      maxBlockRange: 500n,
      startBlock: 10n,
    });

    await recovering.scanOnce();

    expect(chain.ranges[0][0]).toBe(11n);
  });

  it('never reads past the finalized head', async () => {
    chain.finalized = 100n;

    await watcher.scanOnce();

    for (const [, to] of chain.ranges) {
      expect(to).toBeLessThanOrEqual(100n);
    }
  });

  it('resumes from where it stopped rather than rescanning everything', async () => {
    await watcher.scanOnce();
    chain.ranges = [];
    chain.finalized = 120n;

    await watcher.scanOnce();

    expect(chain.ranges[0][0]).toBe(101n);
  });

  it('catches up across every missed range and credits the deposit waiting there', async () => {
    await watcher.scanOnce();
    chain.ranges = [];
    chain.finalized = 220n;
    chain.logs = [
      transfer({
        amount: '1',
        blockNumber: 210n,
        txHash: `0x${'b'.repeat(64)}`,
      }),
    ];

    const result = await watcher.catchUp();

    expect(result.chunks).toBeGreaterThan(1);
    expect(chain.ranges[0][0]).toBe(101n);
    expect(chain.ranges.at(-1)?.[1]).toBe(220n);
    for (let i = 1; i < chain.ranges.length; i++) {
      expect(chain.ranges[i][0]).toBe(chain.ranges[i - 1][1] + 1n);
    }
    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '1.000000000000000000',
    );
  });

  /**
   * The head is read once, not after every chunk.
   *
   * Re-reading it each lap means chasing it: a chunk costs a round trip and
   * BSC finalizes another block inside that round trip, so the loop goes
   * again for it — for ever, on a watcher that is already current. The fake
   * below is that worst case made explicit: every read of the head finds a
   * new block. Against a loop that re-read it, this never terminates.
   */
  it('reads the head once instead of chasing a chain that keeps moving', async () => {
    await watcher.scanOnce();
    chain.ranges = [];
    let reads = 0;
    chain.finalizedBlockNumber = () => {
      reads += 1;
      return Promise.resolve(100n + BigInt(reads));
    };

    const result = await watcher.catchUp();

    expect(result.chunks).toBe(1);
    expect(chain.ranges).toHaveLength(1);
  });

  /** Blocks that land mid-catch-up are the next tick's work, not lost. */
  it('credits a deposit that arrived while it was catching up, on the next run', async () => {
    await watcher.scanOnce();
    chain.finalized = 220n;
    chain.logs = [
      transfer({
        amount: '2',
        blockNumber: 215n,
        txHash: `0x${'c'.repeat(64)}`,
      }),
    ];

    await watcher.catchUp();
    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '2.000000000000000000',
    );

    // A block finalized after that run began: untouched by it, picked up here.
    chain.finalized = 260n;
    chain.logs.push(
      transfer({
        amount: '3',
        blockNumber: 255n,
        txHash: `0x${'d'.repeat(64)}`,
      }),
    );

    await watcher.catchUp();

    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '5.000000000000000000',
    );
  });

  it('does not advance its cursor when the scan failed', async () => {
    chain.failNextLogs = new Error('rpc went away');

    await expect(watcher.scanOnce()).rejects.toThrow(/rpc/);
    const attempted = chain.ranges[0][0];

    chain.ranges = [];
    await watcher.scanOnce();
    expect(chain.ranges[0][0]).toBe(attempted);
  });

  it('walks a long gap in bounded ranges rather than one huge query', async () => {
    await watcher.resetCursorTo(0n);
    chain.finalized = 500n;
    chain.ranges = [];

    await watcher.scanOnce();

    for (const [from, to] of chain.ranges) {
      expect(to - from).toBeLessThan(50n);
    }
  });

  it('does nothing when no new block has finalized', async () => {
    await watcher.scanOnce();
    chain.ranges = [];

    const result = await watcher.scanOnce();

    expect(chain.ranges).toEqual([]);
    expect(result.credited).toEqual([]);
  });
});

/**
 * PRD §8.3 float. USDT sent into the hot wallet by hand lifts the chain side
 * of reconciliation and not the ledger side, so left unrecorded it widens a
 * drift alert that then describes nothing. The watcher records it instead, off
 * the chain's own numbers, so nobody has to remember to.
 */
describe('platform float into the hot wallet', () => {
  const OUTSIDE = '0x4444444444444444444444444444444444444444';

  it('credits a transfer from outside to TREASURY', async () => {
    chain.logs = [transfer({ from: OUTSIDE, to: HOT, amount: '500' })];

    await watcher.scanOnce();

    expect(await treasuryTotal()).toBe('500.000000000000000000');
  });

  it('debits EXTERNAL, so the journal balances', async () => {
    chain.logs = [transfer({ from: OUTSIDE, to: HOT, amount: '500' })];

    await watcher.scanOnce();

    expect(await totalFor('EXTERNAL')).toBe('-500.000000000000000000');
  });

  /**
   * The correctness heart of this. A sweep is already on the books as the
   * deposit that funded it; counting it again as a top-up would create drift
   * of exactly the amount swept.
   */
  it('ignores a sweep arriving from one of our own deposit addresses', async () => {
    chain.logs = [
      transfer({ from: depositAddress, to: HOT, amount: '500' }),
    ];

    await watcher.scanOnce();

    expect(await treasuryTotal()).toBe('0.000000000000000000');
  });

  it('matches the hot wallet whatever case the log carries', async () => {
    chain.logs = [
      transfer({ from: OUTSIDE, to: HOT.toLowerCase(), amount: '500' }),
    ];

    await watcher.scanOnce();

    expect(await treasuryTotal()).toBe('500.000000000000000000');
  });

  it('ignores a sweep whatever case the deposit address arrives in', async () => {
    chain.logs = [
      transfer({
        from: depositAddress.toLowerCase(),
        to: HOT,
        amount: '500',
      }),
    ];

    await watcher.scanOnce();

    expect(await treasuryTotal()).toBe('0.000000000000000000');
  });

  it('credits once when the same block is scanned twice', async () => {
    chain.logs = [transfer({ from: OUTSIDE, to: HOT, amount: '500' })];

    await watcher.scanOnce();
    await watcher.resetCursorTo(99n);
    await watcher.scanOnce();

    expect(await treasuryTotal()).toBe('500.000000000000000000');
  });

  it('treats two top-ups in one transaction as two credits', async () => {
    chain.logs = [
      transfer({ from: OUTSIDE, to: HOT, amount: '500', logIndex: 0 }),
      transfer({ from: OUTSIDE, to: HOT, amount: '300', logIndex: 1 }),
    ];

    await watcher.scanOnce();

    expect(await treasuryTotal()).toBe('800.000000000000000000');
  });

  /** Not a user's money, so not a user's receipt and not a user's news. */
  it('writes no deposit row and notifies nobody', async () => {
    chain.logs = [transfer({ from: OUTSIDE, to: HOT, amount: '500' })];

    await watcher.scanOnce();

    expect((await t.pool.query(`SELECT 1 FROM deposit`)).rowCount).toBe(0);
    expect((await t.pool.query(`SELECT 1 FROM notification`)).rowCount).toBe(0);
  });

  it('records the transaction and the sending address in the audit trail', async () => {
    chain.logs = [transfer({ from: OUTSIDE, to: HOT, amount: '500' })];

    await watcher.scanOnce();

    const r = await t.pool.query<{
      actor_id: string | null;
      action: string;
      reason: string;
    }>(`SELECT actor_id, action, reason FROM audit_log`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].actor_id).toBeNull();
    expect(r.rows[0].action).toBe('TREASURY_TOPUP');
    expect(r.rows[0].reason).toContain(OUTSIDE);
    expect(r.rows[0].reason).toContain(`0x${'a'.repeat(64)}`);
  });

  it('audits once when the same block is scanned twice', async () => {
    chain.logs = [transfer({ from: OUTSIDE, to: HOT, amount: '500' })];

    await watcher.scanOnce();
    await watcher.resetCursorTo(99n);
    await watcher.scanOnce();

    expect((await t.pool.query(`SELECT 1 FROM audit_log`)).rowCount).toBe(1);
  });

  it('still credits a user deposit to AVAILABLE', async () => {
    chain.logs = [
      transfer({ amount: '100' }),
      transfer({
        from: OUTSIDE,
        to: HOT,
        amount: '500',
        txHash: `0x${'b'.repeat(64)}`,
      }),
    ];

    await watcher.scanOnce();

    expect(await balances.balance(accountId, 'AVAILABLE')).toBe(
      '100.000000000000000000',
    );
    expect(await treasuryTotal()).toBe('500.000000000000000000');
  });

  /**
   * A fresh environment has no deposit addresses at all, and the hot wallet
   * still needs watching — the `addresses.length` guard used to skip the whole
   * log read.
   */
  it('watches the hot wallet even with no deposit addresses yet', async () => {
    await t.pool.query(`DELETE FROM wallet_address`);
    chain.logs = [transfer({ from: OUTSIDE, to: HOT, amount: '500' })];

    await watcher.scanOnce();

    expect(await treasuryTotal()).toBe('500.000000000000000000');
  });
});
