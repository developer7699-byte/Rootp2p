import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { ok } from '../common/http';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { CreateRateAlertDto } from './rate-alert.dto';
import { RateAlertService } from './rate-alert.service';

/**
 * Price alerts. Behind `V1AuthGuard` and not the money gate: watching a
 * price moves nothing.
 */
@ApiTags('rate-alerts')
@Controller('v1/rate-alerts')
@UseGuards(V1AuthGuard)
export class RateAlertController {
  constructor(private readonly alerts: RateAlertService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return ok({
      alerts: await this.alerts.list(user.sub),
      // The same indicative rate the wallet decorates balances with, so the
      // screen never has to pick a price of its own. Null when pricing is
      // down, which the UI reads as "no live price".
      currentRateInr: await this.alerts.currentRateInr(),
    });
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateRateAlertDto,
  ) {
    return ok(
      await this.alerts.create(user.sub, {
        direction: dto.direction,
        targetInr: dto.targetInr,
      }),
    );
  }

  @Delete(':id')
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.alerts.remove(user.sub, id);
    return ok({ id });
  }
}
