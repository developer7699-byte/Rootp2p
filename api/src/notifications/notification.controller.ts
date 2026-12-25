import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { ok, pageSize } from '../common/http';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { formatNotificationAmounts } from '../money/money';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { SetNotificationPreferencesDto } from './notification.dto';
import { EMAIL_OPT_OUT_ALLOWED } from './notification.service';

type Db = NodePgDatabase<typeof schema>;

/** A page, not a ledger. The bell shows what is recent. */
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

/**
 * The notification centre (PRD §10).
 *
 * **Behind `V1AuthGuard`, not `MoneyGateGuard`.** Every other route that
 * touches money needs a verified email and an enrolled authenticator. This
 * one deliberately does not: a user part-way through enrolment must still be
 * able to read a security alert about their own account, and nothing here
 * moves money.
 *
 * Every query is scoped to `user.sub`. There is no route that takes a user
 * id — not even for an admin — because the only reason to add one would be
 * to read somebody else's.
 */
@ApiTags('notifications')
@Controller('v1/notifications')
@UseGuards(V1AuthGuard)
export class NotificationController {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query('limit') limit?: string) {
    const take = pageSize(limit, DEFAULT_LIMIT, MAX_LIMIT);

    const rawRows = await this.db
      .select({
        id: schema.notification.id,
        displayId: schema.notification.displayId,
        type: schema.notification.type,
        title: schema.notification.title,
        body: schema.notification.body,
        readAt: schema.notification.readAt,
        createdAt: schema.notification.createdAt,
      })
      .from(schema.notification)
      .where(eq(schema.notification.userId, user.sub))
      .orderBy(desc(schema.notification.createdAt))
      .limit(take);

    const [unread] = await this.db
      .select({ count: sql<string>`count(*)::text` })
      .from(schema.notification)
      .where(
        and(
          eq(schema.notification.userId, user.sub),
          isNull(schema.notification.readAt),
        ),
      );

    const rows = rawRows.map((row) => ({
      ...row,
      title: formatNotificationAmounts(row.title),
      body: formatNotificationAmounts(row.body),
    }));

    return ok({ rows, unreadCount: Number(unread?.count ?? 0) });
  }

  /**
   * Which categories this user has switched the email copy off for.
   *
   * Declared before `:id/read` so the literal path is matched as itself —
   * a sibling route taking a UUID is exactly how a word like "preferences"
   * ends up being parsed as an id.
   */
  @Get('preferences')
  async preferences(@CurrentUser() user: AuthUser) {
    const [row] = await this.db
      .select({ emailOptOut: schema.notificationPreference.emailOptOut })
      .from(schema.notificationPreference)
      .where(eq(schema.notificationPreference.userId, user.sub))
      .limit(1);

    return ok({
      emailOptOut: row?.emailOptOut ?? [],
      /** What the screen may offer. Security and disputes are not in it. */
      optOutable: EMAIL_OPT_OUT_ALLOWED,
    });
  }

  /**
   * Replace the opt-out set.
   *
   * A whole-set PUT rather than a per-toggle POST, because the screen shows
   * every switch at once and a partial update would make two tabs disagree
   * about the ones not mentioned.
   *
   * The DTO already refuses a category outside the allowed list, so a
   * request to silence security alerts is a 400 and not a silent no-op — the
   * caller is told the control does not exist rather than left believing it
   * worked.
   */
  @Put('preferences')
  async setPreferences(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetNotificationPreferencesDto,
  ) {
    const emailOptOut = [...new Set(dto.emailOptOut)];

    await this.db
      .insert(schema.notificationPreference)
      .values({ userId: user.sub, emailOptOut })
      .onConflictDoUpdate({
        target: schema.notificationPreference.userId,
        set: { emailOptOut, updatedAt: new Date() },
      });

    return ok({ emailOptOut, optOutable: EMAIL_OPT_OUT_ALLOWED });
  }

  @Post(':id/read')
  async read(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const [row] = await this.db
      .update(schema.notification)
      .set({ readAt: new Date() })
      // The user id is part of the predicate, not checked afterwards: a
      // notification that is not yours simply does not match.
      .where(
        and(
          eq(schema.notification.id, id),
          eq(schema.notification.userId, user.sub),
        ),
      )
      .returning({ id: schema.notification.id });

    if (!row) throw new NotFoundException('No such notification.');
    return ok({ id: row.id });
  }

  @Post('read-all')
  async readAll(@CurrentUser() user: AuthUser) {
    const rows = await this.db
      .update(schema.notification)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(schema.notification.userId, user.sub),
          isNull(schema.notification.readAt),
        ),
      )
      .returning({ id: schema.notification.id });

    return ok({ marked: rows.length });
  }
}
