import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  disputeOutcome,
  disputeStatus,
  rateAlertDirection,
  ticketStatus,
} from './enums';
import { inr, usdt } from './money-columns';
import { user } from './identity';
import { p2pOrder } from './p2p';

export const notification = pgTable(
  'notification',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    displayId: text('display_id')
      .notNull()
      .unique().default(sql`gen_display_id('NTF')`),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    /**
     * The email leg, and the reason this table is also the outbox.
     *
     * The in-app channel needs no delivery record — the insert *is* the
     * delivery, and it commits with the journal that caused it. Only email
     * can fail after the fact, so only email needs state. A third channel
     * would want a `notification_delivery` table instead; web push and SMS
     * are both out of v1 (PRD §18), so columns are the narrower choice.
     *
     * `NONE` means in-app only. `PENDING` is the claimable state.
     */
    emailState: text('email_state').notNull().default('NONE'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  },
  (t) => [
    index('notification_user_id_created_at_idx').on(t.userId, t.createdAt),
    /** The claim query: PENDING rows that are due, oldest first. */
    index('notification_email_state_next_attempt_at_idx').on(
      t.emailState,
      t.nextAttemptAt,
    ),
  ],
);

/**
 * Which notification categories a user has switched the email copy off for.
 *
 * Scoped to the email channel on purpose, because that is the only channel
 * there is anything to choose about:
 *
 * - the **in-app row is not optional**. It is the durable record of what
 *   happened to someone's money (PRD §10), written inside the transaction
 *   that moved it. A setting that suppressed it would delete the only copy;
 * - **push does not exist.** It left v1 with the PWA on 2026-12-05, so a
 *   push toggle would control nothing at all.
 *
 * `SECURITY` and `DISPUTE` are deliberately not opt-outable, which is why
 * this stores opt-outs rather than opt-ins — the refusable set is a property
 * of the category, not of the row. A security alert a thief can switch off
 * is not a control, and the withdrawal-address cooldown is built entirely on
 * the owner reading one. A dispute is adversarial and timed; a message
 * missed there costs the money being argued over.
 */
export const notificationPreference = pgTable(
  'notification_preference',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Notification `type` values whose email copy is suppressed. */
    emailOptOut: text('email_opt_out')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [unique('notification_preference_user_id_key').on(t.userId)],
);

/**
 * "Tell me when USDT crosses this price."
 *
 * **It fires once and switches itself off** (decided 2026-12-25). The
 * alternative is an alert that re-fires every time the rate crosses back
 * over, which on a price oscillating around the target is forty
 * notifications in an afternoon for one piece of news. Re-arming is a
 * deliberate act, so the user decides whether they still care.
 *
 * `targetInr` is `NUMERIC(20,2)`, the INR scale used everywhere else, and
 * the comparison happens in PostgreSQL — a threshold compared in a
 * JavaScript number is a threshold that fires at the wrong price.
 */
export const rateAlert = pgTable(
  'rate_alert',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    direction: rateAlertDirection('direction').notNull(),
    targetInr: inr('target_inr').notNull(),
    /** False once it has fired, or once the user switched it off. */
    active: boolean('active').notNull().default(true),
    /** When it fired. Null while it is still waiting. */
    triggeredAt: timestamp('triggered_at', { withTimezone: true }),
    /** The rate that tripped it, kept so the notification can be explained. */
    triggeredRateInr: inr('triggered_rate_inr'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // The sweep reads exactly this: every armed alert, newest irrelevant.
    index('rate_alert_active_idx').on(t.active),
    check('rate_alert_target_positive', sql`${t.targetInr} > 0`),
  ],
);

/**
 * Product feedback: a rating and a sentence, sent once and not replied to.
 *
 * Deliberately not a support ticket. A ticket is a conversation that owes
 * the user an answer and counts against their open-ticket cap; feedback is
 * fire-and-forget. Filing one as the other would either bury the support
 * queue or quietly promise a reply nobody is going to send.
 */
export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** 1-5. Constrained in the DTO and again here, because it is an average
     *  somebody will quote in a meeting. */
    rating: integer('rating').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('feedback_created_at_idx').on(t.createdAt),
    check('feedback_rating_range', sql`${t.rating} between 1 and 5`),
  ],
);

export const supportTicket = pgTable('support_ticket', {
  id: uuid('id').primaryKey().defaultRandom(),
  /**
   * `TKT`, the prefix `common/display-id.ts` reserved for this table while
   * nothing read it. A ticket number is read aloud to support more often than
   * any other code here, which is exactly what the confusable-free alphabet
   * is for.
   */
  displayId: text('display_id')
    .notNull()
    .unique()
    .default(sql`gen_display_id('TKT')`),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => user.id),
  assigneeId: uuid('assignee_id').references(() => user.id),
  category: text('category').notNull(),
  subject: text('subject').notNull(),
  status: ticketStatus('status').notNull().default('OPEN'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const supportMessage = pgTable('support_message', {
  id: uuid('id').primaryKey().defaultRandom(),
  ticketId: uuid('ticket_id')
    .notNull()
    .references(() => supportTicket.id, { onDelete: 'cascade' }),
  authorId: uuid('author_id').notNull(),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * A stopped order, and how a person decided it (PRD §6.10).
 *
 * Opening one moves no money; it records that the order stopped and who said
 * so. Exactly one resolution ever posts a journal, which is why the outcome
 * and its amounts live here rather than being inferred from the ledger
 * afterwards.
 */
export const dispute = pgTable('dispute', {
  id: uuid('id').primaryKey().defaultRandom(),
  displayId: text('display_id')
    .notNull()
    .unique().default(sql`gen_display_id('DSP')`),
  orderId: uuid('order_id')
    .notNull()
    .unique()
    .references(() => p2pOrder.id),
  /**
   * Optional. Support tickets arrive in M6, and a dispute that cannot exist
   * without one could not exist at all until then.
   */
  ticketId: uuid('ticket_id')
    .unique()
    .references(() => supportTicket.id),
  status: disputeStatus('status').notNull().default('OPEN'),
  reason: text('reason').notNull(),
  openedBy: uuid('opened_by').references(() => user.id),
  outcome: disputeOutcome('outcome'),
  /** What was paid to the counterparty — the whole escrow, or a split of it. */
  counterpartyAmount: usdt('counterparty_amount'),
  /** Compensation drawn from the defaulting party's bond. Never the whole bond. */
  penaltyAmount: usdt('penalty_amount'),
  resolvedBy: uuid('resolved_by').references(() => user.id),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolutionReason: text('resolution_reason'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * PRD §9.4 and §13.5: append-only. Every admin money action carries an author
 * and a reason code.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /**
     * Nullable, alone among the fourteen. `audit_log_no_update` refuses every
     * UPDATE on this table for each row, so the backfill the other thirteen
     * get is forbidden here — and rightly: writing a code into a historical
     * audit row is a rewrite of the trail the trigger exists to protect.
     * Every row written from now on carries one; the ones written before
     * display ids existed honestly do not.
     */
    displayId: text('display_id')
      .unique()
      .default(sql`gen_display_id('AUD')`),
    actorId: uuid('actor_id').references(() => user.id),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    oldValue: jsonb('old_value'),
    newValue: jsonb('new_value'),
    ipAddress: text('ip_address'),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('audit_log_entity_entity_id_idx').on(t.entity, t.entityId)],
);

export const securityEvent = pgTable('security_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => user.id),
  type: text('type').notNull(),
  severity: text('severity').notNull(),
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const systemSetting = pgTable('system_setting', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
