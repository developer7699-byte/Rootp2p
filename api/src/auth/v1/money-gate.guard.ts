import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

export const REQUIRES_MONEY_GATE = 'requiresMoneyGate';
export const REQUIRES_SECURITY_FACTOR = 'requiresSecurityFactor';

/**
 * Mark a route as requiring a verified email (deferred 2FA: browsing, buy,
 * deposit, gift cards, and merchant desk setup work once email is verified).
 */
export const RequiresMoneyGate = () => SetMetadata(REQUIRES_MONEY_GATE, true);

/**
 * Mark a route as requiring a configured 2FA factor (EMAIL_OTP, TOTP, or
 * PASSCODE) — e.g. withdrawals, allowlist changes, and sell confirmations.
 */
export const RequiresSecurityFactor = () =>
  SetMetadata(REQUIRES_SECURITY_FACTOR, true);

/**
 * The financial gate.
 *
 * A guard rather than a check inside each controller, so a new money route
 * cannot forget it — and both conditions are read from the database on every
 * call, so removing someone's verification closes the gate immediately
 * rather than when their token expires.
 */
@Injectable()
export class MoneyGateGuard implements CanActivate {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const gated = this.reflector.getAllAndOverride<boolean>(
      REQUIRES_MONEY_GATE,
      [context.getHandler(), context.getClass()],
    );
    const requiresFactor = this.reflector.getAllAndOverride<boolean>(
      REQUIRES_SECURITY_FACTOR,
      [context.getHandler(), context.getClass()],
    );
    if (!gated && !requiresFactor) return true;

    const req = context.switchToHttp().getRequest<{ user?: { sub: string } }>();
    const userId = req.user?.sub;
    if (!userId) {
      throw new ForbiddenException('Sign in to continue.');
    }

    const [row] = await this.db
      .select({
        emailVerifiedAt: schema.user.emailVerifiedAt,
        mfaEnrolledAt: schema.user.mfaEnrolledAt,
        securityMethod: schema.user.securityMethod,
      })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1);

    if (!row?.emailVerifiedAt) {
      throw new ForbiddenException(
        'Verify your email address before using this feature.',
      );
    }
    if (requiresFactor && !row.securityMethod && !row.mfaEnrolledAt) {
      throw new ForbiddenException(
        'Set up a 2FA verification method before moving money.',
      );
    }
    return true;
  }
}
