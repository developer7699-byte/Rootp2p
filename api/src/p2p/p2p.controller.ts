import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { MerchantGuard, RequiresMerchant } from '../auth/v1/merchant.guard';
import { MoneyGateGuard, RequiresMoneyGate } from '../auth/v1/money-gate.guard';
import { ok } from '../common/http';
import { IdempotencyKey } from '../common/idempotency.decorator';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { AssignmentService } from './assignment.service';
import { OrderFeedService } from './order-feed.service';
import { OrderService } from './order.service';
import { MerchantService } from './merchant.service';
import { MerchantStatsService } from './merchant-stats.service';
import { MerchantSettlementService } from './merchant-settlement.service';
import { MerchantReviewService } from './merchant-review.service';
import {
  MerchantDocumentService,
  type MerchantDocumentKind,
  type UploadedDocumentFile,
} from './merchant-document.service';
import { MAX_OBJECT_BYTES } from '../storage/object-store';
import {
  AcceptOrderDto,
  ConfirmOrderDto,
  CreateQuoteDto,
  ListOrdersQueryDto,
  OpenDeskDto,
  SetDeskAvailabilityDto,
  SetDeskLimitsDto,
  SubmitReviewDto,
  SubmitUtrDto,
} from './p2p.dto';
import { QuoteService } from './quote.service';
import { SettlementService } from './settlement.service';
import { DisplayIdPipe } from '../common/display-id.pipe';

/**
 * The P2P engine over HTTP (PRD §6).
 *
 * Thin by design. Every refusal this surface returns is the engine's, made
 * inside the transaction that would otherwise have moved the money — the
 * controller adds no check of its own, because a check here would be a
 * second place that decides, and the one inside the transaction is the one
 * that is actually safe.
 */
@ApiTags('p2p')
@Controller('v1/p2p')
@UseGuards(V1AuthGuard, MoneyGateGuard, MerchantGuard)
@RequiresMoneyGate()
export class P2pController {
  constructor(
    private readonly quotes: QuoteService,
    private readonly orders: OrderService,
    private readonly assignments: AssignmentService,
    private readonly settlement: SettlementService,
    private readonly feed: OrderFeedService,
    private readonly merchants: MerchantService,
    private readonly merchantStats: MerchantStatsService,
    private readonly merchantDocuments: MerchantDocumentService,
    private readonly merchantSettlements: MerchantSettlementService,
    private readonly reviews: MerchantReviewService,
  ) {}

  /**
   * Becoming a merchant. On the gated controller like every other route
   * here, so an account without an authenticator cannot open a desk it
   * could never bond against (PRD §9.1).
   */
  /**
   * The order sizes this desk takes. A desk can only narrow what the
   * platform already allows — a wider bound is refused rather than stored,
   * because no quote outside the platform's range can exist for it to match.
   */
  @Patch('merchant/desk/limits')
  @RequiresMerchant()
  async setDeskLimits(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetDeskLimitsDto,
  ) {
    return ok(
      await this.merchants.setOrderLimits(user.sub, {
        minOrderUsdt: dto.minOrderUsdt,
        maxOrderUsdt: dto.maxOrderUsdt,
      }),
    );
  }

  @Post('merchant/desk')
  async openDesk(@CurrentUser() user: AuthUser, @Body() dto: OpenDeskDto) {
    return ok(await this.merchants.open(user.sub, dto.deskName));
  }

  @Get('merchant/desk')
  async desk(@CurrentUser() user: AuthUser) {
    return ok(await this.merchants.profile(user.sub));
  }

  /**
   * Pause or resume the desk, per side. The merchant's own switch — the
   * platform's is `status`, and a desk it stopped is refused here rather
   * than silently left closed.
   */
  @Patch('merchant/desk/availability')
  @RequiresMerchant()
  async setDeskAvailability(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetDeskAvailabilityDto,
  ) {
    return ok(
      await this.merchants.setAvailability(user.sub, {
        buyEnabled: dto.buyEnabled,
        sellEnabled: dto.sellEnabled,
      }),
    );
  }

  /**
   * What this desk has settled. Scoped to the caller's own assignments — no
   * desk id is accepted, so there is nothing to tamper with (PRD §13.5).
   */
  @Get('merchant/stats')
  @RequiresMerchant()
  async merchantStatsRead(@CurrentUser() user: AuthUser) {
    return ok(await this.merchantStats.forUser(user.sub));
  }

  /**
   * This desk's rupee settlements, newest first. Scoped to the caller's own
   * desk — no desk id is accepted (PRD §13.5).
   */
  @Get('merchant/settlements')
  @RequiresMerchant()
  async merchantSettlementsRead(@CurrentUser() user: AuthUser) {
    return ok(await this.merchantSettlements.forUser(user.sub));
  }

  /**
   * What this desk still owes the platform before it may trade, and what
   * the last review said. A plain read of the caller's own desk.
   */
  @Get('merchant/documents')
  @RequiresMerchant()
  async merchantDocumentsRead(@CurrentUser() user: AuthUser) {
    return ok(await this.merchantDocuments.mine(user.sub));
  }

  /**
   * One identity document, as image bytes (2026-12-29).
   *
   * Multipart, not JSON, for the reason payment evidence is: image bytes
   * never belong in a body this route would otherwise log or retry as
   * text. No `Idempotency-Key` and no security factor — uploading a
   * document moves no money, and gating a read-or-write that moves nothing
   * is what blanked the dashboard earlier this month.
   */
  @Post('merchant/documents/:kind')
  @RequiresMerchant()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_OBJECT_BYTES } }),
  )
  async merchantDocumentUpload(
    @CurrentUser() user: AuthUser,
    @Param('kind') kind: string,
    @UploadedFile() file?: UploadedDocumentFile,
  ) {
    return ok(
      await this.merchantDocuments.upload(
        user.sub,
        kind as MerchantDocumentKind,
        file,
      ),
    );
  }

  /** A price, snapshotted. Everything downstream settles against this row. */
  @Post('quotes')
  async quote(@CurrentUser() user: AuthUser, @Body() dto: CreateQuoteDto) {
    return ok(
      await this.quotes.create({
        userId: user.sub,
        side: dto.side,
        usdtAmount: dto.usdtAmount,
        inrAmount: dto.inrAmount,
      }),
    );
  }

  @Post('orders')
  async confirm(
    @CurrentUser() user: AuthUser,
    @Body() dto: ConfirmOrderDto,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    return ok(
      await this.orders.confirm(dto.quoteId, user.sub, idempotencyKey, {
        paymentMethodId: dto.paymentMethodId,
      }),
    );
  }

  /**
   * Every order this caller is a party to — the orders screen.
   *
   * Keyset pagination, so a desk with more than one page of history can
   * reach the rest of it. `before`/`beforeId` are the last row the caller
   * already holds, which keeps the response a plain array: there is no
   * cursor to hand back that the client is not already looking at.
   */
  @Get('orders')
  async myOrders(
    @CurrentUser() user: AuthUser,
    @Query() query: ListOrdersQueryDto,
  ) {
    return ok(
      await this.feed.minePaged(
        user.sub,
        query.limit ?? 50,
        query.before && query.beforeId
          ? { updatedAt: new Date(query.before), orderId: query.beforeId }
          : undefined,
      ),
    );
  }

  @Get('orders/:id')
  async order(@CurrentUser() user: AuthUser, @Param('id', DisplayIdPipe) id: string) {
    return ok(await this.feed.detail(id, user.sub));
  }

  @Get('merchant/feed')
  @RequiresMerchant()
  async merchantFeed(@CurrentUser() user: AuthUser) {
    return ok(await this.feed.availableFor(user.sub));
  }

  @Post('orders/:id/accept')
  async accept(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: AcceptOrderDto,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    return ok(
      await this.assignments.accept(id, user.sub, idempotencyKey, {
        paymentMethodId: dto.paymentMethodId,
      }),
    );
  }

  /** Evidence, not authority — a UTR alone never releases escrow (PRD §6.8). */
  @Post('orders/:id/utr')
  async utr(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: SubmitUtrDto,
  ) {
    return ok(await this.settlement.submitUtr(id, user.sub, dto.utr));
  }

  /**
   * Rate the desk that served a settled order. Customer side only, once per
   * order — the merchant can see the same row and must not rate their own
   * work.
   */
  @Post('orders/:id/review')
  async review(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: SubmitReviewDto,
  ) {
    return ok(
      await this.reviews.submit(user.sub, {
        orderId: id,
        rating: dto.rating,
        comment: dto.comment,
      }),
    );
  }

  @Post('orders/:id/confirm')
  async confirmReceipt(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    return ok(
      await this.settlement.confirmReceipt(id, user.sub, idempotencyKey),
    );
  }
}
