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
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { AdminGuard, RequiresAdmin } from '../auth/v1/admin.guard';
import { MoneyGateGuard, RequiresMoneyGate } from '../auth/v1/money-gate.guard';
import { ok, pageOffset, pageSize } from '../common/http';
import { IdempotencyKey } from '../common/idempotency.decorator';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import {
  billExtraFields,
  CIRCLES,
  MIN_RECHARGE_INR,
  OPERATORS,
  dthNumberRule,
  findOperator,
  numberRule,
  supportsROffer,
} from './operators';
import {
  PLAN_PROVIDER,
  PlanLookupNotFound,
  PlanLookupUnavailable,
  type BillService,
  type DetectedDthOperator,
  type DetectedMobileOperator,
  type PlanProvider,
} from './plan.port';
import { BuyRechargeDto } from './recharge.dto';
import { RECHARGE_PROVIDER, type RechargeProvider } from './recharge.port';
import { RechargeService } from './recharge.service';
import { DisplayIdPipe } from '../common/display-id.pipe';

/**
 * Every route below that reaches the plan host costs a vendor hit, and the
 * vendor bills per hit against a daily quota. The global budget is 120 a
 * minute, which one script could turn into a spent quota before lunch; a
 * person typing a phone number needs nothing like it.
 *
 * Plan lists are cached for two hours per operator-and-circle, so the limit
 * bites on detection, which is the call that cannot be cached — every number
 * is a different answer.
 */
const VENDOR_LOOKUP_LIMIT = { default: { ttl: 60_000, limit: 20 } };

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
    @Inject(PLAN_PROVIDER) private readonly plansProvider: PlanProvider,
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
      // `supportsROffer` rides along so a screen never has to hardcode which
      // three brands A1Plan serves offers for. See `operators.ts`.
      operators: OPERATORS.map((operator) => ({
        ...operator,
        supportsROffer: supportsROffer(operator.code),
      })),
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
  async quote(
    @Query('amountInr') amountInr: string,
    @Query('service') service?: string,
  ) {
    return ok(await this.recharges.quote(amountInr, service));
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
        value1: dto.value1,
        value2: dto.value2,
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
  async order(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
  ) {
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
    /**
     * Both halves of our standing with A1Topup, in one call, because round
     * `recharge-plan-api-2026-12-24` Q5 asked for one panel showing them
     * together. They are two different hosts with two different credentials
     * and they fail independently, so neither is allowed to blank the other:
     * a dead plan host must not hide a float that is about to run out.
     *
     * `plan` is null, with the reason in `problems`, when the plan host will
     * not answer. The path keeps its name because it is a published contract
     * (`docs/API-RECHARGE.md`) and `plan` is additive to it.
     */
    const [float, plan] = await Promise.allSettled([
      this.provider.balanceInr(),
      this.plansProvider.usage(),
    ]);

    const problems: Record<string, string> = {};
    if (float.status === 'rejected') {
      problems.float = reasonOf(float.reason);
    }
    if (plan.status === 'rejected') {
      problems.plan = reasonOf(plan.reason);
    }

    return ok({
      balanceInr: float.status === 'fulfilled' ? float.value : null,
      plan: plan.status === 'fulfilled' ? plan.value : null,
      ...(Object.keys(problems).length > 0 ? { problems } : {}),
    });
  }

  /**
   * Who a number belongs to, before the customer picks anything.
   *
   * A **suggestion, never a decision**: the response names the operator and,
   * when it is one we sell, its code — and the screen pre-selects rather than
   * commits (round `recharge-plans-and-operator-detect-2026-12-17` Q2).
   * Number portability means detection is occasionally wrong, and a wrong
   * operator is a recharge delivered to the wrong network with no error from
   * anyone, so the customer keeps the last word.
   *
   * **`planCircleCode` is not a recharge parameter.** It belongs to the plan
   * host's own circle table, which is a different numbering from the one
   * `POST /v1/recharge/orders` accepts — `02` is Punjab there and West Bengal
   * here. Hand it to `GET /v1/recharge/plans` and nowhere else; the recharge
   * itself wants `circleCode` omitted, which lets A1Topup resolve the circle.
   *
   * The number's shape is checked here, before the vendor is called, because
   * a mistyped number would otherwise cost a paid lookup to be told what
   * `operators.ts` already knows.
   */
  @Get('v1/recharge/detect')
  @Throttle(VENDOR_LOOKUP_LIMIT)
  async detect(
    @Query('number') number?: string,
    @Query('service') service?: string,
  ) {
    const trimmed = (number ?? '').trim();
    const kind = service?.trim().toUpperCase() === 'DTH' ? 'DTH' : 'MOBILE';

    const rule = numberRule(kind);
    if (!rule.pattern.test(trimmed)) {
      throw new BadRequestException(rule.hint);
    }

    return ok(
      await this.lookup<DetectedDthOperator | DetectedMobileOperator>(() =>
        kind === 'DTH'
          ? this.plansProvider.detectDth(trimmed)
          : this.plansProvider.detectMobile(trimmed),
      ),
    );
  }

  /**
   * The prepaid plans one operator sells in one circle.
   *
   * Mobile only, and that is the vendor's doing rather than ours: its DTH
   * plan call answers a language-and-pack-count summary with no rupee figure
   * in it, so there is nothing a DTH screen could put in front of a customer
   * (round `recharge-plan-api-2026-12-24` Q3). DTH keeps the amount box.
   *
   * A plan is **a selection aid and not a price we promise**. Tapping one
   * fills the amount box; what the money path does with that amount is
   * unchanged, and `GET /v1/recharge/quote` is still what prices it. A plan
   * list that is hours stale therefore cannot mis-charge anyone — the worst
   * it can do is offer a pack the operator has retired, which the vendor
   * answers `Failure` to and we refund.
   */
  @Get('v1/recharge/plans')
  @Throttle(VENDOR_LOOKUP_LIMIT)
  async plans(
    @Query('operatorCode') operatorCode?: string,
    @Query('planCircleCode') planCircleCode?: string,
  ) {
    const operator = findOperator((operatorCode ?? '').trim());
    if (!operator || operator.service !== 'MOBILE') {
      throw new BadRequestException(
        'Plans are available for mobile operators only. Use the operator code from GET /v1/recharge/operators.',
      );
    }

    const circle = (planCircleCode ?? '').trim();
    // Shape only, and deliberately **not** checked against `CIRCLES`: that is
    // the recharge host's table and this value belongs to the plan host's,
    // which answers codes like `101` that ours has no room for. The vendor is
    // the authority on its own codes and refuses a wrong one plainly.
    if (!/^[0-9]{1,3}$/.test(circle)) {
      throw new BadRequestException(
        'planCircleCode must be the circle code from GET /v1/recharge/detect.',
      );
    }

    return ok({
      categories: await this.lookup(() =>
        this.plansProvider.mobilePlans(operator.code, circle),
      ),
    });
  }

  /**
   * Plan-host circles, so a customer can correct a detection before plans
   * are fetched. Codes stay strings: `02` is not `2`.
   */
  @Get('v1/recharge/circles')
  async circles() {
    return ok({
      circles: await this.lookup(
        () => this.plansProvider.circles(),
        'The circle list is unavailable right now.',
      ),
    });
  }

  /**
   * Subscriber-specific offers. Asked only when the customer taps, because
   * each check counts against the daily plan quota.
   */
  @Get('v1/recharge/roffers')
  @Throttle(VENDOR_LOOKUP_LIMIT)
  async roffers(
    @Query('operatorCode') operatorCode?: string,
    @Query('number') number?: string,
  ) {
    const operator = findOperator((operatorCode ?? '').trim());
    if (!operator || operator.service !== 'MOBILE') {
      throw new BadRequestException(
        'Offers are available for mobile operators only.',
      );
    }
    // Refused here rather than at the vendor: `rofferCheck` answers
    // "Only Check Airtel ,Idea And Voda" for anything else, and that costs a
    // billed hit to be told something we already know.
    if (!supportsROffer(operator.code)) {
      throw new BadRequestException(
        `${operator.name} does not publish subscriber offers. Offers are available for Airtel, Vi and Idea.`,
      );
    }
    const mobile = (number ?? '').trim();
    if (!numberRule('MOBILE').pattern.test(mobile)) {
      throw new BadRequestException(numberRule('MOBILE').hint);
    }
    return ok({
      offers: await this.lookup(
        () => this.plansProvider.roffers(operator.code, mobile),
        'Offers could not be checked right now.',
      ),
    });
  }

  /**
   * DTH pack summary. The vendor returns languages and pack counts, not
   * rupee prices, so this is information beside the amount box.
   */
  @Get('v1/recharge/dth-plans')
  @Throttle(VENDOR_LOOKUP_LIMIT)
  async dthPlans(@Query('operatorCode') operatorCode?: string) {
    const operator = findOperator((operatorCode ?? '').trim());
    if (!operator || operator.service !== 'DTH') {
      throw new BadRequestException(
        'DTH packs are available for DTH operators only.',
      );
    }
    return ok(
      await this.lookup(
        () => this.plansProvider.dthPlans(operator.code),
        'DTH packs could not be loaded right now.',
      ),
    );
  }

  /**
   * Electricity boards and FASTag issuers, from the vendor's own list.
   * Free on their side, and the only catalogue that can check a biller code.
   */
  @Get('v1/recharge/billers')
  async billers(@Query('service') service?: string) {
    const kind = billService(service);
    const billers = await this.lookup(
      () => this.plansProvider.billOperators(kind),
      'The biller list is unavailable right now.',
    );
    return ok({
      billers: billers.map((row) => {
        const extras = billExtraFields(row.code, row.name);
        return {
          ...row,
          value1Label: extras.value1,
          value2Label: extras.value2,
        };
      }),
    });
  }

  /**
   * What a board says is due. The amount is the vendor's string, printed
   * back untouched. This call is billed by the vendor, so the screen asks
   * only when the customer taps Fetch.
   */
  @Get('v1/recharge/bill')
  @Throttle(VENDOR_LOOKUP_LIMIT)
  async bill(
    @Query('service') service?: string,
    @Query('operatorCode') operatorCode?: string,
    @Query('consumerNumber') consumerNumber?: string,
    @Query('optional1') optional1?: string,
    @Query('optional2') optional2?: string,
    @Query('optional3') optional3?: string,
  ) {
    const kind = billService(service);
    const code = (operatorCode ?? '').trim();
    const consumer = (consumerNumber ?? '').replace(/[\s-]/g, '');
    if (!/^[A-Za-z0-9_-]{2,24}$/.test(code)) {
      throw new BadRequestException('Pick a biller from the list.');
    }
    if (consumer.length < 4 || consumer.length > 30) {
      throw new BadRequestException(
        kind === 'fastag'
          ? 'Enter the vehicle number linked to this FASTag.'
          : kind === 'postpaid'
            ? 'Enter the postpaid mobile or landline number.'
            : 'Enter the consumer number printed on the bill.',
      );
    }

    return ok(
      await this.lookup(
        () =>
          this.plansProvider.fetchBill(
            kind,
            code,
            consumer,
            optional1,
            optional2,
            optional3,
          ),
        'The bill could not be fetched right now.',
        'We could not find that bill. Check the number and the biller.',
      ),
    );
  }

  /**
   * The plan host's two failures, as HTTP.
   *
   * A lookup that cannot happen is a 503 and never an error the customer is
   * asked to do something about: the screen drops back to the manual picker
   * and the amount box, which is what it did before plans existed. A number
   * the vendor does not recognise is a 404, because that one *is* the
   * customer's to fix.
   */
  private async lookup<T>(
    call: () => Promise<T>,
    unavailable = 'Operator lookup is unavailable right now. Pick the operator yourself and carry on.',
    missing = 'We could not identify that number. Pick the operator yourself and carry on.',
  ): Promise<T> {
    try {
      return await call();
    } catch (err) {
      if (err instanceof PlanLookupNotFound) {
        throw new NotFoundException(missing);
      }
      if (err instanceof PlanLookupUnavailable) {
        if (err.reason === 'INVALID_OPERATOR') {
          throw new BadRequestException('Pick a biller from the list.');
        }
        // The reason rides out on the 503 so a screen can tell a vendor
        // outage apart from our own A1Plan account being out of wallet or
        // off the whitelist. All three are "no bill today" to the customer
        // and three different jobs for whoever is on call; without this the
        // UI cannot say which, and an empty wallet looks like a board being
        // down. `VENDOR_WALLET_EMPTY` is the one that clears the moment the
        // wallet is topped up, with no deploy.
        throw new ServiceUnavailableException({
          statusCode: 503,
          error: 'Service Unavailable',
          code: err.reason,
          // Ours, never the vendor's: a refusal from this host echoes the
          // query string back, credentials included.
          message: unavailable,
        });
      }
      throw err;
    }
  }
}

/**
 * A reason code for the admin panel, never a message — a vendor message may
 * carry our own credentials back at us, and this one is rendered on a screen.
 */
function billService(value: string | undefined): BillService {
  const kind = value?.trim().toLowerCase();
  if (kind === 'electricity' || kind === 'fastag' || kind === 'postpaid') {
    return kind;
  }
  throw new BadRequestException(
    'service must be electricity, fastag or postpaid.',
  );
}

function reasonOf(err: unknown): string {
  const reason = (err as { reason?: unknown })?.reason;
  return typeof reason === 'string' && reason !== '' ? reason : 'UNAVAILABLE';
}
