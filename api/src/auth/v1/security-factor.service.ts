import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../ledger/account.service';
import { EmailOtpService } from './email-otp.service';
import { MfaService } from './mfa.service';

type Db = NodePgDatabase<typeof schema>;

export type SecurityMethod = 'EMAIL_OTP' | 'TOTP' | 'PASSCODE';

const MAX_PASSCODE_ATTEMPTS = 5;
const PASSCODE_LOCK_MS = 15 * 60_000;
const PIN_PATTERN = /^\d{6}$/;

/**
 * Legacy TOTP-enrolled users created before `security_method` existed still
 * count as configured with `'TOTP'`.
 */
export function effectiveSecurityMethod(row: {
  securityMethod?: SecurityMethod | null;
  mfaEnrolledAt?: Date | null;
}): SecurityMethod | null {
  if (row.securityMethod) return row.securityMethod;
  if (row.mfaEnrolledAt) return 'TOTP';
  return null;
}

@Injectable()
export class SecurityFactorService {
  private readonly jwt: JwtService;

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly mfa: MfaService,
    @Optional() private readonly emailOtp?: EmailOtpService,
    @Optional() jwt?: JwtService,
  ) {
    this.jwt = jwt ?? new JwtService({});
  }

  async getStatus(userId: string) {
    const row = await this.load(userId);
    const method = effectiveSecurityMethod(row);
    return {
      securityMethod: method,
      securityConfigured: Boolean(method),
      mfaEnrolled: Boolean(row.mfaEnrolledAt),
      passcodeSet: Boolean(row.passcodeHash),
    };
  }

  async assertConfigured(userId: string): Promise<SecurityMethod> {
    const row = await this.load(userId);
    const method = effectiveSecurityMethod(row);
    if (!method) {
      throw new ForbiddenException(
        'Set up a 2FA verification method before continuing.',
      );
    }
    return method;
  }

  async requestActionOtp(userId: string) {
    if (!this.emailOtp) {
      throw new BadRequestException('Email OTP service is unavailable.');
    }
    const row = await this.load(userId);
    const method = effectiveSecurityMethod(row);
    if (method !== 'EMAIL_OTP') {
      throw new BadRequestException(
        'Email OTP verification is not your active security method.',
      );
    }
    return this.emailOtp.request(userId, row.email, 'ACTION_2FA');
  }

  /**
   * Verify a sensitive action (withdrawal or allowlist add) using whichever
   * factor the user configured (`TOTP`, `EMAIL_OTP`, or `PASSCODE`).
   */
  async verifyAction(
    userId: string,
    code: string,
    now: number = Date.now(),
  ): Promise<void> {
    const row = await this.load(userId);
    const method = effectiveSecurityMethod(row);
    if (!method) {
      throw new ForbiddenException(
        'Set up a 2FA verification method before moving money.',
      );
    }

    if (method === 'TOTP') {
      await this.mfa.verify(userId, code, now);
      return;
    }

    if (method === 'EMAIL_OTP') {
      if (!this.emailOtp) {
        throw new BadRequestException('Email OTP service is unavailable.');
      }
      await this.emailOtp.consume(
        userId,
        row.email,
        'ACTION_2FA',
        code.trim(),
      );
      return;
    }

    // PASSCODE
    if (!row.passcodeHash) {
      throw new ForbiddenException(
        'Set up your 6-digit passcode before moving money.',
      );
    }

    if (row.passcodeLockedUntil && row.passcodeLockedUntil.getTime() > now) {
      const minutesLeft = Math.max(
        1,
        Math.ceil((row.passcodeLockedUntil.getTime() - now) / 60_000),
      );
      throw new HttpException(
        `Too many wrong passcode attempts. Try again in ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const trimmed = code.trim();
    const ok = PIN_PATTERN.test(trimmed)
      ? await bcrypt.compare(trimmed, row.passcodeHash)
      : false;

    if (!ok) {
      const attempts = (row.passcodeFailedAttempts ?? 0) + 1;
      const shouldLock = attempts >= MAX_PASSCODE_ATTEMPTS;
      await this.db
        .update(schema.user)
        .set({
          passcodeFailedAttempts: shouldLock ? 0 : attempts,
          passcodeLockedUntil: shouldLock
            ? new Date(now + PASSCODE_LOCK_MS)
            : null,
          updatedAt: new Date(now),
        })
        .where(eq(schema.user.id, userId));

      if (shouldLock) {
        throw new HttpException(
          'Too many wrong passcode attempts. Passcode locked for 15 minutes.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const remaining = MAX_PASSCODE_ATTEMPTS - attempts;
      throw new BadRequestException(
        `Incorrect passcode. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`,
      );
    }

    if ((row.passcodeFailedAttempts ?? 0) > 0 || row.passcodeLockedUntil) {
      await this.db
        .update(schema.user)
        .set({
          passcodeFailedAttempts: 0,
          passcodeLockedUntil: null,
          updatedAt: new Date(now),
        })
        .where(eq(schema.user.id, userId));
    }
  }

  /** First-time setup: Email OTP (only allowed when no factor is configured yet). */
  async setupEmailOtp(userId: string) {
    const row = await this.load(userId);
    if (effectiveSecurityMethod(row)) {
      throw new ConflictException(
        'A verification method is already configured. Verify an email OTP in Security settings to change it.',
      );
    }
    await this.db
      .update(schema.user)
      .set({ securityMethod: 'EMAIL_OTP', updatedAt: new Date() })
      .where(eq(schema.user.id, userId));
    return this.getStatus(userId);
  }

  /** First-time setup: 6-digit passcode (only allowed when no factor is configured yet). */
  async setupPasscode(userId: string, passcode: string) {
    const row = await this.load(userId);
    if (effectiveSecurityMethod(row)) {
      throw new ConflictException(
        'A verification method is already configured. Verify an email OTP in Security settings to change it.',
      );
    }
    const clean = passcode.trim();
    if (!PIN_PATTERN.test(clean)) {
      throw new BadRequestException('Passcode must be exactly 6 digits.');
    }
    const hash = await bcrypt.hash(clean, 10);
    await this.db
      .update(schema.user)
      .set({
        passcodeHash: hash,
        passcodeFailedAttempts: 0,
        passcodeLockedUntil: null,
        securityMethod: 'PASSCODE',
        updatedAt: new Date(),
      })
      .where(eq(schema.user.id, userId));
    return this.getStatus(userId);
  }

  /** Settings → Security step 1: send OTP to unlock preference change. */
  async requestChangeOtp(userId: string) {
    if (!this.emailOtp) {
      throw new BadRequestException('Email OTP service is unavailable.');
    }
    const row = await this.load(userId);
    return this.emailOtp.request(userId, row.email, 'SECURITY_CHANGE');
  }

  /** Settings → Security step 2: verify OTP and return a short-lived token. */
  async verifyChangeOtp(userId: string, code: string) {
    if (!this.emailOtp) {
      throw new BadRequestException('Email OTP service is unavailable.');
    }
    const row = await this.load(userId);
    await this.emailOtp.consume(
      userId,
      row.email,
      'SECURITY_CHANGE',
      code.trim(),
    );

    const verificationToken = await this.jwt.signAsync(
      { sub: userId, purpose: 'CHANGE_SECURITY_PREF' },
      { secret: this.changeSecret(), expiresIn: 600 },
    );

    return {
      verified: true as const,
      verificationToken,
      currentMethod: effectiveSecurityMethod(row),
      mfaEnrolled: Boolean(row.mfaEnrolledAt),
      passcodeSet: Boolean(row.passcodeHash),
    };
  }

  /** Settings → Security step 3: update verification preference using OTP token. */
  async changePreference(
    userId: string,
    input: {
      verificationToken: string;
      method: SecurityMethod;
      passcode?: string;
      totpCode?: string;
    },
  ) {
    let payload: { sub?: string; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync<{ sub?: string; purpose?: string }>(
        input.verificationToken,
        { secret: this.changeSecret() },
      );
    } catch {
      throw new BadRequestException(
        'OTP verification expired. Request a new email code.',
      );
    }

    if (
      payload.sub !== userId ||
      payload.purpose !== 'CHANGE_SECURITY_PREF'
    ) {
      throw new ForbiddenException('Invalid verification token.');
    }

    const row = await this.load(userId);

    if (input.method === 'EMAIL_OTP') {
      await this.db
        .update(schema.user)
        .set({ securityMethod: 'EMAIL_OTP', updatedAt: new Date() })
        .where(eq(schema.user.id, userId));
      return this.getStatus(userId);
    }

    if (input.method === 'PASSCODE') {
      const provided = input.passcode?.trim();
      if (provided) {
        if (!PIN_PATTERN.test(provided)) {
          throw new BadRequestException('Passcode must be exactly 6 digits.');
        }
        const hash = await bcrypt.hash(provided, 10);
        await this.db
          .update(schema.user)
          .set({
            passcodeHash: hash,
            passcodeFailedAttempts: 0,
            passcodeLockedUntil: null,
            securityMethod: 'PASSCODE',
            updatedAt: new Date(),
          })
          .where(eq(schema.user.id, userId));
      } else if (row.passcodeHash) {
        await this.db
          .update(schema.user)
          .set({ securityMethod: 'PASSCODE', updatedAt: new Date() })
          .where(eq(schema.user.id, userId));
      } else {
        throw new BadRequestException('Enter a 6-digit passcode to set it up.');
      }
      return this.getStatus(userId);
    }

    // TOTP
    if (!row.mfaEnrolledAt) {
      if (!input.totpCode?.trim()) {
        throw new BadRequestException(
          'Scan the QR code and enter the 6-digit authenticator code to activate TOTP.',
        );
      }
      await this.mfa.confirmEnrolment(userId, input.totpCode.trim());
    }

    await this.db
      .update(schema.user)
      .set({ securityMethod: 'TOTP', updatedAt: new Date() })
      .where(eq(schema.user.id, userId));

    return this.getStatus(userId);
  }

  private changeSecret(): string {
    const base =
      process.env.JWT_ACCESS_SECRET ||
      process.env.JWT_SECRET ||
      'dev-insecure-access-secret';
    return createHash('sha256')
      .update(`${base}:change-security-pref`)
      .digest('hex');
  }

  private async load(userId: string) {
    const [row] = await this.db
      .select({
        email: schema.user.email,
        mfaEnrolledAt: schema.user.mfaEnrolledAt,
        securityMethod: schema.user.securityMethod,
        passcodeHash: schema.user.passcodeHash,
        passcodeFailedAttempts: schema.user.passcodeFailedAttempts,
        passcodeLockedUntil: schema.user.passcodeLockedUntil,
      })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1);

    if (!row) throw new ForbiddenException('No such account.');
    return row;
  }
}
