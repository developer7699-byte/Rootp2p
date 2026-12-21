import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Body,
  Query,
  ServiceUnavailableException,
  UseGuards,
  Inject,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { AdminGuard, RequiresAdmin } from '../auth/v1/admin.guard';
import { MoneyGateGuard, RequiresMoneyGate } from '../auth/v1/money-gate.guard';
import { ok, pageOffset, pageSize } from '../common/http';
import { IdempotencyKey } from '../common/idempotency.decorator';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { CIRCLES, MIN_RECHARGE_INR, OPERATORS } from './operators';
import { BuyRechargeDto } from './recharge.dto';
import { RECHARGE_PROVIDER, type RechargeProvider } from './recharge.port';
import { RechargeService } from './recharge.service';
import { DisplayIdPipe } from '../common/display-id.pipe';

/**
 * Mobile and DTH recharge (docs/superpowers/specs/2026-12-15-mobile-recharge-
 * a1topup-design.md).
 *
 * **No cost figure appears on any route here.** `providerCostInr` lives on
 * the order row because the settlement journal cannot split `LOCKED` without
 * it, and `publicRechargeOrder` is what keeps it off every response — the
 * same arrangement `publicGiftCardOrder` has, for the same reason
 * (2026-12-05 rule 3).
 */
@ApiTags('recharge')
@Controller()
@UseGuards(V1AuthGuard)
export class RechargeController {
  constructor(
    private readonly recharges: RechargeService,
    @Inject(RECHARGE_PROVIDER) private readonly provider: RechargeProvider,
  ) {}

  /**
   * The operator and circle tables, so a picker is server-driven.
   *
   * This route exists because a hardcoded list silently goes wrong in two
   * specific ways, and today's `UtilityFlow` has both: **BSNL is two codes**
   * (`BT` top-up, `BR` special tariff) and **Vi is still two** (`V`, `I`).
   * A four-button picker cannot express either, and the failure is a recharge
   * that goes to the wrong product rather than an error anyone sees.
   *
   * `numberLabel` is per operator and must be used as the input's label: the
   * five DTH brands call their identifier five different things.
   *
   * Authenticated but not money-gated — it moves nothing and reads nothing
   * belonging to the caller.
   */
  @Get('v1/recharge/operators')
  operators() {
    return ok({
      operators: OPERATORS,
      circles: CIRCLES,
      /**
       * Echoed so a caller never has to hardcode it either. The vendor
       * refuses anything below this and so do we, before any money moves.
       *
       * The constant, never a literal: `RechargeService.resolveAmount` is
       * what enforces this floor, and two places that must agree about a
       * vendor's minimum should not be a literal and a constant.
       */
      minAmountInr: MIN_RECHARGE_INR,
    });
  }

  /**
   * What an amount costs in USDT, before the customer commits to it.
   *
   * This route exists because a recharge has no catalogue. A gift card
   * screen never computes anything — `GET /v1/store/catalogue` carries a
   * server-computed `usdtAmount` on every pack — but here the customer types
   * a free amount, so the only alternative to this route is a browser
   * dividing money, and PRD §5.1 says a JavaScript number never holds money.
   *
   * Authenticated but not money-gated: it reads nothing belonging to the
   * caller and, since 2026-12-17, writes nothing either — it goes through
   * `RateService.indicative()`, which returns the same mid rate
   * `quote('SELL')` reports as `referenceRate` **without** setting
   * `lastGood`. Browsing must not ratchet the deviation baseline a real
   * purchase is checked against; `catalogue.service.ts` draws the same line.
   *
   * The figure is still the one `buy()` compares `shownUsdt` against — same
   * value, same source, same `usdtForInr` — so a quote and the tolerance
   * check cannot drift apart.
   */
  @Get('v1/recharge/quote')
  async quote(@Query('amountInr') amountInr: string) {
    return ok(await this.recharges.quote(amountInr));
  }

  /**
   * MNP-safe operator, circle & connection-type lookup.
   * Never guesses from number prefixes — returns 503 if the configured
   * provider does not supply a live lookup endpoint.
   */
  @Get('v1/recharge/lookup')
  async lookup(@Query('number') rawNumber?: string) {
    const number = (rawNumber ?? '').trim();
    if (!/^[6-9][0-9]{9}$/.test(number)) {
      throw new BadRequestException('Enter a valid 10-digit Indian mobile number.');
    }
    if (!this.provider.lookup) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        error: 'Service Unavailable',
        code: 'PROVIDER_LOOKUP_UNAVAILABLE',
        message:
          'Automatic operator detection is not configured on this recharge provider yet. Please select your operator manually.',
      });
    }
    return ok(await this.provider.lookup(number));
  }

  /**
   * Live postpaid bill fetch. Never reports "No Bill Due" unless the provider
   * explicitly confirms it.
   */
  @Get('v1/recharge/bill')
  async bill(
    @Query('number') rawNumber?: string,
    @Query('operatorCode') rawOperator?: string,
  ) {
    const number = (rawNumber ?? '').trim();
    const operatorCode = (rawOperator ?? '').trim();
    if (!/^[6-9][0-9]{9}$/.test(number)) {
      throw new BadRequestException('Enter a valid 10-digit Indian mobile number.');
    }
    if (!operatorCode) {
      throw new BadRequestException('operatorCode is required.');
    }
    if (!this.provider.fetchBill) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        error: 'Service Unavailable',
        code: 'PROVIDER_BILL_UNAVAILABLE',
        message:
          'Postpaid bill fetching is not configured on this recharge provider yet.',
      });
    }
    return ok(await this.provider.fetchBill(number, operatorCode));
  }

  /**
   * Live operator recharge plans catalogue. Never serves hardcoded or
   * fabricated plans when the provider does not expose a plans endpoint.
   */
  @Get('v1/recharge/plans')
  async plans(
    @Query('operatorCode') rawOperator?: string,
    @Query('circleCode') rawCircle?: string,
    @Query('connectionType') rawType?: string,
  ) {
    const operatorCode = (rawOperator ?? '').trim();
    if (!operatorCode) {
      throw new BadRequestException('operatorCode is required.');
    }
    const circleCode = (rawCircle ?? '').trim() || null;
    const connectionType =
      (rawType ?? '').trim().toUpperCase() === 'POSTPAID'
        ? 'POSTPAID'
        : 'PREPAID';

    if (!this.provider.plans) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        error: 'Service Unavailable',
        code: 'PROVIDER_PLANS_UNAVAILABLE',
        message:
          'Live recharge plans are not configured on this recharge provider yet. Enter your recharge amount manually below.',
      });
    }
    return ok(await this.provider.plans(operatorCode, circleCode, connectionType));
  }

  @Post('v1/recharge/orders')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async buy(
    @CurrentUser() user: AuthUser,
    @Body() dto: BuyRechargeDto,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    return ok(
      await this.recharges.buy({
        userId: user.sub,
        operatorCode: dto.operatorCode,
        circleCode: dto.circleCode,
        number: dto.number,
        amountInr: dto.amountInr,
        shownUsdt: dto.shownUsdt,
        idempotencyKey,
      }),
    );
  }

  /** The caller's own recharges, newest first. */
  @Get('v1/recharge/orders')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async orders(
    @CurrentUser() user: AuthUser,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return ok(
      await this.recharges.list(
        user.sub,
        pageSize(limit, 25, 100),
        pageOffset(offset),
      ),
    );
  }

  /**
   * One order. Someone else's id answers 404 rather than 403 — a 403 would
   * confirm the id exists for an account that is not the caller's, and the
   * row carries a phone number.
   */
  @Get('v1/recharge/orders/:id')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async order(@CurrentUser() user: AuthUser, @Param('id', DisplayIdPipe) id: string) {
    const row = await this.recharges.one(user.sub, id);
    if (!row) throw new NotFoundException('That recharge does not exist.');
    return ok(row);
  }

  /**
   * Our float with A1Topup.
   *
   * Worth a screen because `Low Balance` is a failure mode that looks like an
   * operator outage from the outside: the vendor reports it as an ordinary
   * `Failure` with the reason buried in `opid`, and the adapter has to catch
   * it as a fault rather than refund every in-flight recharge. This is how an
   * admin sees it coming.
   */
  @Get('v1/admin/recharge/balance')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async balance() {
    return ok({ balanceInr: await this.provider.balanceInr() });
  }
}
