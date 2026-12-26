import { BadRequestException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { AuditService } from '../audit/audit.service';
import { EmailOtpService } from '../auth/v1/email-otp.service';
import { GoogleOauthService } from '../auth/v1/google-oauth.service';
import { SessionService } from '../auth/v1/session.service';
import { CapabilityService } from '../capability/capability.service';
import { AccountService } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { makeTestDb, type TestDb } from '../ledger/test-db';
import { NotificationService } from '../notifications/notification.service';
import { V1Service } from './v1.service';

/**
 * What the profile screen reads and writes, against the real database.
 *
 * The My Info panel used to invent three of its five rows: a nickname that
 * lived in React state until the next refresh, one referral code hard-coded
 * for every account, and one registration month. The columns backing all
 * three have existed on `"user"` since the first migration — `/auth/me`
 * simply did not return them, and no route could change the name.
 */
const EMAIL = 'profile.owner@example.test';
const PASSWORD = 'Example!Pass1';
const CODE = '135791';

describe('V1Service profile', () => {
  let t: TestDb;
  let v1: V1Service;

  beforeAll(async () => {
    process.env.OTP_STATIC_DEV = CODE;
    t = makeTestDb();
    await t.reset();
    await build().seed();
  }, 60000);

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.pool.query(
      `TRUNCATE TABLE audit_log, session, otp_challenge, user_role, "user"
       RESTART IDENTITY CASCADE`,
    );
    v1 = build();
  }, 30000);

  function build(): V1Service {
    return new V1Service(
      t.db,
      new AccountService(t.db),
      new BalanceService(t.db),
      new CapabilityService(t.db),
      new SessionService(t.db),
      new AuditService(t.db),
      new EmailOtpService(t.db),
      new GoogleOauthService(),
      new NotificationService(t.db),
    );
  }

  async function signedUpUser() {
    await v1.register(EMAIL, PASSWORD, 'Resetter');
    await v1.verifyEmail(EMAIL, CODE);
    const [row] = await t.db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, EMAIL));
    return row;
  }

  describe('GET /auth/me', () => {
    it("returns this account's own referral code, not a shared one", async () => {
      const row = await signedUpUser();

      const me = await v1.me(row.id);

      expect(me.referralCode).toBe(row.referralCode);
      expect(me.referralCode).toMatch(/^REF/);
    });

    it('returns when the account was created', async () => {
      const row = await signedUpUser();

      const me = await v1.me(row.id);

      expect(me.createdAt).toEqual(row.createdAt);
    });
  });

  describe('changing the display name', () => {
    it('persists the new name and returns the refreshed account', async () => {
      const row = await signedUpUser();

      const me = await v1.updateProfile(row.id, { displayName: 'Aarav S' });

      expect(me.displayName).toBe('Aarav S');
      const [after] = await t.db
        .select()
        .from(schema.user)
        .where(eq(schema.user.id, row.id));
      expect(after.displayName).toBe('Aarav S');
    });

    it('trims the surrounding whitespace', async () => {
      const row = await signedUpUser();

      await v1.updateProfile(row.id, { displayName: '   Neha   ' });

      const [after] = await t.db
        .select()
        .from(schema.user)
        .where(eq(schema.user.id, row.id));
      expect(after.displayName).toBe('Neha');
    });

    it('refuses a blank name', async () => {
      const row = await signedUpUser();

      await expect(
        v1.updateProfile(row.id, { displayName: '   ' }),
      ).rejects.toThrow(
        BadRequestException,
      );

      const [after] = await t.db
        .select()
        .from(schema.user)
        .where(eq(schema.user.id, row.id));
      expect(after.displayName).toBe('Resetter');
    });

    it('refuses a name longer than the input accepts', async () => {
      const row = await signedUpUser();

      await expect(
        v1.updateProfile(row.id, { displayName: 'x'.repeat(25) }),
      ).rejects.toThrow(BadRequestException);
    });

    /**
     * The name a counterparty sees on an order and in its chat. A rename is
     * not privileged, but it changes who the other side thinks they are
     * trading with, so it leaves a row like the password change does.
     */
    it('records the rename in the audit trail', async () => {
      const row = await signedUpUser();

      await v1.updateProfile(row.id, { displayName: 'Renamed' });

      const [entry] = await t.db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, row.id));
      expect(entry.action).toBe('DISPLAY_NAME_UPDATED');
      expect(entry.actorId).toBe(row.id);
      expect(entry.oldValue).toEqual({ displayName: 'Resetter' });
      expect(entry.newValue).toEqual({ displayName: 'Renamed' });
    });
  });

  /**
   * The anti-phishing code (questions round profilemock1, Q1).
   *
   * The profile screen showed ROOT-SAFE-92 to every account and saved changes
   * to React state, under a modal that told the reader an email without that
   * exact code is fraudulent. No column held one and no email printed one, so
   * the claim was false for every message the platform sent.
   */
  describe('the anti-phishing code', () => {
    /**
     * Issued at sign-up, not left for the owner to switch on. A check
     * nobody enabled protects nobody, and the first emails an account ever
     * receives — verify your address, here is your sign-in code — are the
     * ones a phishing kit most wants to imitate.
     */
    it('is issued at sign-up, so the very first email can be checked', async () => {
      const row = await signedUpUser();

      const me = await v1.me(row.id);

      expect(me.antiPhishingCode).toMatch(/^SAFE[0-9A-HJKMNP-TV-Z]{10}$/);
    });

    it('gives each account its own, not one shared code', async () => {
      const mine = await signedUpUser();
      await v1.register('second@example.test', PASSWORD, 'Second');
      await v1.verifyEmail('second@example.test', CODE);
      const [other] = await t.db
        .select()
        .from(schema.user)
        .where(eq(schema.user.email, 'second@example.test'));

      expect(other.antiPhishingCode).not.toBe(mine.antiPhishingCode);
    });

    it('stores the code the owner picked, upper-cased and trimmed', async () => {
      const row = await signedUpUser();

      const me = await v1.updateProfile(row.id, {
        antiPhishingCode: '  root-safe-92 ',
      });

      expect(me.antiPhishingCode).toBe('ROOT-SAFE-92');
    });

    it('refuses one too short to be worth checking', async () => {
      const row = await signedUpUser();

      await expect(
        v1.updateProfile(row.id, { antiPhishingCode: 'ab' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('refuses one longer than the input accepts', async () => {
      const row = await signedUpUser();

      await expect(
        v1.updateProfile(row.id, { antiPhishingCode: 'A'.repeat(17) }),
      ).rejects.toThrow(BadRequestException);
    });

    /** It is read back off a screen and retyped; punctuation makes that worse. */
    it('refuses characters that are not letters, digits or a dash', async () => {
      const row = await signedUpUser();

      await expect(
        v1.updateProfile(row.id, { antiPhishingCode: 'root safe!' }),
      ).rejects.toThrow(BadRequestException);
    });

    /**
     * The audit row says a code was set. It does not say what it is: the
     * trail is read by staff, and the whole point of the code is that staff
     * emails are the thing it detects.
     */
    it('audits the change without writing the code into the trail', async () => {
      const row = await signedUpUser();

      await v1.updateProfile(row.id, { antiPhishingCode: 'ROOT-SAFE-92' });

      const [entry] = await t.db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, row.id));
      expect(entry.action).toBe('ANTI_PHISHING_CODE_UPDATED');
      expect(JSON.stringify(entry)).not.toContain('ROOT-SAFE-92');
    });

    it('changes both fields in one call', async () => {
      const row = await signedUpUser();

      const me = await v1.updateProfile(row.id, {
        displayName: 'Neha',
        antiPhishingCode: 'NEHA-99',
      });

      expect(me).toMatchObject({
        displayName: 'Neha',
        antiPhishingCode: 'NEHA-99',
      });
    });
  });
});
