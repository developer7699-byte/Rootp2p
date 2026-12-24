import { Logger } from '@nestjs/common';
import {
  PlanLookupUnavailable,
  type DetectedDthOperator,
  type DetectedMobileOperator,
  type BillOperator,
  type BillService,
  type DthPlanSummary,
  type FetchedBill,
  type PlanApiUsage,
  type PlanCategory,
  type PlanCircle,
  type PlanProvider,
  type ROffer,
} from './plan.port';

/**
 * Live plan lookups, with the vendor sandbox only when the live host refuses
 * this machine's IP.
 *
 * The live host answers `This IP address is not whitelisted for your account`
 * from a laptop that has not been added to the A1Plan account. That is a
 * configuration refusal, not a verdict about the number, and without a
 * fallback the recharge screen never learns the operator. The sandbox
 * answers sample data for any number, so every fallback result is marked
 * `sample` and the screen has to say so. Production does not take this path:
 * a deploy whose IP is not whitelisted must fail plainly rather than
 * pre-select a sample operator.
 */
export class WhitelistFallbackPlanProvider implements PlanProvider {
  constructor(
    private readonly live: PlanProvider,
    private readonly sandbox: PlanProvider,
    private readonly log: Logger = new Logger('PlanFallback'),
  ) {}

  detectMobile(number: string): Promise<DetectedMobileOperator> {
    return this.read(
      () => this.live.detectMobile(number),
      async () => ({
        ...(await this.sandbox.detectMobile(number)),
        sample: true,
      }),
    );
  }

  detectDth(number: string): Promise<DetectedDthOperator> {
    return this.read(
      () => this.live.detectDth(number),
      async () => ({ ...(await this.sandbox.detectDth(number)), sample: true }),
    );
  }

  mobilePlans(
    operatorCode: string,
    planCircleCode: string,
  ): Promise<PlanCategory[]> {
    return this.read(
      () => this.live.mobilePlans(operatorCode, planCircleCode),
      () => this.sandbox.mobilePlans(operatorCode, planCircleCode),
    );
  }

  usage(): Promise<PlanApiUsage> {
    return this.live.usage();
  }

  billOperators(service: BillService): Promise<BillOperator[]> {
    // Bill lists and bill fetches have no sandbox. A sample bill would be a
    // made-up amount, so this path stays on the live host.
    return this.live.billOperators(service);
  }

  circles(): Promise<PlanCircle[]> {
    // Not in the sandbox. A sample circle list would send planFetch the wrong code.
    return this.live.circles();
  }

  roffers(operatorCode: string, mobile: string): Promise<ROffer[]> {
    return this.read(
      () => this.live.roffers(operatorCode, mobile),
      () => this.sandbox.roffers(operatorCode, mobile),
    );
  }

  dthPlans(operatorCode: string): Promise<DthPlanSummary> {
    return this.read(
      () => this.live.dthPlans(operatorCode),
      () => this.sandbox.dthPlans(operatorCode),
    );
  }

  fetchBill(
    service: BillService,
    operatorCode: string,
    consumerNumber: string,
    optional1?: string,
    optional2?: string,
    optional3?: string,
  ): Promise<FetchedBill> {
    return this.live.fetchBill(
      service,
      operatorCode,
      consumerNumber,
      optional1,
      optional2,
      optional3,
    );
  }

  private async read<T>(
    live: () => Promise<T>,
    sandbox: () => Promise<T>,
  ): Promise<T> {
    try {
      return await live();
    } catch (err) {
      if (
        err instanceof PlanLookupUnavailable &&
        err.reason === 'IP_NOT_WHITELISTED'
      ) {
        this.log.warn(
          'Live plan API refused this IP, so this lookup used the vendor sandbox sample data.',
        );
        return sandbox();
      }
      throw err;
    }
  }
}
