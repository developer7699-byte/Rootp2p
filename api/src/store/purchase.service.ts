import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { isUniqueViolation } from '../db/pg-errors';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import { AccountService, DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import type { PostingLine } from '../ledger/ledger.types';
import { Decimal, inr, inrString, usdt, usdtString } from '../money/money';
import { RateService } from '../rates/rate.service';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import { usdtForInr } from './catalogue.service';
import { NotificationService } from '../notifications/notification.service';
import { StorefrontService, type OptionForOrder } from './storefront.service';
import type { VaultClaimer } from './vault.port';

type Db = NodePgDatabase<typeof schema>;

export type GiftCardOrder = typeof schema.giftCardOrder.$inferSelect;

/**
 * The machine-readable body of the two `ConflictException`s `buy()` raises
 * when the price moved under the customer — alongside the existing
 * human-readable `message`, never in place of it. `priceInr` /
 * `usdtAmount` are whichever current figures the throw site already has in
 * hand, as the same server-computed strings the ledger would have used;
 * nothing here is read off a caught error.
 */
interface PriceChangedBody {
  statusCode: 409;
  error: 'Conflict';
  code: 'PRICE_CHANGED';
  message: string;
  priceInr?: string;
  usdtAmount?: string;
}

function priceChanged(
  message: string,
  figures: { priceInr?: string; usdtAmount?: string },
): ConflictException {
  const body: PriceChangedBody = {
    statusCode: 409,
    error: 'Conflict',
    code: 'PRICE_CHANGED',
    message,
    ...figures,
  };
  return new ConflictException(body);
}

/**
 * Raised inside the purchase transaction when the ledger reports the journal
 * for this key already existed. See the recovery in `buy` for why it is a
 * class rather than a `ConflictException`: the two cases it covers need
 * different answers, and only one of them is an error the customer sees.
 */
class JournalAlreadyPosted extends Error {}

/**
 * Everything on a gift card order that is safe to put in a response body.
 *
 * `providerCostInr` is the whole reason this projection exists: it is on the
 * row because the COMPLETED journal splits on it, and it must never reach a
 * browser. Listing the safe fields rather than deleting the unsafe one means
 * a column added later is excluded by default — the opposite default is how
 * cost figures escape.
 *
 * The sealed-secret columns are absent for the same reason, and because the
 * code has its own owner-only route (Task 10) rather than riding along on
 * every order read.
 */
export interface PublicGiftCardOrder {
  id: string;
  /** The short readable code every panel shows in place of `id`. */
  displayId: string;
  source: string;
  /** Null for an order the vault served — see `giftCardOrder.productId`. */
  productId: number | null;
  productName: string;
  /** Null for an order the vault served — see `giftCardOrder.packId`. */
  packId: number | null;
  packLabel: string;
  faceValueInr: string;
  priceInr: string;
  rateInr: string;
  usdtAmount: string;
  status: GiftCardOrder['status'];
  errorCode: string | null;
  /**
   * The player ID collected at purchase. **Not** a reliable sign that this
   * was a top-up — Rooter asks for one on `free-fire-diamonds`, which it
   * delivers as a Google Play redeem code. Read {@link hasCode} for that.
   */
  gamingUid: string | null;
  /**
   * How the provider says it delivered this order, verbatim: `VOUCHER`,
   * `DIRECT_TOPUP`, `DRY_RUN`, `UNKNOWN`, or null for an order that has not
   * settled or settled before the column existed.
   */
  deliveryType: string | null;
  /**
   * Whether a code was sealed on this order and can be revealed — the single
   * question every screen actually asks, answered once here so that no panel
   * re-derives it from the player ID and gets it wrong. A screen that offers
   * a reveal gates on this; one that says "check your game" gates on its
   * negation.
   */
  hasCode: boolean;
  /** Expiry date from the live sold vault/sourced card, or null when undated or provider-fulfilled. */
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export function publicGiftCardOrder(
  row: GiftCardOrder,
  expiresAt: Date | null = null,
): PublicGiftCardOrder {
  return {
    id: row.id,
    displayId: row.displayId,
    source: row.source,
    productId: row.productId,
    productName: row.productName,
    packId: row.packId,
    packLabel: row.packLabel,
    faceValueInr: row.faceValueInr,
    priceInr: row.priceInr,
    rateInr: row.rateInr,
    usdtAmount: row.usdtAmount,
    status: row.status,
    errorCode: row.errorCode,
    gamingUid: row.gamingUid,
    deliveryType: row.deliveryType,
    // Read off the sealed secret, never off `gamingUid` or the delivery type:
    // settlement seals exactly what the provider handed over, so this is the
    // only answer that cannot disagree with what the reveal route will do.
    hasCode: row.secretCiphertext !== null,
    expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface BuyGiftCardInput {
  userId: string;
  /**
   * `<brandSlug>:<faceValueInr>` — the one address every option has,
   * whether the vault serves it, the provider serves it, or both do
   * (decision rule 2 routes on brand plus face value, and a brand is 1:1
   * with a catalogue product in the registry). A provider pack id could
   * not address a denomination only our vault holds, which is why it is no
   * longer what a purchase names.
   */
  optionId: string;
  /** The rupee price the screen showed. Must match exactly. */
  shownPriceInr: string;
  /** The USDT figure the screen showed. May drift within the tolerance. */
  shownUsdt: string;
  /**
   * The player ID, for a game top-up — the account the provider credits.
   * Required for a `requiresUid` pack and refused for any other, both in
   * `buy` where the pack has been read.
   */
  gamingUid?: string;
  idempotencyKey: string;
  /**
   * Tier 3: the customer has seen `SOURCING_AVAILABLE` and said yes, go and
   * find one. Absent means they have not been asked yet, which is why the
   * offer is a refusal rather than an order — their money does not move
   * until they agree to the wait (round `giftcard-tier3-merchants-r1` Q5).
   */
  sourcing?: boolean;
  now?: number;
}

/**
 * Buying a gift card (docs/decisions/2026-12-05-phase-2-store-and-recharge.md).
 *
 * The customer's money moves here and nowhere else in the store. The shape
 * mirrors `WithdrawalService.request`, because the problem is the same one:
 * a single balanced journal, written in the same transaction as the row that
 * explains it, behind an idempotency key that a retry cannot spend twice.
 *
 * **Funds lock, they do not leave.** The purchase posts
 * `AVAILABLE → LOCKED` and stops. Nothing is paid to the provider and no
 * revenue is recognised until the provider has actually issued the card —
 * that split is Task 8's settlement journal. Recognising revenue at request
 * would book margin on cards that later fail, and refunding it would then be
 * a correction rather than the ordinary path it should be.
 */
@Injectable()
export class PurchaseService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly storefront: StorefrontService,
    private readonly vault: VaultClaimer,
    private readonly rates: RateService,
    private readonly capabilities: CapabilityService,
    private readonly posting: PostingService,
    private readonly accounts: AccountService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly settings: SettingsReader = fixedSettings(),
  ) {}

  async buy(input: BuyGiftCardInput): Promise<PublicGiftCardOrder> {
    const now = input.now ?? Date.now();
    const key = input.idempotencyKey?.trim() ?? '';
    if (!key) {
      throw new BadRequestException(
        'A gift card purchase needs an Idempotency-Key. Without one a retry is a second purchase.',
      );
    }

    // First, before any check that consumes or depends on something the
    // first attempt already spent. A retry arrives after the capability may
    // have been pulled, after the catalogue has moved on and after the rate
    // has ticked; refusing it for any of those would charge the customer and
    // then deny they had bought anything.
    const replay = await this.byKey(key);
    if (replay) return this.assertOwned(replay, input.userId);

    if (!(await this.capabilities.can(input.userId, 'GIFT_CARD'))) {
      throw new ForbiddenException(
        'This account does not currently hold the GIFT_CARD capability.',
      );
    }

    // Deliberately not served from the stale catalogue: the provider half
    // of an option is read live, because a cost served out of a 30-minute-old
    // cache could carry a figure the provider has since changed — and that
    // cost is what the settlement journal splits on. The vault half is read
    // live for a different reason: stock moves on every sale.
    const option = await this.storefront.packForOption(input.optionId, now);
    if (!option) {
      throw new ServiceUnavailableException(
        'That gift card cannot be bought right now. The store is temporarily unable to confirm its price.',
      );
    }
    // The three player-ID rules, all before the rate is read and before any
    // journal exists, so nothing is locked by a request that cannot settle.
    //
    // `browse()` hides top-ups while `giftcard.topupsEnabled` is 0, but an
    // option id is guessable, so a holder of the GIFT_CARD capability can
    // post one the screen never offered — which is why the gate is repeated
    // here rather than trusted from the catalogue.
    const gamingUid = input.gamingUid?.trim();
    if (option.requiresUid) {
      const topupsEnabled =
        (await this.settings.integer('giftcard.topupsEnabled')) > 0;
      if (!topupsEnabled) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          code: 'TOPUPS_DISABLED',
          message: `${option.productName} is a game top-up, and top-ups are not on sale right now. Nothing has been charged.`,
        });
      }
      if (!gamingUid) {
        // Named in the game's own words, because that is the field the
        // customer was asked for. A top-up submitted without one is refused
        // by the engine with a 422 after the money would already be locked.
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          code: 'UID_REQUIRED',
          message: `${option.productName} needs your ${option.uidLabel ?? 'player ID'}. Nothing has been charged.`,
        });
      }
    } else if (gamingUid) {
      // A voucher is delivered as a code, to nobody's account. Accepting an
      // ID here and dropping it would leave the customer believing a game
      // account was credited, so the mismatch is refused rather than ignored.
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code: 'UID_NOT_ACCEPTED',
        message: `${option.productName} is a gift card, not a game top-up, so it takes no player ID. Nothing has been charged.`,
      });
    }

    /**
     * Rule 13: a top-up can never come from the vault. The vault holds
     * strings, and a top-up is an action performed on a live game account —
     * so `requiresUid` routes straight past our own stock rather than being
     * refused by it later.
     */
    const mayClaim = !option.requiresUid && option.vaultBrandId !== null;
    const providerCanServe = Boolean(option.provider?.inStock);

    // `StorefrontService` has already applied `giftcard.markupBps` and the
    // rule 17 cap — the same call `browse()` made, so this figure is by
    // construction the one the screen rendered. Applying either a second
    // time here is exactly the listing/purchase disagreement that would
    // refuse every purchase.
    const priceInr = inr(option.priceInr);
    const shownPriceInr = this.parseInr(input.shownPriceInr, 'price');

    // Exact, with no tolerance at all. The rupee price moves only when the
    // provider's catalogue, our own stock or our markup moves, all of which
    // are events the customer must see a fresh screen for.
    if (!shownPriceInr.eq(priceInr)) {
      throw priceChanged(
        `The price changed while you were looking at it: this card is now ₹${inrString(priceInr)}, not ₹${inrString(shownPriceInr)}. Nothing has been charged.`,
        { priceInr: inrString(priceInr) },
      );
    }

    const rate = await this.referenceRate();
    const usdtAmount = this.usdtFor(priceInr, rate);
    await this.assertWithinTolerance(input.shownUsdt, usdtAmount, priceInr);

    /**
     * Tier 3's seam. Until 2026-12-15 this was simply
     * `409 ... is out of stock`, thrown before the price was even read.
     *
     * It is decided here, after the price and the rate, for one reason: the
     * offer the customer is shown carries real figures, and when they come
     * back with `sourcing: true` the price they agreed to has already been
     * echoed against the live one on this same path. An offer quoting a
     * price nobody checked is an offer that refuses itself a moment later.
     */
    const sourcing =
      !mayClaim && !providerCanServe
        ? await this.sourcingDecision(option, input.sourcing === true)
        : null;
    if (sourcing === 'REFUSE') {
      throw new ConflictException(
        `${option.productName} ${option.label} is out of stock.`,
      );
    }
    if (sourcing === 'OFFER') {
      throw await this.sourcingOffer(option, priceInr, usdtAmount);
    }

    const accountId = await this.accounts.ensureAccount(input.userId, 'USDT');

    let created: GiftCardOrder;
    let claimedExpiresAt: Date | null = null;
    try {
      created = await this.db.transaction(async (tx) => {
        /**
         * Decision rule 12: our own stock first, always.
         *
         * The claim runs inside this transaction and nowhere else, because
         * the row lock it takes is only as good as the transaction holding
         * it — a claim in a transaction of its own would release the card
         * the moment it returned, which is exactly the window two buyers
         * would race through. `claim` answers null both when we hold no
         * eligible card and when another buyer won the one we were going
         * for, and both mean the same thing here: try the provider.
         */
        const card = mayClaim
          ? await this.vault.claim(
              tx,
              option.vaultBrandId!,
              option.faceValueInr,
              now,
            )
          : null;

        // Tier 3 is only reached when the customer agreed to the wait and
        // neither source could serve them — decided above, before the
        // transaction opened.
        const toSource = sourcing === 'SOURCE';

        if (!card && !providerCanServe && !toSource) {
          // The vault had stock when it was read and lost the race while we
          // were deciding, and the provider cannot cover it. Thrown inside
          // the transaction so the rollback is what undoes it; nothing has
          // been written.
          throw new ConflictException(
            `${option.productName} ${option.label} is out of stock.`,
          );
        }

        /**
         * A vault sale settles in one journal and is finished.
         *
         * There is no `LOCKED` leg because there is nothing to wait for —
         * no provider has to accept anything — and no `EXTERNAL` leg
         * because our own stock owes nobody: that card was paid for outside
         * this platform, long before it sold (rule 18). The whole payment
         * is revenue, and the cost figure stays on the row as metadata that
         * reaches no read path.
         */
        const posted = await this.posting.postDebit(
          accountId,
          'AVAILABLE',
          usdtString(usdtAmount),
          {
            idempotencyKey: `giftcard:${key}`,
            // The memo is read by support and by the customer's activity
            // feed, so it names the card and never what it cost us.
            memo: `gift card ${option.productName} ${option.label}`,
            // A vault sale is finished and books revenue; a provider order
            // and a sourcing both lock and wait. The sourcing waits on a
            // person rather than an engine, which changes who settles it,
            // not what the money does meanwhile.
            lines: nonZero(
              card
                ? [
                    leg(accountId, 'AVAILABLE', 'DEBIT', usdtAmount),
                    platformLeg('REVENUE', 'CREDIT', usdtAmount),
                  ]
                : [
                    leg(accountId, 'AVAILABLE', 'DEBIT', usdtAmount),
                    leg(accountId, 'LOCKED', 'CREDIT', usdtAmount),
                  ],
            ),
          },
          tx,
        );

        // The debit must be *this* transaction's work. `replayed` means a
        // journal under this key was already committed by someone else, so
        // inserting an order here would attach it to a debit this attempt
        // did not make — an order with no money behind it. The race below
        // is the only way to reach this today; asserting it makes the
        // orphan impossible rather than incidentally impossible.
        if (posted.replayed) throw new JournalAlreadyPosted(key);

        const [row] = await tx
          .insert(schema.giftCardOrder)
          .values({
            userId: input.userId,
            accountId,
            source: card ? 'VAULT' : toSource ? 'MERCHANT' : 'PROVIDER',
            // Both stay the provider's where the brand has one, and null
            // for a brand only we carry — `giftCardOrder` made both
            // nullable for exactly this case.
            productId: option.provider?.productId ?? null,
            productName: option.productName,
            productKeyword:
              card || toSource ? option.brandSlug : option.provider!.keyword,
            packId: option.provider?.packId ?? null,
            packLabel: option.label,
            gamingUid: gamingUid ?? null,
            faceValueInr: inrString(inr(option.faceValueInr)),
            priceInr: inrString(priceInr),
            // What the card cost us: our own purchase price for a vault
            // card, the provider's for a provider card. Never a read path.
            // Nothing has been bought yet on a sourcing, so there is no
            // cost to record. What the desk is paid is decided when one
            // accepts, and lives on the sourcing row.
            providerCostInr: inrString(
              inr(
                card
                  ? card.costInr
                  : toSource
                    ? '0.00'
                    : option.provider!.costInr,
              ),
            ),
            rateInr: inrString(rate),
            usdtAmount: usdtString(usdtAmount),
            // A vault sale is already delivered. Nothing polls it, nothing
            // settles it later, and no second journal is owed.
            status: card ? 'COMPLETED' : toSource ? 'SOURCING' : 'PENDING',
            secretCiphertext: card ? card.secret.ciphertext : null,
            secretNonce: card ? card.secret.nonce : null,
            secretTag: card ? card.secret.tag : null,
            secretKeyId: card ? card.secret.keyId : null,
            idempotency: key,
            createdAt: new Date(now),
            updatedAt: new Date(now),
          })
          .returning();

        if (toSource) {
          // Written here, with the journal that locked the money it is
          // about. A broadcast with no lock behind it would be an order
          // desks could accept against nothing.
          await tx.insert(schema.giftCardSourcing).values({
            orderId: row.id,
            acceptDeadlineAt: new Date(
              now + (await this.acceptWindowSec()) * 1000,
            ),
            createdAt: new Date(now),
            updatedAt: new Date(now),
          });
        }

        if (card) {
          claimedExpiresAt = card.expiresAt ?? null;
          // The card is marked sold here, by the only code in a position to
          // do it atomically with the journal and the order it is settling.
          // `claim` deliberately does not, because it does not yet know the
          // order id.
          await tx
            .update(schema.vaultCard)
            .set({
              status: 'SOLD',
              soldOrderId: row.id,
              updatedAt: new Date(now),
            })
            .where(eq(schema.vaultCard.id, card.id));

          // The code never rides along — it has its own owner-only route.
          // Posted inside this transaction, as NotificationService requires.
          await this.notifications.post(
            {
              userId: input.userId,
              type: 'GIFT_CARD',
              title: 'Your gift card is ready',
              body: `Your ${option.productName} ${option.label} gift card is ready. Open My Vouchers to reveal your code securely.`,
              email: true,
            },
            tx,
          );
        }

        return row;
      });
    } catch (err) {
      // Two submissions of one key that both got past the replay read above
      // — neither had committed when the other looked. Whichever one loses
      // sees it here: either its journal insert found the key already taken
      // (`JournalAlreadyPosted`) or, if it somehow got past that, the unique
      // index on `gift_card_order.idempotency` arbitrated. Either way the
      // loser's whole transaction, journal included, has rolled back.
      //
      // The recovery read depends on READ COMMITTED, which is PostgreSQL's
      // default and what this connection runs at: this is a new statement on
      // a new transaction, so it takes a fresh snapshot and sees the winner's
      // committed row. Raise the isolation level and `resolveReplay` inside
      // `postDebit` would also change shape — it would raise a
      // ConflictException that `isUniqueViolation` does not match — and this
      // recovery would stop working. Do not change the isolation level
      // without revisiting both.
      if (err instanceof JournalAlreadyPosted || isUniqueViolation(err)) {
        const winner = await this.byKey(key);
        if (winner) return this.assertOwned(winner, input.userId);
      }
      if (err instanceof JournalAlreadyPosted) {
        // A journal under this key exists and no order does. Refusing is the
        // only safe answer: writing the order now would claim a debit this
        // attempt never made, and retrying would post a second one.
        throw new ConflictException(
          `A ledger journal already exists for Idempotency-Key "${key}" with no order behind it. The purchase has been refused rather than written against a debit it did not make.`,
        );
      }
      throw err;
    }

    await this.audit.record({
      actorId: input.userId,
      action: 'GIFT_CARD_PURCHASE',
      entity: 'gift_card_order',
      entityId: created.id,
      reason: 'customer bought a gift card',
      // No cost figure. The audit trail is read by support screens, and a
      // margin that leaks through an audit row has leaked just the same.
      newValue: {
        productName: created.productName,
        packLabel: created.packLabel,
        priceInr: created.priceInr,
        rateInr: created.rateInr,
        usdtAmount: created.usdtAmount,
        status: created.status,
      },
    });

    return publicGiftCardOrder(created, claimedExpiresAt);
  }

  /**
   * What to do when neither our vault nor the provider can serve an option.
   *
   * `REFUSE` is the original wall and is still the answer whenever tier 3 is
   * off, nobody is eligible to source, or the option is a game top-up (rule
   * 13 — a top-up is an action on a live account, not a string a desk can go
   * and buy). `OFFER` tells the customer we can go and find one and asks
   * them first. `SOURCE` is them having said yes.
   */
  private async sourcingDecision(
    option: OptionForOrder,
    agreed: boolean,
  ): Promise<'REFUSE' | 'OFFER' | 'SOURCE'> {
    if (option.requiresUid) return 'REFUSE';
    if ((await this.settings.integer('giftcard.tier3Enabled')) < 1) {
      return 'REFUSE';
    }
    // Asked before promising. Locking a customer's money for a card no desk
    // is even allowed to source is worse than refusing the sale outright.
    if (!(await this.capabilities.anyoneHolds('GIFT_CARD_SOURCE'))) {
      return 'REFUSE';
    }
    return agreed ? 'SOURCE' : 'OFFER';
  }

  /**
   * The offer: a refusal that carries everything the screen needs to ask
   * "shall we go and get it?" — and charges nothing.
   *
   * `etaSeconds` is both clocks added together, deliberately: it is the
   * worst case, and it is the number the customer is actually agreeing to
   * wait. Quoting only the accept window would understate it by the whole
   * time the desk spends buying the card.
   */
  private async sourcingOffer(
    option: OptionForOrder,
    priceInr: Decimal,
    usdtAmount: Decimal,
  ): Promise<ConflictException> {
    const etaSeconds =
      (await this.acceptWindowSec()) +
      (await this.settings.integer('giftcard.tier3DeliverWindowSec'));

    return new ConflictException({
      statusCode: 409,
      error: 'Conflict',
      code: 'SOURCING_AVAILABLE',
      message:
        `${option.productName} ${option.label} is out of stock, but we can try to source it for you ` +
        `in about ${Math.ceil(etaSeconds / 60)} minutes. Nothing has been charged. ` +
        `If nobody can supply it in time the order is cancelled and you are refunded in full.`,
      optionId: option.optionId,
      priceInr: inrString(priceInr),
      usdtAmount: usdtString(usdtAmount),
      etaSeconds,
    });
  }

  private acceptWindowSec(): Promise<number> {
    return this.settings.integer('giftcard.tier3AcceptWindowSec');
  }

  /**
   * The mid rate, not the customer rate — for the same reason the markup is
   * separate. `quote` is used rather than `indicative` because this is a
   * real money operation: it must fail closed on a feed that has moved too
   * far, exactly as a P2P quote does.
   */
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
   * `payoutDown(priceInr / rate, 18)`, and the rounding direction is load
   * bearing well beyond this line. At settlement the provider's share is
   * `payoutDown(providerCostInr / rate, 18)` and revenue is this figure
   * *minus* that one. Computing revenue by a second division instead would
   * leave a sub-unit residue between the three legs and the COMPLETED
   * journal would stop summing to zero.
   *
   * Delegates to `usdtForInr` in `catalogue.service.ts` — the same function
   * `browse()` uses for the indicative figure a shopper sees before the tap,
   * so the two agree to the digit whenever the rate hasn't moved between.
   */
  private usdtFor(priceInr: Decimal, rate: Decimal): Decimal {
    return usdtForInr(priceInr, rate);
  }

  /**
   * The USDT figure cannot be required to match exactly: the rate ticks
   * between the screen rendering and the tap, so an exact comparison would
   * bounce nearly every real purchase. Accepting any difference would be the
   * opposite failure — the customer debited more than the screen promised.
   * The band is symmetric, because a figure that drifted *down* that far is
   * equally a screen the customer should be shown again.
   */
  private async assertWithinTolerance(
    shown: string,
    computed: Decimal,
    priceInr: Decimal,
  ): Promise<void> {
    const toleranceBps = await this.settings.integer(
      'giftcard.priceToleranceBps',
    );
    const shownUsdt = this.parseUsdt(shown);
    const allowed = computed.times(toleranceBps).div(10_000);

    if (shownUsdt.minus(computed).abs().gt(allowed)) {
      throw priceChanged(
        `The USDT price moved while you were looking at it: this card now costs ${usdtString(computed)} USDT, not ${usdtString(shownUsdt)}. Nothing has been charged.`,
        { priceInr: inrString(priceInr), usdtAmount: usdtString(computed) },
      );
    }
  }

  /**
   * Client money arrives as a string and may be anything at all. `inr()` and
   * `usdt()` raise a bare `RangeError` on bad precision and `Decimal` a
   * plain `Error` on gibberish; neither is an `HttpException`, so Nest would
   * answer 500 and report a typo as a platform fault. `858.061` is enough to
   * do it. Mirrors `WithdrawalService.parse`.
   */
  private parseInr(value: string, label: string): Decimal {
    try {
      return inr(value);
    } catch {
      throw new BadRequestException(
        `"${value}" is not a rupee ${label}. Rupees carry at most 2 decimal places.`,
      );
    }
  }

  private parseUsdt(value: string): Decimal {
    try {
      return usdt(value);
    } catch {
      throw new BadRequestException(
        `"${value}" is not a USDT amount. USDT carries at most 18 decimal places.`,
      );
    }
  }

  private async byKey(key: string): Promise<GiftCardOrder | null> {
    const [row] = await this.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.idempotency, key))
      .limit(1);
    return row ?? null;
  }

  /**
   * A key is not a capability. Handing someone else's order back because
   * they guessed the key would be an IDOR with the purchase attached.
   */
  private assertOwned(row: GiftCardOrder, userId: string): PublicGiftCardOrder {
    if (row.userId !== userId) {
      throw new ForbiddenException('That order is not yours.');
    }
    return publicGiftCardOrder(row);
  }
}

/** The ledger refuses a zero leg, and rightly: a movement that did not happen. */
function nonZero(lines: PostingLine[]): PostingLine[] {
  return lines.filter((line) => usdt(line.amount).gt(0));
}

/** EXTERNAL and REVENUE belong to no user wallet, so they carry no accountId. */
function platformLeg(
  accountType: PostingLine['accountType'],
  direction: PostingLine['direction'],
  amount: Decimal,
): PostingLine {
  return {
    accountType,
    direction,
    amount: usdtString(usdt(amount.toFixed())),
    assetSymbol: 'USDT',
  };
}

function leg(
  accountId: string,
  accountType: PostingLine['accountType'],
  direction: PostingLine['direction'],
  amount: Decimal,
): PostingLine {
  return {
    accountId,
    accountType,
    direction,
    amount: usdtString(usdt(amount.toFixed())),
    assetSymbol: 'USDT',
  };
}
