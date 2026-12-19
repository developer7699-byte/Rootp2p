import { BadRequestException, ConflictException, ForbiddenException, HttpException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import {
  effectiveSecurityMethod,
  SecurityFactorService,
} from './security-factor.service';

function makeMockDb(initial: Record<string, unknown>) {
  const state: Record<string, unknown> = { ...initial };
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ ...state }],
        }),
      }),
    }),
    update: () => ({
      set: (patch: Record<string, unknown>) => ({
        where: async () => {
          Object.assign(state, patch);
        },
      }),
    }),
  };
  return { db, state };
}

describe('effectiveSecurityMethod', () => {
  it('falls back to TOTP for legacy mfaEnrolledAt users', () => {
    expect(
      effectiveSecurityMethod({ securityMethod: null, mfaEnrolledAt: new Date() }),
    ).toBe('TOTP');
  });

  it('prefers explicit securityMethod over mfaEnrolledAt', () => {
    expect(
      effectiveSecurityMethod({
        securityMethod: 'EMAIL_OTP',
        mfaEnrolledAt: new Date(),
      }),
    ).toBe('EMAIL_OTP');
  });

  it('returns null when nothing is configured', () => {
    expect(
      effectiveSecurityMethod({ securityMethod: null, mfaEnrolledAt: null }),
    ).toBeNull();
  });
});

describe('SecurityFactorService', () => {
  const mfaMock = {
    verify: jest.fn(),
    confirmEnrolment: jest.fn(),
  };
  const emailOtpMock = {
    request: jest.fn().mockResolvedValue({ sent: true }),
    consume: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('allows first-time EMAIL_OTP setup and rejects duplicate setup', async () => {
    const { db, state } = makeMockDb({
      email: 'u@example.com',
      securityMethod: null,
      mfaEnrolledAt: null,
      passcodeHash: null,
      passcodeFailedAttempts: 0,
      passcodeLockedUntil: null,
    });
    const svc = new SecurityFactorService(
      db as never,
      mfaMock as never,
      emailOtpMock as never,
    );

    const status = await svc.setupEmailOtp('u1');
    expect(status.securityMethod).toBe('EMAIL_OTP');
    expect(state.securityMethod).toBe('EMAIL_OTP');
    await expect(svc.setupEmailOtp('u1')).rejects.toThrow(ConflictException);
  });

  it('validates 6-digit passcode setup and locks after 5 wrong attempts', async () => {
    const { db, state } = makeMockDb({
      email: 'u@example.com',
      securityMethod: null,
      mfaEnrolledAt: null,
      passcodeHash: null,
      passcodeFailedAttempts: 0,
      passcodeLockedUntil: null,
    });
    const svc = new SecurityFactorService(
      db as never,
      mfaMock as never,
      emailOtpMock as never,
    );

    await expect(svc.setupPasscode('u1', '1234')).rejects.toThrow(
      BadRequestException,
    );
    await svc.setupPasscode('u1', '123456');
    expect(await bcrypt.compare('123456', state.passcodeHash as string)).toBe(true);

    // 4 wrong attempts -> BadRequestException
    for (let i = 0; i < 4; i++) {
      await expect(svc.verifyAction('u1', '000000', 1_000_000)).rejects.toThrow(
        BadRequestException,
      );
    }
    // 5th wrong attempt -> 429 lockout
    await expect(svc.verifyAction('u1', '000000', 1_000_000)).rejects.toThrow(
      HttpException,
    );
    expect(state.passcodeLockedUntil).toBeInstanceOf(Date);

    // Even the right code fails during lockout
    await expect(svc.verifyAction('u1', '123456', 1_001_000)).rejects.toThrow(
      HttpException,
    );

    // Succeeds after lockout expires
    await expect(
      svc.verifyAction('u1', '123456', 1_000_000 + 16 * 60_000),
    ).resolves.toBeUndefined();
  });

  it('rejects preference change with invalid token and switches after OTP verify', async () => {
    const { db, state } = makeMockDb({
      email: 'u@example.com',
      securityMethod: 'EMAIL_OTP',
      mfaEnrolledAt: null,
      passcodeHash: null,
      passcodeFailedAttempts: 0,
      passcodeLockedUntil: null,
    });
    const svc = new SecurityFactorService(
      db as never,
      mfaMock as never,
      emailOtpMock as never,
    );

    await expect(
      svc.changePreference('u1', {
        verificationToken: 'bad-token',
        method: 'PASSCODE',
        passcode: '654321',
      }),
    ).rejects.toThrow(BadRequestException);

    await svc.requestChangeOtp('u1');
    expect(emailOtpMock.request).toHaveBeenCalledWith(
      'u1',
      'u@example.com',
      'SECURITY_CHANGE',
    );

    const verified = await svc.verifyChangeOtp('u1', '246810');
    const updated = await svc.changePreference('u1', {
      verificationToken: verified.verificationToken,
      method: 'PASSCODE',
      passcode: '654321',
    });

    expect(updated.securityMethod).toBe('PASSCODE');
    expect(updated.passcodeSet).toBe(true);
    expect(state.securityMethod).toBe('PASSCODE');
  });

  it('throws ForbiddenException when verifying action with no configured factor', async () => {
    const { db } = makeMockDb({
      email: 'u@example.com',
      securityMethod: null,
      mfaEnrolledAt: null,
      passcodeHash: null,
      passcodeFailedAttempts: 0,
      passcodeLockedUntil: null,
    });
    const svc = new SecurityFactorService(
      db as never,
      mfaMock as never,
      emailOtpMock as never,
    );

    await expect(svc.verifyAction('u1', '123456')).rejects.toThrow(
      ForbiddenException,
    );
  });
});
