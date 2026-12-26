import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ok } from '../common/http';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { RateService } from './rate.service';

/**
 * The two prices the platform is currently quoting, for screens that want to
 * show them before an order exists.
 *
 * Indicative, like every price outside a quote: the rate that binds a trade
 * is the one `RateService.quote` takes at the moment the order is created.
 * Either side is null when manual pricing is off and the feed is down — a
 * screen then says there is no price rather than printing a made-up one.
 */
@ApiTags('rates')
@Controller('v1/rates')
@UseGuards(V1AuthGuard)
export class RateController {
  constructor(private readonly rates: RateService) {}

  @Get()
  async current() {
    const state = await this.rates.pricingState();
    return ok({
      buyInr: state.effectiveBuyRate,
      sellInr: state.effectiveSellRate,
    });
  }
}
