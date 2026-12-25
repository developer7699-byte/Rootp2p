import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { RequiresStaff, StaffGuard } from '../auth/v1/staff.guard';
import { ok } from '../common/http';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { SubmitFeedbackDto } from './feedback.dto';
import { FeedbackService } from './feedback.service';

/** Generous for a person, useless for a script filling the table. */
const SUBMIT_LIMIT = { default: { ttl: 3_600_000, limit: 10 } };

@ApiTags('feedback')
@Controller('v1')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  /**
   * Behind `V1AuthGuard` rather than the money gate: somebody part-way
   * through onboarding is exactly the person with something to say about it.
   */
  @Post('feedback')
  @UseGuards(V1AuthGuard)
  @Throttle(SUBMIT_LIMIT)
  async submit(@CurrentUser() user: AuthUser, @Body() dto: SubmitFeedbackDto) {
    return ok(
      await this.feedback.submit(user.sub, {
        rating: dto.rating,
        body: dto.body.trim(),
      }),
    );
  }

  /**
   * Staff only, and it carries the sender's identity — which is why it is
   * not on the customer surface at any level of role.
   */
  @Get('admin/feedback')
  @UseGuards(V1AuthGuard, StaffGuard)
  @RequiresStaff()
  async list() {
    return ok(await this.feedback.list());
  }
}
