import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AuditService } from '../audit/audit.service';
import { usdt } from '../money/money';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import { CapabilityService } from '../capability/capability.service';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

export interface MerchantDesk {
  id: string;
  deskName: string;
  status: string;
  buyEnabled: boolean;
  sellEnabled: boolean;
  /** Null means the desk has no opinion; the platform's limits apply. */
  minOrderUsdt: string | null;
  maxOrderUsdt: string | null;
  /** The platform's own bounds, so a screen can show what it is narrowing. */
  platformMinUsdt: string;
  platformMaxUsdt: string;
}

/**
 * Becoming a merchant (PRD §6.5, §9.3).
 *
 * A desk opens ACTIVE with both P2P capabilities. What actually decides
 * whether a merchant can take an order is the bond — `EligibilityService`
 * requires available USDT of at least the obligation plus the buffer — so a
 * desk with no money is inert however it is flagged. Vetting, when it
 * arrives, is a DENY in the capability registry, which already wins over
 * every grant.
 */
@Injectable()
export class MerchantService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly capabilities: CapabilityService,
    private readonly audit: AuditService,
    private readonly settings: SettingsReader = fixedSettings(),
  ) {}

  async open(userId: string, deskName: string): Promise<MerchantDesk> {
    if (await this.profile(userId)) {
      throw new ConflictException('This account already has a merchant desk.');
    }

    const [row] = await this.db
      .insert(schema.merchantProfile)
      .values({
        userId,
        deskName,
        // APPLIED, not ACTIVE (2026-12-29): a desk may not trade until it
        // has put up an Aadhaar image and a bank passbook and an admin has
        // read both. The sides are enabled so that approval is the only
        // thing standing between this desk and work — the merchant should
        // not also have to find a switch.
        status: 'APPLIED',
        buyEnabled: true,
        sellEnabled: true,
      })
      .returning();

    // The role is what the web shell routes on; the capabilities are what the
    // engine checks. Both, or a merchant has a desk they cannot navigate to.
    const [merchantRole] = await this.db
      .select({ id: schema.role.id })
      .from(schema.role)
      .where(eq(schema.role.name, 'MERCHANT'))
      .limit(1);

    if (merchantRole) {
      await this.db
        .insert(schema.userRole)
        .values({ userId, roleId: merchantRole.id })
        .onConflictDoNothing();
    }

    for (const capability of ['P2P_BUY', 'P2P_SELL'] as const) {
      await this.capabilities.grant(userId, capability, {
        actorId: userId,
        reason: 'merchant desk opened',
      });
      // Granted and then held shut. The grant is what approval restores by
      // simply deleting this deny — `effective()` subtracts denies last, so
      // one row is the whole gate, and `EligibilityService` already reads it
      // on every accept and every feed offer. Desks that existed before
      // 2026-12-29 have no such row and are unaffected.
      await this.capabilities.deny(userId, capability, {
        actorId: null,
        reason: 'Identity documents not yet verified.',
      });
    }

    return desk(row, await this.platformLimits());
  }

  /**
   * The merchant's own open/closed switch, per side.
   *
   * Two separate levers, deliberately. `status` is the platform's: the
   * dispute tracker sets it to INACTIVE after enough defaults, and an admin
   * can too. `buyEnabled` and `sellEnabled` are the merchant's own — going
   * to lunch, running low on rupees, done for the day.
   *
   * A desk the platform stopped cannot resume itself, which is why this
   * refuses on a non-ACTIVE status rather than quietly flipping a flag that
   * `EligibilityService` would then override anyway. The merchant gets told
   * which lever is holding them, because "my desk is idle and I cannot see
   * why" is the complaint the whole eligibility surface is written against.
   */
  async setAvailability(
    userId: string,
    sides: { buyEnabled?: boolean; sellEnabled?: boolean },
  ): Promise<MerchantDesk> {
    const [row] = await this.db
      .select()
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.userId, userId))
      .limit(1);

    if (!row) {
      throw new NotFoundException('This account has no merchant desk.');
    }
    if (row.status !== 'ACTIVE') {
      throw new ForbiddenException(
        `This desk is ${row.status.toLowerCase()} and cannot be reopened from here. Contact support.`,
      );
    }

    const next = {
      buyEnabled: sides.buyEnabled ?? row.buyEnabled,
      sellEnabled: sides.sellEnabled ?? row.sellEnabled,
    };

    if (
      next.buyEnabled === row.buyEnabled &&
      next.sellEnabled === row.sellEnabled
    ) {
      return desk(row, await this.platformLimits());
    }

    const [updated] = await this.db
      .update(schema.merchantProfile)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(schema.merchantProfile.id, row.id))
      .returning();

    await this.audit.record({
      actorId: userId,
      action: 'MERCHANT_AVAILABILITY_SET',
      entity: 'merchant_profile',
      entityId: row.id,
      reason: 'merchant changed which sides their desk accepts',
      oldValue: { buyEnabled: row.buyEnabled, sellEnabled: row.sellEnabled },
      newValue: next,
    });

    return desk(updated, await this.platformLimits());
  }

  /**
   * The size of order this desk wants.
   *
   * A desk can only narrow. A ceiling above the platform's would be inert —
   * no quote that large can be created — and a merchant shown a limit the
   * engine ignores is worse off than one told the setting was refused.
   *
   * Null clears the limit, which is not the same as zero: cleared means "no
   * opinion, platform bounds apply", and zero would be a floor nothing can
   * meet.
   */
  async setOrderLimits(
    userId: string,
    limits: { minOrderUsdt?: string | null; maxOrderUsdt?: string | null },
  ): Promise<MerchantDesk> {
    const [row] = await this.db
      .select()
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.userId, userId))
      .limit(1);

    if (!row) {
      throw new NotFoundException('This account has no merchant desk.');
    }

    const platform = await this.platformLimits();
    const next = {
      minOrderUsdt:
        limits.minOrderUsdt === undefined
          ? row.minOrderUsdt
          : limits.minOrderUsdt,
      maxOrderUsdt:
        limits.maxOrderUsdt === undefined
          ? row.maxOrderUsdt
          : limits.maxOrderUsdt,
    };

    const min = next.minOrderUsdt ? usdt(next.minOrderUsdt) : null;
    const max = next.maxOrderUsdt ? usdt(next.maxOrderUsdt) : null;

    if (min && min.lt(usdt(platform.min))) {
      throw new BadRequestException(
        `The platform's smallest order is ${usdt(platform.min).toFixed()} USDT, so a lower floor would change nothing.`,
      );
    }
    if (max && max.gt(usdt(platform.max))) {
      throw new BadRequestException(
        `The platform's largest order is ${usdt(platform.max).toFixed()} USDT, so a higher ceiling would change nothing.`,
      );
    }
    if (min && max && min.gt(max)) {
      throw new BadRequestException(
        'The smallest order you take cannot be larger than the largest.',
      );
    }

    const [updated] = await this.db
      .update(schema.merchantProfile)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(schema.merchantProfile.id, row.id))
      .returning();

    await this.audit.record({
      actorId: userId,
      action: 'MERCHANT_ORDER_LIMITS_SET',
      entity: 'merchant_profile',
      entityId: row.id,
      reason: 'merchant changed the order sizes their desk takes',
      oldValue: {
        minOrderUsdt: row.minOrderUsdt,
        maxOrderUsdt: row.maxOrderUsdt,
      },
      newValue: next,
    });

    return desk(updated, platform);
  }

  private async platformLimits(): Promise<{ min: string; max: string }> {
    return {
      min: await this.settings.money('order.minUsdt'),
      max: await this.settings.money('order.maxUsdt'),
    };
  }

  async profile(userId: string): Promise<MerchantDesk | null> {
    const [row] = await this.db
      .select()
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.userId, userId))
      .limit(1);

    return row ? desk(row, await this.platformLimits()) : null;
  }
}

function desk(
  row: typeof schema.merchantProfile.$inferSelect,
  platform: { min: string; max: string },
): MerchantDesk {
  return {
    id: row.id,
    deskName: row.deskName,
    status: row.status,
    buyEnabled: row.buyEnabled,
    sellEnabled: row.sellEnabled,
    minOrderUsdt: row.minOrderUsdt,
    maxOrderUsdt: row.maxOrderUsdt,
    platformMinUsdt: platform.min,
    platformMaxUsdt: platform.max,
  };
}
