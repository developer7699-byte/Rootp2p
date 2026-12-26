import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  EMAIL_SENDER,
  type EmailSender,
  isPermanent,
} from '../auth/v1/email-sender';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { renderNotificationEmail } from './email-templates';

type Db = NodePgDatabase<typeof schema>;

interface Claimed extends Record<string, unknown> {
  id: string;
  email: string;
  type: string;
  displayName: string | null;
  antiPhishingCode: string | null;
  title: string;
  body: string;
  createdAt: Date | string;
  attempts: number;
}

export interface DeliveryResult {
  sent: number;
  failed: number;
}

/**
 * Delivering the email copy of a notification (PRD §10).
 *
 * The in-app row is already delivered — it committed with the journal, and
 * the bell reads it. This drains the one channel that can fail after the
 * fact, and everything here is shaped by that being a *retry* problem rather
 * than a sending problem.
 *
 * **Claim, then send — never the other way round.** Rows are taken with
 * `FOR UPDATE SKIP LOCKED`, and the attempt is counted and the backoff
 * pushed out *inside the claiming transaction*, before the provider is
 * called. A process that dies mid-send therefore leaves a row that retries
 * once its backoff passes, with its attempt already counted, so a crash loop
 * cannot send the same receipt forever. The cost is the honest one for any
 * outbox: delivery is **at least once**, not exactly once.
 *
 * `SKIP LOCKED` is worth nothing on a single instance and is the difference
 * between one email and two on the day there is a second. It is one clause
 * now and a rewrite later.
 *
 * **A failure is bounded and findable.** A row becomes `FAILED` either after
 * `MAX_ATTEMPTS` or the moment the provider says something another attempt
 * will not change — a rejected address, a refused key. Either way it is a
 * dead letter an operator can query, not a queue that quietly spins.
 */
@Injectable()
export class DeliveryService {
  /** One pass claims at most this many, so a tick cannot run unbounded. */
  static readonly BATCH = 50;
  /** After this many failures the row is a dead letter, not a retry. */
  static readonly MAX_ATTEMPTS = 5;

  private readonly log = new Logger(DeliveryService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    /**
     * Tests narrow this; the container has no `Number` to give and must be
     * told so explicitly, or it tries to resolve one and the whole module
     * fails to instantiate.
     */
    @Optional() private readonly batch: number = DeliveryService.BATCH,
  ) {}

  async deliverOnce(): Promise<DeliveryResult> {
    const claimed = await this.claim();
    let sent = 0;
    let failed = 0;

    for (const row of claimed) {
      try {
        const rendered = renderNotificationEmail({
          type: row.type,
          title: row.title,
          body: row.body,
          recipientEmail: row.email,
          displayName: row.displayName,
          antiPhishingCode: row.antiPhishingCode,
          createdAt: row.createdAt,
        });
        await this.email.send(
          row.email,
          rendered.subject,
          rendered.text,
          rendered.html,
          rendered.attachments,
        );
        await this.db
          .update(schema.notification)
          .set({ emailState: 'SENT', deliveredAt: new Date() })
          .where(eq(schema.notification.id, row.id));
        sent++;
      } catch (err) {
        // One row's provider failure is not the queue's problem. Every other
        // claimed row still gets its turn in this same pass.
        failed++;
        // Two ways to be done with a row: out of attempts, or told something
        // another attempt will not change.
        const dead =
          isPermanent(err) || row.attempts >= DeliveryService.MAX_ATTEMPTS;
        if (dead) {
          await this.db
            .update(schema.notification)
            .set({ emailState: 'FAILED' })
            .where(eq(schema.notification.id, row.id));
        }
        this.log.error(
          `Notification ${row.id} email attempt ${row.attempts} failed: ${(err as Error).message}.${dead ? ` Marked FAILED (${isPermanent(err) ? 'permanent' : 'out of attempts'}).` : ''}`,
        );
      }
    }

    return { sent, failed };
  }

  /**
   * Take a batch and count the attempt in one transaction. Returning the
   * incremented `attempts` is what lets the send path above know whether this
   * was the last try without reading the row again.
   */
  private async claim(): Promise<Claimed[]> {
    return this.db.transaction(async (tx) => {
      const rows = await tx.execute<Claimed>(sql`
        WITH claimed AS (
          SELECT n.id
            FROM notification n
           WHERE n.email_state = 'PENDING'
             AND n.next_attempt_at <= now()
           ORDER BY n.next_attempt_at
           LIMIT ${this.batch}
             FOR UPDATE SKIP LOCKED
        )
        UPDATE notification n
           SET attempts = n.attempts + 1,
               -- Exponential, capped: 2, 4, 8, 16, 32 minutes.
               next_attempt_at = now()
                 + (least(power(2, n.attempts + 1), 32) || ' minutes')::interval
          FROM claimed c, "user" u
         WHERE n.id = c.id
           AND u.id = n.user_id
        RETURNING n.id,
                  u.email AS email,
                  n.type AS type,
                  u.display_name AS "displayName",
                  u.anti_phishing_code AS "antiPhishingCode",
                  n.title,
                  n.body,
                  n.created_at AS "createdAt",
                  n.attempts
      `);
      return rows.rows;
    });
  }
}
