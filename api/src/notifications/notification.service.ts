import { Inject, Injectable } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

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
    await (tx ?? this.db).insert(schema.notification).values({
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      emailState: input.email ? 'PENDING' : 'NONE',
    });
  }
}
