import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { makeTestDb, seedUser, type TestDb } from '../../ledger/test-db';
import { MfaService } from './mfa.service';
import { MoneyGateGuard } from './money-gate.guard';
import { timeCounter, totpCode } from './totp';

let t: TestDb;
let guard: MoneyGateGuard;
let mfa: MfaService;
let userId: string;

function ctx(id?: string, gated = true): ExecutionContext {
  (guard as unknown as { reflector: Reflector }).reflector = {
    getAllAndOverride: () => gated,
  } as unknown as Reflector;
  return {
    switchToHttp: () => ({
      getRequest: () => (id ? { user: { sub: id } } : {}),
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

beforeAll(() => {
  t = makeTestDb();
  guard = new MoneyGateGuard(t.db, {
    getAllAndOverride: () => true,
  } as unknown as Reflector);
}, 30000);

beforeEach(async () => {
  await t.reset();
  mfa = new MfaService(t.db);
  userId = await seedUser(t.pool, 'person@example.test');
  // The subject here is the gate, so the account starts *without* a factor.
  // `seedUser` seeds an onboarded one, which is what every other spec needs
  // and is precisely the state this suite must not begin in.
  await t.pool.query(
    `UPDATE "user" SET security_method = NULL, mfa_enrolled_at = NULL WHERE id = $1`,
    [userId],
  );
});

afterAll(async () => {
  await t.close();
});

async function verifyEmail() {
  await t.pool.query(
    `UPDATE "user" SET email_verified_at = now() WHERE id = $1`,
    [userId],
  );
}

async function enrol() {
  const { secret } = await mfa.beginEnrolment(userId);
  await mfa.confirmEnrolment(userId, totpCode(secret, timeCounter(Date.now())));
}

/**
 * PRD §9.1, revised 2026-11-21. Browsing needs a verified email; moving money
 * needs an enrolled authenticator. The guard — not each controller — is what
 * enforces it, so a new money route cannot forget.
 */
describe('the financial gate', () => {
  it('admits a verified account with an authenticator', async () => {
    await verifyEmail();
    await enrol();

    await expect(guard.canActivate(ctx(userId))).resolves.toBe(true);
  });

  it('refuses an account with no security factor', async () => {
    await verifyEmail();

    // Not "authenticator" any more: EMAIL_OTP and PASSCODE satisfy the gate
    // too, so the refusal names the requirement rather than one way to meet it.
    await expect(guard.canActivate(ctx(userId))).rejects.toThrow(
      /2FA verification method/i,
    );
  });

  it('refuses an unverified email even with an authenticator', async () => {
    await enrol();

    await expect(guard.canActivate(ctx(userId))).rejects.toThrow(/email/i);
  });

  it('refuses an anonymous caller', async () => {
    await expect(guard.canActivate(ctx(undefined))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('ignores routes that are not money operations', async () => {
    await expect(guard.canActivate(ctx(userId, false))).resolves.toBe(true);
  });

  /** Removing the second factor must close the gate again, immediately. */
  it('refuses once the security factor is removed', async () => {
    await verifyEmail();
    await enrol();
    // Both columns: confirming an enrolment also stores TOTP as the account's
    // method, so clearing the enrolment alone leaves a factor standing and the
    // gate rightly keeps admitting.
    await t.pool.query(
      `UPDATE "user" SET mfa_enrolled_at = NULL, security_method = NULL WHERE id = $1`,
      [userId],
    );

    await expect(guard.canActivate(ctx(userId))).rejects.toThrow(
      /2FA verification method/i,
    );
  });
});
