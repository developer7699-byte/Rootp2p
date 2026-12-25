import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { ok } from '../common/http';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { OpenTicketDto, ReplyTicketDto } from './support.dto';
import { SupportService } from './support.service';

/**
 * Writing is cheap per call and expensive in the queue, so it gets its own
 * budget. Reading a thread you are already in is not worth limiting.
 */
const WRITE_LIMIT = { default: { ttl: 60_000, limit: 10 } };

/**
 * Support tickets, for both panels (PRD §14, M6).
 *
 * **Behind `V1AuthGuard`, not `MoneyGateGuard`**, for the same reason the
 * notification centre is: somebody locked out of their own money gate is
 * precisely the person who needs to reach support, and nothing here moves
 * money.
 */
@ApiTags('support')
@Controller('v1/support')
@UseGuards(V1AuthGuard)
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get('tickets')
  async list(@CurrentUser() user: AuthUser) {
    return ok(await this.support.list(user.sub));
  }

  @Post('tickets')
  @Throttle(WRITE_LIMIT)
  async open(@CurrentUser() user: AuthUser, @Body() dto: OpenTicketDto) {
    return ok(
      await this.support.open(user.sub, {
        category: dto.category,
        subject: dto.subject.trim(),
        body: dto.body.trim(),
      }),
    );
  }

  @Get('tickets/:id')
  async thread(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return ok(await this.support.thread(user.sub, id));
  }

  @Post('tickets/:id/messages')
  @Throttle(WRITE_LIMIT)
  async reply(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplyTicketDto,
  ) {
    return ok(await this.support.reply(user.sub, id, dto.body.trim()));
  }
}
