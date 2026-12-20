import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gt,
  ilike,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../db/schema';
import { isUniqueViolation } from '../db/pg-errors';
import { AuditService } from '../audit/audit.service';
import { DRIZZLE } from '../ledger/account.service';
import { Decimal, inr, inrString } from '../money/money';
import {
  fixedSettings,
  type SettingsReader,
} from '../settings/platform-settings';
import type { BrandRow } from './brand-registry.service';
import { BrandRegistryService } from './brand-registry.service';
import { CatalogueService } from './catalogue.service';
import { CODE_FINGERPRINT, CodeFingerprint } from './code-fingerprint';
import { SecretBox } from './secret-box';
import { assertNotAboveProvider, defaultSellPriceInr } from './vault-pricing';
export type { ClaimedCard } from './vault.port';
import type { ClaimedCard, VaultOption } from './vault.port';

/**
 * The one method `housekeep` needs from `NotificationService`, narrowed so
 * the vault does not depend on the whole of it.
 */
export interface NotificationPoster {
  post(input: {
    userId: string;
    type: 'GIFT_CARD';
    title: string;
    body: string;
  }): Promise<void>;
}

/** The default: a vault wired without a notifier simply does not warn. */
const silentNotifications: NotificationPoster = {
  post: () => Promise.resolve(),
};

/**
 * What the vault could actually sell right now, counted: `claim`'s own
 * predicate, defined once. Both the low-stock warning and the admin brand
 * list count with it, because a warning that disagreed with what a customer
 * can buy would be worse than no warning at all.
 */
function sellableCount(floorAt: Date): SQL<number> {
  return sql<number>`count(${schema.vaultCard.id}) filter (
    where ${schema.vaultCard.status} = 'AVAILABLE'
      and (${schema.vaultCard.expiresAt} is null
           or ${schema.vaultCard.expiresAt} > ${floorAt})
  )::int`;
}

/** One millisecond day, for converting `giftcard.expiryFloorDays` into a cutoff instant. */
const DAY_MS = 24 * 60 * 60 * 1000;

type Db = NodePgDatabase<typeof schema>;

export interface LoadBatchInput {
  brandSlug: string;
  /**
   * Only used when `brandSlug` names a brand this registry has never seen.
   * Ignored for an existing brand — renaming through this route would bypass
   * `BrandRegistryService.syncFromCatalogue`'s own "never recolour, never
   * delete" rules.
   */
  brandName?: string;
  brandCategory?: string;
  faceValueInr: string;
  costInr: string;
  /** Omitted means the rule 17 default. */
  priceInr?: string;
  /** ISO date. Null (or omitted) is a card with no expiry. */
  expiresAt?: string | null;
  /** One `code,pin` per line. The pin is optional — plenty of brands issue none. */
  codes: string;
  actorId: string;
}

export interface LoadReport {
  batchId: string;
  loaded: number;
  priceInr: string;
  rejected: { line: number; reason: string }[];
}

/** Derived from the Drizzle enum rather than hand-copied — see enums.ts. */
export type VaultCardStatus =
  (typeof schema.vaultCardStatus.enumValues)[number];

/**
 * Task 6: the admin list, and what `voidCard` hands back. No cost, price or
 * margin field exists on this type — Rule 18 by construction, the same way
 * `publicGiftCardOrder` in `purchase.service.ts` lists the safe fields
 * rather than deleting the unsafe one, so a column added later is excluded
 * by default rather than leaked by default.
 */
export interface PublicVaultCard {
  id: string;
  /** The card's own VLT code; what the vault list shows in place of `id`. */
  displayId: string;
  brandSlug: string;
  brandName: string;
  faceValueInr: string;
  /** Up to the first 4 characters, then dashes. Never the whole code — see `maskCode`. */
  codeMasked: string;
  hasPin: boolean;
  expiresAt: string | null;
  status: VaultCardStatus;
  exposedAt: string | null;
  soldOrderId: string | null;
  /** The sold order's GFT code. Null while the card is unsold. */
  soldOrderDisplayId: string | null;
  createdAt: string;
}

/** Rule 18: attached only for a caller `hasRole`'d SUPER_ADMIN, never SUPPORT. */
export interface VaultMoney {
  costInr: string;
  priceInr: string;
  marginInr: string;
}

export interface VaultListFilter {
  brandSlug?: string;
  status?: VaultCardStatus;
  /**
   * Page bounds. Omitted means every matching row, which is what the
   * internal callers want and what an unbounded HTTP read must never be —
   * `StoreController.vaultList` always supplies them.
   */
  limit?: number;
  offset?: number;
  /** Matched against the brand's name or slug, case-insensitively. */
  q?: string;
  /**
   * Never read from the request by the caller of this service — see
   * `StoreController.vaultList`'s own comment on why `withMoney` is derived
   * from `hasRole`, not from a query string.
   */
  withMoney: boolean;
}

export interface VaultListResult {
  cards: (PublicVaultCard & Partial<VaultMoney>)[];
  /**
   * Every row the filter matched, not the page `cards` holds — the count
   * pages the table and the sum fills the stock tile. Face value is on
   * every card a SUPPORT agent can already read, so unlike `totals` this
   * is not privileged; it is still money, so Postgres sums it and it
   * crosses the boundary as a string.
   */
  summary: VaultSummary;
  /** Present only when `withMoney` was true. Figures are SQL `sum(...)`. */
  totals?: VaultMoney;
}

export interface VaultSummary {
  count: number;
  faceValueInr: string;
}

/** A registry brand with what the vault could actually sell of it right now. */
export type BrandWithStock = BrandRow & { sellable: number };

/**
 * Task 7's answer to `claim`: the card the caller's transaction now holds a
 * row lock on, not yet marked `SOLD` — that belongs to whichever purchase
 * flow (Task 8) knows the order id to stamp on it, inside the same
 * transaction this call was handed. `secret` is copied onto the order
 * exactly as sealed; nothing here ever calls `SecretBox.open` (rule 15).
 */

/**
 * One row joined to its brand — the shape every read path below this point
 * starts from, whether it feeds the list, a void or a reveal.
 */
interface VaultCardWithBrand {
  id: string;
  brandSlug: string;
  brandName: string;
  faceValueInr: string;
  priceInr: string;
  costInr: string;
  codeMasked: string;
  hasPin: boolean;
  secretCiphertext: string;
  secretNonce: string;
  secretTag: string;
  secretKeyId: string;
  expiresAt: Date | null;
  status: VaultCardStatus;
  exposedAt: Date | null;
  soldOrderId: string | null;
  createdAt: Date;
}

interface ParsedLine {
  code: string;
  pin: string | null;
}

type LineResult =
  { ok: true; value: ParsedLine } | { ok: false; reason: string };

/**
 * A length bound only — never a shape. Distributors issue PINs in varied
 * formats, some with hyphens or other separators, and nothing in the brief,
 * the schema (`pin` is plain `text`) or the PRD backs a narrower rule. A
 * comma or a newline can never reach this value regardless: the 2-field
 * split above and the batch's own line split both already consumed those.
 * This bound exists only to catch an unreasonably long field that slipped
 * past the 2-field check as something other than a pin.
 */
const MAX_PIN_LENGTH = 64;

/**
 * Loading the vault's own voucher stock in bulk (docs/decisions/
 * 2026-12-10-own-inventory-enters-the-store.md).
 *
 * One paste, one transaction, one audit row — but a single bad line never
 * sinks the batch. Each line is attempted in its own `SAVEPOINT` (a nested
 * Drizzle `transaction()` call inside the outer one), so a line that trips
 * `vault_card_fingerprint_key`'s unique index rolls back to just before that
 * insert and the loop continues; nothing else the batch already committed is
 * undone. That unique index — not a pre-read — is what actually catches a
 * duplicate: a pre-read of "is this code already here" loses a race the
 * moment a timed-out paste is resubmitted while the first attempt is still
 * mid-flight, which is the exact failure this task exists to close off.
 *
 * Rule 18: no journal is posted here and no money moves. `costInr` lands on
 * each row as metadata, same as `giftCardOrder.providerCostInr`, and never
 * rides along in the report or the audit entry this writes.
 *
 * Rule 17: the sell price defaults to the provider's current price for this
 * brand and face value — read once, via `CatalogueService.browse()`, before
 * any line is touched, never re-read per line — and may never be priced
 * above it. `null` (no `productId`, or a face value the provider does not
 * carry) lifts that ceiling entirely; see `vault-pricing.ts`.
 */
@Injectable()
export class VaultService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly registry: BrandRegistryService,
    private readonly catalogue: CatalogueService,
    private readonly secretBox: SecretBox,
    @Inject(CODE_FINGERPRINT) private readonly fingerprint: CodeFingerprint,
    private readonly audit: AuditService,
    private readonly settings: SettingsReader = fixedSettings(),
    /**
     * Only the daily housekeeping run uses this — it is the one thing the
     * vault does that has to tell somebody. Defaulted so that the suites
     * built around loading, claiming and revealing need not construct a
     * notification service to exercise paths that never notify.
     */
    private readonly notifications: NotificationPoster = silentNotifications,
  ) {}

  async loadBatch(input: LoadBatchInput): Promise<LoadReport> {
    const actorId = input.actorId?.trim();
    if (!actorId) {
      throw new BadRequestException('A vault load needs an actorId.');
    }

    const brandSlug = input.brandSlug?.trim();
    if (!brandSlug) {
      throw new BadRequestException('A vault load needs a brandSlug.');
    }

    // All money, parsed and refused as a 400 before anything else runs —
    // `inr()` throws a bare RangeError on sub-paisa or malformed input,
    // which is not an HttpException, so left uncaught it would surface as a
    // platform-fault 500 instead of the operator's own typo. `priceInr`,
    // when supplied, does not depend on the brand or the provider's price at
    // all, so it is parsed here too rather than after `resolveBrand` has
    // already had a chance to create a brand row for a batch that is about
    // to be refused anyway.
    const faceValueInr = this.parseMoney(input.faceValueInr, 'face value');
    const costInr = this.parseMoney(input.costInr, 'cost');
    const suppliedPriceInr =
      input.priceInr !== undefined
        ? this.parseMoney(input.priceInr, 'price')
        : null;
    const expiresAt = this.parseExpiry(input.expiresAt);

    const brand = await this.resolveBrand(
      brandSlug,
      input.brandName,
      input.brandCategory,
    );

    // Once per batch, never per line.
    const providerPriceInr = await this.providerPriceFor(
      brand.productId,
      faceValueInr,
    );

    const priceInr =
      suppliedPriceInr ??
      inr(defaultSellPriceInr(providerPriceInr, inrString(faceValueInr)));

    assertNotAboveProvider(inrString(priceInr), providerPriceInr);

    const batchId = randomUUID();
    // A textarea paste commonly ends with a trailing newline, which splits
    // into one extra empty line; dropped here so it is not reported as a
    // spurious "blank code" rejection. A blank line anywhere else in the
    // paste is still exactly that — a line the operator must account for.
    const rawLines = input.codes.split(/\r?\n/);
    const lines =
      rawLines.length > 1 && rawLines[rawLines.length - 1] === ''
        ? rawLines.slice(0, -1)
        : rawLines;
    const rejected: { line: number; reason: string }[] = [];
    let loaded = 0;

    await this.db.transaction(async (tx) => {
      for (let i = 0; i < lines.length; i += 1) {
        const lineNo = i + 1;
        const parsed = parseLine(lines[i]);
        if (!parsed.ok) {
          rejected.push({ line: lineNo, reason: parsed.reason });
          continue;
        }

        const { code, pin } = parsed.value;
        try {
          // A nested `transaction()` call on an in-flight transaction opens
          // a SAVEPOINT rather than a second transaction (drizzle-orm's
          // node-postgres session) — so a unique-violation here rolls back
          // only this one insert, not the whole batch.
          await tx.transaction(async (savepoint) => {
            const sealed = this.secretBox.seal(JSON.stringify({ code, pin }));
            await savepoint.insert(schema.vaultCard).values({
              brandId: brand.id,
              faceValueInr: inrString(faceValueInr),
              priceInr: inrString(priceInr),
              costInr: inrString(costInr),
              secretCiphertext: sealed.ciphertext,
              secretNonce: sealed.nonce,
              secretTag: sealed.tag,
              secretKeyId: sealed.keyId,
              fingerprint: this.fingerprint.of(code),
              // Written once, here, while the plaintext is already in hand
              // and about to be sealed — never derived later by decrypting.
              // `list()` reads these two columns and never calls
              // `SecretBox.open`; that stays `reveal()`'s alone (rule 15).
              codeMasked: maskCode(code),
              hasPin: pin !== null,
              expiresAt,
              batchId,
            });
          });
          loaded += 1;
        } catch (err) {
          if (isUniqueViolation(err)) {
            rejected.push({
              line: lineNo,
              reason: 'this code is already in the vault',
            });
            continue;
          }
          throw err;
        }
      }
    });

    // Outside the batch transaction, same as `PurchaseService.buy`'s own
    // audit write — an append-only record of what happened, not itself part
    // of what must roll back together. No code, no pin, ever: rule 15.
    await this.audit.record({
      actorId,
      action: 'VAULT_LOAD_BATCH',
      entity: 'vault_card_batch',
      entityId: batchId,
      reason: 'operator loaded voucher stock into the vault',
      newValue: {
        brandSlug: brand.slug,
        faceValueInr: inrString(faceValueInr),
        priceInr: inrString(priceInr),
        loaded,
        rejected: rejected.length,
      },
    });

    return { batchId, loaded, priceInr: inrString(priceInr), rejected };
  }

  /**
   * The admin list (Task 6). `withMoney` decides whether cost, price and
   * margin ride along per card and whether `totals` is computed at all —
   * the caller (`StoreController`) derives it from `hasRole`, never from a
   * client parameter, so this method trusts whatever it is handed.
   *
   * Hides `VOIDED` cards unless `status` explicitly asks for them: rule 19's
   * soft delete keeps the row forever, but the admin list is not where a
   * voided card's ghost reappears by default.
   */
  async list(filter: VaultListFilter): Promise<VaultListResult> {
    const conditions = this.listConditions(filter);

    const rows = await this.db
      .select({
        id: schema.vaultCard.id,
        displayId: schema.vaultCard.displayId,
        brandSlug: schema.storeBrand.slug,
        brandName: schema.storeBrand.name,
        faceValueInr: schema.vaultCard.faceValueInr,
        priceInr: schema.vaultCard.priceInr,
        costInr: schema.vaultCard.costInr,
        codeMasked: schema.vaultCard.codeMasked,
        hasPin: schema.vaultCard.hasPin,
        expiresAt: schema.vaultCard.expiresAt,
        status: schema.vaultCard.status,
        exposedAt: schema.vaultCard.exposedAt,
        soldOrderId: schema.vaultCard.soldOrderId,
        // A vault card is not an order, so its code has to come from the join.
        soldOrderDisplayId: schema.giftCardOrder.displayId,
        createdAt: schema.vaultCard.createdAt,
      })
      .from(schema.vaultCard)
      .innerJoin(
        schema.storeBrand,
        eq(schema.storeBrand.id, schema.vaultCard.brandId),
      )
      // Left, not inner: an unsold card has no order and must still be listed.
      .leftJoin(
        schema.giftCardOrder,
        eq(schema.giftCardOrder.id, schema.vaultCard.soldOrderId),
      )
      .where(and(...conditions))
      // `id` is the tiebreaker, not decoration: a whole pasted batch shares
      // one `createdAt`, and without it Postgres is free to order those rows
      // differently per query — an operator paging a batch would see one
      // card twice and another not at all.
      .orderBy(desc(schema.vaultCard.createdAt), desc(schema.vaultCard.id))
      .limit(filter.limit ?? Number.MAX_SAFE_INTEGER)
      .offset(filter.offset ?? 0);

    const cards = rows.map((row) => {
      const card: PublicVaultCard & Partial<VaultMoney> = this.toPublicCard(
        row,
        { slug: row.brandSlug, name: row.brandName },
      );
      if (filter.withMoney) {
        card.costInr = row.costInr;
        card.priceInr = row.priceInr;
        card.marginInr = inrString(inr(row.priceInr).minus(inr(row.costInr)));
      }
      return card;
    });

    // Summed by Postgres, as strings — never by adding up the per-row
    // figures above in JavaScript (PRD §5.1). One aggregate over the same
    // `where` conditions as the list query, so a filtered list's counts and
    // totals describe exactly the rows the filter matched — and the rows it
    // matched, not the page that was returned, which is what pages the
    // table.
    const [aggregate] = await this.db
      .select({
        count: sql<number>`count(*)::int`,
        faceValueInr: sql<string>`coalesce(sum(${schema.vaultCard.faceValueInr}), 0)::numeric(20,2)::text`,
        costInr: sql<string>`coalesce(sum(${schema.vaultCard.costInr}), 0)::numeric(20,2)::text`,
        priceInr: sql<string>`coalesce(sum(${schema.vaultCard.priceInr}), 0)::numeric(20,2)::text`,
        marginInr: sql<string>`coalesce(sum(${schema.vaultCard.priceInr} - ${schema.vaultCard.costInr}), 0)::numeric(20,2)::text`,
      })
      .from(schema.vaultCard)
      .innerJoin(
        schema.storeBrand,
        eq(schema.storeBrand.id, schema.vaultCard.brandId),
      )
      .where(and(...conditions));

    const summary: VaultSummary = {
      count: aggregate.count,
      faceValueInr: aggregate.faceValueInr,
    };

    // Rule 18 is enforced at the attach, exactly as it is per row above:
    // the money sums are computed for every caller and handed to none but
    // a SUPER_ADMIN.
    if (!filter.withMoney) {
      return { cards, summary };
    }

    return {
      cards,
      summary,
      totals: {
        costInr: aggregate.costInr,
        priceInr: aggregate.priceInr,
        marginInr: aggregate.marginInr,
      },
    };
  }

  /**
   * The registry, with the sellable count the low-stock threshold is
   * compared against — so a screen offering to change that threshold can
   * show what it is being compared to. "Sellable" is `claim`'s own
   * predicate, read through the one query `warnOnLowStock` also uses.
   */
  async brandsWithStock(now: number = Date.now()): Promise<BrandWithStock[]> {
    const floorAt = await this.expiryFloorAt(now);
    const [brands, sellable] = await Promise.all([
      this.registry.list(),
      this.sellableCountsByBrand(floorAt),
    ]);
    return brands.map((brand) => ({
      ...brand,
      sellable: sellable.get(brand.id) ?? 0,
    }));
  }

  /**
   * Sellable stock per brand id: `AVAILABLE` and outside the expiry floor,
   * the same predicate `claim` applies, so nothing built on this can
   * promise a card the store would refuse to serve. A brand with no rows at
   * all is absent from the map rather than zero — its callers default.
   */
  private async sellableCountsByBrand(
    floorAt: Date,
  ): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        brandId: schema.storeBrand.id,
        sellable: sql<number>`${sellableCount(floorAt)}`,
      })
      .from(schema.storeBrand)
      .leftJoin(
        schema.vaultCard,
        eq(schema.vaultCard.brandId, schema.storeBrand.id),
      )
      .groupBy(schema.storeBrand.id);

    return new Map(rows.map((row) => [row.brandId, row.sellable]));
  }

  /**
   * Rule 19's soft delete: a card that never sold is voided, not removed —
   * the row stays exactly where it was, flipped to `VOIDED` with a reason
   * and a timestamp. A `SOLD` card is refused outright: that row is a
   * customer's purchase history, and no amount of admin tidying may touch
   * it.
   */
  async voidCard(
    id: string,
    actorId: string,
    reason: string,
  ): Promise<PublicVaultCard> {
    const trimmedActorId = actorId?.trim();
    if (!trimmedActorId) {
      throw new BadRequestException('Voiding a card needs an actorId.');
    }
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
      throw new BadRequestException('Voiding a card needs a reason.');
    }

    const existing = await this.findById(id);
    if (!existing) {
      throw new NotFoundException('That vault card does not exist.');
    }
    if (existing.status !== 'AVAILABLE') {
      throw new ConflictException(
        existing.status === 'SOLD'
          ? 'A sold card is never voided (rule 19) — its row stays exactly as the sale left it.'
          : `Only an AVAILABLE card can be voided; this one is already ${existing.status}.`,
      );
    }

    // `eq(status, 'AVAILABLE')` rather than trusting the read above: nothing
    // else mutates `vault_card.status` concurrently yet, but the claim this
    // plan's Task 7 adds will, and the up-front check above is already
    // stale by the time this statement runs. The database's own row, not a
    // moment-old read, is what actually decides this here. `AVAILABLE`
    // specifically, not merely "not SOLD" — an already-`VOIDED` card must
    // not be re-voidable, which would overwrite its original `voidedAt`/
    // `voidReason` and write a second, misleading audit row.
    const [row] = await this.db
      .update(schema.vaultCard)
      .set({
        status: 'VOIDED',
        voidedAt: new Date(),
        voidReason: trimmedReason,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.vaultCard.id, id),
          eq(schema.vaultCard.status, 'AVAILABLE'),
        ),
      )
      .returning();

    if (!row) {
      throw new ConflictException(
        "This card's status changed before the void could be applied — reload and check it again.",
      );
    }

    // Written only once the update is confirmed to have actually happened —
    // an audit row claiming a void that the race above refused would be a
    // false record, worse than none at all.
    await this.audit.record({
      actorId: trimmedActorId,
      action: 'VAULT_CARD_VOID',
      entity: 'vault_card',
      entityId: id,
      reason: trimmedReason,
    });

    // `soldOrderDisplayId: null` is a statement, not a filler: `voidCard`
    // refuses a SOLD card above, so a card arriving here has no order to name.
    return this.toPublicCard(
      { ...row, soldOrderDisplayId: null },
      { slug: existing.brandSlug, name: existing.brandName },
    );
  }

  /**
   * Rule 16: `SUPER_ADMIN`, a typed reason, an audit row, and the card
   * flagged `exposedAt` — but exposed is a flag, not a block. The honest
   * reason to reveal is checking a code that was typed wrong, and
   * quarantining the card for that would punish exactly the operator doing
   * the right thing, so `status` is never touched here and the card stays
   * sellable.
   *
   * Refuses a `SOLD` card: that code belongs to the customer who bought it
   * now, and `GET v1/store/orders/:id/code` is its own owner-only route.
   * Rule 19's soft-delete flag plays no part in that refusal either way —
   * it is the row's own `status` that decides it.
   */
  async reveal(
    id: string,
    actorId: string,
    reason: string,
  ): Promise<{ code: string; pin: string | null }> {
    const trimmedActorId = actorId?.trim();
    if (!trimmedActorId) {
      throw new BadRequestException('A reveal needs an actorId.');
    }
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
      throw new BadRequestException('A reveal needs a reason.');
    }

    const existing = await this.findById(id);
    if (!existing) {
      throw new NotFoundException('That vault card does not exist.');
    }
    if (existing.status === 'SOLD') {
      throw new ConflictException(
        "A sold card's code belongs to its customer now — reveal it " +
          'through v1/store/orders/:id/code instead.',
      );
    }

    // Same race guard as `voidCard`: the up-front check above is already
    // stale by the time this statement runs, so the refusal is re-checked
    // against the live row, not the read taken a moment ago.
    const [row] = await this.db
      .update(schema.vaultCard)
      .set({ exposedAt: new Date(), updatedAt: new Date() })
      .where(
        and(eq(schema.vaultCard.id, id), ne(schema.vaultCard.status, 'SOLD')),
      )
      .returning();

    if (!row) {
      throw new ConflictException(
        "A sold card's code belongs to its customer now — reveal it " +
          'through v1/store/orders/:id/code instead.',
      );
    }

    // Written only once the update is confirmed to have actually happened.
    await this.audit.record({
      actorId: trimmedActorId,
      action: 'VAULT_CARD_REVEAL',
      entity: 'vault_card',
      entityId: id,
      reason: trimmedReason,
    });

    const opened = JSON.parse(
      this.secretBox.open({
        ciphertext: existing.secretCiphertext,
        nonce: existing.secretNonce,
        tag: existing.secretTag,
        keyId: existing.secretKeyId,
      }),
    ) as { code: string; pin: string | null };

    return { code: opened.code, pin: opened.pin };
  }

  /**
   * Task 7: the claim. Rule 20 — earliest expiry first, a card with no
   * expiry sorts last, and nothing inside `giftcard.expiryFloorDays` of its
   * expiry is eligible at all. The floor is read and applied here, in the
   * query itself, not only by the daily housekeeping job (Task 10): a card
   * crosses the floor at any hour, and a claim that trusted a once-a-day
   * sweep would sell a card inside the floor for up to 24 hours.
   *
   * One statement — `SELECT ... FOR UPDATE SKIP LOCKED` — and nothing else.
   * It never writes `status`: that belongs to the caller's own transaction,
   * once it knows the order id this card is settling (Task 8), because
   * only the caller is in a position to do that atomically with the
   * journal it posts. What this call guarantees instead is the one thing
   * rule 19's uniqueness actually rests on — the row lock. `FOR UPDATE`
   * takes an exclusive lock that a concurrent `claim` for the same brand
   * and denomination cannot also take; `SKIP LOCKED` is what stops that
   * concurrent caller from blocking on it, moving straight to the next
   * eligible row instead, so a losing bidder is never made to wait for a
   * winner it cannot see.
   *
   * Runs inside `tx`, the caller's own transaction — the same shape
   * `NotificationService.post` and `PostingService.post` take theirs in.
   * This method opens nothing of its own: the lock it takes is only ever
   * as good as the transaction that holds it, and a `claim` that opened a
   * second transaction would release that lock the moment it returned,
   * which is exactly the window two buyers would race through.
   */
  async claim(
    tx: Db,
    brandId: string,
    faceValueInr: string,
    now: number,
  ): Promise<ClaimedCard | null> {
    const floorAt = await this.expiryFloorAt(now);

    const result = await tx.execute<{
      id: string;
      brand_id: string;
      face_value_inr: string;
      price_inr: string;
      cost_inr: string;
      expires_at: Date | string | null;
      secret_ciphertext: string;
      secret_nonce: string;
      secret_tag: string;
      secret_key_id: string;
    }>(sql`
      SELECT id, brand_id, face_value_inr, price_inr, cost_inr, expires_at,
             secret_ciphertext, secret_nonce, secret_tag, secret_key_id
        FROM vault_card
       WHERE brand_id = ${brandId}
         AND face_value_inr = ${faceValueInr}
         AND status = 'AVAILABLE'
         AND (expires_at IS NULL OR expires_at > ${floorAt})
       ORDER BY expires_at ASC NULLS LAST, created_at ASC
       LIMIT 1
         FOR UPDATE SKIP LOCKED
    `);

    const row = result.rows[0];
    if (!row) return null;

    return {
      id: row.id,
      brandId: row.brand_id,
      faceValueInr: row.face_value_inr,
      priceInr: row.price_inr,
      costInr: row.cost_inr,
      expiresAt: row.expires_at ? new Date(row.expires_at) : null,
      secret: {
        ciphertext: row.secret_ciphertext,
        nonce: row.secret_nonce,
        tag: row.secret_tag,
        keyId: row.secret_key_id,
      },
    };
  }

  /**
   * Task 9's `VaultStockReader.stockFor` — one row per brand and
   * denomination, counting exactly the cards `claim` could serve right now
   * for it: `AVAILABLE` and outside the same expiry floor, never a card a
   * tile would advertise and a claim would then refuse. `priceInr` is the
   * cheapest eligible card for that denomination, so a merge against the
   * provider's own price (Task 9) never compares against a figure this
   * stock cannot actually sell at.
   */
  async stockFor(now: number): Promise<VaultOption[]> {
    const floorAt = await this.expiryFloorAt(now);

    const rows = await this.db
      .select({
        brandId: schema.storeBrand.id,
        brandSlug: schema.storeBrand.slug,
        // A brand the provider never carried has no catalogue product to
        // borrow a name or a category from, so both travel with the stock.
        brandName: schema.storeBrand.name,
        category: schema.storeBrand.category,
        faceValueInr: schema.vaultCard.faceValueInr,
        priceInr: sql<string>`min(${schema.vaultCard.priceInr})::numeric(20,2)::text`,
        available: sql<number>`count(*)::int`,
      })
      .from(schema.vaultCard)
      .innerJoin(
        schema.storeBrand,
        eq(schema.storeBrand.id, schema.vaultCard.brandId),
      )
      .where(
        and(
          eq(schema.vaultCard.status, 'AVAILABLE'),
          or(
            isNull(schema.vaultCard.expiresAt),
            gt(schema.vaultCard.expiresAt, floorAt),
          ),
        ),
      )
      .groupBy(
        schema.storeBrand.id,
        schema.storeBrand.slug,
        schema.storeBrand.name,
        schema.storeBrand.category,
        schema.vaultCard.faceValueInr,
      );

    return rows.map((row) => ({
      brandId: row.brandId,
      brandSlug: row.brandSlug,
      brandName: row.brandName,
      category: row.category,
      faceValueInr: row.faceValueInr,
      priceInr: row.priceInr,
      available: row.available,
    }));
  }

  /**
   * The daily sweep: mark what has gone past selling, and say so before a
   * brand runs out.
   *
   * **Marked, never destroyed.** An expired card keeps its row and its
   * sealed code, because an operator may still be able to return it to the
   * distributor and because rule 19 applies to every card in the vault, not
   * only the ones somebody chose to void. The claim query already refuses
   * these independently — the floor lives in the query as well as here, so
   * a card crossing it at noon stops selling at noon rather than at the
   * next 2am run. This sweep exists so that the *admin screens* and the
   * stock counts agree with what the claim would actually do.
   */
  async housekeep(
    now: number = Date.now(),
  ): Promise<{ expired: number; lowStockNotified: number }> {
    const floorAt = await this.expiryFloorAt(now);

    const expired = await this.db
      .update(schema.vaultCard)
      .set({ status: 'EXPIRED', updatedAt: new Date(now) })
      .where(
        and(
          eq(schema.vaultCard.status, 'AVAILABLE'),
          isNotNull(schema.vaultCard.expiresAt),
          lte(schema.vaultCard.expiresAt, floorAt),
        ),
      )
      .returning({ id: schema.vaultCard.id });

    return {
      expired: expired.length,
      lowStockNotified: await this.warnOnLowStock(now, floorAt),
    };
  }

  /**
   * One notification per `SUPER_ADMIN` per brand that has fallen to or below
   * its threshold — there is no role broadcast in the notification table, so
   * the fan-out happens here.
   *
   * `lowStockNotifiedAt` is what stops a daily sweep from sending the same
   * warning every morning for a month. It is cleared the moment stock rises
   * back above the threshold, so the *next* dip warns again rather than
   * staying silent because of a stamp set weeks ago.
   */
  private async warnOnLowStock(now: number, floorAt: Date): Promise<number> {
    const brands = await this.db
      .select({
        id: schema.storeBrand.id,
        name: schema.storeBrand.name,
        threshold: schema.storeBrand.lowStockThreshold,
        notifiedAt: schema.storeBrand.lowStockNotifiedAt,
        sellable: sql<number>`${sellableCount(floorAt)}`,
      })
      .from(schema.storeBrand)
      .leftJoin(
        schema.vaultCard,
        eq(schema.vaultCard.brandId, schema.storeBrand.id),
      )
      .groupBy(
        schema.storeBrand.id,
        schema.storeBrand.name,
        schema.storeBrand.lowStockThreshold,
        schema.storeBrand.lowStockNotifiedAt,
      );

    const admins = await this.superAdmins();
    let notified = 0;

    for (const brand of brands) {
      const low = brand.sellable <= brand.threshold;

      if (!low) {
        // Back above the line: forget that we ever warned, so the next dip
        // is heard.
        if (brand.notifiedAt !== null) {
          await this.db
            .update(schema.storeBrand)
            .set({ lowStockNotifiedAt: null, updatedAt: new Date(now) })
            .where(eq(schema.storeBrand.id, brand.id));
        }
        continue;
      }

      if (brand.notifiedAt !== null) continue; // already said so

      for (const adminId of admins) {
        await this.notifications.post({
          userId: adminId,
          type: 'GIFT_CARD',
          title: 'Vault stock is running low',
          body: `${brand.name} is down to ${brand.sellable} sellable card(s), at or below its threshold of ${brand.threshold}. Load more before it sells out.`,
        });
      }
      await this.db
        .update(schema.storeBrand)
        .set({ lowStockNotifiedAt: new Date(now), updatedAt: new Date(now) })
        .where(eq(schema.storeBrand.id, brand.id));
      notified += 1;
    }

    return notified;
  }

  /** There is no role broadcast in `notification`, so the fan-out is here. */
  private async superAdmins(): Promise<string[]> {
    const rows = await this.db
      .select({ userId: schema.userRole.userId })
      .from(schema.userRole)
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
      .where(eq(schema.role.name, 'SUPER_ADMIN'));
    return rows.map((r) => r.userId);
  }

  /** `now + giftcard.expiryFloorDays`, as the `Date` both `claim` and
   * `stockFor` compare `expires_at` against — read fresh every call, never
   * cached, so an admin's mid-day edit to the setting takes effect on the
   * very next claim rather than waiting for a restart. */
  private async expiryFloorAt(now: number): Promise<Date> {
    const floorDays = await this.settings.integer('giftcard.expiryFloorDays');
    return new Date(now + floorDays * DAY_MS);
  }

  /** `list`'s and `voidCard`'s shared `where`, built once so the list's rows
   * and its totals strip can never disagree about which cards they cover. */
  private listConditions(
    filter: VaultListFilter,
  ): (SQL<unknown> | undefined)[] {
    const conditions: (SQL<unknown> | undefined)[] = [];

    if (filter.status) {
      conditions.push(eq(schema.vaultCard.status, filter.status));
    } else {
      conditions.push(ne(schema.vaultCard.status, 'VOIDED'));
    }

    if (filter.brandSlug) {
      conditions.push(eq(schema.storeBrand.slug, filter.brandSlug));
    }

    const q = filter.q?.trim();
    if (q) {
      conditions.push(
        or(
          ilike(schema.storeBrand.name, `%${q}%`),
          ilike(schema.storeBrand.slug, `%${q}%`),
        ),
      );
    }

    return conditions;
  }

  /** One card, joined to its brand, by id — or null. */
  private async findById(id: string): Promise<VaultCardWithBrand | null> {
    const [row] = await this.db
      .select({
        id: schema.vaultCard.id,
        displayId: schema.vaultCard.displayId,
        brandSlug: schema.storeBrand.slug,
        brandName: schema.storeBrand.name,
        faceValueInr: schema.vaultCard.faceValueInr,
        priceInr: schema.vaultCard.priceInr,
        costInr: schema.vaultCard.costInr,
        codeMasked: schema.vaultCard.codeMasked,
        hasPin: schema.vaultCard.hasPin,
        // Still read here, not in `list()`: `reveal()` is the one caller of
        // `findById` that needs them, to open the secret after its own
        // guarded update succeeds.
        secretCiphertext: schema.vaultCard.secretCiphertext,
        secretNonce: schema.vaultCard.secretNonce,
        secretTag: schema.vaultCard.secretTag,
        secretKeyId: schema.vaultCard.secretKeyId,
        expiresAt: schema.vaultCard.expiresAt,
        status: schema.vaultCard.status,
        exposedAt: schema.vaultCard.exposedAt,
        soldOrderId: schema.vaultCard.soldOrderId,
        // A vault card is not an order, so its code has to come from the join.
        soldOrderDisplayId: schema.giftCardOrder.displayId,
        createdAt: schema.vaultCard.createdAt,
      })
      .from(schema.vaultCard)
      .innerJoin(
        schema.storeBrand,
        eq(schema.storeBrand.id, schema.vaultCard.brandId),
      )
      // Left, not inner: an unsold card has no order and must still be listed.
      .leftJoin(
        schema.giftCardOrder,
        eq(schema.giftCardOrder.id, schema.vaultCard.soldOrderId),
      )
      .where(eq(schema.vaultCard.id, id))
      .limit(1);

    return row ?? null;
  }

  /**
   * Reads the mask and the pin flag straight off the row — both written
   * once by `loadBatch`, at the moment the plaintext was already in hand
   * (see the insert in `loadBatch` and `maskCode` below). This never calls
   * `SecretBox.open`: that stays `reveal()`'s alone (rule 15), so neither
   * the admin list nor a void costs a decrypt, and nothing near this path
   * can ever leak a code through a future log line or error.
   */
  private toPublicCard(
    row: {
      id: string;
      displayId: string;
      faceValueInr: string;
      codeMasked: string;
      hasPin: boolean;
      expiresAt: Date | null;
      status: VaultCardStatus;
      exposedAt: Date | null;
      soldOrderId: string | null;
      soldOrderDisplayId: string | null;
      createdAt: Date;
    },
    brand: { slug: string; name: string },
  ): PublicVaultCard {
    return {
      id: row.id,
      displayId: row.displayId,
      brandSlug: brand.slug,
      brandName: brand.name,
      faceValueInr: row.faceValueInr,
      codeMasked: row.codeMasked,
      hasPin: row.hasPin,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      status: row.status,
      exposedAt: row.exposedAt ? row.exposedAt.toISOString() : null,
      soldOrderId: row.soldOrderId,
      soldOrderDisplayId: row.soldOrderDisplayId,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * An existing brand by slug, or — only when the caller supplied a name —
   * a brand new to this registry entirely, with `productId` left null.
   * Without this escape hatch a brand the provider does not sell could never
   * enter the vault, which is one of the two reasons the vault earns its
   * weight (docs/decisions/2026-12-10-own-inventory-enters-the-store.md).
   */
  private async resolveBrand(
    slug: string,
    name: string | undefined,
    category: string | undefined,
  ): Promise<BrandRow> {
    const existing = await this.registry.bySlug(slug);
    if (existing) return existing;

    const trimmedName = name?.trim();
    if (!trimmedName) {
      throw new BadRequestException(
        `No brand with slug "${slug}" exists yet. Supply brandName (and ` +
          'optionally brandCategory) to create it.',
      );
    }

    try {
      return await this.registry.createVaultOnly(
        slug,
        trimmedName,
        category?.trim() || 'Uncategorised',
      );
    } catch (err) {
      // Two batches naming the same brand-new slug can both pass the
      // `bySlug` read above before either insert commits. `store_brand`'s
      // own unique index on `slug` arbitrates; the loser reads the winner's
      // row back rather than letting a 500 escape from what is, for the
      // caller, a harmless race rather than a fault.
      if (isUniqueViolation(err)) {
        const winner = await this.registry.bySlug(slug);
        if (winner) return winner;
      }
      throw err;
    }
  }

  /**
   * The provider's current customer-facing price for this brand and face
   * value, or `null` when there is none to compare against: no `productId`
   * at all, or a face value this provider does not carry at that id. Reads
   * `CatalogueService.browse()` exactly once — the caller must call this
   * once per batch, never per line.
   */
  private async providerPriceFor(
    productId: number | null,
    faceValueInr: Decimal,
  ): Promise<string | null> {
    if (productId === null) return null;

    const { products } = await this.catalogue.browse();
    const product = products.find((p) => p.productId === productId);
    if (!product) return null;

    const pack = product.packs.find((p) =>
      inr(p.faceValueInr).eq(faceValueInr),
    );
    return pack ? pack.priceInr : null;
  }

  private parseMoney(value: string, label: string): Decimal {
    try {
      return inr(value);
    } catch {
      throw new BadRequestException(
        `"${value}" is not a rupee ${label}. Rupees carry at most 2 decimal places.`,
      );
    }
  }

  private parseExpiry(expiresAt: string | null | undefined): Date | null {
    if (expiresAt === undefined || expiresAt === null) return null;
    const date = new Date(expiresAt);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(
        `"${expiresAt}" is not a valid expiry date.`,
      );
    }
    return date;
  }
}

/**
 * The admin list's own partial reveal: up to the first 4 real characters,
 * so an operator scanning the list can match a card to "it starts with
 * AB12" in a support ticket without the whole bearer instrument ever
 * reaching the response. Capped at half the code's own length — never 4
 * flat — because `parseLine` enforces no minimum code length, and showing
 * 4-of-4 characters behind decorative dashes would disclose a short code
 * in full while calling itself a mask. At least 4 dashes always follow, so
 * the mask is never shorter than, or equal to, the code it stands for.
 */
function maskCode(code: string): string {
  const visible = code.slice(0, Math.min(4, Math.floor(code.length / 2)));
  const hiddenLength = Math.max(code.length - visible.length, 4);
  return `${visible}${'-'.repeat(hiddenLength)}`;
}

/**
 * One pasted line, validated on its own. Never echoes the line's own text
 * back in a rejection reason — the line is (or contains) a voucher code,
 * and rule 15 holds for a rejected line exactly as it does for a loaded one.
 */
function parseLine(raw: string): LineResult {
  const fields = raw.split(',');
  if (fields.length > 2) {
    return { ok: false, reason: 'more than 2 comma-separated fields' };
  }

  const code = fields[0]?.trim() ?? '';
  if (!code) {
    return { ok: false, reason: 'blank code' };
  }

  // Validated the same way `code` is above: present-or-absent, and
  // non-blank when present. No format rule — see `MAX_PIN_LENGTH`'s comment.
  const rawPin = fields[1]?.trim() ?? '';
  const pin = rawPin === '' ? null : rawPin;
  if (pin !== null && pin.length > MAX_PIN_LENGTH) {
    return {
      ok: false,
      reason: `malformed pin: longer than ${MAX_PIN_LENGTH} characters`,
    };
  }

  return { ok: true, value: { code, pin } };
}
