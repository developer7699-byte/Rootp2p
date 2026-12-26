import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import {
  MoneyGateGuard,
  RequiresMoneyGate,
  RequiresSecurityFactor,
} from '../auth/v1/money-gate.guard';
import { ok } from '../common/http';
import { IdempotencyKey } from '../common/idempotency.decorator';
import { MAX_OBJECT_BYTES } from '../storage/object-store';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { CreatePaymentDto, ResolvePayeeDto } from './pay.dto';
import { PayService, type UploadedEvidenceFile } from './pay.service';

/**
 * Scan a shop's UPI QR and pay it in USDT (PRD §7.8). Behind the money gate
 * like the rest of P2P: this moves the same customer USDT a sell order does.
 *
 * `RequiresSecurityFactor` sits here too, not only the base `RequiresMoneyGate`
 * (Task 4 review finding 1a). `OrderService.confirm` has its own 2FA gate on
 * a sell, but its refusal is worded for a sell order ("before selling USDT")
 * — customer-facing vocabulary this route must not use. Gating the route
 * itself means an unenrolled customer never reaches that line: the guard's
 * own copy ("Set up a 2FA verification method before moving money.") is what
 * they see instead, and it is the only place this is decided.
 */
@ApiTags('pay')
@ApiBearerAuth()
@Controller('v1/pay')
@UseGuards(V1AuthGuard, MoneyGateGuard)
@RequiresMoneyGate()
@RequiresSecurityFactor()
export class PayController {
  constructor(private readonly pay: PayService) {}

  /** What the customer sees before they type an amount and confirm. */
  @Post('payee')
  async payee(@Body() dto: ResolvePayeeDto) {
    return ok(await this.pay.resolvePayee(dto.payload));
  }

  @Post('payments')
  async createPayment(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePaymentDto,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    return ok(await this.pay.createPayment(user.sub, dto, idempotencyKey));
  }

  /**
   * The customer's own QR payments (Task 8). `PayService.listPayments` is
   * the only place that decides what counts as one — an ordinary sell can
   * never match its join — so this handler just forwards who is asking.
   */
  @Get('payments')
  async listPayments(@CurrentUser() user: AuthUser) {
    return ok(await this.pay.listPayments(user.sub));
  }

  /**
   * One QR payment, for its own customer only (Task 8). A stranger's
   * payment is a 404 from `PayService.paymentDetail` itself, not a guard
   * here — see that method's own docs on why.
   */
  @Get('payments/:id')
  async paymentDetail(
    @CurrentUser() user: AuthUser,
    @Param('id') orderId: string,
  ) {
    return ok(await this.pay.paymentDetail(user.sub, orderId));
  }

  /**
   * The screenshot proof, when the customer asked for one (PRD design §7.5).
   * Multipart, not JSON — image bytes never belong in a request body this
   * route would otherwise log or retry as text. `PayService.uploadEvidence`
   * is the only place that decides who may upload; this handler just hands
   * it the actor and the file.
   */
  @Post('payments/:id/evidence')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_OBJECT_BYTES } }),
  )
  async uploadEvidence(
    @CurrentUser() user: AuthUser,
    @Param('id') orderId: string,
    @UploadedFile() file?: UploadedEvidenceFile,
  ) {
    return ok(await this.pay.uploadEvidence(orderId, user.sub, file));
  }

  /**
   * A signed URL, never the bytes (PRD design §7.6) — this is a real
   * person's bank app on the other end. `PayService.getEvidence` is where
   * the order's two parties plus staff are decided; this handler only
   * forwards who is asking.
   */
  @Get('payments/:id/evidence')
  async getEvidence(
    @CurrentUser() user: AuthUser,
    @Param('id') orderId: string,
  ) {
    return ok(await this.pay.getEvidence(orderId, user.sub));
  }
}
