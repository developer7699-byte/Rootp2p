import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

/** A ticket nobody has replied to yet, with its message count. */
export interface TicketSummary {
  id: string;
  displayId: string;
  category: string;
  subject: string;
  status: string;
  messageCount: number;
  lastMessageAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TicketMessage {
  id: string;
  body: string;
  createdAt: Date;
  /** Whether the reader wrote it. The screen needs no author identity. */
  mine: boolean;
  /** True when support wrote it, so the screen can label a reply. */
  fromSupport: boolean;
}

/** Statuses a ticket can be in that still accept a reply. */
const OPEN_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_FOR_USER',
] as const satisfies ReadonlyArray<
  (typeof schema.supportTicket.status.enumValues)[number]
>;

const MAX_OPEN_TICKETS = 10;

/**
 * Support tickets and their messages (PRD §14, M6).
 *
 * The tables have existed since the first schema; nothing read them, which
 * is why both panels shipped with hardcoded conversations. One service
 * serves customer and merchant alike — a desk operator with a problem is a
 * user with a problem, and giving each panel its own ticket store would mean
 * two inboxes for support to watch.
 *
 * **Every query is scoped by `ownerId`.** There is no route here that takes
 * a user id. Reading somebody else's support conversation is the only thing
 * such a parameter could be for, and a ticket is where a user puts the
 * details of a problem with their own money.
 */
@Injectable()
export class SupportService {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /**
   * Open a ticket, with the first message in the same transaction.
   *
   * A ticket with no message is a subject line nobody can act on, so the two
   * inserts commit together or not at all.
   *
   * The open-ticket cap is the only limit here. It is not rate limiting —
   * the controller's throttle does that — it is to stop one user's bad
   * afternoon from burying the queue every other user is waiting in.
   */
  async open(
    ownerId: string,
    input: { category: string; subject: string; body: string },
  ): Promise<TicketSummary> {
    const openCount = await this.countOpen(ownerId);
    if (openCount >= MAX_OPEN_TICKETS) {
      throw new ForbiddenException(
        `You already have ${MAX_OPEN_TICKETS} open tickets. Reply on one of those instead, or wait for support to close it.`,
      );
    }

    return this.db.transaction(async (tx) => {
      const [ticket] = await tx
        .insert(schema.supportTicket)
        .values({
          ownerId,
          category: input.category,
          subject: input.subject,
        })
        .returning();

      await tx.insert(schema.supportMessage).values({
        ticketId: ticket.id,
        authorId: ownerId,
        body: input.body,
      });

      return {
        id: ticket.id,
        displayId: ticket.displayId,
        category: ticket.category,
        subject: ticket.subject,
        status: ticket.status,
        messageCount: 1,
        lastMessageAt: ticket.createdAt,
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
      };
    });
  }

  /** This user's tickets, most recently active first. */
  async list(ownerId: string): Promise<TicketSummary[]> {
    const rows = await this.db
      .select({
        id: schema.supportTicket.id,
        displayId: schema.supportTicket.displayId,
        category: schema.supportTicket.category,
        subject: schema.supportTicket.subject,
        status: schema.supportTicket.status,
        createdAt: schema.supportTicket.createdAt,
        updatedAt: schema.supportTicket.updatedAt,
        messageCount: sql<string>`count(${schema.supportMessage.id})::text`,
        lastMessageAt: sql<Date | null>`max(${schema.supportMessage.createdAt})`,
      })
      .from(schema.supportTicket)
      .leftJoin(
        schema.supportMessage,
        eq(schema.supportMessage.ticketId, schema.supportTicket.id),
      )
      .where(eq(schema.supportTicket.ownerId, ownerId))
      .groupBy(schema.supportTicket.id)
      .orderBy(desc(schema.supportTicket.updatedAt));

    return rows.map((row) => ({
      ...row,
      messageCount: Number(row.messageCount),
      lastMessageAt: row.lastMessageAt ? new Date(row.lastMessageAt) : null,
    }));
  }

  /**
   * One ticket and its whole conversation.
   *
   * A ticket belonging to someone else is a 404 rather than a 403: the
   * distinction would confirm the id exists, and the caller has no business
   * learning that either way.
   */
  async thread(
    ownerId: string,
    ticketId: string,
  ): Promise<TicketSummary & { messages: TicketMessage[] }> {
    const ticket = await this.own(ownerId, ticketId);

    const messages = await this.db
      .select()
      .from(schema.supportMessage)
      .where(eq(schema.supportMessage.ticketId, ticket.id))
      .orderBy(asc(schema.supportMessage.createdAt));

    return {
      id: ticket.id,
      displayId: ticket.displayId,
      category: ticket.category,
      subject: ticket.subject,
      status: ticket.status,
      messageCount: messages.length,
      lastMessageAt: messages.at(-1)?.createdAt ?? null,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      messages: messages.map((m) => ({
        id: m.id,
        body: m.body,
        createdAt: m.createdAt,
        mine: m.authorId === ownerId,
        fromSupport: m.authorId !== ownerId,
      })),
    };
  }

  /**
   * Add a message to one's own ticket.
   *
   * A closed ticket refuses rather than silently reopening: support closed it
   * deliberately, and a reply landing in a thread nobody is watching reads to
   * the user as having been ignored. `WAITING_FOR_USER` moves back to
   * `IN_PROGRESS`, because that is precisely what the status was waiting for.
   */
  async reply(
    ownerId: string,
    ticketId: string,
    body: string,
  ): Promise<TicketMessage> {
    const ticket = await this.own(ownerId, ticketId);

    if (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') {
      throw new ForbiddenException(
        'This ticket is closed. Open a new one and reference ' +
          `${ticket.displayId} so support has the history.`,
      );
    }

    return this.db.transaction(async (tx) => {
      const [message] = await tx
        .insert(schema.supportMessage)
        .values({ ticketId: ticket.id, authorId: ownerId, body })
        .returning();

      await tx
        .update(schema.supportTicket)
        .set({
          updatedAt: message.createdAt,
          ...(ticket.status === 'WAITING_FOR_USER'
            ? { status: 'IN_PROGRESS' as const }
            : {}),
        })
        .where(eq(schema.supportTicket.id, ticket.id));

      return {
        id: message.id,
        body: message.body,
        createdAt: message.createdAt,
        mine: true,
        fromSupport: false,
      };
    });
  }

  private async own(ownerId: string, ticketId: string) {
    const [ticket] = await this.db
      .select()
      .from(schema.supportTicket)
      .where(
        and(
          eq(schema.supportTicket.id, ticketId),
          eq(schema.supportTicket.ownerId, ownerId),
        ),
      )
      .limit(1);

    if (!ticket) {
      throw new NotFoundException('No such ticket.');
    }
    return ticket;
  }

  private async countOpen(ownerId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<string>`count(*)::text` })
      .from(schema.supportTicket)
      .where(
        and(
          eq(schema.supportTicket.ownerId, ownerId),
          sql`${schema.supportTicket.status} = ANY(ARRAY[${sql.join(
            OPEN_STATUSES.map((s) => sql`${s}`),
            sql`, `,
          )}]::ticket_status[])`,
        ),
      );

    return Number(row.count);
  }
}
