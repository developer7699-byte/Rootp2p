import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { isAddress } from 'viem';
import * as schema from '../../db/schema';
import { AuditService } from '../../audit/audit.service';
import { MfaService } from '../../auth/v1/mfa.service';
import type { SecurityFactorService } from '../../auth/v1/security-factor.service';
import { DRIZZLE } from '../../ledger/account.service';
import {
  fixedSettings,
  type SettingsReader,
} from '../../settings/platform-settings';

type Db = NodePgDatabase<typeof schema>;

export interface AllowlistEntry {
  id: string;
  address: string;
  label: string | null;
  usableFrom: Date;
}

const HOUR_MS = 3_600_000;

/**
 * Where a user is allowed to withdraw to (PRD §8.4).
 *
 * Two of the three controls on a withdrawal live here, and they are aimed at
 * the same attacker: someone holding a stolen session. The allowlist means
 * they cannot withdraw to an address of their own without first adding it;
 * the cooldown means adding it does not help them today. The gap between
 * those two facts is the window in which the real owner reads the security
 * email and intervenes.
 */
@Injectable()
export class AllowlistService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly mfa: MfaService | SecurityFactorService,
    private readonly audit: AuditService,
    private readonly settings: SettingsReader = fixedSettings(),
    private readonly networkCode = 'BSC_TESTNET',
  ) {}

  async add(
    userId: string,
    address: string,
    otpCode: string,
    options: { label?: string; now?: number } = {},
  ): Promise<AllowlistEntry> {
    const now = options.now ?? Date.now();

    if (!isAddress(address)) {
      throw new BadRequestException(
        `"${address}" is not a BSC address. A withdrawal to a mistyped address is unrecoverable.`,
      );
    }
    if ('verifyAction' in this.mfa) {
      await this.mfa.verifyAction(userId, otpCode, now);
    } else {
      await this.mfa.verify(userId, otpCode, now);
    }

    const cooldownHours = await this.settings.integer(
      'withdrawal.addressCooldownHours',
    );
    const networkId = await this.networkId();

    // A live address already saved keeps the `usable_from` it was given.
    // Letting a re-save move it forwards would make the cooldown optional:
    // add, re-add, and the clock restarts from whenever suits the attacker.
    //
    // A revoked row is the exception, and `setWhere` is what confines the
    // update to it. The unique index covers (user, network, address) without
    // regard to revocation, so a revoked address could never be re-added at
    // all under DO NOTHING: the insert would collide and `find`, which only
    // sees live rows, would then report that nothing was saved. Reviving it
    // restarts the cooldown, because an address the owner removed and added
    // back deserves the same window to be noticed as a brand new one.
    await this.db
      .insert(schema.withdrawalAddress)
      .values({
        userId,
        networkId,
        address,
        label: options.label ?? null,
        usableFrom: new Date(now + cooldownHours * HOUR_MS),
      })
      .onConflictDoUpdate({
        target: [
          schema.withdrawalAddress.userId,
          schema.withdrawalAddress.networkId,
          schema.withdrawalAddress.address,
        ],
        set: {
          revokedAt: null,
          label: options.label ?? null,
          usableFrom: new Date(now + cooldownHours * HOUR_MS),
        },
        setWhere: isNotNull(schema.withdrawalAddress.revokedAt),
      });

    const entry = await this.find(userId, address);
    if (!entry) {
      throw new BadRequestException('That address could not be saved.');
    }

    await this.audit.record({
      actorId: userId,
      action: 'WITHDRAWAL_ADDRESS_ADD',
      entity: 'withdrawal_address',
      entityId: entry.id,
      reason: 'user added a withdrawal address',
      newValue: {
        address: entry.address,
        usableFrom: entry.usableFrom.toISOString(),
      },
    });

    return entry;
  }

  async list(userId: string): Promise<AllowlistEntry[]> {
    const rows = await this.db
      .select()
      .from(schema.withdrawalAddress)
      .where(
        and(
          eq(schema.withdrawalAddress.userId, userId),
          isNull(schema.withdrawalAddress.revokedAt),
        ),
      );
    return rows.map(toEntry);
  }

  /**
   * Take an address off this user's allowlist.
   *
   * Soft, because the audit trail and any withdrawal that already referenced
   * the row must keep pointing at something. No authenticator code is asked
   * for: removing a payout destination only ever narrows where money can go,
   * so the attacker this service is built against gains nothing by it. The
   * row is scoped by user id as well as id, so one user cannot revoke
   * another's — the 404 is deliberate, and says nothing about whether the id
   * exists elsewhere.
   */
  async revoke(
    userId: string,
    id: string,
    now: number = Date.now(),
  ): Promise<void> {
    const [row] = await this.db
      .update(schema.withdrawalAddress)
      .set({ revokedAt: new Date(now) })
      .where(
        and(
          eq(schema.withdrawalAddress.id, id),
          eq(schema.withdrawalAddress.userId, userId),
          isNull(schema.withdrawalAddress.revokedAt),
        ),
      )
      .returning({ address: schema.withdrawalAddress.address });

    if (!row) {
      throw new NotFoundException(
        'That address is not on your withdrawal allowlist.',
      );
    }

    await this.audit.record({
      actorId: userId,
      action: 'WITHDRAWAL_ADDRESS_REVOKE',
      entity: 'withdrawal_address',
      entityId: id,
      reason: 'user removed a withdrawal address',
      oldValue: { address: row.address },
    });
  }

  /**
   * Throws unless this user may withdraw to this address right now. Separate
   * reasons, because "not on your allowlist" and "not usable until tomorrow"
   * ask the user for two different things.
   */
  async assertUsable(
    userId: string,
    address: string,
    now: number = Date.now(),
  ): Promise<AllowlistEntry> {
    const entry = await this.find(userId, address);
    if (!entry) {
      throw new ForbiddenException(
        'That address is not on your withdrawal allowlist.',
      );
    }
    if (entry.usableFrom.getTime() > now) {
      throw new ForbiddenException(
        `That address is not usable until ${entry.usableFrom.toISOString()}. A newly added address waits out a cooldown before it can be withdrawn to.`,
      );
    }
    return entry;
  }

  /** Addresses are compared case-insensitively; EVM checksums are cosmetic. */
  private async find(
    userId: string,
    address: string,
  ): Promise<AllowlistEntry | null> {
    const [row] = await this.db
      .select()
      .from(schema.withdrawalAddress)
      .where(
        and(
          eq(schema.withdrawalAddress.userId, userId),
          sql`lower(${schema.withdrawalAddress.address}) = lower(${address})`,
          isNull(schema.withdrawalAddress.revokedAt),
        ),
      )
      .limit(1);

    return row ? toEntry(row) : null;
  }

  private async networkId(): Promise<string> {
    const [row] = await this.db
      .select({ id: schema.blockchainNetwork.id })
      .from(schema.blockchainNetwork)
      .where(eq(schema.blockchainNetwork.code, this.networkCode))
      .limit(1);

    if (!row) {
      throw new Error(
        `No blockchain_network row for "${this.networkCode}". Seed it before allowlisting addresses.`,
      );
    }
    return row.id;
  }
}

function toEntry(row: typeof schema.withdrawalAddress.$inferSelect) {
  return {
    id: row.id,
    address: row.address,
    label: row.label,
    usableFrom: row.usableFrom,
  };
}
