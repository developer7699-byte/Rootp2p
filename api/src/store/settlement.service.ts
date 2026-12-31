import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import type { PostingLine } from '../ledger/ledger.types';
import { Decimal, inr, payoutDown, usdt, usdtString } from '../money/money';
import { NotificationService } from '../notifications/notification.service';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import { owesCode } from './fulfilment.port';
import type { FulfilmentProvider, ProviderOrder } from './fulfilment.port';
import type { GiftCardOrder } from './purchase.service';
import { ProviderRejection } from './rooter.adapter';
import { SecretBox } from './secret-box';

type Db = NodePgDatabase<typeof schema>;

/**
 * `COMPLETED` and `FAILED` are where the money stops moving. `MANUAL_REVIEW`
 * is deliberately absent from this list — the provider may still resolve a
 * held order into either terminal state, so it must stay reachable by the
 * next poll.
 */
const TERMINAL: ReadonlyArray<GiftCardOrder['status']> = [
  'COMPLETED',
  'FAILED',
];

/** Every status the poller must keep visiting. The mirror image of `TERMINAL`. */
const NOT_TERMINAL: ReadonlyArray<GiftCardOrder['status']> = [
  'PENDING',
  'PROCESSING',
  'MANUAL_REVIEW',
];

/**
 * The audit action for a router report that arrived after the merchant stage
 * had already cancelled and refunded the order. Named once because it is
 * both written and read back — it is this path's own idempotency key. See
 * {@link StoreSettlementService.noteLateReport}.
 */
const LATE_REPORT_ACTION = 'GIFT_CARD_LATE_PROVIDER_REPORT';

/**
 * Settling a gift card order against whatever the provider now says (Task 8,
 * docs/decisions/2026-12-05-phase-2-store-and-recharge.md).
 *
 * The purchase (`PurchaseService.buy`) already moved the customer's money:
 * `AVAILABLE → LOCKED`, frozen at a rate and a cost nobody re-reads. This
 * service is the other half — it never re-quotes anything, it only asks the
 * provider what happened and applies exactly one of four outcomes.
 *
 * The one of those four that is not purely about this provider is the
 * failure. A card the router cannot issue may still be obtainable from a
 * merchant desk, so `fail` hands the order to tier 3 rather than refunding
 * it whenever every guard that makes a broadcast safe holds — see `fail`
 * and {@link maySource}. That path posts no journal at all: the money
 * simply stays where the purchase locked it.
 *
 * That hand-off has a second half, and it is a rule rather than an outcome:
 * once the desks hold an order, nothing the provider says afterwards may
 * complete it or place it again. A terminal report on one goes to a human
 * instead — see {@link sourcingExists}, the guard at the top of `apply`, and
 * the one in `advance` that skips the submission.
 *
 * **Idempotent per order, by two independent mechanisms.** The row is read
 * `FOR UPDATE` and a `COMPLETED`/`FAILED` row returns immediately, before the
 * provider is even called — that is what makes an ordinary repeated poll
 * free. The journal idempotency keys (`giftcard-complete:<id>`,
 * `giftcard-failed:<id>`) are the backstop: even if two advances for the
 * same order both pass that check before either commits, only one of them
 * can post the journal.
 *
 * **This is also where the order reaches the provider in the first place.**
 * `PurchaseService.buy` only ever posts the ledger journal and writes the
 * row — nothing calls `createOrder`. The clock is the one thing that drives
 * an order forward: a `PENDING` order with no `providerOrderId` is submitted
 * here, keyed by its own `idempotency` column, before `advance` does
 * anything else. A crash between the purchase committing and the submission
 * landing is therefore always recoverable — the next sweep just finds the
 * row still unsubmitted and tries again.
 *
 * **What this transaction actually holds while the provider call is in
 * flight** is the `gift_card_order` row (`FOR UPDATE`) and a pooled database
 * connection — not the customer's wallet balance. `postDebit`'s row lock on
 * `wallet_account` is taken inside its own nested savepoint, which only runs
 * afterwards, once the provider's response is already known, on the
 * `COMPLETED`/`FAILED` paths. A hung provider call still pins that order row
 * and a connection for as long as the call takes — which is why
 * `RooterAdapter`'s fetch calls carry a bounded timeout — but it does not
 * freeze the wallet itself.
 */
@Injectable()
export class StoreSettlementService {
  private readonly log = new Logger(StoreSettlementService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly provider: FulfilmentProvider,
    private readonly secretBox: SecretBox,
    private readonly posting: PostingService,
    private readonly notifications: NotificationService,
    /**
     * Where the engine posts its signed terminal callback, from
     * `STORE_CALLBACK_URL`. `null` means it posts nowhere and the sweep is
     * the only path an order settles by — a slower store, never a broken one.
     * Required rather than defaulted, for the reason `store.module.ts`'s doc
     * gives: a defaulted wiring compiles and silently ships the wrong one.
     */
    private readonly callbackUrl: string | null,
    /**
     * Read for one question only: is *anybody* approved to source gift
     * cards? A fallback that broadcasts to an empty room would lock a
     * customer's money against a promise nobody can keep.
     */
    private readonly capabilities: CapabilityService,
    /**
     * Two moments on the tier 3 path are decisions rather than observations,
     * and both are taken with nobody watching: handing a customer's locked
     * funds to the desks, and filing a router report on an order whose money
     * question is already closed. Neither has an actor, which is exactly why
     * each needs a row saying what the clock decided and when.
     *
     * Written inside the caller's transaction — see `AuditService.record` —
     * because both are reached from deep inside `advance`'s one transaction
     * and an audit row that outlived its rollback would describe an order
     * that was never touched.
     */
    private readonly audit: AuditService,
    /**
     * `giftcard.tier3Enabled` and `giftcard.tier3AcceptWindowSec`. Defaulted,
     * unlike `callbackUrl`, because the registry's own defaults are the
     * correct wiring — tier 3 ships off — so a missed injection fails closed
     * into today's refund rather than into a silently wrong broadcast.
     */
    private readonly settings: SettingsReader = fixedSettings(),
  ) {}

  async advance(orderId: string): Promise<GiftCardOrder> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.giftCardOrder)
        .where(eq(schema.giftCardOrder.id, orderId))
        .limit(1)
        .for('update');

      if (!row) {
        throw new NotFoundException('That gift card order does not exist.');
      }

      // Terminal is terminal. A provider that later contradicts itself — a
      // delayed FAILED behind an already-applied COMPLETED, say — must not
      // re-settle an order whose money has already found its final home.
      if (TERMINAL.includes(row.status)) {
        return row;
      }

      // This order is tier 3's, so it is not ours to place with the router.
      // An unsubmitted order carrying a sourcing row is one `fail` broadcast
      // *because* the submission was refused, or one `PurchaseService`
      // broadcast because nothing could serve it at all — either way,
      // creating a provider order now would buy a second card for a customer
      // who is about to be handed the first, and the engine would then report
      // a COMPLETED we could do nothing useful with.
      //
      // Only the submission is skipped. An order the engine *did* accept
      // still gets read back below, because what it says is information a
      // human needs; `apply` decides what that report is allowed to do.
      //
      // `store.controller.ts:316` guards its own advance on `status !==
      // 'PENDING'`, but `recharge-callback.controller.ts:80` does not, so
      // this is the only place the rule holds for every caller.
      if (!row.providerOrderId && (await this.sourcingExists(tx, row.id))) {
        return row;
      }

      let current = row;
      let observed: ProviderOrder | null = null;

      // Not submitted yet: this is the first thing every order's first
      // `advance` does. `submit` answers `observed` directly from the
      // provider's create response when it succeeds, so this pass can
      // settle immediately rather than waiting for a second sweep to read
      // back what was just created.
      if (!current.providerOrderId) {
        const result = await this.submit(tx, current);
        current = result.row;
        observed = result.observed;
      }

      // Submission did not land this time (network blip, provider down).
      // Left exactly as it is, still PENDING, for the next sweep to retry —
      // never marked FAILED on what might be a transient fault.
      if (!current.providerOrderId) {
        return current;
      }

      // A create reply that already says COMPLETED is not usable as the
      // settling observation: the engine serialises every create response
      // with `include_secrets=False`, the idempotency replay included
      // (`order_engine.py:229`), and only adds `code`/`pin` for a COMPLETED
      // order when secrets were asked for. So the one state that needs the
      // card is the one state whose create reply never carries it.
      //
      // This is reachable: a lost create response leaves our row with no
      // `provider_order_id` while the engine holds the order, and the retried
      // create is then a replay of a finished order. Dropped here so the read
      // below fetches it properly — `GET /orders/{id}` passes
      // `include_secrets=True` (`api_server.py:193`). `complete()` would
      // refuse the codeless version anyway; this settles it on this pass
      // instead of parking it for the next sweep.
      // A top-up is exempt: its create reply never carries a code *because
      // there is none to carry*, so re-reading would learn nothing and cost a
      // round trip. `complete()` accepts it as it stands.
      //
      // Asked of the delivery the provider reported, not of the player ID: a
      // UID-bearing voucher (Rooter's `free-fire-diamonds`, sold as a Google
      // Play code) does owe a code, and skipping the re-read for it was how
      // the create path could settle one with nothing to hand over.
      if (
        observed?.state === 'COMPLETED' &&
        owesCode(observed.deliveryType, current.gamingUid)
      ) {
        observed = null;
      }

      // A provider that denies an order it previously acknowledged has refused
      // us, not faulted: a read of a `providerOrderId` *it issued* does not
      // start succeeding later. Refunded on the same path and for the same
      // reason `submit` refunds a refusal — retrying every sweep would hold the
      // customer's money forever against an order that can never settle.
      //
      // This is reachable without the provider being at fault at all: an engine
      // restarted onto a database that has never seen our orders answers 404
      // for every one of them. Two orders sat `PENDING` for a day that way, the
      // read throwing out of this transaction on every sweep and leaving the
      // row untouched, because the throw was never caught here.
      //
      // The cost of being wrong is asymmetric and deliberate: if the provider
      // really did buy the voucher, we have refunded a customer for something
      // we paid for. That is a loss of one order. Holding live funds against an
      // order no provider admits to is a loss of the customer.
      if (observed === null) {
        try {
          observed = await this.provider.readOrder(current.providerOrderId);
        } catch (err) {
          if (err instanceof ProviderRejection) {
            this.log.error(
              `Gift card order ${current.id} was refused by the provider when read back ` +
                `with status ${err.status}; it has been taken off the provider — refunded, ` +
                `or broadcast to the merchant desks where tier 3 can source it.`,
            );
            return this.fail(tx, current, err.errorCode);
          }
          throw err;
        }
      }

      return this.apply(tx, current, observed);
    });
  }

  /**
   * Settles an order from a view of it the engine **handed us** — its signed
   * terminal callback — instead of one we went and asked for.
   *
   * Same transaction shape as `advance`: the row read `FOR UPDATE`, the same
   * `TERMINAL` short-circuit, the same `apply`. That sameness is the whole
   * design. Two entry points that each decided for themselves what a
   * COMPLETED body means would be two chances to get the ledger wrong, and
   * only one of them would be under test on any given day.
   *
   * Two things it deliberately does not do:
   *
   * - **It never calls the provider.** The body is the provider's answer.
   *   Going back to read it would reintroduce the fifteen-second wait this
   *   path exists to remove, and would make a settlement depend on the engine
   *   still being reachable at the moment it told us it was finished.
   * - **It never submits.** An order with no `providerOrderId` cannot be the
   *   subject of a callback — the engine only knows about orders it accepted.
   *
   * Answers `null`, and writes nothing, for an order id we hold no row for.
   * That is not an error: the engine treats any non-2xx as a reason to retry
   * four times and then raise an alert, so throwing here would turn a stale
   * re-fire — or another environment's order id — into an incident of ours.
   */
  async settleFrom(
    orderId: string,
    observed: ProviderOrder,
  ): Promise<GiftCardOrder | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.giftCardOrder)
        .where(eq(schema.giftCardOrder.id, orderId))
        .limit(1)
        .for('update');

      if (!row) return null;

      // Terminal is terminal, for the same reason as in `advance`: a delayed
      // FAILED behind an applied COMPLETED must not re-settle an order whose
      // money has already found its final home. With a webhook this is not a
      // theoretical ordering — the engine retries, and an admin can re-fire.
      if (TERMINAL.includes(row.status)) return row;

      return this.apply(tx, row, observed);
    });
  }

  /**
   * What an observed provider state does to an order's money. The one place
   * that decision is made, reached identically by the poll and by the
   * callback.
   */
  private async apply(
    tx: Db,
    row: GiftCardOrder,
    observed: ProviderOrder,
  ): Promise<GiftCardOrder> {
    // A terminal report about an order that went to the desks. The router
    // still had this order when `fail` broadcast it — that is what a
    // read-back refusal means — so it may genuinely finish one later and say
    // so, through its signed callback or an operator's advance.
    //
    // Neither ending can be applied here. Completing would spend the very
    // `LOCKED` a desk is bonded against: either the desk delivers a card
    // whose money is already gone, or the sourcing sweep's expiry refund
    // finds nothing to return to the customer, which is PRD §6.9 broken.
    // Failing again would be a second broadcast of an order already
    // broadcast. And dropping the report silently would lose a card we paid
    // for.
    //
    // So it goes to a human, on the held-orders queue, which is the honest
    // description of the situation: we may now hold two cards, and only a
    // person can decide which one the customer gets and what becomes of the
    // other.
    //
    // With one exception, and `hold` owns it rather than this guard: an
    // order the merchant stage already cancelled and refunded stays
    // `CANCELLED` and is merely recorded. A human is still told, because a
    // card we paid for may need recovering — but the customer's money
    // question is closed, and reopening a refunded order into a review state
    // nothing can close is not protection. See {@link noteLateReport}.
    //
    // Keyed on the sourcing row rather than on `row.status`, and that is
    // load-bearing twice over. `hold` writes `MANUAL_REVIEW`, which is in
    // `NOT_TERMINAL`, so the poller re-claims the order on its next pass and
    // comes back here with the same COMPLETED — a guard reading
    // `status === 'SOURCING'` would not survive its own first hold. And a
    // sourcing that has already *ended* leaves the order `CANCELLED`, a
    // status in neither list, where completing would spend a different
    // order's lock entirely; see {@link sourcingExists}.
    //
    // PENDING and PROCESSING fall through untouched: they move no money, and
    // a status the engine is still working through says nothing a desk needs
    // protecting from.
    if (
      (observed.state === 'COMPLETED' || observed.state === 'FAILED') &&
      (await this.sourcingExists(tx, row.id))
    ) {
      return this.hold(tx, row, observed.deliveryType);
    }

    switch (observed.state) {
      case 'COMPLETED':
        return this.complete(tx, row, observed);
      case 'FAILED':
        return this.fail(tx, row, observed.errorCode);
      case 'MANUAL_REVIEW':
        return this.hold(tx, row, observed.deliveryType);
      default:
        // PENDING and PROCESSING: still in flight. Status only, no money,
        // no notification.
        return this.statusOnly(tx, row, observed.state);
    }
  }

  /**
   * Places the order with the provider, keyed by the order's own
   * `idempotency` column — the same key the customer's purchase request
   * carried — so a retry of this exact submission (another poll finding the
   * same still-unsubmitted row) cannot create a second provider order; the
   * adapter honours `Idempotency-Key` and replays by it.
   *
   * A failure here is not propagated: the row is handed back unchanged,
   * still `PENDING` with no `providerOrderId`, for the next sweep to retry.
   * Marking the order `FAILED` on a submission fault would refund a
   * customer whose order the provider may simply not have seen yet. The
   * error is still logged, though — an order that can *never* submit (a bad
   * `packId`, a provider-side rejection, a config error) would otherwise
   * retry forever with no trace anywhere except reading `pending()` rows by
   * hand, and that is exactly the failure a human most needs to see.
   */
  private async submit(
    tx: Db,
    row: GiftCardOrder,
  ): Promise<{ row: GiftCardOrder; observed: ProviderOrder | null }> {
    let created: ProviderOrder;
    try {
      // `packId` is nullable on the row for a vault-served order (store
      // slice 3), but nothing routes one here yet — that split belongs to
      // the router task this slice still owes. Every row `submit` sees
      // today is PROVIDER-sourced and always carries a packId.
      const isCustom = row.packId === null;
      created = await this.provider.createOrder({
        packId: row.packId,
        isCustom,
        productKeyword: row.productKeyword,
        // The cost frozen at purchase, never a figure re-read from the
        // catalogue: the engine checks it against its own current price and
        // refuses a drifted order, which is the check working as intended.
        amountInr: isCustom
          ? inr(row.faceValueInr).toFixed(0)
          : row.providerCostInr,
        externalOrderId: row.id,
        idempotencyKey: row.idempotency,
        // The player ID the customer confirmed, frozen at purchase. The
        // engine answers 422 without one for a `requires_uid` product
        // (`order_engine.py:245`), and this is the only string that decides
        // whose game account is credited.
        gamingUid: row.gamingUid ?? undefined,
        // Omitted, never sent empty — see `CreateOrderRequest.callbackUrl`.
        callbackUrl: this.callbackUrl ?? undefined,
      });
    } catch (err) {
      // A refusal is not a fault. The provider has told us this exact request
      // will never succeed — a drifted price, an unknown keyword, a product
      // it no longer sells — so retrying it every fifteen seconds would hold
      // the customer's money forever against an order that cannot settle.
      // Settled here on the same path a FAILED poll takes, which is also how
      // a refusal reaches the merchant desks when tier 3 can source it.
      if (err instanceof ProviderRejection) {
        this.log.error(
          `Gift card order ${row.id} was refused by the provider with status ` +
            `${err.status}; it has been taken off the provider — refunded, or ` +
            `broadcast to the merchant desks where tier 3 can source it.`,
        );
        return { row: await this.fail(tx, row, err.errorCode), observed: null };
      }
      // The error's name, never its message. A Drizzle error carries its
      // bound parameters in the message, `provider_cost_inr` among them, so
      // interpolating it here would copy the cost book into a log nobody is
      // watching — the same leak the response projection exists to stop.
      // The order id is what a human needs to find the row anyway.
      this.log.error(
        `Gift card order ${row.id} could not be submitted to the provider (${errorName(err)}).`,
      );
      return { row, observed: null };
    }

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({ providerOrderId: created.providerOrderId, updatedAt: new Date() })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    return { row: updated, observed: created };
  }

  /** Every order not in a terminal state, oldest first — the poller's claim. */
  async pending(limit: number): Promise<GiftCardOrder[]> {
    return this.db
      .select()
      .from(schema.giftCardOrder)
      .where(inArray(schema.giftCardOrder.status, NOT_TERMINAL))
      .orderBy(asc(schema.giftCardOrder.createdAt))
      .limit(limit);
  }

  /**
   * `LOCKED` splits into what the provider is owed and what the platform
   * keeps. The split is a subtraction, never a second division:
   * `usdtAmount` is already frozen on the row from the rate at purchase, so
   * computing `usdtCost` the same way (`payoutDown(providerCostInr / rate,
   * 18)`) and then subtracting is the only arithmetic that cannot leave the
   * three legs short of summing to zero.
   */
  private async complete(
    tx: Db,
    row: GiftCardOrder,
    observed: ProviderOrder,
  ): Promise<GiftCardOrder> {
    const total = usdt(row.usdtAmount);
    const rate = inr(row.rateInr);
    const providerCostInr = inr(row.providerCostInr);

    // The cost is a third party's number, frozen onto the row at purchase. A
    // pack whose cost exceeds what we charged for it (markup at 0 and a
    // provider selling above its own customer price) makes the revenue leg
    // negative — and `leg()` would refuse to build it, or `nonZero` would
    // drop it and leave the journal unbalanced. Neither failure says what
    // went wrong: the order would just keep failing to settle, every sweep,
    // forever. Refused here instead, named, with the money left exactly
    // where it is. No figure in the message — a log is not a place to print
    // the cost book.
    if (providerCostInr.gt(inr(row.priceInr))) {
      this.log.error(
        `Gift card order ${row.id} cannot settle: the provider's cost for this pack is above the price the customer was charged, so the revenue leg would be negative. No journal has been written and the funds stay LOCKED; this needs a human.`,
      );
      return row;
    }

    // A COMPLETED observation with nothing to deliver, refused for the same
    // reason and in the same way.
    //
    // The engine strips secrets from every *create* response, the idempotency
    // replay included (`order_engine.py:229`, `include_secrets=False`), and
    // `_serialize_order` adds `code`/`pin` only for a COMPLETED order when
    // secrets were asked for. So a replayed create of an order it has already
    // finished answers `status: "COMPLETED"` carrying no code, and
    // `resolve_manual_review` likewise leaves the column untouched when an
    // admin resolves as delivered without one (`order_engine.py:794`).
    //
    // Sealing that would debit the customer, book the money as revenue, tell
    // them the card is ready, and leave the reveal route answering
    // `{code: null}` — **terminally**, because COMPLETED is terminal and
    // neither the sweep nor a re-fired callback would come back for it. Only
    // a hand-written compensating journal could undo it.
    //
    // Left non-terminal with the funds LOCKED instead, which is also how it
    // repairs itself: `advance` reads the order back on the next sweep, and
    // the *read* route does carry the code (`api_server.py:193`).
    //
    // The pin is deliberately not checked — plenty of brands issue none.
    //
    // **A game top-up owes no code at all** and is therefore exempt: the
    // engine delivers it into the player's account and answers COMPLETED with
    // `delivery_type: "DIRECT_TOPUP"` and `code: None`
    // (`rooter_client.py:1941`). That reported delivery is the test.
    //
    // It used to be `row.gamingUid === null`, on the assumption that a player
    // ID meant a top-up. It does not: Rooter sells `free-fire-diamonds` as a
    // Google Play redeem code and asks for a UID anyway, so the engine
    // answers `VOUCHER` with a code for an order carrying one. The old test
    // waved those through this guard and then the reveal route refused the
    // code it had just sealed.
    //
    // Still never the live catalogue, which is re-synced every half hour and
    // could call the product something else by the time this runs — the
    // delivery type is read off the provider's own answer to *this* order.
    // When it says nothing, {@link owesCode} falls back to the old test, so
    // an engine too old to report one behaves exactly as before rather than
    // holding every top-up forever with the customer's USDT locked.
    if (owesCode(observed.deliveryType, row.gamingUid) && !observed.code) {
      this.log.error(
        `Gift card order ${row.id} reached COMPLETED at the provider with no voucher code to seal. No journal has been written and the funds stay LOCKED; the next poll reads the order back, which carries the code. If it persists, the provider has completed an order it cannot deliver and this needs a human.`,
      );
      return row;
    }

    const usdtCost = usdt(payoutDown(providerCostInr.div(rate), 18).value);
    const usdtRevenue = total.minus(usdtCost);

    await this.posting.postDebit(
      row.accountId,
      'LOCKED',
      usdtString(total),
      {
        idempotencyKey: `giftcard-complete:${row.id}`,
        memo: `gift card settled ${row.productName} ${row.packLabel}`,
        lines: nonZero([
          leg(row.accountId, 'LOCKED', 'DEBIT', total),
          platformLeg('EXTERNAL', 'CREDIT', usdtCost),
          platformLeg('REVENUE', 'CREDIT', usdtRevenue),
        ]),
      },
      tx,
    );

    // One encryption, one key id, for the code and the pin together — they
    // are revealed together, so they are sealed together (Ruling 1).
    //
    // A top-up seals nothing: there is no code, and a ciphertext of
    // `{"code":null,"pin":null}` would be a secret that decrypts to nothing,
    // which the reveal route would then have to tell apart from a real one.
    // Every `secret_*` column stays null, and the absence of a sealed secret
    // is what the reveal route reads to say there is nothing to hand over.
    const sealed = observed.code
      ? this.secretBox.seal(
          JSON.stringify({ code: observed.code, pin: observed.pin }),
        )
      : null;

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({
        status: 'COMPLETED',
        // Frozen from the provider's answer to this order. Every read path
        // downstream asks this column how the order was delivered rather
        // than inferring it, which is the whole point of storing it.
        deliveryType: observed.deliveryType,
        secretCiphertext: sealed?.ciphertext ?? null,
        secretNonce: sealed?.nonce ?? null,
        secretTag: sealed?.tag ?? null,
        secretKeyId: sealed?.keyId ?? null,
        updatedAt: new Date(),
      })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    // The code never rides along here — it has its own owner-only route.
    // This is only "it is ready", never "here it is".
    // A top-up gets its own words. The voucher copy would send the customer
    // to a reveal route that answers 409 for this very order, and "your gift
    // card is ready" is not what happened: the currency was credited to their
    // game account, which is the delivery itself.
    //
    // Keyed on whether a code was actually sealed, not on the player ID. A
    // UID-bearing voucher used to get the top-up wording, which sent the
    // customer to look in a game that was never credited while the code they
    // had paid for sat unread in this very row.
    await this.notifications.post(
      !sealed
        ? {
            userId: row.userId,
            type: 'GIFT_CARD',
            title: 'Your top-up was delivered',
            body: `Your ${row.productName} ${row.packLabel} was delivered to ${row.gamingUid}. There is no code for a top-up — check the game to see it land.`,
            email: true,
          }
        : {
            userId: row.userId,
            type: 'GIFT_CARD',
            title: 'Your gift card is ready',
            body: `Your ${row.productName} ${row.packLabel} gift card is ready. Open My Vouchers to reveal your code securely.`,
            email: true,
          },
      tx,
    );

    return updated;
  }

  /**
   * `FAILED` returns the exact USDT that was debited at purchase, never a
   * re-quote at whatever the rate happens to be now — the figure is read off
   * the row, not recomputed.
   *
   * Except that a refund is now the *second* answer this path considers. The
   * router failing is not the same as the card being unobtainable: our own
   * merchant desks may still be able to buy it, and a customer who gets the
   * card they asked for is better served than one handed their money back.
   * So a failure the desks could take is broadcast to them instead
   * ({@link maySource}), and only a failure nobody can take is refunded.
   */
  private async fail(
    tx: Db,
    row: GiftCardOrder,
    /**
     * The provider's own failure code. Taken as a bare field rather than a
     * whole `ProviderOrder` because the refusal path has no provider order to
     * pass — the engine never accepted one — and inventing a synthetic one
     * just to satisfy a parameter would put a fake `providerOrderId` within
     * reach of code that reads it.
     */
    errorCode: string | null,
  ): Promise<GiftCardOrder> {
    // Already with the desks, and therefore no longer ours to settle. One
    // route reaches here that way, now that a terminal *reading* of a sourced
    // order is held for a human before `apply` ever calls this and an
    // unsubmitted one is never put to the router: the read-back refusal. An
    // engine restarted onto a database that never saw our orders answers 404
    // for an id it issued, and that throws into this method from `advance`
    // with the broadcast already written.
    //
    // Returning the money now would be the expensive mistake. A desk is
    // either holding a bond against this order or about to take one, and
    // the sourcing sweep already owns both endings — it refunds in full
    // when nobody takes it in time, and pays the desk when one delivers.
    // Refunding behind it would hand the customer their USDT and the card.
    //
    // The order row is held `FOR UPDATE` by every caller of this method, so
    // this read-then-write cannot interleave with another settlement of the
    // same order; `gift_card_sourcing.order_id` is UNIQUE as the backstop.
    if (await this.sourcingExists(tx, row.id)) {
      return row;
    }

    if (await this.maySource(tx, row)) {
      return this.broadcast(tx, row, errorCode);
    }

    const total = usdt(row.usdtAmount);

    await this.posting.postDebit(
      row.accountId,
      'LOCKED',
      usdtString(total),
      {
        idempotencyKey: `giftcard-failed:${row.id}`,
        memo: `gift card failed ${row.productName} ${row.packLabel}`,
        lines: nonZero([
          leg(row.accountId, 'LOCKED', 'DEBIT', total),
          leg(row.accountId, 'AVAILABLE', 'CREDIT', total),
        ]),
      },
      tx,
    );

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({
        status: 'FAILED',
        errorCode,
        updatedAt: new Date(),
      })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    await this.notifications.post(
      {
        userId: row.userId,
        type: 'GIFT_CARD',
        title: 'Gift card purchase failed',
        body: `Your ${row.productName} ${row.packLabel} purchase could not be completed. ${usdtString(total)} USDT has been returned to your available balance.`,
        email: true,
      },
      tx,
    );

    return updated;
  }

  /**
   * Whether this failure may go to the desks instead of back to the wallet.
   *
   * Deliberately the same three tests `PurchaseService.sourcingDecision`
   * makes before it offers the wait, asked in the same order. The two paths
   * arrive at tier 3 from opposite directions — one from a customer who
   * agreed in advance, one from a router that failed afterwards — and a
   * broadcast that is safe to make at purchase time is exactly the broadcast
   * that is safe to make here. Any drift between the two lists would mean an
   * order could be sourced only by the route nobody was watching.
   */
  private async maySource(tx: Db, row: GiftCardOrder): Promise<boolean> {
    // PRD rule 13. A top-up credits a live game account; the desks deal in
    // strings and can no more fill one than our own vault can. Tested on the
    // player ID the customer confirmed, which is the only thing on the row
    // that says the order is one — there is no `requires_uid` column, and
    // the catalogue that had one may have been re-synced since.
    if (row.gamingUid !== null) return false;

    if ((await this.settings.integer('giftcard.tier3Enabled')) < 1) {
      return false;
    }

    // Asked before promising, exactly as the purchase path asks it: holding
    // a customer's money against a card no desk is even allowed to source is
    // worse than handing it back. Read inside this transaction so the answer
    // is the one that holds at the moment the row is written.
    return this.capabilities.anyoneHolds('GIFT_CARD_SOURCE', tx);
  }

  /**
   * Whether this order is tier 3's — whether the desks have it, in any state,
   * a sourcing that is over included.
   *
   * There is one sourcing row per order (`gift_card_sourcing.order_id` is
   * UNIQUE) and nothing ever deletes it, so "a row exists" and "this order
   * left the router" are the same question. Every status counts, and the two
   * that look as though they should not are exactly why this is asked of the
   * sourcing row rather than of `row.status`:
   *
   * - `DELIVERED` — the desk's code settled the order and spent the
   *   customer's `LOCKED` in `giftcard-tier3:`. A complaint then moves the
   *   *order* back to `MANUAL_REVIEW` and deliberately leaves the row at
   *   `DELIVERED`, because the delivery did happen. That is a non-terminal
   *   order whose lock is already gone.
   * - `CANCELLED` — written only by `SourcingService.cancelExpired`, which
   *   has refunded the customer in full and left the order `CANCELLED`
   *   first. Being paid back is not protection: `CANCELLED` is in neither
   *   `TERMINAL` nor `NOT_TERMINAL`, so nothing upstream stops a provider
   *   report reaching it, and `postDebit` compares a debit against the
   *   account's **aggregate** `LOCKED` rather than this order's lock
   *   (`posting.service.ts:131-143`). Completing a refunded order therefore
   *   spends a *different*, live order's lock, and that order then settles
   *   underwater. The customer is paid once and charged twice.
   *
   * (A complaint resolved as `REFUND` cancels the **order** but leaves its
   * sourcing row `DELIVERED` with only `bondReleasedAt` set, so it is the
   * first case above and not the second. `cancelExpired` really is the only
   * writer of a `CANCELLED` sourcing.)
   *
   * Read inside the caller's transaction, which holds the order row `FOR
   * UPDATE`, so the answer cannot go stale between the check and what the
   * caller does about it.
   */
  private async sourcingExists(tx: Db, orderId: string): Promise<boolean> {
    const [existing] = await tx
      .select({ id: schema.giftCardSourcing.id })
      .from(schema.giftCardSourcing)
      .where(eq(schema.giftCardSourcing.orderId, orderId))
      .limit(1);
    return Boolean(existing);
  }

  /**
   * The order moves to the desks, and **no journal is posted at all**.
   *
   * That is the whole shape of this path: the customer's USDT was moved
   * `AVAILABLE → LOCKED` by the purchase and it simply stays there, which is
   * also what the screen has been showing them since they paid. Nothing is
   * returned, nothing is spent, and the sourcing row is written against a
   * lock that already exists — the same invariant `PurchaseService` states
   * where it writes one, that a broadcast with no lock behind it is an order
   * desks could accept against nothing.
   *
   * The router's own `errorCode` is still recorded. The order did fail with
   * the provider, support will be asked why, and `SOURCING` alone does not
   * say which of the three tiers gave up.
   */
  private async broadcast(
    tx: Db,
    row: GiftCardOrder,
    errorCode: string | null,
  ): Promise<GiftCardOrder> {
    const now = Date.now();
    const acceptSec = await this.settings.integer(
      'giftcard.tier3AcceptWindowSec',
    );
    // The deliver window is read for the message, not for the row: the
    // sourcing row carries only the accept deadline, because the delivery
    // clock does not start until a desk takes the order. But the figure the
    // customer is owed is the whole wait, and that is both windows —
    // `PurchaseService.sourcingOffer` quotes exactly this sum to the customer
    // who agrees to sourcing at checkout, and a customer who arrives here
    // after a router failure is waiting for the same two clocks.
    const deliverSec = await this.settings.integer(
      'giftcard.tier3DeliverWindowSec',
    );
    const etaMinutes = Math.ceil((acceptSec + deliverSec) / 60);

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({ status: 'SOURCING', errorCode, updatedAt: new Date(now) })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    await tx.insert(schema.giftCardSourcing).values({
      orderId: row.id,
      acceptDeadlineAt: new Date(now + acceptSec * 1000),
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });

    // Nobody pressed anything to get here — a provider timed out and a clock
    // decided to hand a customer's locked funds to the desks. `accept`,
    // `deliver` and a complaint resolution all leave a row; the step that
    // starts all three left none, so the only trace of why an order went to
    // tier 3 was a status change and a provider error code.
    //
    // No cost figure and no USDT amount: the audit trail is read by support
    // screens, and the margin leaks through an audit row just the same
    // (`PurchaseService.buy` takes the same care).
    await this.audit.record(
      {
        // The platform's own clock, not a person. `AuditService` allows a
        // null actor precisely for the automated decisions.
        actorId: null,
        action: 'GIFT_CARD_SOURCING_BROADCAST',
        entity: 'gift_card_order',
        entityId: row.id,
        reason: 'the router could not issue this card, so it went to the desks',
        newValue: {
          errorCode,
          previousStatus: row.status,
          acceptWindowSec: acceptSec,
          deliverWindowSec: deliverSec,
        },
      },
      tx,
    );

    // The one thing this customer needs to hear. They paid, the screen has
    // said "in progress" ever since, and the honest version of what just
    // happened is that it is taking longer and their money has not gone
    // anywhere.
    //
    // The figure quoted is both windows added together, never the accept
    // window alone — that is the number the customer is actually waiting
    // through, and it is the same arithmetic `sourcingOffer` shows the
    // customer who agrees to sourcing at checkout. Two customers in the same
    // queue being told two different waits is the drift this avoids.
    await this.notifications.post(
      {
        userId: row.userId,
        type: 'GIFT_CARD',
        title: 'Finding a seller for your gift card',
        body: `Our supplier could not issue your ${row.productName} ${row.packLabel} just now, so we are finding you a seller instead — usually about ${etaMinutes} minutes. Your money is safe: it stays held against this order, and if nobody can fill it in time every USDT comes straight back to your available balance.`,
        email: true,
      },
      tx,
    );

    return updated;
  }

  /**
   * No journal at all: the money stays exactly where the purchase left it,
   * `LOCKED`, shown to the customer as held. The provider may still deliver
   * this card, and refunding a customer who then receives it pays twice.
   *
   * The notification only fires on the *transition* into `MANUAL_REVIEW` —
   * gating on the row's previous status, not the observed state — so a
   * held order polled every fifteen seconds does not re-notify every admin
   * on every pass.
   */
  private async hold(
    tx: Db,
    row: GiftCardOrder,
    deliveryType: ProviderOrder['deliveryType'],
  ): Promise<GiftCardOrder> {
    // A cancelled order has no money question left for a hold to protect,
    // and `MANUAL_REVIEW` is the wrong place to put one: see
    // {@link noteLateReport}.
    if (row.status === 'CANCELLED') {
      return this.noteLateReport(tx, row, deliveryType);
    }

    const alreadyHeld = row.status === 'MANUAL_REVIEW';
    if (alreadyHeld) {
      return row;
    }

    // Recorded on the way into the queue so the admin resolving this order is
    // told what the engine saw rather than guessing from the player ID. The
    // engine reports `UNKNOWN` here when it could not tell, which is honest
    // and is treated as "ask for the code" downstream.
    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({ status: 'MANUAL_REVIEW', deliveryType, updatedAt: new Date() })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    for (const adminId of await this.superAdmins(tx)) {
      await this.notifications.post(
        {
          userId: adminId,
          type: 'GIFT_CARD',
          title: 'Gift card order held for review',
          body: `Order ${row.id} (${row.productName} ${row.packLabel}) needs manual review before it can settle. The customer's funds stay locked.`,
        },
        tx,
      );
    }

    return updated;
  }

  /**
   * A terminal router report on an order the merchant stage already closed
   * and refunded. The order stays `CANCELLED`; nothing but an audit row and
   * an admin notification is written.
   *
   * It used to go to `MANUAL_REVIEW` with every other late report, and that
   * was a trap rather than a safeguard. `MANUAL_REVIEW` exists to stop money
   * moving while a human decides, and there is nothing here for it to stop:
   * `cancelExpired` has already returned every USDT to the customer and
   * cancelled both the order and its sourcing row. What `MANUAL_REVIEW` did
   * instead was reopen a closed order into a state **nothing could close**.
   * `SourcingService.sweep` keys on the sourcing row, which is `CANCELLED`
   * and therefore ignored; `resolveHeldOrder` refuses any order carrying a
   * sourcing row; and `MANUAL_REVIEW` is in `NOT_TERMINAL`, so `pending()`
   * handed the order back every sweep, forever, each pass calling the
   * provider again about an order no route could act on. The customer's
   * history flipped from "Cancelled · Returned to wallet" to "Held for
   * review · USDT safe" days after they had been paid, and the admin
   * notification told them funds were locked that were not.
   *
   * What is actually left is a question about *our* money, not the
   * customer's: the provider may have issued a card we paid for and nobody
   * is now buying. That is a thing to recover, so it is recorded and an
   * admin is told — but it is not a reason to reopen the customer's order.
   *
   * **Idempotent on the audit row.** The engine retries its callback, an
   * operator can re-fire one, and `CANCELLED` is in neither `TERMINAL` nor
   * `NOT_TERMINAL` so nothing upstream short-circuits a repeat. A second
   * report writes nothing and notifies nobody — the same discipline
   * `hold`'s `alreadyHeld` check applies one branch up, keyed on the one
   * durable trace this path leaves.
   */
  private async noteLateReport(
    tx: Db,
    row: GiftCardOrder,
    deliveryType: ProviderOrder['deliveryType'],
  ): Promise<GiftCardOrder> {
    const [seen] = await tx
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, LATE_REPORT_ACTION),
          eq(schema.auditLog.entity, 'gift_card_order'),
          eq(schema.auditLog.entityId, row.id),
        ),
      )
      .limit(1);
    if (seen) return row;

    await this.audit.record(
      {
        actorId: null,
        action: LATE_REPORT_ACTION,
        entity: 'gift_card_order',
        entityId: row.id,
        reason:
          'the supplier reported on an order the merchant stage had already cancelled and refunded',
        newValue: {
          orderStatus: row.status,
          providerOrderId: row.providerOrderId,
          deliveryType,
        },
      },
      tx,
    );

    for (const adminId of await this.superAdmins(tx)) {
      await this.notifications.post(
        {
          userId: adminId,
          type: 'GIFT_CARD',
          title: 'Supplier reported on a cancelled gift card order',
          body: `Order ${row.id} (${row.productName} ${row.packLabel}) was cancelled and the customer refunded in full before the supplier reported on it. The order stays cancelled and no further money moves — the customer already has theirs back. If the supplier did issue a card it is ours to recover from them, not the customer's to be charged for.`,
        },
        tx,
      );
    }

    return row;
  }

  /**
   * A non-terminal provider report changes the order's status and nothing
   * else — but only for an order whose status is still the provider's to
   * describe.
   *
   * `SOURCING` and `CANCELLED` are not. Both belong to the merchant stage,
   * whose row owns every clock and every ending from the moment `broadcast`
   * writes it, and the engine knows nothing about either. Letting a
   * `PENDING`/`PROCESSING` callback through rewrote "Finding a seller" back
   * to "In progress" on an order the desks were actively filling, and
   * rewrote a refunded, cancelled order to `PENDING` — which also put it
   * back in `pending()`'s rotation showing "In progress · USDT safe" to a
   * customer who had been paid days earlier. No money moved either way; the
   * screen simply lied, which on a money product is its own kind of damage.
   *
   * Terminal reports on those two orders do not come here at all — `apply`'s
   * sourcing guard takes them first.
   */
  private async statusOnly(
    tx: Db,
    row: GiftCardOrder,
    state: 'PENDING' | 'PROCESSING',
  ): Promise<GiftCardOrder> {
    if (row.status === 'SOURCING' || row.status === 'CANCELLED') return row;
    if (row.status === state) return row;

    const [updated] = await tx
      .update(schema.giftCardOrder)
      .set({ status: state, updatedAt: new Date() })
      .where(eq(schema.giftCardOrder.id, row.id))
      .returning();

    return updated;
  }

  /** Read from the database, never cached — PRD §9.2's own rule for roles. */
  private async superAdmins(tx: Db): Promise<string[]> {
    const rows = await tx
      .select({ userId: schema.userRole.userId })
      .from(schema.userRole)
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
      .where(eq(schema.role.name, 'SUPER_ADMIN'));
    return rows.map((r) => r.userId);
  }
}

/**
 * What is safe to put in a log line about a caught error. A message may carry
 * anything the thrower chose to interpolate — a Drizzle error embeds the
 * statement's bound parameters, cost included — whereas a name is a class
 * name and nothing else.
 */
export function errorName(err: unknown): string {
  const name = (err as { name?: unknown })?.name;
  return typeof name === 'string' && name !== '' ? name : 'unknown error';
}

/** The ledger refuses a zero leg, and rightly: a movement that did not happen. */
function nonZero(lines: PostingLine[]): PostingLine[] {
  return lines.filter((line) => usdt(line.amount).gt(0));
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
