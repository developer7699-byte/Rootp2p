import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { AdminGuard, RequiresAdmin } from '../auth/v1/admin.guard';
import { RequiresStaff, StaffGuard } from '../auth/v1/staff.guard';
import { ok } from '../common/http';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { MerchantDocumentService } from './merchant-document.service';
import { ReviewMerchantDocumentsDto } from './p2p.dto';

/**
 * The vetting desk for merchant identity documents (decided 2026-12-29).
 *
 * Separate from `P2pController` because that one is a merchant acting on
 * their own desk and this one is staff deciding about someone else's — the
 * same split, for the same reason, as `AdminWithdrawalController`.
 * `RequiresStaff` admits SUPPORT and SUPER_ADMIN to the queue and to the
 * images, because looking decides nothing; `RequiresAdmin` admits
 * SUPER_ADMIN alone to the one route that lets a desk start trading. A
 * support account able to clear a merchant is the insider path this split
 * exists to close.
 */
@ApiTags('p2p')
@Controller('v1/admin/merchants')
export class AdminMerchantReviewController {
  constructor(private readonly documents: MerchantDocumentService) {}

  /** The work list: desks that have submitted both documents and are waiting. */
  @Get('documents/queue')
  @UseGuards(V1AuthGuard, StaffGuard)
  @RequiresStaff()
  async queue() {
    return ok(await this.documents.queue());
  }

  /**
   * The two images, as signed URLs with a short TTL — never bytes on a JSON
   * route. This is a real person's Aadhaar card.
   */
  @Get(':merchantProfileId/documents')
  @UseGuards(V1AuthGuard, StaffGuard)
  @RequiresStaff()
  async documentsFor(@Param('merchantProfileId') merchantProfileId: string) {
    return ok(await this.documents.documentsFor(merchantProfileId));
  }

  /** The decision. Only SUPER_ADMIN decides who may trade. */
  @Post(':merchantProfileId/review')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async review(
    @CurrentUser() user: AuthUser,
    @Param('merchantProfileId') merchantProfileId: string,
    @Body() dto: ReviewMerchantDocumentsDto,
  ) {
    return ok(
      await this.documents.review(
        user.sub,
        merchantProfileId,
        dto.decision,
        dto.reason ?? '',
      ),
    );
  }
}
