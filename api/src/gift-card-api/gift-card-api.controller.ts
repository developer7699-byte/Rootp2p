import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { ok } from '../common/http';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { SubmitGiftCardApiInquiryDto } from './gift-card-api.dto';
import { GiftCardApiService } from './gift-card-api.service';

const SUBMIT_LIMIT = { default: { ttl: 3_600_000, limit: 5 } };

@ApiTags('gift-card-api')
@Controller('v1')
export class GiftCardApiController {
  constructor(private readonly inquiries: GiftCardApiService) {}

  @Post('gift-card-api/inquiries')
  @UseGuards(V1AuthGuard)
  @Throttle(SUBMIT_LIMIT)
  async submit(
    @CurrentUser() user: AuthUser,
    @Body() dto: SubmitGiftCardApiInquiryDto,
  ) {
    return ok(
      await this.inquiries.submit(user.sub, {
        name: dto.name,
        email: dto.email,
        message: dto.message,
      }),
    );
  }
}
