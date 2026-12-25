import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { CapabilityService } from '../capability/capability.service';
import { AccountService, DRIZZLE } from '../ledger/account.service';
import { BalanceService } from '../ledger/balance.service';
import { Decimal, payableUp, usdt, usdtString } from '../money/money';
import type { Order } from './order.service';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import { QuoteService, type QuoteSnapshot } from './quote.service';

type Db = NodePgDatabase<typeof schema>;

export interface Obligation {
  /** Exactly what is bonded or locked at accept. The buffer is not reserved. */
  amountUsdt: string;
  /** amountUsdt × (1 + B) — what the merchant must hold to be eligible. */
  requiredUsdt: string;
  bucket: 'BONDED' | 'LOCKED';
  merchantId: string;
  accountId: string;
}

const USDT_SCALE = 18;

@Injectable()
export class EligibilityService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly quotes: QuoteService,
    private readonly balances: BalanceService,
    private readonly capabilities: CapabilityService,
    private readonly accounts: AccountService,
    private readonly settings: SettingsReader = fixedSettings(),
  ) {}

  /**
   * What the merchant owes, in the asset the platform custodies (PRD §6.5).
   *
   * The SOW gated this on a merchant's rupee balance. That figure is
   * self-declared and unenforceable, because the platform never holds rupees —
   * so the USDT bond *is* the guarantee behind the rupee promise.
   */
  async obligation(
    quote: QuoteSnapshot,
  ): Promise<Pick<Obligation, 'amountUsdt' | 'requiredUsdt' | 'bucket'>> {
    const bufferBps = await this.settings.integer('eligibility.bufferBps');
    const amount =
      quote.side === 'SELL'
        ? // The merchant owes INR; the bond is what those rupees are worth.
          payableUp(
            usdt(quote.inrAmount).div(usdt(quote.customerRate)),
            USDT_SCALE,
          ).value
        : usdt(quote.usdtAmount).plus(usdt(quote.platformFeeUsdt));

    const buffered = amount.times(
      new Decimal(1).plus(new Decimal(bufferBps).div(10_000)),
    );

    return {
      amountUsdt: usdtString(amount),
      requiredUsdt: usdtString(payableUp(buffered, USDT_SCALE).value),
      bucket: quote.side === 'SELL' ? 'BONDED' : 'LOCKED',
    };
  }

  /**
   * Whether this merchant may take this order, and for how much. Throws rather
   * than returning false: every refusal has a different reason, and a merchant
   * who cannot see which one is left guessing why their desk is idle.
   */
  async check(
    merchantUserId: string,
    order: Order,
    tx?: Db,
  ): Promise<Obligation> {
    const db = tx ?? this.db;

    const [profile] = await db
      .select()
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.userId, merchantUserId))
      .limit(1);

    if (!profile) {
      throw new ForbiddenException('That account is not a merchant.');
    }
    if (profile.status !== 'ACTIVE') {
      throw new ForbiddenException('That merchant desk is not active.');
    }

    const quote = await this.quotes.get(order.quoteId, tx);

    // The merchant's own switch, as distinct from `status`, which is the
    // platform's. A desk pauses itself here; the platform pauses it there,
    // and a merchant cannot resume a desk the platform stopped.
    //
    // Enforced in this method on purpose: `OrderFeedService` treats a throw
    // from here as "do not offer it", so one check covers both the feed and
    // the accept. Until it existed these two columns were written at desk
    // open, read back for display, and honoured nowhere — a desk flagged
    // closed was still offered orders and could still win them.
    const sideEnabled =
      quote.side === 'SELL' ? profile.sellEnabled : profile.buyEnabled;
    if (!sideEnabled) {
      throw new ForbiddenException(
        `This desk is not accepting ${quote.side === 'SELL' ? 'sell' : 'buy'} orders right now.`,
      );
    }

    // The desk's own size appetite, where it has set one. Null means no
    // opinion and the platform's limits are the only bounds. Checked here
    // with the pause flags for the same reason: `OrderFeedService` treats a
    // throw from this method as "do not offer it", so one check keeps the
    // feed and the accept from disagreeing about what this desk will take.
    const size = usdt(quote.usdtAmount);
    if (profile.minOrderUsdt && size.lt(usdt(profile.minOrderUsdt))) {
      throw new ForbiddenException(
        `This desk does not take orders below ${usdt(profile.minOrderUsdt).toFixed()} USDT.`,
      );
    }
    if (profile.maxOrderUsdt && size.gt(usdt(profile.maxOrderUsdt))) {
      throw new ForbiddenException(
        `This desk does not take orders above ${usdt(profile.maxOrderUsdt).toFixed()} USDT.`,
      );
    }

    const capability = quote.side === 'SELL' ? 'P2P_SELL' : 'P2P_BUY';
    if (!(await this.capabilities.can(merchantUserId, capability, tx))) {
      throw new ForbiddenException(
        `That merchant does not hold the ${capability} capability.`,
      );
    }

    const accountId = await this.accounts.ensureAccount(
      merchantUserId,
      'USDT',
      tx,
    );
    const owed = await this.obligation(quote);
    const available = new Decimal(
      await this.balances.balance(accountId, 'AVAILABLE', db),
    );

    if (available.lt(usdt(owed.requiredUsdt))) {
      throw new ForbiddenException(
        `Not eligible: this order needs ${owed.requiredUsdt} USDT available including the buffer, and ${available.toFixed()} is held.`,
      );
    }

    return { ...owed, merchantId: profile.id, accountId };
  }
}
