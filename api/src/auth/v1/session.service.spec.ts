import { SessionService } from './session.service';
import { makeTestDb, seedUser, type TestDb } from '../../ledger/test-db';

let t: TestDb;
let sessions: SessionService;
let userId: string;

const device = { userAgent: 'jest', ipAddress: '127.0.0.1' };

beforeAll(() => {
  process.env.JWT_ACCESS_SECRET = 'test_access_secret_value';
  process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_value';
  t = makeTestDb();
  sessions = new SessionService(t.db);
}, 30000);

beforeEach(async () => {
  await t.reset();
  userId = await seedUser(t.pool, 'session@example.test');
});

afterAll(async () => {
  await t.close();
});

describe('SessionService (PRD §19, §13.5)', () => {
  it('issues an access and a refresh token', async () => {
    const pair = await sessions.issue(userId, device);
    expect(typeof pair.accessToken).toBe('string');
    expect(typeof pair.refreshToken).toBe('string');
  });

  it('rotating returns a new pair', async () => {
    const first = await sessions.issue(userId, device);
    const second = await sessions.rotate(first.refreshToken);
    expect(second.refreshToken).not.toBe(first.refreshToken);
  });

  // A stolen refresh token must not outlive its theft.
  it('replaying a rotated refresh token is refused', async () => {
    const first = await sessions.issue(userId, device);
    await sessions.rotate(first.refreshToken);
    await expect(sessions.rotate(first.refreshToken)).rejects.toThrow(
      /reuse|revoked|invalid/i,
    );
  });

  it('detected reuse revokes the whole family, not just that token', async () => {
    const first = await sessions.issue(userId, device);
    const second = await sessions.rotate(first.refreshToken);
    await sessions.rotate(first.refreshToken).catch(() => undefined);
    await expect(sessions.rotate(second.refreshToken)).rejects.toThrow();
  });

  it('a second device is an independent family', async () => {
    const a = await sessions.issue(userId, device);
    const b = await sessions.issue(userId, {
      userAgent: 'other',
      ipAddress: '10.0.0.1',
    });
    await sessions.rotate(a.refreshToken);
    await sessions.rotate(a.refreshToken).catch(() => undefined);
    // device B is untouched by device A's compromise
    await expect(sessions.rotate(b.refreshToken)).resolves.toBeDefined();
  });

  it('stores a device list', async () => {
    await sessions.issue(userId, device);
    const list = await sessions.devices(userId);
    expect(list[0].userAgent).toBe('jest');
  });

  it('refresh tokens are stored hashed, never in clear text', async () => {
    const first = await sessions.issue(userId, device);
    const r = await t.pool.query(`SELECT refresh_token_hash FROM session`);
    const stored = (r.rows[0] as { refresh_token_hash: string })
      .refresh_token_hash;
    expect(stored).not.toBe(first.refreshToken);
    expect(stored).not.toContain(first.refreshToken);
  });

  it('revokeAll ends every live session', async () => {
    const a = await sessions.issue(userId, device);
    await sessions.revokeAll(userId);
    await expect(sessions.rotate(a.refreshToken)).rejects.toThrow();
  });

  it('an expired refresh token is refused', async () => {
    const a = await sessions.issue(userId, device);
    await t.pool.query(
      `UPDATE session SET expires_at = now() - interval '1 day'`,
    );
    await expect(sessions.rotate(a.refreshToken)).rejects.toThrow(
      /expired|invalid/i,
    );
  });
});

describe('access token', () => {
  it('is a signed JWT carrying the subject, not opaque bytes', async () => {
    const pair = await sessions.issue(userId, device);
    const [, payload] = pair.accessToken.split('.');
    expect(payload).toBeDefined();
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      sub: string;
      exp: number;
    };
    expect(claims.sub).toBe(userId);
  });

  it('expires in 15 minutes (PRD §19)', async () => {
    const pair = await sessions.issue(userId, device);
    const [, payload] = pair.accessToken.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      exp: number;
      iat: number;
    };
    expect(claims.exp - claims.iat).toBe(15 * 60);
  });
});

/**
 * The device list the account's owner reads, and the controls on it.
 *
 * The subject here is the grouping. Rotation writes a row and revokes the
 * previous one on every refresh, so a device that has been signed in for a
 * week is many rows; a list built from rows would tell the owner that one
 * laptop is a crowd of strangers.
 */
describe('SessionService device list', () => {
  it('counts a rotated session as one device, not one per refresh', async () => {
    const first = await sessions.issue(userId, device);
    const second = await sessions.rotate(first.refreshToken);
    await sessions.rotate(second.refreshToken);

    const list = await sessions.devices(userId);
    expect(list).toHaveLength(1);
    expect(list[0].userAgent).toBe('jest');
  });

  it('lists each device once', async () => {
    await sessions.issue(userId, device);
    await sessions.issue(userId, {
      userAgent: 'other',
      ipAddress: '10.0.0.1',
    });

    const list = await sessions.devices(userId);
    expect(list.map((d) => d.userAgent).sort()).toEqual(['jest', 'other']);
  });

  it('omits a device whose refresh token has expired', async () => {
    await sessions.issue(userId, device);
    await t.pool.query(
      `UPDATE session SET expires_at = now() - interval '1 day'`,
    );

    expect(await sessions.devices(userId)).toHaveLength(0);
  });

  it('revoking one device leaves the others signed in', async () => {
    const a = await sessions.issue(userId, device);
    const b = await sessions.issue(userId, {
      userAgent: 'other',
      ipAddress: '10.0.0.1',
    });

    const list = await sessions.devices(userId);
    const target = list.find((d) => d.userAgent === 'jest');
    expect(target).toBeDefined();

    expect(await sessions.revokeDevice(userId, target!.id)).toBe(true);

    await expect(sessions.rotate(a.refreshToken)).rejects.toThrow();
    await expect(sessions.rotate(b.refreshToken)).resolves.toBeDefined();
    expect(await sessions.devices(userId)).toHaveLength(1);
  });

  it('refuses to revoke a device belonging to another user', async () => {
    const strangerId = await seedUser(t.pool, 'stranger@example.test');
    await sessions.issue(strangerId, device);
    const [stranger] = await sessions.devices(strangerId);

    expect(await sessions.revokeDevice(userId, stranger.id)).toBe(false);
    expect(await sessions.devices(strangerId)).toHaveLength(1);
  });

  it('revoking other devices keeps the caller signed in', async () => {
    const keep = await sessions.issue(userId, device);
    await sessions.issue(userId, { userAgent: 'other', ipAddress: '10.0.0.1' });
    await sessions.issue(userId, { userAgent: 'third', ipAddress: '10.0.0.2' });

    const keepFamily = (await sessions.devices(userId)).find(
      (d) => d.userAgent === 'jest',
    )!.id;

    expect(await sessions.revokeOtherDevices(userId, keepFamily)).toBe(2);

    const left = await sessions.devices(userId);
    expect(left).toHaveLength(1);
    expect(left[0].userAgent).toBe('jest');
    await expect(sessions.rotate(keep.refreshToken)).resolves.toBeDefined();
  });
});

/**
 * One browser is one row.
 *
 * Signing in mints a family; nothing retired the previous one, and logging
 * out only dropped the tokens in the browser. A week of ordinary use left a
 * single laptop sitting in "Signed-In Devices" ten times over, each row
 * offering to sign out a session no client still holds. The browser sends a
 * device id it keeps for itself, so a fresh sign-in replaces that device's
 * session instead of adding to it.
 */
describe('SessionService device identity', () => {
  const browser = {
    userAgent: 'Mozilla/5.0 (Macintosh) Chrome/120',
    ipAddress: '::1',
    deviceId: 'dev-mac-chrome',
  };

  it('signing in again from the same browser leaves one device, not two', async () => {
    await sessions.issue(userId, browser);
    await sessions.issue(userId, browser);

    await expect(sessions.devices(userId)).resolves.toHaveLength(1);
  });

  it('keeps the newest session of that browser alive', async () => {
    await sessions.issue(userId, browser);
    const second = await sessions.issue(userId, browser);

    await expect(sessions.rotate(second.refreshToken)).resolves.toBeDefined();
  });

  /**
   * The replaced session is dead, and dead means dead: presenting its token
   * must not take the live one down with it. The old family is revoked on
   * its own, so an abandoned tab cannot sign the browser out.
   */
  it('a token from the replaced session cannot revive or poison the new one', async () => {
    const first = await sessions.issue(userId, browser);
    const second = await sessions.issue(userId, browser);

    await expect(sessions.rotate(first.refreshToken)).rejects.toThrow();
    await expect(sessions.rotate(second.refreshToken)).resolves.toBeDefined();
  });

  it('a different browser is still its own device', async () => {
    await sessions.issue(userId, browser);
    await sessions.issue(userId, {
      userAgent: 'Mozilla/5.0 (iPhone) Safari/17',
      ipAddress: '49.36.120.91',
      deviceId: 'dev-iphone-safari',
    });

    await expect(sessions.devices(userId)).resolves.toHaveLength(2);
  });

  /** A caller that sends no device id keeps the old behaviour exactly. */
  it('without a device id, each sign-in is its own device', async () => {
    await sessions.issue(userId, device);
    await sessions.issue(userId, device);

    await expect(sessions.devices(userId)).resolves.toHaveLength(2);
  });

  it('signing out ends that device, so the list drops it', async () => {
    const pair = await sessions.issue(userId, browser);
    const [live] = await sessions.devices(userId);

    await sessions.revokeDevice(userId, live.id);

    await expect(sessions.devices(userId)).resolves.toHaveLength(0);
    await expect(sessions.rotate(pair.refreshToken)).rejects.toThrow();
  });
});
