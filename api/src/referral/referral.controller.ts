import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { ok } from '../common/http';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { ReferralService } from './referral.service';

/**
 * Refer and earn.
 *
 * One route, because one route is all the engine can honestly answer: the
 * code, who used it, and what they settled. There is no earnings endpoint
 * until a commission exists as a posting rule — see `ReferralService`.
 */
@ApiTags('referrals')
@Controller('v1/referrals')
@UseGuards(V1AuthGuard)
export class ReferralController {
  constructor(private readonly referrals: ReferralService) {}

  @Get()
  async summary(@CurrentUser() user: AuthUser) {
    return ok(await this.referrals.summary(user.sub));
  }
}
