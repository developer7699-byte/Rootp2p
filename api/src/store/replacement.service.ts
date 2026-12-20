import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AuditService } from '../audit/audit.service';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { PostingService } from '../ledger/posting.service';
import type { PostingLine } from '../ledger/ledger.types';
import { Decimal, usdt, usdtString } from '../money/money';
import { NotificationService } from '../notifications/notification.service';
import type { VaultClaimer } from './vault.port';

type Db = NodePgDatabase<typeof schema>;

export type ReplacementOutcome =
  | { kind: 'REPLACED'; cardId: string }
  | { kind: 'REFUNDED'; usdtAmount: string; rateInr: string };

/**
 * "This code does not work." — the support path for a voucher we sold off
 * our own shelf (rule 21).
 *
 * Two outcomes and no third. Either we hand over another card of the same
 * brand and denomination, in which case **no money moves at all** — the
 * customer already paid for exactly what they are finally getting — or we
 * have none left and refund them.
 *
 * The refund is a compensating journal, never an edit: PRD §5 rule 1 has no
 * exception for a correction, and "an admin fixed a balance" is the one
 * entry a ledger can never explain afterwards.
 *
 * **At the rate frozen on the original order**, never today's. The customer
 * paid 4.95 USDT for a ₹495 card at the rate that morning; refunding ₹495 at
 * this afternoon's rate would hand them a different number of dollars than
 * they spent, and whichever way the rate moved, somebody is wrong.
 */
@Injectable()
export class ReplacementService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly vault: VaultClaimer,
    private readonly posting: PostingService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
  ) {}

  async replace(
    orderId: string,
    actorId: string,
    reason: string,
    now: number = Date.now(),
  ): Promise<ReplacementOutcome> {
    const trimmedActor = actorId?.trim();
    if (!trimmedActor) {
      throw new BadRequestException('A replacement needs an actorId.');
    }
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
      // The same rule every privileged action in this codebase carries: an
      // audit row that explains nothing looks like oversight while providing
      // none.
      throw new BadRequestException(
        'A replacement needs a reason. Support reads this months later.',
      );
    }

    const outcome = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(schema.giftCardOrder)
        .where(eq(schema.giftCardOrder.id, orderId))
        .limit(1)
        .for('update');
      if (!order) throw new NotFoundException('That order does not exist.');

      if (order.status !== 'COMPLETED') {
        throw new ConflictException(
          'Only a completed order has a code to replace.',
        );
      }
      // Only our own stock. Each other source has its own answer and its
      // own journal, and using this one would post the wrong compensating
      // entry: a vault sale credited REVENUE with the whole payment, so
      // refunding it debits REVENUE — but a tier 3 sale credited the
      // *merchant*, and refunding that out of REVENUE would have the
      // platform pay while the desk kept its payout.
      if (order.source === 'PROVIDER') {
        throw new ConflictException(
          'This card came from the provider. Raise it with them rather than replacing it from our stock.',
        );
      }
      if (order.source === 'MERCHANT') {
        throw new ConflictException(
          'This card was sourced by a merchant desk. It has its own complaint path, which is paid out of that desk’s bond.',
        );
      }

      // The card currently serving this order — found by the predicate the
      // schema comment names, because a card pulled back for an earlier
      // complaint keeps its `soldOrderId` and moves to VOIDED.
      const [dead] = await tx
        .select()
        .from(schema.vaultCard)
        .where(
          and(
            eq(schema.vaultCard.soldOrderId, orderId),
            eq(schema.vaultCard.status, 'SOLD'),
          ),
        )
        .limit(1)
        .for('update');
      if (!dead) {
        throw new ConflictException(
          'No live card is recorded against this order, so there is nothing to replace.',
        );
      }

      await tx
        .update(schema.vaultCard)
        .set({
          status: 'VOIDED',
          voidedAt: new Date(now),
          voidReason: trimmedReason,
          updatedAt: new Date(now),
        })
        .where(eq(schema.vaultCard.id, dead.id));

      // Claimed through the same path a sale uses, so it obeys the same
      // expiry floor and the same earliest-expiry-first ordering — a
      // replacement must not quietly hand over stock a purchase would have
      // refused.
      const replacement = await this.vault.claim(
        tx,
        dead.brandId,
        order.faceValueInr,
        now,
      );

      if (replacement) {
        await tx
          .update(schema.vaultCard)
          .set({
            status: 'SOLD',
            soldOrderId: orderId,
            updatedAt: new Date(now),
          })
          .where(eq(schema.vaultCard.id, replacement.id));

        await tx
          .update(schema.giftCardOrder)
          .set({
            secretCiphertext: replacement.secret.ciphertext,
            secretNonce: replacement.secret.nonce,
            secretTag: replacement.secret.tag,
            secretKeyId: replacement.secret.keyId,
            updatedAt: new Date(now),
          })
          .where(eq(schema.giftCardOrder.id, orderId));

        await this.notifications.post(
          {
            userId: order.userId,
            type: 'GIFT_CARD',
            title: 'Your replacement gift card is ready',
            body: `We have replaced the code on your ${order.productName} ${order.packLabel}. Open My Vouchers to reveal your code securely.`,
            email: true,
          },
          tx,
        );

        return {
          outcome: { kind: 'REPLACED' as const, cardId: replacement.id },
          deadCardId: dead.id,
        };
      }

      // Nothing left to give. Rule 21's other half.
      const amount = usdt(order.usdtAmount);
      await this.posting.post(
        {
          idempotencyKey: `giftcard-replace-refund:${orderId}`,
          memo: `gift card replacement refund ${order.productName} ${order.packLabel}`,
          lines: nonZero([
            leg(order.accountId, 'AVAILABLE', 'CREDIT', amount),
            platformLeg('REVENUE', 'DEBIT', amount),
          ]),
        },
        tx,
      );

      await tx
        .update(schema.giftCardOrder)
        .set({
          status: 'FAILED',
          errorCode: 'DEAD_CODE_NO_REPLACEMENT',
          updatedAt: new Date(now),
        })
        .where(eq(schema.giftCardOrder.id, orderId));

      await this.notifications.post(
        {
          userId: order.userId,
          type: 'GIFT_CARD',
          title: 'Your gift card has been refunded',
          body: `We could not replace the code on your ${order.productName} ${order.packLabel}, so we have refunded ${order.usdtAmount} USDT — the exact amount you paid.`,
          email: true,
        },
        tx,
      );

      return {
        outcome: {
          kind: 'REFUNDED' as const,
          usdtAmount: order.usdtAmount,
          rateInr: order.rateInr,
        },
        deadCardId: dead.id,
      };
    });

    // After the transaction commits, never inside it — the pattern `b57ec8f`
    // established: an audit row in a transaction that rolls back records
    // something that never happened.
    await this.audit.record({
      actorId: trimmedActor,
      action: 'GIFT_CARD_REPLACEMENT',
      entity: 'gift_card_order',
      entityId: orderId,
      reason: trimmedReason,
      newValue: {
        deadCardId: outcome.deadCardId,
        ...(outcome.outcome.kind === 'REPLACED'
          ? { replacementCardId: outcome.outcome.cardId }
          : { refundedUsdt: outcome.outcome.usdtAmount }),
      },
    });

    return outcome.outcome;
  }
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

/** REVENUE belongs to no user wallet, so it carries no accountId. */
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
