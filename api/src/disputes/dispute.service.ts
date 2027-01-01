import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, type SQL } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { AuditService } from '../audit/audit.service';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

export type Dispute = typeof schema.dispute.$inferSelect;

/** A dispute with the order behind it, so an admin reads one row. */
export interface DisputeView extends Dispute {
  /** The disputed order's ORD code. A dispute is not an order, so this is joined. */
  orderDisplayId: string;
  orderStatus: string;
  side: 'BUY' | 'SELL';
  usdtAmount: string;
  inrAmount: string;
  customerRate: string;
  platformFeeUsdt: string;
  customerId: string;
  buyerName: string | null;
  merchantUserId: string | null;
  merchantName: string | null;
  utr: string | null;
}

/**
 * A dispute as one of its own parties may see it.
 *
 * Deliberately not `DisputeView`. That shape is an admin's desk: it carries
 * the counterparty's display name, their desk name and the payment proof,
 * and handing a merchant the buyer's name because they opened a dispute
 * would be a leak dressed up as a feature (PRD §13.5).
 *
 * What is here is what this party is entitled to know about their own
 * complaint: whether it is still open, how it ended, what it cost them, and
 * the reason an admin gave.
 */
export interface PartyDisputeView {
  id: string;
  displayId: string;
  orderDisplayId: string;
  status: string;
  reason: string;
  /** True when this party is the one who raised it. */
  openedByMe: boolean;
  outcome: string | null;
  /** What was paid to the counterparty. A string (PRD §5.1). */
  counterpartyAmount: string | null;
  /**
   * Taken from this party's own bond, or null. Null rather than '0' when
   * nothing was taken: a zero reads as a penalty that happened to be free.
   */
  penaltyAmount: string | null;
  resolutionReason: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
}

/**
 * The states an order can be disputed from.
 *
 * Not `AWAITING_MERCHANT` — nobody has taken it, so there is no counterparty
 * to dispute with and the expiry sweep will return the funds on its own. Not
 * a terminal state — money has settled or returned, and §6.6 lets nothing
 * move it again. `DISPUTED` is included because §6.9's sweep puts an order
 * there on a receiver's silence, and that order still needs a dispute row an
 * admin can see.
 */
const DISPUTABLE = ['ACCEPTED', 'PAYMENT_SUBMITTED', 'DISPUTED'] as const;

/**
 * Disputes (PRD §6.10).
 *
 * **Opening one moves no money.** It records that an order stopped and who
 * said so. Anything else would let either party move escrow by complaining,
 * which is the whole attack this exists to resist. Exactly one resolution
 * ever posts a journal, and that is `ResolutionService`.
 */
@Injectable()
export class DisputeService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async open(
    orderId: string,
    actorId: string,
    reason: string,
  ): Promise<Dispute> {
    if (!reason?.trim()) {
      throw new BadRequestException(
        'A dispute carries a reason. An admin resolving it has nothing else to go on.',
      );
    }

    const created = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(schema.p2pOrder)
        .where(eq(schema.p2pOrder.id, orderId))
        .limit(1)
        .for('update');

      if (!order) throw new NotFoundException('That order does not exist.');

      const [assignment] = await tx
        .select({ userId: schema.merchantAssignment.userId })
        .from(schema.merchantAssignment)
        .where(eq(schema.merchantAssignment.orderId, orderId))
        .limit(1);

      if (order.customerId !== actorId && assignment?.userId !== actorId) {
        throw new ForbiddenException('That order is not yours to dispute.');
      }

      if (!(DISPUTABLE as readonly string[]).includes(order.status)) {
        throw new ConflictException(
          `An order in ${order.status} cannot be disputed.`,
        );
      }

      const [row] = await tx
        .insert(schema.dispute)
        .values({
          orderId,
          reason: reason.trim(),
          openedBy: actorId,
          status: 'OPEN',
        })
        .onConflictDoNothing()
        .returning();

      if (!row) {
        throw new ConflictException(
          'That order already has a dispute. Add to it rather than opening a second one.',
        );
      }

      // Already DISPUTED when §6.9's sweep put it there; moving it again
      // would be a transition the machine refuses.
      if (order.status !== 'DISPUTED') {
        await tx
          .update(schema.p2pOrder)
          .set({ status: 'DISPUTED', updatedAt: new Date() })
          .where(eq(schema.p2pOrder.id, orderId));
      }

      return row;
    });

    await this.audit.record({
      actorId,
      action: 'DISPUTE_OPEN',
      entity: 'dispute',
      entityId: created.id,
      reason: created.reason,
      newValue: { orderId, status: 'OPEN' },
    });

    return created;
  }

  async get(id: string): Promise<DisputeView> {
    const [row] = await this.rows(eq(schema.dispute.id, id));
    if (!row) throw new NotFoundException('That dispute does not exist.');
    return row;
  }

  /**
   * The dispute on an order, for a party to that order.
   *
   * A merchant could open a dispute and never learn what came of it: every
   * read was `admin/disputes*`. The scoping is the same as `OrderFeedService.
   * detail` — an order id is not a capability, so being a party to the order
   * is checked here rather than assumed from holding the id.
   *
   * `penaltyAmount` is only ever reported to the party it was taken from.
   * A penalty is drawn from the defaulting side's bond, so showing it to the
   * other party would be telling them what their counterparty was fined.
   */
  async forParty(
    orderId: string,
    userId: string,
  ): Promise<PartyDisputeView | null> {
    const [row] = await this.db
      .select({
        dispute: schema.dispute,
        orderDisplayId: schema.p2pOrder.displayId,
        customerId: schema.p2pOrder.customerId,
        merchantUserId: schema.merchantAssignment.userId,
      })
      .from(schema.dispute)
      .innerJoin(
        schema.p2pOrder,
        eq(schema.p2pOrder.id, schema.dispute.orderId),
      )
      .leftJoin(
        schema.merchantAssignment,
        eq(schema.merchantAssignment.orderId, schema.p2pOrder.id),
      )
      .where(eq(schema.dispute.orderId, orderId))
      .limit(1);

    if (!row) return null;
    if (row.customerId !== userId && row.merchantUserId !== userId) {
      throw new ForbiddenException('That order is not yours.');
    }

    const d = row.dispute;
    /**
     * Only `REFUND_WITH_PENALTY` takes a penalty, and `penaltyLegs` draws it
     * from the merchant's bond to compensate the customer — so the merchant
     * is the only party it is ever reported to. `RELEASE`, `REFUND` and
     * `SPLIT` all write a null penalty.
     */
    const penalisedUserId =
      d.outcome === 'REFUND_WITH_PENALTY' ? row.merchantUserId : null;

    return {
      id: d.id,
      displayId: d.displayId,
      orderDisplayId: row.orderDisplayId,
      status: d.status,
      reason: d.reason,
      openedByMe: d.openedBy === userId,
      outcome: d.outcome,
      counterpartyAmount: d.counterpartyAmount,
      penaltyAmount: penalisedUserId === userId ? d.penaltyAmount : null,
      resolutionReason: d.resolutionReason,
      resolvedAt: d.resolvedAt,
      createdAt: d.createdAt,
    };
  }

  /** The admin queue. Open and under review by default — the work, not the archive. */
  async queue(
    statuses: readonly string[] = ['OPEN', 'UNDER_REVIEW'],
  ): Promise<DisputeView[]> {
    return this.rows(
      inArray(schema.dispute.status, statuses as ('OPEN' | 'UNDER_REVIEW')[]),
    );
  }

  private async rows(where: SQL): Promise<DisputeView[]> {
    const rows = await this.db
      .select({
        dispute: schema.dispute,
        order: schema.p2pOrder,
        quote: schema.p2pQuote,
        assignment: schema.merchantAssignment,
        proof: schema.paymentProof,
        buyerName: schema.user.displayName,
        merchantDeskName: schema.merchantProfile.deskName,
      })
      .from(schema.dispute)
      .innerJoin(
        schema.p2pOrder,
        eq(schema.p2pOrder.id, schema.dispute.orderId),
      )
      .innerJoin(
        schema.p2pQuote,
        eq(schema.p2pQuote.id, schema.p2pOrder.quoteId),
      )
      .leftJoin(
        schema.merchantAssignment,
        eq(schema.merchantAssignment.orderId, schema.p2pOrder.id),
      )
      // Joined on the UTR row specifically (Task 6 review finding 2): an
      // evidence screenshot can land its own `payment_proof` row, with `utr`
      // null, beside the one `submitUtr` writes. Without this filter in the
      // join condition, a disputed order carrying both rows came back
      // twice in the staff queue.
      .leftJoin(
        schema.paymentProof,
        and(
          eq(schema.paymentProof.orderId, schema.p2pOrder.id),
          isNotNull(schema.paymentProof.utr),
        ),
      )
      .leftJoin(schema.user, eq(schema.user.id, schema.p2pOrder.customerId))
      .leftJoin(
        schema.merchantProfile,
        eq(schema.merchantProfile.id, schema.merchantAssignment.merchantId),
      )
      .where(where)
      .orderBy(desc(schema.dispute.createdAt));

    return rows.map((r) => ({
      ...r.dispute,
      // The dispute's own DSP code arrives on the spread above; the order's
      // comes from the join, because a dispute is not an order.
      orderDisplayId: r.order.displayId,
      orderStatus: r.order.status,
      side: r.quote.side,
      usdtAmount: r.quote.usdtAmount,
      inrAmount: r.quote.inrAmount,
      customerRate: r.quote.customerRate,
      platformFeeUsdt: r.quote.platformFeeUsdt,
      customerId: r.order.customerId,
      buyerName: r.buyerName ?? null,
      merchantUserId: r.assignment?.userId ?? null,
      merchantName: r.merchantDeskName ?? null,
      utr: r.proof?.utr ?? null,
    }));
  }
}
