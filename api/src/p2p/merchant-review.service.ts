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
import * as schema from '../db/schema';
import { isUniqueViolation } from '../db/pg-errors';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

export interface SubmitReview {
  orderId: string;
  rating: number;
  comment?: string;
}

/**
 * What the customer thought of the desk (2026-12-29).
 *
 * The merchant dashboard showed a rating with nothing behind it for the
 * whole of v1. This is the source: one rating per settled order, from the
 * customer side only.
 *
 * Three rules, all enforced here and backed by the database:
 * only a COMPLETED order can be rated (nothing to judge before that), only
 * the order's customer may rate it (`minePaged` returns rows for both
 * parties, so the merchant can see the order and must not be able to rate
 * their own work), and only once (a unique index on `order_id`, not a
 * check some path can skip).
 */
@Injectable()
export class MerchantReviewService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  private async context(orderId: string) {
    const [row] = await this.db
      .select({
        orderId: schema.p2pOrder.id,
        status: schema.p2pOrder.status,
        customerId: schema.p2pOrder.customerId,
        merchantUserId: schema.merchantAssignment.userId,
      })
      .from(schema.p2pOrder)
      .leftJoin(
        schema.merchantAssignment,
        eq(schema.merchantAssignment.orderId, schema.p2pOrder.id),
      )
      .where(eq(schema.p2pOrder.id, orderId))
      .limit(1);
    return row;
  }

  async submit(
    customerUserId: string,
    input: SubmitReview,
  ): Promise<{ id: string }> {
    if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
      throw new BadRequestException('A rating is a whole number from 1 to 5.');
    }

    const order = await this.context(input.orderId);
    if (!order) throw new NotFoundException('No such order.');

    if (order.status !== 'COMPLETED') {
      throw new BadRequestException(
        'Only a completed order can be rated. This one has not settled yet.',
      );
    }
    if (order.customerId !== customerUserId) {
      throw new ForbiddenException(
        'Only the customer on this order can rate the desk that served it.',
      );
    }
    if (!order.merchantUserId) {
      throw new BadRequestException('No desk was assigned to this order.');
    }

    try {
      const [row] = await this.db
        .insert(schema.merchantReview)
        .values({
          orderId: input.orderId,
          merchantUserId: order.merchantUserId,
          raterUserId: customerUserId,
          rating: input.rating,
          comment: input.comment?.trim() || null,
        })
        .returning({ id: schema.merchantReview.id });
      return { id: row.id };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('You have already rated this order.');
      }
      throw err;
    }
  }

  /** Whether this caller can still rate this order, so the UI can hide the prompt. */
  async rateable(customerUserId: string, orderId: string): Promise<boolean> {
    const order = await this.context(orderId);
    if (
      !order ||
      order.status !== 'COMPLETED' ||
      order.customerId !== customerUserId ||
      !order.merchantUserId
    ) {
      return false;
    }

    const [existing] = await this.db
      .select({ id: schema.merchantReview.id })
      .from(schema.merchantReview)
      .where(eq(schema.merchantReview.orderId, orderId))
      .limit(1);
    return !existing;
  }
}
