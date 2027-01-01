import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AuditService } from '../audit/audit.service';
import { CapabilityService } from '../capability/capability.service';
import * as schema from '../db/schema';
import { isUniqueViolation } from '../db/pg-errors';
import { AccountService, DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import { inr, usdt, usdtString } from '../money/money';
import { NotificationService } from '../notifications/notification.service';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import { CodeFingerprint, CODE_FINGERPRINT } from './code-fingerprint';
import { SecretBox } from './secret-box';
import {
  bondLegs,
  bondReleaseLegs,
  cancelLegs,
  complaintRefundLegs,
  deliveryLegs,
} from './tier3-legs';

type Db = NodePgDatabase<typeof schema>;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One open sourcing, as a desk sees it.
 *
 * Note what is absent: the customer. A desk buys a card and pastes a code;
 * it never needs to know who the card is for, and the code reaches the
 * customer through us (round `giftcard-tier3-merchants-r2` Q6). In P2P a
 * merchant must know their counterparty because they are matching a bank
 * transfer to a human being — that reason does not carry over here.
 */
export interface SourcingRow {
  id: string;
  brandSlug: string;
  productName: string;
  faceValueInr: string;
  packLabel: string;
  /** What this desk will be paid, in USDT, and what it must bond to take it. */
  payoutUsdt: string;
  secondsLeft: number;
}

/**
 * A job this desk has already taken and must still deliver a code into.
 *
 * Separate from `SourcingRow` because the two answer different questions and
 * the clocks are different clocks: on the feed the countdown is "how long to
 * decide", here it is "how long to deliver before the bond is at risk".
 */
export interface AcceptedSourcingRow {
  id: string;
  brandSlug: string;
  productName: string;
  faceValueInr: string;
  packLabel: string;
  /** Frozen at accept — a commission change must not move it. */
  payoutUsdt: string;
  bondUsdt: string;
  acceptedAt: Date;
  /** Seconds until the deliver deadline; 0 once it has passed. */
  secondsLeft: number;
}

/**
 * A job this desk has finished with, either way.
 *
 * Separate from `AcceptedSourcingRow` because the two answer different
 * questions. An accepted job is an obligation with a clock on it; a finished
 * one is a record, and the only things worth saying about it are how it
 * ended, when, and whether the bond ever came back.
 */
export interface SourcingHistoryRow {
  id: string;
  brandSlug: string;
  productName: string;
  faceValueInr: string;
  packLabel: string;
  payoutUsdt: string;
  bondUsdt: string;
  status: 'DELIVERED' | 'CANCELLED';
  acceptedAt: Date | null;
  deliveredAt: Date | null;
  /** Null while the complaint window is still open on a delivered card. */
  bondReleasedAt: Date | null;
  /** Which clock ran out, or that the desk gave it up. Null on a delivery. */
  cancelReason: string | null;
}

export interface DeliverInput {
  code: string;
  pin?: string | null;
  /** The voucher's own expiry, when it has one. */
  expiresAt?: Date | null;
}

/**
 * Tier 3 (docs/superpowers/specs/2026-12-15-giftcard-tier3-merchant-sourcing-
 * design.md): a customer's order, broadcast to merchant desks because
 * neither our vault nor the provider had the card.
 *
 * The race is the P2P pattern — `assignment.service.ts` — copied
 * deliberately rather than shared. The two flows differ in bond sizing,
 * eligibility, settlement legs and clock lengths, and a shared core serving
 * both would be a shell with two sets of branches inside it, carrying all of
 * P2P's risk for none of its benefit.
 */
@Injectable()
export class SourcingService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly posting: PostingService,
    private readonly accounts: AccountService,
    private readonly capabilities: CapabilityService,
    private readonly secretBox: SecretBox,
    @Inject(CODE_FINGERPRINT) private readonly fingerprint: CodeFingerprint,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly settings: SettingsReader = fixedSettings(),
  ) {}

  /** Every order still open to this desk. Nothing identifying the customer. */
  async feed(merchantUserId: string, now: number): Promise<SourcingRow[]> {
    await this.assertMaySource(merchantUserId);

    const rows = await this.db
      .select({
        id: schema.giftCardSourcing.id,
        acceptDeadlineAt: schema.giftCardSourcing.acceptDeadlineAt,
        usdtAmount: schema.giftCardOrder.usdtAmount,
        brandSlug: schema.giftCardOrder.productKeyword,
        productName: schema.giftCardOrder.productName,
        faceValueInr: schema.giftCardOrder.faceValueInr,
        packLabel: schema.giftCardOrder.packLabel,
        customerId: schema.giftCardOrder.userId,
      })
      .from(schema.giftCardSourcing)
      .innerJoin(
        schema.giftCardOrder,
        eq(schema.giftCardOrder.id, schema.giftCardSourcing.orderId),
      )
      .where(
        and(
          eq(schema.giftCardSourcing.status, 'BROADCAST'),
          isNull(schema.giftCardSourcing.merchantUserId),
        ),
      );

    const commissionBps = await this.commissionBps();

    return (
      rows
        .filter((row) => row.acceptDeadlineAt.getTime() > now)
        // A desk filling its own order would be buying a card from itself
        // with its own locked money. Hidden here as well as refused at
        // accept, so it never appears as work it could take.
        .filter((row) => row.customerId !== merchantUserId)
        .map((row) => ({
          id: row.id,
          brandSlug: row.brandSlug,
          productName: row.productName,
          faceValueInr: row.faceValueInr,
          packLabel: row.packLabel,
          payoutUsdt: payoutFor(row.usdtAmount, commissionBps),
          secondsLeft: Math.max(
            0,
            Math.ceil((row.acceptDeadlineAt.getTime() - now) / 1000),
          ),
        }))
    );
  }

  /**
   * One desk takes the order, and bonds to prove it means it.
   *
   * Every refusal below lands before the thing it would have to undo, and
   * the order of the first three is the order `assignment.service.ts:59`
   * established: serialise first, then refuse the ones that cost nothing to
   * check, and only then move money.
   */
  /**
   * What this desk has accepted and not yet delivered.
   *
   * Without this the accept was a one-way door: the row left the feed, the
   * desk's USDT was bonded against it, and nothing on any surface showed the
   * job it now owed a code for. Scoped to the caller, like every other read
   * here — no desk id is accepted from the client.
   */
  async mine(
    merchantUserId: string,
    now: number,
  ): Promise<AcceptedSourcingRow[]> {
    const rows = await this.db
      .select({
        id: schema.giftCardSourcing.displayId,
        brandSlug: schema.giftCardOrder.productKeyword,
        productName: schema.giftCardOrder.productName,
        faceValueInr: schema.giftCardOrder.faceValueInr,
        packLabel: schema.giftCardOrder.packLabel,
        payoutUsdt: schema.giftCardSourcing.payoutUsdt,
        bondUsdt: schema.giftCardSourcing.bondUsdt,
        acceptedAt: schema.giftCardSourcing.acceptedAt,
        deliverDeadlineAt: schema.giftCardSourcing.deliverDeadlineAt,
      })
      .from(schema.giftCardSourcing)
      .innerJoin(
        schema.giftCardOrder,
        eq(schema.giftCardOrder.id, schema.giftCardSourcing.orderId),
      )
      .where(
        and(
          eq(schema.giftCardSourcing.merchantUserId, merchantUserId),
          eq(schema.giftCardSourcing.status, 'ACCEPTED'),
        ),
      )
      .orderBy(asc(schema.giftCardSourcing.deliverDeadlineAt));

    return rows.map((row) => ({
      id: row.id,
      brandSlug: row.brandSlug,
      productName: row.productName,
      faceValueInr: row.faceValueInr,
      packLabel: row.packLabel,
      payoutUsdt: row.payoutUsdt ?? '0',
      bondUsdt: row.bondUsdt ?? '0',
      acceptedAt: row.acceptedAt!,
      secondsLeft: row.deliverDeadlineAt
        ? Math.max(
            0,
            Math.ceil((row.deliverDeadlineAt.getTime() - now) / 1000),
          )
        : 0,
    }));
  }

  /**
   * What this desk has finished, newest first.
   *
   * `mine` returns `ACCEPTED` only, so a job vanished from the desk the
   * instant it delivered one — the merchant could see what they owed and
   * never what they had done. Same scoping as `mine`: the caller's own id
   * in the WHERE clause, never a desk id off the wire.
   *
   * Not behind `assertMaySource`, deliberately and like `mine`. Losing
   * `GIFT_CARD_SOURCE` stops a desk taking new work; it must not erase the
   * record of work it already did, least of all a bond still held against
   * an open complaint window.
   */
  async history(
    merchantUserId: string,
    limit = 50,
  ): Promise<SourcingHistoryRow[]> {
    const rows = await this.db
      .select({
        id: schema.giftCardSourcing.displayId,
        brandSlug: schema.giftCardOrder.productKeyword,
        productName: schema.giftCardOrder.productName,
        faceValueInr: schema.giftCardOrder.faceValueInr,
        packLabel: schema.giftCardOrder.packLabel,
        payoutUsdt: schema.giftCardSourcing.payoutUsdt,
        bondUsdt: schema.giftCardSourcing.bondUsdt,
        status: schema.giftCardSourcing.status,
        acceptedAt: schema.giftCardSourcing.acceptedAt,
        deliveredAt: schema.giftCardSourcing.deliveredAt,
        bondReleasedAt: schema.giftCardSourcing.bondReleasedAt,
        cancelReason: schema.giftCardSourcing.cancelReason,
      })
      .from(schema.giftCardSourcing)
      .innerJoin(
        schema.giftCardOrder,
        eq(schema.giftCardOrder.id, schema.giftCardSourcing.orderId),
      )
      .where(
        and(
          eq(schema.giftCardSourcing.merchantUserId, merchantUserId),
          inArray(schema.giftCardSourcing.status, ['DELIVERED', 'CANCELLED']),
        ),
      )
      .orderBy(desc(schema.giftCardSourcing.updatedAt))
      .limit(Math.min(Math.max(1, Math.floor(limit)), 200));

    return rows.map((row) => ({
      id: row.id,
      brandSlug: row.brandSlug,
      productName: row.productName,
      faceValueInr: row.faceValueInr,
      packLabel: row.packLabel,
      payoutUsdt: row.payoutUsdt ?? '0',
      bondUsdt: row.bondUsdt ?? '0',
      status: row.status as 'DELIVERED' | 'CANCELLED',
      acceptedAt: row.acceptedAt,
      deliveredAt: row.deliveredAt,
      bondReleasedAt: row.bondReleasedAt,
      cancelReason: row.cancelReason,
    }));
  }

  async accept(
    sourcingId: string,
    merchantUserId: string,
    idempotencyKey: string,
    now: number,
  ): Promise<void> {
    this.assertKey(idempotencyKey);
    await this.assertMaySource(merchantUserId);

    // Recorded after the transaction commits, never inside it — the pattern
    // `b57ec8f` established across the vault: an audit row written in a
    // transaction that then rolls back is a record of something that never
    // happened, and it is the rolled-back ones a reader most needs to trust.
    const accepted = await this.db.transaction(async (tx) => {
      const row = await this.lockSourcing(tx, sourcingId);

      // The winner retrying its own call is not a loser (the same rule
      // `assignment.service.ts:78` applies).
      if (row.merchantUserId === merchantUserId) return null;
      if (row.merchantUserId !== null || row.status !== 'BROADCAST') {
        throw new ConflictException('SOURCING_ALREADY_TAKEN');
      }
      if (row.acceptDeadlineAt.getTime() <= now) {
        throw new ConflictException(
          'SOURCING_EXPIRED: nobody took this one in time and it is being cancelled.',
        );
      }

      const order = await this.orderFor(tx, row.orderId);
      if (order.userId === merchantUserId) {
        throw new ForbiddenException(
          'SELF_DEALING_REFUSED: you placed this order, so you cannot also fill it.',
        );
      }

      const payoutUsdt = payoutFor(
        order.usdtAmount,
        await this.commissionBps(),
      );
      const accountId = await this.accounts.ensureAccount(
        merchantUserId,
        'USDT',
        tx,
      );
      // The balance read inside the lock, so two accepts by one desk cannot
      // both pass a check neither of them could pass alone.
      await this.accounts.lockForUpdate(tx, accountId);
      await this.posting.postDebit(
        accountId,
        'AVAILABLE',
        payoutUsdt,
        {
          idempotencyKey: `giftcard-bond:${row.id}`,
          memo: `gift card sourcing bond ${order.productName} ${order.packLabel}`,
          lines: bondLegs(accountId, payoutUsdt),
        },
        tx,
      );

      // `WHERE merchant_user_id IS NULL` is the race itself. The row is
      // already locked above, so this cannot lose — but the predicate
      // states the invariant in the one place the database can enforce it.
      const updated = await tx
        .update(schema.giftCardSourcing)
        .set({
          merchantUserId,
          merchantAccountId: accountId,
          payoutUsdt,
          bondUsdt: payoutUsdt,
          status: 'ACCEPTED',
          acceptedAt: new Date(now),
          deliverDeadlineAt: new Date(
            now + (await this.deliverWindowSec()) * 1000,
          ),
          updatedAt: new Date(now),
        })
        .where(
          and(
            eq(schema.giftCardSourcing.id, row.id),
            isNull(schema.giftCardSourcing.merchantUserId),
          ),
        )
        .returning({ id: schema.giftCardSourcing.id });

      if (updated.length === 0) {
        throw new ConflictException('SOURCING_ALREADY_TAKEN');
      }

      return { id: row.id, orderId: row.orderId, payoutUsdt };
    });

    if (accepted) {
      await this.audit.record({
        actorId: merchantUserId,
        action: 'GIFT_CARD_SOURCING_ACCEPTED',
        entity: 'gift_card_sourcing',
        entityId: accepted.id,
        reason: 'merchant desk took a sourcing order',
        newValue: {
          orderId: accepted.orderId,
          payoutUsdt: accepted.payoutUsdt,
        },
      });
    }
  }

  /**
   * The desk hands over a code, and is paid out of the customer's locked
   * funds in one journal.
   *
   * The bond is deliberately not released here — it stays in `BONDED`
   * through the complaint window, because a voucher code cannot be verified
   * and a customer may come back tomorrow saying it was dead.
   */
  async deliver(
    sourcingId: string,
    merchantUserId: string,
    input: DeliverInput,
    idempotencyKey: string,
    now: number,
  ): Promise<void> {
    this.assertKey(idempotencyKey);
    const code = input.code?.trim();
    if (!code) {
      throw new BadRequestException('A delivery needs the voucher code.');
    }
    const pin = input.pin?.trim() || null;
    const expiresAt = input.expiresAt ?? null;

    const delivered = await this.db.transaction(async (tx) => {
      const row = await this.lockSourcing(tx, sourcingId);

      if (row.merchantUserId !== merchantUserId) {
        throw new ForbiddenException('That order is not yours to deliver.');
      }
      // A retried delivery is not a second one.
      if (row.status === 'DELIVERED') return null;
      if (row.status !== 'ACCEPTED') {
        throw new ConflictException(
          'This order is no longer open for delivery.',
        );
      }
      if (
        row.deliverDeadlineAt !== null &&
        row.deliverDeadlineAt.getTime() <= now
      ) {
        throw new ConflictException(
          'SOURCING_EXPIRED: the delivery window closed and this order is being cancelled.',
        );
      }

      // The same floor the vault's own claim applies. A card we would not
      // sell off our own shelf is not a card a desk may sell us either, and
      // the customer finds out at redemption rather than now.
      if (expiresAt !== null) {
        const floorDays = await this.settings.integer(
          'giftcard.expiryFloorDays',
        );
        if (expiresAt.getTime() <= now + floorDays * DAY_MS) {
          throw new BadRequestException(
            `That voucher expires within ${floorDays} days. We cannot sell a card that close to expiry.`,
          );
        }
      }

      const order = await this.orderFor(tx, row.orderId);
      const sealed = this.secretBox.seal(JSON.stringify({ code, pin }));

      // The duplicate guard is the database's, not a check somebody has to
      // remember to write: `vault_card_fingerprint_key` is unique over
      // `CodeFingerprint`'s keyed HMAC, so a desk pasting a code it already
      // sold — or one already sitting in our own vault — is refused here.
      try {
        await tx.insert(schema.vaultCard).values({
          brandId: await this.brandIdFor(tx, order.productKeyword),
          faceValueInr: order.faceValueInr,
          priceInr: order.priceInr,
          // What this card cost us is what the desk is being paid for it.
          costInr: inrFromUsdt(row.payoutUsdt!, order.rateInr),
          secretCiphertext: sealed.ciphertext,
          secretNonce: sealed.nonce,
          secretTag: sealed.tag,
          secretKeyId: sealed.keyId,
          fingerprint: this.fingerprint.of(code),
          codeMasked: maskCode(code),
          hasPin: pin !== null,
          expiresAt,
          status: 'SOLD',
          soldOrderId: order.id,
          batchId: row.id,
          createdAt: new Date(now),
          updatedAt: new Date(now),
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictException(
            'DUPLICATE_CODE: that voucher code is already in our system. Nothing has been paid.',
          );
        }
        throw err;
      }

      await this.posting.postDebit(
        order.accountId,
        'LOCKED',
        order.usdtAmount,
        {
          idempotencyKey: `giftcard-tier3:${order.id}`,
          memo: `gift card sourced ${order.productName} ${order.packLabel}`,
          lines: deliveryLegs({
            customerAccountId: order.accountId,
            merchantAccountId: row.merchantAccountId!,
            lockedUsdt: order.usdtAmount,
            payoutUsdt: row.payoutUsdt!,
          }),
        },
        tx,
      );

      await tx
        .update(schema.giftCardOrder)
        .set({
          status: 'COMPLETED',
          secretCiphertext: sealed.ciphertext,
          secretNonce: sealed.nonce,
          secretTag: sealed.tag,
          secretKeyId: sealed.keyId,
          providerCostInr: inrFromUsdt(row.payoutUsdt!, order.rateInr),
          updatedAt: new Date(now),
        })
        .where(eq(schema.giftCardOrder.id, order.id));

      await tx
        .update(schema.giftCardSourcing)
        .set({
          status: 'DELIVERED',
          deliveredAt: new Date(now),
          complaintWindowEndsAt: new Date(
            now + (await this.complaintWindowHours()) * 60 * 60 * 1000,
          ),
          updatedAt: new Date(now),
        })
        .where(eq(schema.giftCardSourcing.id, row.id));

      // The code never rides along — it has its own owner-only route.
      await this.notifications.post(
        {
          userId: order.userId,
          type: 'GIFT_CARD',
          title: 'Your gift card is ready',
          body: `Your ${order.productName} ${order.packLabel} gift card is ready. Open My Vouchers to reveal your code securely.`,
          email: true,
        },
        tx,
      );

      return { id: row.id, orderId: order.id, hasPin: pin !== null };
    });

    if (delivered) {
      await this.audit.record({
        actorId: merchantUserId,
        action: 'GIFT_CARD_SOURCING_DELIVERED',
        entity: 'gift_card_sourcing',
        entityId: delivered.id,
        reason: 'merchant desk delivered a sourced voucher',
        // Never the code, and never the plaintext of anything.
        newValue: {
          orderId: delivered.orderId,
          hasPin: delivered.hasPin,
        },
      });
    }
  }

  /**
   * The desk gives the order up rather than burning the customer's clock.
   *
   * It does not refund inline. The row moves to `CANCELLED` with its
   * deadline brought forward, and the sweep does the money — so there is one
   * refund path in this service and not two that could disagree.
   */
  async cancel(
    sourcingId: string,
    merchantUserId: string,
    now: number,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const row = await this.lockSourcing(tx, sourcingId);
      if (row.merchantUserId !== merchantUserId) {
        throw new ForbiddenException('That order is not yours to cancel.');
      }
      if (row.status !== 'ACCEPTED') {
        throw new ConflictException('This order is no longer yours to cancel.');
      }

      await tx
        .update(schema.giftCardSourcing)
        .set({
          // Brought forward rather than cancelled outright, so the sweep's
          // own "past its delivery clock" pass is what refunds it.
          deliverDeadlineAt: new Date(now),
          cancelReason: 'the desk gave the order up',
          updatedAt: new Date(now),
        })
        .where(eq(schema.giftCardSourcing.id, row.id));
    });
  }

  /**
   * Walk tier 3's three clocks.
   *
   * PRD §6.9 governs all of it: a timeout may return funds to where they
   * started and may never advance them to anyone's benefit. Nothing here
   * completes an order, nothing here pays a desk, and nothing here keeps a
   * bond.
   *
   * Each pass is idempotent on a key built from the sourcing id, so a sweep
   * that runs twice — or overlaps itself — posts one journal.
   */
  async sweep(
    now: number,
  ): Promise<{ cancelled: string[]; released: string[] }> {
    const cancelled: string[] = [];
    const released: string[] = [];

    // 1 and 2. Nobody took it in time, or the desk that did missed its own
    // clock (which includes a desk that gave the order up — `cancel` brings
    // the deadline forward rather than refunding inline, so there is one
    // refund path here and not two).
    const expired = await this.db
      .select({ id: schema.giftCardSourcing.id })
      .from(schema.giftCardSourcing)
      .where(
        sql`${schema.giftCardSourcing.status} IN ('BROADCAST', 'ACCEPTED')
            AND coalesce(
              ${schema.giftCardSourcing.deliverDeadlineAt},
              ${schema.giftCardSourcing.acceptDeadlineAt}
            ) <= ${new Date(now)}`,
      );
    for (const { id } of expired) {
      if (await this.cancelExpired(id, now)) cancelled.push(id);
    }

    // 3. Delivered, the window has passed, and nobody complained. The desk
    //    keeps what it earned.
    //
    //    The join is load-bearing, not decoration. A complaint moves the
    //    ORDER to MANUAL_REVIEW and deliberately leaves the sourcing row at
    //    DELIVERED — the delivery did happen. Without this condition the
    //    window would pass and the bond would be released out from under
    //    the admin still deciding, which is the one thing holding it was
    //    for.
    const settled = await this.db
      .select({ id: schema.giftCardSourcing.id })
      .from(schema.giftCardSourcing)
      .innerJoin(
        schema.giftCardOrder,
        eq(schema.giftCardOrder.id, schema.giftCardSourcing.orderId),
      )
      .where(
        and(
          eq(schema.giftCardSourcing.status, 'DELIVERED'),
          eq(schema.giftCardOrder.status, 'COMPLETED'),
          isNull(schema.giftCardSourcing.bondReleasedAt),
          lte(schema.giftCardSourcing.complaintWindowEndsAt, new Date(now)),
        ),
      );
    for (const { id } of settled) {
      if (await this.releaseBond(id, now)) released.push(id);
    }

    return { cancelled, released };
  }

  /** One expired sourcing: customer refunded in full, bond returned untouched. */
  private async cancelExpired(id: string, now: number): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const row = await this.lockSourcing(tx, id);
      // Another sweep pass, or a delivery that landed in the meantime, got
      // here first.
      if (row.status !== 'BROADCAST' && row.status !== 'ACCEPTED') return false;

      const order = await this.orderFor(tx, row.orderId);

      await this.posting.postDebit(
        order.accountId,
        'LOCKED',
        order.usdtAmount,
        {
          idempotencyKey: `giftcard-tier3-cancel:${row.id}`,
          memo: `gift card sourcing cancelled ${order.productName} ${order.packLabel}`,
          lines: cancelLegs({
            customerAccountId: order.accountId,
            lockedUsdt: order.usdtAmount,
            merchantAccountId: row.merchantAccountId,
            bondUsdt: row.bondUsdt,
          }),
        },
        tx,
      );

      await tx
        .update(schema.giftCardOrder)
        .set({ status: 'CANCELLED', updatedAt: new Date(now) })
        .where(eq(schema.giftCardOrder.id, order.id));

      await tx
        .update(schema.giftCardSourcing)
        .set({
          status: 'CANCELLED',
          bondReleasedAt: row.bondUsdt ? new Date(now) : null,
          cancelReason:
            row.cancelReason ??
            (row.merchantUserId
              ? 'the desk did not deliver in time'
              : 'no desk took it in time'),
          updatedAt: new Date(now),
        })
        .where(eq(schema.giftCardSourcing.id, row.id));

      await this.notifications.post(
        {
          userId: order.userId,
          type: 'GIFT_CARD',
          title: 'Your gift card order was cancelled',
          body: `We could not source your ${order.productName} ${order.packLabel} in time. Nothing has been charged — the full amount is back in your balance.`,
          email: true,
        },
        tx,
      );

      return true;
    });
  }

  private async releaseBond(id: string, now: number): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const row = await this.lockSourcing(tx, id);
      if (row.status !== 'DELIVERED' || row.bondReleasedAt !== null) {
        return false;
      }
      // Re-read under the lock: a complaint may have landed between the
      // query above and this transaction. This is a money path, so the
      // condition is checked where it is actually enforceable rather than
      // only where it was convenient to ask.
      const order = await this.orderFor(tx, row.orderId);
      if (order.status !== 'COMPLETED') return false;

      await this.posting.postDebit(
        row.merchantAccountId!,
        'BONDED',
        row.bondUsdt!,
        {
          idempotencyKey: `giftcard-tier3-bond-release:${row.id}`,
          memo: 'gift card sourcing bond released',
          lines: bondReleaseLegs(row.merchantAccountId!, row.bondUsdt!),
        },
        tx,
      );

      await tx
        .update(schema.giftCardSourcing)
        .set({ bondReleasedAt: new Date(now), updatedAt: new Date(now) })
        .where(eq(schema.giftCardSourcing.id, row.id));

      return true;
    });
  }

  /**
   * The customer says a delivered code was dead, inside the window.
   *
   * No money moves: the order goes to `MANUAL_REVIEW` — the queue slice 1
   * already built, with its own admin screen and its SUPER_ADMIN
   * notification — and the desk's bond stays frozen because the sweep only
   * releases a `DELIVERED` row.
   */
  async complain(orderId: string, userId: string, now: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const order = await this.orderFor(tx, orderId);
      if (order.userId !== userId) {
        throw new ForbiddenException('That order is not yours.');
      }

      const [row] = await tx
        .select()
        .from(schema.giftCardSourcing)
        .where(eq(schema.giftCardSourcing.orderId, orderId))
        .limit(1)
        .for('update');
      if (!row || row.status !== 'DELIVERED') {
        throw new ConflictException(
          'There is nothing to complain about on this order.',
        );
      }
      if (
        row.complaintWindowEndsAt === null ||
        row.complaintWindowEndsAt.getTime() <= now
      ) {
        throw new ConflictException(
          'COMPLAINT_WINDOW_CLOSED: this code was delivered too long ago. Please open a support ticket instead.',
        );
      }

      await tx
        .update(schema.giftCardOrder)
        .set({ status: 'MANUAL_REVIEW', updatedAt: new Date(now) })
        .where(eq(schema.giftCardOrder.id, orderId));
    });
  }

  /**
   * An admin decides a complaint. `REFUND` makes the customer whole out of
   * the desk's bond, which is the one thing the bond is for; `DISMISS`
   * releases it and the order goes back to `COMPLETED`.
   *
   * Reachable over HTTP at `POST v1/admin/store/orders/:id/complaint`. It
   * was not, for a while, and the gap had teeth: a complaint moves the order
   * to `MANUAL_REVIEW` and leaves the sourcing row `DELIVERED`, which is
   * exactly the shape `sweep`'s bond release refuses to touch. With no route
   * the desk's bond stayed frozen indefinitely and the customer never got an
   * answer. `resolveHeldOrder` could not stand in for it either — it refuses
   * any order carrying a sourcing row, because the engine cannot resolve one
   * the desks own.
   *
   * **The preconditions are checked, not assumed.** `merchantAccountId` and
   * `bondUsdt` are nullable on the row and are written by `accept`, so they
   * are null for a sourcing still `BROADCAST` — and a bond release against a
   * null account is not a refusal, it is a crash halfway through a money
   * path. Requiring `DELIVERED` is what makes them present: nothing reaches
   * that status without having been accepted first. They are still read
   * explicitly below rather than asserted away, because "the status implies
   * it" is a claim about code elsewhere in this file, and this is the
   * transaction that posts the journal.
   */
  async resolveComplaint(
    orderId: string,
    actorId: string,
    outcome: 'REFUND' | 'DISMISS',
    reason: string,
    now: number,
  ): Promise<void> {
    if (!reason?.trim()) {
      throw new BadRequestException('Resolving a complaint needs a reason.');
    }

    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.giftCardSourcing)
        .where(eq(schema.giftCardSourcing.orderId, orderId))
        .limit(1)
        .for('update');
      if (!row || row.status !== 'DELIVERED' || row.bondReleasedAt !== null) {
        throw new ConflictException(
          'There is no held bond on this order to decide about.',
        );
      }
      const merchantAccountId = row.merchantAccountId;
      const bondUsdt = row.bondUsdt;
      if (merchantAccountId === null || bondUsdt === null) {
        // Unreachable by construction — `accept` writes both before any row
        // can reach `DELIVERED` — and refused rather than asserted anyway,
        // because the alternative is a half-posted journal on a money path.
        throw new ConflictException(
          'This sourcing has no desk or bond recorded against it, so there is nothing to decide about.',
        );
      }
      const order = await this.orderFor(tx, orderId);
      // Only an order a human has actually been asked about. A `COMPLETED`
      // order inside its complaint window has a held bond too, and deciding
      // one here would release it early — out from under a customer who may
      // still be about to complain, which is the whole reason the window
      // exists.
      if (order.status !== 'MANUAL_REVIEW') {
        throw new ConflictException(
          'Nobody has complained about this order, so there is nothing to decide. The bond is released automatically when the complaint window closes.',
        );
      }

      await this.posting.postDebit(
        merchantAccountId,
        'BONDED',
        bondUsdt,
        {
          idempotencyKey: `giftcard-tier3-complaint:${row.id}`,
          memo: `gift card complaint ${outcome.toLowerCase()}`,
          lines:
            outcome === 'REFUND'
              ? complaintRefundLegs({
                  customerAccountId: order.accountId,
                  merchantAccountId,
                  bondUsdt,
                })
              : bondReleaseLegs(merchantAccountId, bondUsdt),
        },
        tx,
      );

      await tx
        .update(schema.giftCardSourcing)
        .set({ bondReleasedAt: new Date(now), updatedAt: new Date(now) })
        .where(eq(schema.giftCardSourcing.id, row.id));

      await tx
        .update(schema.giftCardOrder)
        .set({
          // A refunded complaint leaves the customer with no card and their
          // money back, which is a cancellation however late it arrives.
          status: outcome === 'REFUND' ? 'CANCELLED' : 'COMPLETED',
          updatedAt: new Date(now),
        })
        .where(eq(schema.giftCardOrder.id, orderId));
    });

    await this.audit.record({
      actorId,
      action: `GIFT_CARD_COMPLAINT_${outcome}`,
      entity: 'gift_card_order',
      entityId: orderId,
      reason,
    });
  }

  private assertKey(idempotencyKey: string): void {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException(
        'This needs an Idempotency-Key. Without one a retry is a second attempt.',
      );
    }
  }

  private async assertMaySource(merchantUserId: string): Promise<void> {
    if (!(await this.capabilities.can(merchantUserId, 'GIFT_CARD_SOURCE'))) {
      throw new ForbiddenException(
        'This desk is not approved to source gift cards.',
      );
    }
  }

  /** `FOR UPDATE` on the one row every caller here contends for. */
  private async lockSourcing(tx: Db, sourcingId: string) {
    const [row] = await tx
      .select()
      .from(schema.giftCardSourcing)
      .where(eq(schema.giftCardSourcing.id, sourcingId))
      .limit(1)
      .for('update');
    if (!row) throw new NotFoundException('That sourcing does not exist.');
    return row;
  }

  private async orderFor(tx: Db, orderId: string) {
    const [order] = await tx
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.id, orderId))
      .limit(1);
    if (!order) throw new NotFoundException('That order does not exist.');
    return order;
  }

  private async brandIdFor(tx: Db, slug: string): Promise<string> {
    const [brand] = await tx
      .select({ id: schema.storeBrand.id })
      .from(schema.storeBrand)
      .where(eq(schema.storeBrand.slug, slug))
      .limit(1);
    if (!brand) {
      throw new ConflictException(
        `No brand is registered under "${slug}", so this code cannot be filed against one.`,
      );
    }
    return brand.id;
  }

  private commissionBps(): Promise<number> {
    return this.settings.integer('giftcard.tier3CommissionBps');
  }

  private deliverWindowSec(): Promise<number> {
    return this.settings.integer('giftcard.tier3DeliverWindowSec');
  }

  private complaintWindowHours(): Promise<number> {
    return this.settings.integer('giftcard.tier3ComplaintWindowHours');
  }
}

/**
 * What the desk receives: the customer's payment less the platform's
 * commission, which is zero until the client settles the fee.
 */
export function payoutFor(lockedUsdt: string, commissionBps: number): string {
  const locked = usdt(lockedUsdt);
  const kept = locked.times(commissionBps).div(10_000);
  return usdtString(usdt(locked.minus(kept).toFixed(18, 1)));
}

/** The rupee figure behind a USDT amount at the order's own frozen rate. */
function inrFromUsdt(amountUsdt: string, rateInr: string): string {
  return inr(usdt(amountUsdt).times(inr(rateInr)).toFixed(2, 1)).toFixed(2);
}

/** The first four characters, then dashes — the same shape the vault stores. */
function maskCode(code: string): string {
  const head = code.slice(0, 4);
  return `${head}${'-'.repeat(Math.max(0, code.length - head.length))}`;
}
