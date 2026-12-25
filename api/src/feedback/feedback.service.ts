import { Inject, Injectable } from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

export interface FeedbackEntry {
  id: string;
  rating: number;
  body: string;
  createdAt: Date;
  /** Who sent it. Staff-only; the submit path never returns this. */
  email: string;
  displayName: string;
}

export interface FeedbackPage {
  entries: FeedbackEntry[];
  total: number;
  /** Mean rating to two places, as a string — or null when nothing is in. */
  averageRating: string | null;
}

/**
 * Product feedback (PRD §14, M6).
 *
 * Deliberately write-once: there is no edit and no delete. Someone who wants
 * to say something else sends another one, and an average that can be
 * rewritten after the fact is not an average of anything.
 *
 * The read side is staff-only and exists on purpose. Feedback nobody can
 * read is a form that throws its input away — which is what this screen did
 * before, only without the database round trip.
 */
@Injectable()
export class FeedbackService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async submit(
    userId: string,
    input: { rating: number; body: string },
  ): Promise<{ id: string; createdAt: Date }> {
    const [row] = await this.db
      .insert(schema.feedback)
      .values({ userId, rating: input.rating, body: input.body })
      .returning({
        id: schema.feedback.id,
        createdAt: schema.feedback.createdAt,
      });

    return row;
  }

  /** Newest first, with the running average PostgreSQL computed. */
  async list(limit = 50): Promise<FeedbackPage> {
    const entries = await this.db
      .select({
        id: schema.feedback.id,
        rating: schema.feedback.rating,
        body: schema.feedback.body,
        createdAt: schema.feedback.createdAt,
        email: schema.user.email,
        displayName: schema.user.displayName,
      })
      .from(schema.feedback)
      .innerJoin(schema.user, eq(schema.user.id, schema.feedback.userId))
      .orderBy(desc(schema.feedback.createdAt))
      .limit(limit);

    const [stats] = await this.db
      .select({
        total: sql<string>`count(*)::text`,
        average: sql<
          string | null
        >`to_char(avg(${schema.feedback.rating}), 'FM9.00')`,
      })
      .from(schema.feedback);

    return {
      entries,
      total: Number(stats?.total ?? '0'),
      averageRating: stats?.average ?? null,
    };
  }
}
