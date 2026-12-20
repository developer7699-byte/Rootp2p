import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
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
