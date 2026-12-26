import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  makeTestDb,
  seedUser,
  type TestDb,
} from '../ledger/test-db';
import {
  MoneyGateGuard,
  REQUIRES_MONEY_GATE,
  REQUIRES_SECURITY_FACTOR,
} from '../auth/v1/money-gate.guard';
import { PayController } from './pay.controller';

/**
 * `MoneyGateGuard`'s own logic is proven generically in `money-gate.spec.ts`,
 * against whatever metadata a route happens to carry. What is specific to
 * this controller — and what Task 4's review caught missing — is that
 * scan-and-pay actually carries the *stronger* `RequiresSecurityFactor`
 * metadata, not only the base `RequiresMoneyGate`.
 *
 * Without it, an unenrolled customer would reach `PayService`, which reaches
 * `OrderService.confirm`, whose own 2FA refusal is worded for a sell order
 * ("before selling USDT") — vocabulary this customer-facing route must never
 * use. The tripwire test checks the metadata directly; the gate test below
 * exercises the real `MoneyGateGuard` against this controller's real
 * metadata and a genuinely unenrolled seeded user, so a regression that
 * removed the decorator — or one that removed the guard's own refusal copy —
 * would be caught here even if the metadata happened to still be `true`.
 */
describe('PayController (Task 4 review finding 1a)', () => {
  it('carries the base money gate', () => {
    expect(Reflect.getMetadata(REQUIRES_MONEY_GATE, PayController)).toBe(
      true,
    );
  });

  it('carries the stronger security-factor requirement', () => {
    expect(
      Reflect.getMetadata(REQUIRES_SECURITY_FACTOR, PayController),
    ).toBe(true);
  });
});

describe('PayController behind the real MoneyGateGuard', () => {
  let t: TestDb;
  let guard: MoneyGateGuard;

  function ctx(userId: string): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({ user: { sub: userId } }),
      }),
      getHandler: () => PayController.prototype.createPayment,
      getClass: () => PayController,
    } as unknown as ExecutionContext;
  }

  beforeAll(() => {
    t = makeTestDb();
    guard = new MoneyGateGuard(t.db, new Reflector());
  }, 30000);

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
  });

  it('refuses an unenrolled customer with the guard’s own clean copy, never reaching PayService', async () => {
    const userId = await seedUser(t.pool, 'unenrolled@example.test');
    // `seedUser` onboards with TOTP already configured, which is what every
    // other spec needs. The subject here is the gate closing *without* one,
    // so it is cleared — same move `order.service.spec.ts` and
    // `money-gate.spec.ts` make for the same reason.
    await t.pool.query(
      `UPDATE "user" SET security_method = NULL, mfa_enrolled_at = NULL, email_verified_at = now() WHERE id = $1`,
      [userId],
    );

    let caught: unknown;
    try {
      await guard.canActivate(ctx(userId));
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toMatch(/2FA verification method/i);
    expect(message).not.toMatch(/usdt/i);
    expect(message).not.toMatch(/\bsell(ing)?\b/i);
    expect(message).not.toMatch(/\border\b/i);
  });

  it('admits an enrolled, verified customer', async () => {
    const userId = await seedUser(t.pool, 'enrolled@example.test');
    await t.pool.query(
      `UPDATE "user" SET email_verified_at = now() WHERE id = $1`,
      [userId],
    );

    await expect(guard.canActivate(ctx(userId))).resolves.toBe(true);
  });
});
