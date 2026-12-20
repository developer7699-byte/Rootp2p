import { relations, sql } from 'drizzle-orm';
import {
  index,
  bigint,
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  merchantStatus,
  otpPurpose,
  roleName,
  securityMethod,
  userStatus,
} from './enums';

export const role = pgTable('role', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: roleName('name').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const user = pgTable('user', {
  id: uuid('id').primaryKey().defaultRandom(),
  displayId: text('display_id')
    .notNull()
    .unique().default(sql`gen_display_id('USR')`),
  email: text('email').notNull().unique(),
  phone: text('phone').unique(),
  /**
   * Null for an account created by Google sign-in (PRD §9.1). The account
   * has no password at all, rather than one nobody knows: a placeholder hash
   * would make `login` look reachable to every reader of this schema, and
   * the only thing standing between it and a session would be the strength
   * of whatever random string seeded it.
   */
  passwordHash: text('password_hash'),
  displayName: text('display_name').notNull(),
  status: userStatus('status').notNull().default('PENDING_VERIFICATION'),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  /**
   * PRD §9.1: phone OTP is the financial gate. Until this is set the account
   * has no deposit address, no balance, and cannot place orders.
   */
  phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
  /**
   * PRD §9.1 (revised 2026-11-21): an enrolled authenticator is the financial
   * gate for everyone, and §9.4 keeps it mandatory for admins.
   */
  mfaSecret: text('mfa_secret'),
  mfaEnrolledAt: timestamp('mfa_enrolled_at', { withTimezone: true }),
  /**
   * The last 30-second window a code was accepted in. A code stays valid for
   * its whole window, so without this the same six digits authorise several
   * withdrawals — which is exactly what "a fresh OTP on the withdrawal
   * itself" (§8.4) exists to prevent.
   */
  mfaLastCounter: bigint('mfa_last_counter', { mode: 'bigint' }),
  /**
   * Deferred 2FA preference: null until the user chooses a factor on
   * Sell/Withdraw (or enrols TOTP). Existing TOTP-enrolled users fall back
   * to `'TOTP'` via effectiveSecurityMethod().
   */
  securityMethod: securityMethod('security_method'),
  passcodeHash: text('passcode_hash'),
  passcodeFailedAttempts: integer('passcode_failed_attempts')
    .notNull()
    .default(0),
  passcodeLockedUntil: timestamp('passcode_locked_until', {
    withTimezone: true,
  }),
  /**
   * Google's stable subject claim. The link is keyed on this rather than on
   * the email, because a Workspace address can be reassigned to a new person
   * while the address itself stays the same — matching on email alone would
   * hand that person the previous holder's account.
   */
  googleSub: text('google_sub').unique(),
  googleLinkedAt: timestamp('google_linked_at', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  failedLoginCount: integer('failed_login_count').notNull().default(0),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const userRole = pgTable(
  'user_role',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => role.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('user_role_user_id_role_id_key').on(t.userId, t.roleId)],
);

export const session = pgTable('session', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  refreshTokenHash: text('refresh_token_hash').notNull(),
  /**
   * Rotation chain. Presenting an already-revoked token means it leaked, so
   * every live session in the same family is revoked — not just that one row
   * (PRD §13.5, refresh-token rotation with reuse detection).
   */
  familyId: uuid('family_id').notNull().defaultRandom(),
  replacedById: uuid('replaced_by_id'),
  userAgent: text('user_agent'),
  ipAddress: text('ip_address'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const otpChallenge = pgTable(
  'otp_challenge',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => user.id, { onDelete: 'cascade' }),
    destination: text('destination').notNull(),
    purpose: otpPurpose('purpose').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    /**
     * The lookup `consume` runs, and only the rows it can match.
     *
     * Partial on `consumed_at IS NULL`, so the index holds open challenges
     * rather than every code ever issued — it stays the size of the work in
     * flight however much history accumulates behind it.
     */
    index('otp_challenge_open_idx')
      .on(t.userId, t.destination, t.purpose)
      .where(sql`${t.consumedAt} IS NULL`),
  ],
);

export const customerProfile = pgTable('customer_profile', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: 'cascade' }),
  fullName: text('full_name'),
  country: text('country'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const merchantProfile = pgTable('merchant_profile', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: 'cascade' }),
  deskName: text('desk_name').notNull(),
  status: merchantStatus('status').notNull().default('APPLIED'),
  buyEnabled: boolean('buy_enabled').notNull().default(false),
  sellEnabled: boolean('sell_enabled').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const userRelations = relations(user, ({ many, one }) => ({
  roles: many(userRole),
  sessions: many(session),
  otps: many(otpChallenge),
  customer: one(customerProfile),
  merchant: one(merchantProfile),
}));
