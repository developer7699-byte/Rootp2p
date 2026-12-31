import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, notExists, or, sql, gt } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import type { CapabilityKey, OverrideMeta } from './capability.types';

type Db = NodePgDatabase<typeof schema>;

/**
 * An override that still counts: either it never expires, or its expiry is
 * still ahead of the database's own clock.
 *
 * Takes the column rather than the table because `anyoneHolds` joins
 * `user_capability` to an alias of itself, and an alias is a different type
 * to Drizzle even though it is the same table. Shared by `effective()` and
 * `anyoneHolds()` on purpose: the expiry test is the one piece of this file
 * that both the union and the subtraction depend on, and two copies of it
 * would be two chances for a lapsed deny to keep biting — or for a live one
 * to stop.
 */
function live(expiresAt: AnyPgColumn) {
  return or(isNull(expiresAt), gt(expiresAt, sql`now()`));
}

@Injectable()
export class CapabilityService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /**
   * PRD §9.3:
   *
   *     effective = (role grants ∪ user grants) − user denies
   *
   * The subtraction is applied last and unconditionally, so no ordering of
   * rows can let a deny lose. Expired overrides — in either direction — are
   * filtered out before the sets are combined.
   */
  async effective(userId: string, tx?: Db): Promise<Set<CapabilityKey>> {
    const db = tx ?? this.db;
    const roleGrants = await db
      .select({ capability: schema.roleCapability.capability })
      .from(schema.roleCapability)
      .innerJoin(schema.userRole, eq(schema.userRole.userId, userId))
      .innerJoin(
        schema.role,
        and(
          eq(schema.role.id, schema.userRole.roleId),
          eq(schema.role.name, schema.roleCapability.role),
        ),
      );

    const overrides = await db
      .select({
        capability: schema.userCapability.capability,
        effect: schema.userCapability.effect,
      })
      .from(schema.userCapability)
      .where(
        and(
          eq(schema.userCapability.userId, userId),
          live(schema.userCapability.expiresAt),
        ),
      );

    const allowed = new Set<CapabilityKey>(roleGrants.map((r) => r.capability));
    for (const o of overrides) {
      if (o.effect === 'ALLOW') allowed.add(o.capability);
    }
    // Deny always wins — applied after every union.
    for (const o of overrides) {
      if (o.effect === 'DENY') allowed.delete(o.capability);
    }
    return allowed;
  }

  async can(userId: string, key: CapabilityKey, tx?: Db): Promise<boolean> {
    return (await this.effective(userId, tx)).has(key);
  }

  /**
   * Whether anybody at all currently holds this capability.
   *
   * Tier 3 asks before it offers to source a card: promising a customer we
   * will go and find one, locking their money for it, and then cancelling
   * fifteen minutes later because no desk was ever eligible is worse than
   * the out-of-stock refusal it replaced.
   *
   * Only user-level overrides are consulted, because that is the only way
   * this capability is ever handed out — it is granted to no role by
   * default, desk by desk by an admin.
   *
   * **Denies are subtracted, exactly as `effective()` subtracts them.** This
   * method used to count live ALLOW rows alone, reasoning that one user's
   * deny does not make the question false for everyone. That reasoning was
   * wrong in the only shape the question is ever asked in, and the wrongness
   * was load-bearing. `deny()` writes a *separate* DENY row — the unique key
   * is `(userId, capability, effect)` precisely so a grant cannot overwrite a
   * hold — and the admin users screen offers grant and deny and no revoke at
   * all. Deny is therefore the only un-approval control an operator has, and
   * with a single approved desk an ALLOW-only count went on answering `true`
   * after it was pressed: every out-of-stock order still offered the wait and
   * every router failure still broadcast, while `assertMaySource` — which
   * does subtract denies — refused the one desk that could have taken it. The
   * customer's USDT locked for fifteen minutes against a promise nobody was
   * allowed to serve, then cancelled. That is the precise outcome this
   * method exists to prevent.
   *
   * A holder is therefore a user with a live ALLOW and no live DENY of the
   * same capability. One query — a correlated `NOT EXISTS`, never a scan of
   * every override row into JS, because this runs inside the settlement
   * transaction that holds the order row `FOR UPDATE`.
   */
  async anyoneHolds(key: CapabilityKey, tx?: Db): Promise<boolean> {
    const db = tx ?? this.db;
    const denied = alias(schema.userCapability, 'denied');
    const [row] = await db
      .select({ userId: schema.userCapability.userId })
      .from(schema.userCapability)
      .where(
        and(
          eq(schema.userCapability.capability, key),
          eq(schema.userCapability.effect, 'ALLOW'),
          live(schema.userCapability.expiresAt),
          notExists(
            db
              .select({ id: denied.id })
              .from(denied)
              .where(
                and(
                  eq(denied.userId, schema.userCapability.userId),
                  eq(denied.capability, key),
                  eq(denied.effect, 'DENY'),
                  live(denied.expiresAt),
                ),
              ),
          ),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async grant(
    userId: string,
    key: CapabilityKey,
    meta: OverrideMeta,
  ): Promise<void> {
    await this.upsert(userId, key, 'ALLOW', meta);
  }

  async deny(
    userId: string,
    key: CapabilityKey,
    meta: OverrideMeta,
  ): Promise<void> {
    await this.upsert(userId, key, 'DENY', meta);
  }

  /**
   * Lift an override, leaving whatever the role grants in its place.
   *
   * `grant` cannot undo a `deny`: the unique key is
   * `(userId, capability, effect)`, so an ALLOW and a DENY coexist happily
   * and `effective()` subtracts denies last and unconditionally. The only
   * way back is to delete the row.
   *
   * Deleting nothing is success. A caller lifting a hold that already
   * expired, or approving a desk twice, is not a fault.
   */
  async revoke(
    userId: string,
    key: CapabilityKey,
    effect: 'ALLOW' | 'DENY',
  ): Promise<void> {
    await this.db
      .delete(schema.userCapability)
      .where(
        and(
          eq(schema.userCapability.userId, userId),
          eq(schema.userCapability.capability, key),
          eq(schema.userCapability.effect, effect),
        ),
      );
  }

  private async upsert(
    userId: string,
    capability: CapabilityKey,
    effect: 'ALLOW' | 'DENY',
    meta: OverrideMeta,
  ): Promise<void> {
    const reason = meta.reason?.trim() ?? '';
    if (!reason) {
      throw new BadRequestException(
        'A capability override needs a reason. An override nobody can explain is an override nobody can safely lift.',
      );
    }

    await this.db
      .insert(schema.userCapability)
      .values({
        userId,
        capability,
        effect,
        actorId: meta.actorId,
        reason,
        expiresAt: meta.expiresAt ?? null,
      })
      .onConflictDoUpdate({
        target: [
          schema.userCapability.userId,
          schema.userCapability.capability,
          schema.userCapability.effect,
        ],
        set: {
          actorId: meta.actorId,
          reason,
          expiresAt: meta.expiresAt ?? null,
        },
      });
  }
}
