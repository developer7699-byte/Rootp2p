import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

/**
 * The notification categories whose email copy a user may switch off.
 *
 * `SECURITY` and `DISPUTE` are absent deliberately and must stay absent. A
 * security alert a thief can disable is not a control, and the withdrawal
 * allowlist cooldown exists precisely so the owner has time to read one. A
 * dispute is adversarial and on a clock: a message missed there costs the
 * money under argument.
 */
export const EMAIL_OPT_OUT_ALLOWED = [
  'SETTLEMENT',
  'DEPOSIT',
  'WITHDRAWAL',
  'GIFT_CARD',
  'RECHARGE',
  'RATE_ALERT',
] as const;

export type OptOutableType = (typeof EMAIL_OPT_OUT_ALLOWED)[number];

export interface NotificationInput {
  userId: string;
  /** What happened, in the engine's vocabulary: DEPOSIT, SETTLEMENT, DISPUTE. */
  type: string;
  title: string;
  /** Already rendered. Money arrives here as the string the ledger holds. */
  body: string;
  /** Queue the email copy as well. Receipts and security alerts (PRD §10). */
  email?: boolean;
}

/**
 * The durable record of everything that happened to a user's money (PRD §10).
 *
 * **It takes the caller's transaction, the way `PostingService.post` does.**
 * That is the whole design. A notification written after the journal commits
 * can be lost when the process dies in between, and a notification written
 * before can describe money that never moved. Written *inside* the same
 * transaction, neither is reachable: the journal and the message about it
 * commit together or not at all.
 *
 * So this service does not decide *when* anything happened. It is called from
 * inside transactions that already exist, by the services that own those
 * events.
 *
 * **The in-app row needs no delivery.** Inserting it is delivering it — the
 * bell reads this table. Only the email copy can fail afterwards, which is
 * why only the email copy carries state.
 */
@Injectable()
export class NotificationService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async post(input: NotificationInput, tx?: Db): Promise<void> {
    const db = tx ?? this.db;

    await db.insert(schema.notification).values({
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      emailState: (await this.emailWanted(input, db)) ? 'PENDING' : 'NONE',
    });
  }

  /**
   * Whether the email copy should be queued, after the user's own choice.
   *
   * Only the email channel is refusable, and only for categories that may be
   * refused — see `notification_preference`. The lookup runs on the caller's
   * handle so it joins their transaction rather than reading a row the
   * journal has not committed against yet.
   *
   * A category outside `EMAIL_OPT_OUT_ALLOWED` is never suppressed even if a
   * row somehow lists it. The write path validates the same list, so this is
   * belt and braces — but the thing being protected is a security alert, and
   * one check is not enough for that.
   */
  private async emailWanted(
    input: NotificationInput,
    db: Db,
  ): Promise<boolean> {
    if (!input.email) return false;
    if (!(EMAIL_OPT_OUT_ALLOWED as readonly string[]).includes(input.type)) {
      return true;
    }

    const [row] = await db
      .select({ id: schema.notificationPreference.id })
      .from(schema.notificationPreference)
      .where(
        and(
          eq(schema.notificationPreference.userId, input.userId),
          sql`${input.type} = ANY(${schema.notificationPreference.emailOptOut})`,
        ),
      )
      .limit(1);

    return !row;
  }
}
