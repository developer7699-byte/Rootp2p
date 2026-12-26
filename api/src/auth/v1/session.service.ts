import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'crypto';
import { and, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../ledger/account.service';

type Db = NodePgDatabase<typeof schema>;

export interface DeviceInfo {
  /**
   * A label the client keeps for itself, so the same browser is recognised
   * across sign-ins. Advisory, like the other two: it decides which of this
   * user's own sessions a new one replaces, never who the caller is.
   */
  deviceId?: string | null;
  userAgent?: string | null;
  ipAddress?: string | null;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

/** PRD §19: access 15 minutes, refresh 7 days, with rotation and a device list. */
const ACCESS_TTL_MS = 15 * 60_000;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60_000;

@Injectable()
export class SessionService {
  private readonly jwt = new JwtService({});

  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /**
   * Start a session.
   *
   * A device that signs in again replaces its own previous session rather
   * than adding to it. The browser overwrote its tokens the moment this
   * returned, so the family it held is unreachable by anything — leaving it
   * live only puts a row in "Signed-In Devices" that no client is behind.
   *
   * The replacement is a *new* family, not a reuse of the old id: a tab
   * still holding the retired refresh token will trip reuse detection, and
   * that must kill the session nobody is using rather than the live one.
   */
  async issue(userId: string, device: DeviceInfo = {}): Promise<TokenPair> {
    if (device.deviceId) {
      await this.db
        .update(schema.session)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(schema.session.userId, userId),
            eq(schema.session.deviceId, device.deviceId),
            isNull(schema.session.revokedAt),
          ),
        );
    }

    return this.mint(userId, randomUUID(), device);
  }

  /**
   * Rotate a refresh token.
   *
   * Presenting a token that was already rotated means it leaked, so the whole
   * family is revoked rather than just that row — the attacker and the real
   * user both lose the session, which is the correct outcome when you cannot
   * tell which one is presenting it (PRD §13.5).
   */
  async rotate(refreshToken: string): Promise<TokenPair> {
    const candidates = await this.db
      .select()
      .from(schema.session)
      .orderBy(desc(schema.session.createdAt));

    let match: (typeof candidates)[number] | undefined;
    for (const row of candidates) {
      if (await bcrypt.compare(refreshToken, row.refreshTokenHash)) {
        match = row;
        break;
      }
    }

    if (!match) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    if (match.revokedAt) {
      await this.revokeFamily(match.familyId);
      throw new UnauthorizedException(
        'Refresh token reuse detected. Every session on this device has been revoked.',
      );
    }

    if (match.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Refresh token expired. Sign in again.');
    }

    const next = await this.mint(match.userId, match.familyId, {
      deviceId: match.deviceId,
      userAgent: match.userAgent,
      ipAddress: match.ipAddress,
    });

    await this.db
      .update(schema.session)
      .set({ revokedAt: new Date() })
      .where(eq(schema.session.id, match.id));

    return next;
  }

  async revokeAll(userId: string): Promise<void> {
    await this.db
      .update(schema.session)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.session.userId, userId),
          isNull(schema.session.revokedAt),
        ),
      );
  }

  /**
   * The devices that can currently act as this user.
   *
   * Keyed by family, not by row. Rotation writes a new row and revokes the
   * old one every time an access token is refreshed, so one browser leaves a
   * trail of rows across a week — listing rows would present a single laptop
   * as dozens of devices. A family is the device; its one live row is the
   * device's current state.
   *
   * `lastSeenAt` is that live row's creation, which is the last time the
   * device refreshed — not when it first signed in. Named for what it is,
   * because the sign-in instant is a different question and this list cannot
   * answer it.
   */
  async devices(userId: string, now: Date = new Date()) {
    return this.db
      .selectDistinctOn([schema.session.familyId], {
        id: schema.session.familyId,
        userAgent: schema.session.userAgent,
        ipAddress: schema.session.ipAddress,
        lastSeenAt: schema.session.createdAt,
        expiresAt: schema.session.expiresAt,
      })
      .from(schema.session)
      .where(
        and(
          eq(schema.session.userId, userId),
          isNull(schema.session.revokedAt),
          gt(schema.session.expiresAt, now),
        ),
      )
      .orderBy(schema.session.familyId, desc(schema.session.createdAt));
  }

  /**
   * End one device's session.
   *
   * Scoped by user id as well as family, so one user cannot sign another
   * out. The refresh token dies immediately; the access token it already
   * holds is a stateless JWT and stays valid until it expires, up to fifteen
   * minutes later. Anything that must stop sooner than that belongs behind
   * the money gate, which re-checks a security factor per operation.
   */
  async revokeDevice(
    userId: string,
    familyId: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    const revoked = await this.db
      .update(schema.session)
      .set({ revokedAt: now })
      .where(
        and(
          eq(schema.session.userId, userId),
          eq(schema.session.familyId, familyId),
          isNull(schema.session.revokedAt),
        ),
      )
      .returning({ id: schema.session.id });

    return revoked.length > 0;
  }

  /** Sign out everywhere except the device making the request. */
  async revokeOtherDevices(
    userId: string,
    keepFamilyId: string,
    now: Date = new Date(),
  ): Promise<number> {
    const revoked = await this.db
      .update(schema.session)
      .set({ revokedAt: now })
      .where(
        and(
          eq(schema.session.userId, userId),
          ne(schema.session.familyId, keepFamilyId),
          isNull(schema.session.revokedAt),
        ),
      )
      .returning({ familyId: schema.session.familyId });

    return new Set(revoked.map((r) => r.familyId)).size;
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.db
      .update(schema.session)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.session.familyId, familyId),
          isNull(schema.session.revokedAt),
        ),
      );
  }

  private async mint(
    userId: string,
    familyId: string,
    device: DeviceInfo,
  ): Promise<TokenPair> {
    const refreshToken = randomBytes(32).toString('hex');

    // The access token is a signed JWT so it can be verified without a
    // database round trip. The refresh token is opaque on purpose: it is only
    // ever checked against its stored hash.
    const accessToken = await this.jwt.signAsync(
      { sub: userId, sid: familyId },
      {
        secret:
          process.env.JWT_ACCESS_SECRET ?? 'development_only_access_secret',
        expiresIn: Math.floor(ACCESS_TTL_MS / 1000),
      },
    );

    await this.db.insert(schema.session).values({
      userId,
      familyId,
      refreshTokenHash: await bcrypt.hash(refreshToken, 10),
      deviceId: device.deviceId ?? null,
      userAgent: device.userAgent ?? null,
      ipAddress: device.ipAddress ?? null,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    });

    return { accessToken, refreshToken };
  }
}
