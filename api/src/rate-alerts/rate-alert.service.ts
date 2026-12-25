import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { NotificationService } from '../notifications/notification.service';
import { RateService } from '../rates/rate.service';

type Db = NodePgDatabase<typeof schema>;

export type AlertDirection = 'ABOVE' | 'BELOW';

export interface RateAlert {
  id: string;
  direction: AlertDirection;
  targetInr: string;
  active: boolean;
  triggeredAt: Date | null;
  triggeredRateInr: string | null;
  createdAt: Date;
}

/** One alert per user per direction is plenty, and keeps the sweep cheap. */
const MAX_ACTIVE_PER_USER = 5;

/**
 * Price alerts: "tell me when USDT crosses this".
 *
 * **An alert fires once and switches itself off** (decided 2026-12-25). A
 * rate sitting near the target crosses back and forth all afternoon, and an
 * alert that re-fires on every crossing turns one piece of news into forty
 * notifications. Re-arming is deliberate, so the user says whether they
 * still care.
 *
 * Every comparison happens in PostgreSQL against `NUMERIC(20,2)`. A
 * threshold compared in a JavaScript number is a threshold that fires at
 * nearly the right price, which for an alert is the same as fires wrongly.
 */
@Injectable()
export class RateAlertService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly rates: RateService,
    private readonly notifications: NotificationService,
  ) {}

  async list(userId: string): Promise<RateAlert[]> {
    return this.db
      .select({
        id: schema.rateAlert.id,
        direction: schema.rateAlert.direction,
        targetInr: schema.rateAlert.targetInr,
        active: schema.rateAlert.active,
        triggeredAt: schema.rateAlert.triggeredAt,
        triggeredRateInr: schema.rateAlert.triggeredRateInr,
        createdAt: schema.rateAlert.createdAt,
      })
      .from(schema.rateAlert)
      .where(eq(schema.rateAlert.userId, userId))
      .orderBy(desc(schema.rateAlert.createdAt));
  }

  /**
   * Arm an alert.
   *
   * An alert the current rate already satisfies is refused rather than
   * created, because it would fire on the next sweep and read as a bug: ask
   * to be told when the price rises above 92 while it is 95, and an instant
   * notification is noise, not news. The refusal says the current rate so
   * the user can pick a target that means something.
   */
  async create(
    userId: string,
    input: { direction: AlertDirection; targetInr: string },
  ): Promise<RateAlert> {
    const active = await this.db
      .select({ id: schema.rateAlert.id })
      .from(schema.rateAlert)
      .where(
        and(
          eq(schema.rateAlert.userId, userId),
          eq(schema.rateAlert.active, true),
        ),
      );

    if (active.length >= MAX_ACTIVE_PER_USER) {
      throw new BadRequestException(
        `You already have ${MAX_ACTIVE_PER_USER} alerts waiting. Remove one first.`,
      );
    }

    const current = await this.currentRate();
    if (current !== null && crosses(input.direction, current, input.targetInr)) {
      throw new BadRequestException(
        `USDT is already at ₹${current}, so that alert would fire immediately. Pick a target on the other side of it.`,
      );
    }

    const [row] = await this.db
      .insert(schema.rateAlert)
      .values({
        userId,
        direction: input.direction,
        targetInr: input.targetInr,
      })
      .returning();

    return toAlert(row);
  }

  /** Removing one is a delete, not a flag: a spent alert is already off. */
  async remove(userId: string, id: string): Promise<void> {
    const [row] = await this.db
      .delete(schema.rateAlert)
      .where(
        and(eq(schema.rateAlert.id, id), eq(schema.rateAlert.userId, userId)),
      )
      .returning({ id: schema.rateAlert.id });

    if (!row) throw new NotFoundException('No such alert.');
  }

  /**
   * Fire every armed alert the current rate has crossed.
   *
   * Run by the clock. The disarm and the notification are one transaction,
   * so a crash between them cannot leave an alert that fired without telling
   * anyone, or told someone and stayed armed to tell them again.
   *
   * A dead rate feed fires nothing. That is the right failure: an alert that
   * did not go off is a missed message, while one that fires against a stale
   * price is a wrong one, and a wrong price is what people trade on.
   */
  async sweep(now: Date = new Date()): Promise<number> {
    const rate = await this.currentRate();
    if (rate === null) return 0;

    const due = await this.db
      .select()
      .from(schema.rateAlert)
      .where(
        and(
          eq(schema.rateAlert.active, true),
          sql`(
            (${schema.rateAlert.direction} = 'ABOVE' AND ${rate}::numeric(20,2) >= ${schema.rateAlert.targetInr})
            OR
            (${schema.rateAlert.direction} = 'BELOW' AND ${rate}::numeric(20,2) <= ${schema.rateAlert.targetInr})
          )`,
        ),
      );

    let fired = 0;
    for (const alert of due) {
      await this.db.transaction(async (tx) => {
        // The predicate carries `active = true`, so two sweeps overlapping
        // cannot both fire the same alert.
        const [disarmed] = await tx
          .update(schema.rateAlert)
          .set({ active: false, triggeredAt: now, triggeredRateInr: rate })
          .where(
            and(
              eq(schema.rateAlert.id, alert.id),
              eq(schema.rateAlert.active, true),
            ),
          )
          .returning({ id: schema.rateAlert.id });

        if (!disarmed) return;

        await this.notifications.post(
          {
            userId: alert.userId,
            type: 'RATE_ALERT',
            title: `USDT is ₹${rate}`,
            body:
              alert.direction === 'ABOVE'
                ? `It has risen above your ₹${alert.targetInr} alert. The alert is now off.`
                : `It has dropped below your ₹${alert.targetInr} alert. The alert is now off.`,
            email: true,
          },
          tx,
        );

        fired += 1;
      });
    }

    return fired;
  }

  /** Null when pricing is down — a read must not fail on a dead feed. */
  private async currentRate(): Promise<string | null> {
    try {
      return await this.rates.indicative();
    } catch {
      return null;
    }
  }

  /** What the screen shows above the form. Null when pricing is down. */
  async currentRateInr(): Promise<string | null> {
    return this.currentRate();
  }
}

/**
 * String comparison is not enough ("9" > "10"), and a JavaScript number is
 * forbidden for money, so this compares as fixed-point integers of paise.
 */
function crosses(
  direction: AlertDirection,
  rateInr: string,
  targetInr: string,
): boolean {
  const paise = (v: string): bigint => {
    const [whole, frac = ''] = v.trim().split('.');
    return BigInt(whole + (frac + '00').slice(0, 2));
  };

  return direction === 'ABOVE'
    ? paise(rateInr) >= paise(targetInr)
    : paise(rateInr) <= paise(targetInr);
}

function toAlert(row: typeof schema.rateAlert.$inferSelect): RateAlert {
  return {
    id: row.id,
    direction: row.direction,
    targetInr: row.targetInr,
    active: row.active,
    triggeredAt: row.triggeredAt,
    triggeredRateInr: row.triggeredRateInr,
    createdAt: row.createdAt,
  };
}
