import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AuditService } from '../audit/audit.service';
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
        status: 'ACTIVE',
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
    }

    return desk(row);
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
      return desk(row);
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

    return desk(updated);
  }

  async profile(userId: string): Promise<MerchantDesk | null> {
    const [row] = await this.db
      .select()
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.userId, userId))
      .limit(1);

    return row ? desk(row) : null;
  }
}

function desk(row: typeof schema.merchantProfile.$inferSelect): MerchantDesk {
  return {
    id: row.id,
    deskName: row.deskName,
    status: row.status,
    buyEnabled: row.buyEnabled,
    sellEnabled: row.sellEnabled,
  };
}
