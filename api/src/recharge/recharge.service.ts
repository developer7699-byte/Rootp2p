import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import { isUniqueViolation } from '../db/pg-errors';
import { AccountService, DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import { leg, nonZero } from '../p2p/settlement-legs';
import { Decimal, inr, inrString, usdt, usdtString } from '../money/money';
import { usdtForInr } from '../store/catalogue.service';
import { RateService } from '../rates/rate.service';
import {
  allowsPaise,
  billExtraFields,
  findOperator,
  isKnownCircle,
  MIN_RECHARGE_INR,
  dthNumberRule,
  numberRule,
  usesCircle,
  type RechargeOperator,
  type ServiceType,
} from './operators';
import {
  PLAN_PROVIDER,
  type BillOperator,
  type PlanProvider,
} from './plan.port';

type Db = NodePgDatabase<typeof schema>;

export type RechargeOrder = typeof schema.rechargeOrder.$inferSelect;

/**
 * What a browser is allowed to see.
 *
 * `providerCostInr` is absent and that absence is the point — it is what the
 * vendor took from our float, and the gap between it and `amountInr` is our
 * margin. Same arrangement as `publicGiftCardOrder`, same reason (2026-12-05
 * rule 3): the cost lives on the row because the settlement journal cannot be
 * split without it, and never on a read path.
 */
export interface PublicRechargeOrder {
  id: string;
  /** The short readable code every panel shows in place of `id`. */
  displayId: string;
  serviceType: string;
  operatorCode: string;
  operatorName: string;
  circleCode: string;
  number: string;
  amountInr: string;
  rateInr: string;
  usdtAmount: string;
  status: RechargeOrder['status'];
  /** The operator's own reference, once the recharge has landed. */
  operatorRef: string | null;
  errorCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export function publicRechargeOrder(row: RechargeOrder): PublicRechargeOrder {
  return {
    id: row.id,
    displayId: row.displayId,
    serviceType: row.serviceType,
    operatorCode: row.operatorCode,
    operatorName: row.operatorName,
    circleCode: row.circleCode,
    number: row.number,
    amountInr: row.amountInr,
    rateInr: row.rateInr,
    usdtAmount: row.usdtAmount,
    status: row.status,
    // Only ever shown on a completed recharge. On a failure the vendor
    // overloads this field with their own reason string, which can name our
    // float or our IP — `errorCode` carries the customer-safe version.
    operatorRef: row.status === 'COMPLETED' ? row.operatorRef : null,
    // Safe by construction since 2026-12-17: `fail()` writes this through
    // `customerSafeReason`, an allow-list of three codes we mint ourselves.
    // Before that it was the vendor's `opid` verbatim — the very string the
    // line above withholds — and this comment claimed otherwise.
    errorCode: row.errorCode,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * What a screen needs to show a customer the cost of an amount they typed,
 * before they commit to it.
 *
 * Every field is a string the server computed. A gift card screen never
 * needs this — `GET /v1/store/catalogue` carries a `usdtAmount` per pack —
 * but a recharge has no catalogue and no packs, so without this route a
 * browser would have to divide money, and PRD §5.1 says a JavaScript number
 * never holds money.
 */
export interface RechargeQuote {
  amountInr: string;
  rateInr: string;
  usdtAmount: string;
  /** Echoed so a caller never hardcodes the vendor's floor. */
  minAmountInr: string;
}

export interface BuyRechargeInput {
  userId: string;
  operatorCode: string;
  /** Optional. Defaults to `0`, which the vendor accepts as "unknown". */
  circleCode?: string;
  number: string;
  amountInr: string;
  /** What the screen told the customer they would pay. */
  shownUsdt: string;
  idempotencyKey: string;
  value1?: string;
  value2?: string;
  now?: number;
}

/** A tolerance, not an exact match: the rate ticks between render and tap. */
const DEFAULT_TOLERANCE_BPS = 50;

/**
 * Buying a mobile recharge (docs/superpowers/specs/2026-12-15-mobile-recharge-
 * a1topup-design.md).
 *
 * This half only ever moves `AVAILABLE → LOCKED` and writes the row. Nothing
 * here talks to A1Topup — the recharge reaches the vendor from
 * `RechargeSettlementService`, driven by the clock, for the same reason gift
 * cards do: a crash between the journal committing and the vendor accepting
 * is then always recoverable, because the next sweep finds a row that was
 * never submitted and tries again.
 *
 * The money rules are the gift card rules with one inversion. A gift card is
 * bought below face value and sold above cost, so the margin is a markup
 * applied here. A recharge puts exactly its own amount on the phone — the
 * operator fixes the price, not us — and the margin is the vendor's
 * commission, which is not knowable until they answer. So **no markup is
 * applied at purchase at all**, and `providerCostInr` stays null until
 * settlement.
 */
@Injectable()
export class RechargeService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly rates: RateService,
    private readonly capabilities: CapabilityService,
    private readonly posting: PostingService,
    private readonly accounts: AccountService,
    private readonly audit: AuditService,
    @Inject(PLAN_PROVIDER)
    private readonly plans: Pick<PlanProvider, 'billOperators'>,
  ) {}

  /**
   * Price an amount without touching anything.
   *
   * Deliberately built from the same three pieces `buy()` uses —
   * `resolveAmount`, `referenceRate`, `usdtForInr` — rather than its own
   * arithmetic. `buy()` re-checks the figure a screen shows against its own
   * within a 50bps band, and two implementations that merely agree today
   * would drift into a purchase that bounces for no reason a customer can
   * see.
   *
   * Nothing is stored and nothing expires: the tolerance check at purchase
   * is what handles a rate that ticked, so a quote is a calculation, not a
   * reservation.
   */
  async quote(amountInr: string, service?: string): Promise<RechargeQuote> {
    const amount = this.resolveAmount(amountInr, quoteService(service));
    const rate = await this.displayRate();

    return {
      amountInr: inrString(amount),
      rateInr: inrString(rate),
      usdtAmount: usdtString(usdtForInr(amount, rate)),
      minAmountInr: MIN_RECHARGE_INR,
    };
  }

  async buy(input: BuyRechargeInput): Promise<PublicRechargeOrder> {
    const now = input.now ?? Date.now();
    const key = input.idempotencyKey?.trim() ?? '';
    if (!key) {
      throw new BadRequestException(
        'A recharge needs an Idempotency-Key. Without one a retry is a second recharge.',
      );
    }

    // First, before any check that consumes or depends on something the first
    // attempt already spent. A retry arrives after the capability may have
    // been pulled and after the rate has ticked; refusing it for either would
    // charge the customer and then deny they had bought anything.
    const replay = await this.byKey(key);
    if (replay) return this.assertOwned(replay, input.userId);

    if (!(await this.capabilities.can(input.userId, 'UTILITY'))) {
      throw new ForbiddenException(
        'This account does not currently hold the UTILITY capability.',
      );
    }

    const operator = await this.resolveOperator(input.operatorCode);
    const circleCode = this.resolveCircle(input.circleCode, operator);
    const number = this.resolveNumber(input.number, operator);
    const extras = this.resolveExtras(operator, input.value1, input.value2);
    const amountInr = this.resolveAmount(input.amountInr, operator.service);

    const rate = await this.referenceRate();
    const usdtAmount = usdtForInr(amountInr, rate);
    this.assertWithinTolerance(input.shownUsdt, usdtAmount);

    const accountId = await this.accounts.ensureAccount(input.userId, 'USDT');

    const created = await this.db
      .transaction(async (tx) => {
        const posted = await this.posting.postDebit(
          accountId,
          'AVAILABLE',
          usdtString(usdtAmount),
          {
            idempotencyKey: `recharge-lock:${key}`,
            memo: `recharge ${operator.name} ${number}`,
            lines: nonZero([
              leg(accountId, 'AVAILABLE', 'DEBIT', usdtAmount),
              leg(accountId, 'LOCKED', 'CREDIT', usdtAmount),
            ]),
          },
          tx,
        );

        // The debit has to be *this* transaction's work. A replayed journal
        // means somebody else already committed under this key, so inserting a
        // row here would attach it to a debit this attempt never made — an
        // order with no money behind it. Mirrors `JournalAlreadyPosted` in
        // `purchase.service.ts`.
        if (posted.replayed) {
          throw new ReplayedJournal();
        }

        const [row] = await tx
          .insert(schema.rechargeOrder)
          .values({
            userId: input.userId,
            accountId,
            serviceType: operator.service,
            operatorCode: operator.code,
            operatorName: operator.name,
            circleCode,
            number,
            value1: extras.value1,
            value2: extras.value2,
            amountInr: inrString(amountInr),
            // Unknown until the vendor answers. There is no catalogue to read
            // it from and no markup to derive it from.
            providerCostInr: null,
            rateInr: inrString(rate),
            usdtAmount: usdtString(usdtAmount),
            status: 'PENDING',
            idempotency: key,
            createdAt: new Date(now),
            updatedAt: new Date(now),
          })
          .returning();

        return row;
      })
      .catch(async (err) => {
        // Two submissions of one key that both got past the replay read at
        // the top — neither had committed when the other looked. Whichever
        // loses arrives here: either its journal insert found the key already
        // taken (`ReplayedJournal`) or, failing that, the unique index on
        // `recharge_order.idempotency` arbitrated. Either way the loser's
        // whole transaction, journal included, has rolled back.
        //
        // The recovery read relies on READ COMMITTED, PostgreSQL's default
        // and what this connection runs at: a new statement takes a fresh
        // snapshot and sees the winner's committed row. See the longer note
        // on the identical recovery in `purchase.service.ts` before changing
        // the isolation level — `postDebit`'s own replay handling changes
        // shape with it, and this would silently stop working.
        if (err instanceof ReplayedJournal || isUniqueViolation(err)) {
          const winner = await this.byKey(key);
          if (winner) return winner;
        }
        if (err instanceof ReplayedJournal) {
          // A journal under this key exists and no order does. Refusing is
          // the only safe answer: writing the order now would claim a debit
          // this attempt never made, and retrying would post a second one.
          throw new ConflictException(
            `A ledger journal already exists for Idempotency-Key "${key}" with no recharge behind it. The purchase has been refused rather than written against a debit it did not make.`,
          );
        }
        throw err;
      });

    await this.audit.record({
      actorId: input.userId,
      action: 'RECHARGE_PURCHASE',
      entity: 'recharge_order',
      entityId: created.id,
      reason: 'customer bought a recharge',
      // No cost figure — and on a recharge there is none to record yet
      // anyway. Support screens read the audit trail, and a margin that leaks
      // through an audit row has leaked just the same.
      newValue: {
        serviceType: created.serviceType,
        operatorCode: created.operatorCode,
        number: created.number,
        amountInr: created.amountInr,
        usdtAmount: created.usdtAmount,
        rateInr: created.rateInr,
      },
    });

    return this.assertOwned(created, input.userId);
  }

  async list(
    userId: string,
    limit: number,
    offset: number,
  ): Promise<PublicRechargeOrder[]> {
    const rows = await this.db
      .select()
      .from(schema.rechargeOrder)
      .where(eq(schema.rechargeOrder.userId, userId))
      .orderBy(desc(schema.rechargeOrder.createdAt))
      .limit(limit)
      .offset(offset);
    return rows.map(publicRechargeOrder);
  }

  async one(userId: string, id: string): Promise<PublicRechargeOrder | null> {
    const [row] = await this.db
      .select()
      .from(schema.rechargeOrder)
      .where(
        and(
          eq(schema.rechargeOrder.id, id),
          eq(schema.rechargeOrder.userId, userId),
        ),
      )
      .limit(1);
    return row ? publicRechargeOrder(row) : null;
  }

  /**
   * One of the codes the vendor publishes. An operator code is a short string
   * anyone can post, so this is checked here rather than trusted from
   * whatever list the caller rendered.
   */
  private async resolveOperator(code: string): Promise<RechargeOperator> {
    const operator = findOperator(code ?? '');
    if (operator) return operator;

    // Electricity and FASTag codes come from the vendor's live list, never
    // from a table typed in here. A code that is not on that list is refused
    // before any money moves, because a wrong code pays the wrong board.
    const wanted = (code ?? '').trim().toUpperCase();
    if (!wanted) {
      throw new BadRequestException(
        'Pick an operator from GET /v1/recharge/operators or a biller from GET /v1/recharge/billers.',
      );
    }
    let billers: BillOperator[];
    try {
      const [electricity, fastag, postpaid] = await Promise.all([
        this.plans.billOperators('electricity'),
        this.plans.billOperators('fastag'),
        this.plans.billOperators('postpaid'),
      ]);
      billers = [...electricity, ...fastag, ...postpaid];
    } catch {
      throw new ServiceUnavailableException(
        'The biller list is unavailable right now. Nothing has been charged.',
      );
    }
    const biller = billers.find((row) => row.code.toUpperCase() === wanted);
    if (!biller) {
      throw new BadRequestException(
        `"${code}" is not an operator this app supports. Read GET /v1/recharge/operators or GET /v1/recharge/billers.`,
      );
    }
    return {
      code: biller.code,
      name: biller.name,
      service:
        biller.service === 'fastag'
          ? 'FASTAG'
          : biller.service === 'postpaid'
            ? 'POSTPAID'
            : 'ELECTRICITY',
      numberLabel:
        biller.service === 'fastag'
          ? 'Vehicle number'
          : biller.service === 'postpaid'
            ? 'Postpaid number'
            : 'Consumer number',
    };
  }

  private resolveExtras(
    operator: RechargeOperator,
    value1: string | undefined,
    value2: string | undefined,
  ): { value1: string | null; value2: string | null } {
    const needed = billExtraFields(operator.code, operator.name);
    const first = value1?.trim() || null;
    const second = value2?.trim() || null;
    if (needed.value1 && !first) {
      throw new BadRequestException(
        `${operator.name} needs ${needed.value1} before this bill can be paid.`,
      );
    }
    if (needed.value2 && !second) {
      throw new BadRequestException(
        `${operator.name} needs ${needed.value2} before this bill can be paid.`,
      );
    }
    return {
      value1: needed.value1 ? first : null,
      value2: needed.value2 ? second : null,
    };
  }

  /**
   * A circle means something to a telecom operator and nothing to an
   * electricity board. For the rest, `0` goes on the wire regardless — the
   * vendor requires the parameter — and a caller who sends a real circle for
   * a power bill is told it is meaningless rather than having it silently
   * dropped.
   */
  private resolveCircle(
    code: string | undefined,
    operator: RechargeOperator,
  ): string {
    const circle = code?.trim() || '0';
    if (!isKnownCircle(circle)) {
      throw new BadRequestException(
        `"${code}" is not a telecom circle code. Omit it to let the operator decide.`,
      );
    }
    if (circle !== '0' && !usesCircle(operator.service)) {
      throw new BadRequestException(
        `${operator.name} is a ${operator.service.toLowerCase()} biller, which has no telecom circle. Omit circleCode.`,
      );
    }
    return circle;
  }

  /**
   * Checked before the money is locked rather than after the vendor answers
   * `Failure`, because a refund arriving a minute later still looks to the
   * customer like the app took their money.
   *
   * Strict for a mobile number, which has one shape nationwide; loose for a
   * consumer number, because ninety electricity boards each invent their own
   * and a pattern tight enough for one would reject the next. Where the shape
   * is not knowable the biller is the authority. See `NUMBER_RULES`.
   */
  private resolveNumber(value: string, operator: RechargeOperator): string {
    const number = value?.replace(/[\s-]/g, '') ?? '';
    const rule = numberRule(operator.service);
    if (!rule.pattern.test(number)) {
      throw new BadRequestException(
        `${operator.numberLabel} for ${operator.name} should be ${rule.hint}.`,
      );
    }

    // A DTH brand that states its own card format gets checked against it.
    // A1Plan refuses these itself — an Airtel card sent as Tata Play comes
    // back "Customer Id Starts with 1 and is 10 digits long" — and the
    // recharge host does not, so without this the money moves on a number
    // the brand was never going to recognise.
    const brandRule = dthNumberRule(operator.code);
    if (brandRule && !brandRule.pattern.test(number)) {
      throw new BadRequestException(brandRule.hint);
    }

    return number;
  }

  private resolveAmount(
    value: string,
    service: ServiceType = 'MOBILE',
  ): Decimal {
    let amount: Decimal;
    try {
      amount = inr(value);
    } catch {
      // `inr()` raises a bare RangeError, which Nest would answer 500 to —
      // reporting a customer's typo as a platform fault. Mirrors
      // `PurchaseService.parseInr`.
      throw new BadRequestException(
        `"${value}" is not a rupee amount. Rupees carry at most 2 decimal places.`,
      );
    }
    if (!amount.isInteger() && !allowsPaise(service)) {
      // No operator sells a mobile recharge or a DTH pack in paise, so a
      // decimal here is a typo. An electricity bill is whatever the board
      // billed, paise included.
      throw new BadRequestException('A recharge is a whole number of rupees.');
    }
    if (amount.lt(inr(MIN_RECHARGE_INR))) {
      throw new BadRequestException(
        `The smallest recharge is ₹${MIN_RECHARGE_INR}.`,
      );
    }
    return amount;
  }

  /**
   * The same figure `referenceRate()` returns, read without the side effect.
   *
   * `RateService.quote('SELL')` sets `lastGood` — the baseline
   * `assertWithinBound` measures the next tick against, and the guard between
   * a bad feed and a customer trading at a nonsense price. A purchase is
   * entitled to move it. **Quoting is not**: it is browsing, it is not
   * money-gated, and it fires on every debounced keystroke in an amount
   * field. `catalogue.service.ts` draws exactly this line for the gift card
   * screen, and for the same reason.
   *
   * `indicative()` returns `inrString(mid)` and `quote('SELL')` returns
   * `referenceRate: inrString(mid)` — the identical value from the identical
   * source, with only the write omitted. So the design's requirement that a
   * quote and the purchase's tolerance check come from one source still
   * holds; what does not happen is a read ratcheting the baseline forward.
   */
  private async displayRate(): Promise<Decimal> {
    const rate = inr(await this.rates.indicative());
    if (!rate.gt(0)) {
      throw new ServiceUnavailableException(
        'Pricing is unavailable: the feed returned a non-positive rate.',
      );
    }
    return rate;
  }

  private async referenceRate(): Promise<Decimal> {
    const quote = await this.rates.quote('SELL');
    const rate = inr(quote.referenceRate);
    if (!rate.gt(0)) {
      throw new ServiceUnavailableException(
        'Pricing is unavailable: the feed returned a non-positive rate.',
      );
    }
    return rate;
  }

  /**
   * The rate ticks between the screen rendering and the tap, so an exact
   * match would bounce nearly every real recharge. Accepting any difference
   * would be the opposite failure — the customer debited more than the screen
   * promised. The band is symmetric: a figure that drifted *down* that far is
   * equally a screen they should see again.
   */
  private assertWithinTolerance(shown: string, computed: Decimal): void {
    let shownUsdt: Decimal;
    try {
      shownUsdt = usdt(shown);
    } catch {
      throw new BadRequestException(
        `"${shown}" is not a USDT amount. USDT carries at most 18 decimal places.`,
      );
    }
    const allowed = computed.times(DEFAULT_TOLERANCE_BPS).div(10_000);
    if (shownUsdt.minus(computed).abs().gt(allowed)) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code: 'PRICE_CHANGED',
        message: `The USDT price moved while you were looking at it: this recharge now costs ${usdtString(computed)} USDT, not ${usdtString(shownUsdt)}. Nothing has been charged.`,
        usdtAmount: usdtString(computed),
      });
    }
  }

  private async byKey(key: string): Promise<RechargeOrder | null> {
    const [row] = await this.db
      .select()
      .from(schema.rechargeOrder)
      .where(eq(schema.rechargeOrder.idempotency, key))
      .limit(1);
    return row ?? null;
  }

  /**
   * An `Idempotency-Key` is chosen by the client, so two customers can pick
   * the same one. Returning the first one's order to the second would hand
   * over somebody else's recharge history.
   */
  private assertOwned(row: RechargeOrder, userId: string): PublicRechargeOrder {
    if (row.userId !== userId) {
      throw new BadRequestException(
        'That Idempotency-Key has already been used for a different account.',
      );
    }
    return publicRechargeOrder(row);
  }
}

function quoteService(service: string | undefined): ServiceType {
  const kind = service?.trim().toUpperCase();
  if (
    kind === 'ELECTRICITY' ||
    kind === 'FASTAG' ||
    kind === 'POSTPAID' ||
    kind === 'DTH'
  ) {
    return kind;
  }
  return 'MOBILE';
}

class ReplayedJournal extends Error {}
