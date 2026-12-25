import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import {
  MoneyGateGuard,
  RequiresMoneyGate,
  RequiresSecurityFactor,
} from '../auth/v1/money-gate.guard';
import { ok } from '../common/http';
import { IdempotencyKey } from '../common/idempotency.decorator';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { CreatePaymentDto, ResolvePayeeDto } from './pay.dto';
import { PayService } from './pay.service';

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
}
