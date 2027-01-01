import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Logger,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { AdminGuard, RequiresAdmin } from '../auth/v1/admin.guard';
import { MoneyGateGuard, RequiresMoneyGate } from '../auth/v1/money-gate.guard';
import { hasRole } from '../auth/v1/roles';
import { RequiresStaff, StaffGuard } from '../auth/v1/staff.guard';
import { ok, pageOffset, pageSize } from '../common/http';
import { IdempotencyKey } from '../common/idempotency.decorator';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import { V1AuthGuard } from '../v1/v1-auth.guard';
import { AuditService } from '../audit/audit.service';
import { BrandRegistryService } from './brand-registry.service';
import { ENGINE_ADMIN, type EngineAdminClient } from './engine-admin.client';
import { owesCode, toDeliveryType } from './fulfilment.port';
import { publicGiftCardOrder, PurchaseService } from './purchase.service';
import {
  nextIstMidnightIso,
  selectRecommendedProductIds,
  type ProductPopularity,
  type RankableProduct,
} from './recommendations';
import { ReplacementService } from './replacement.service';
import { errorName, StoreSettlementService } from './settlement.service';
import { SourcingService } from './sourcing.service';
import { SecretBox } from './secret-box';
import { StorefrontService } from './storefront.service';
import {
  AckAlertDto,
  BuyGiftCardDto,
  DeliverSourcedCardDto,
  ReplaceCardDto,
  ResolveComplaintDto,
  ImportAccountCookieDto,
  LoadVaultBatchDto,
  PauseEngineDto,
  ResolveHeldOrderDto,
  RevealVaultCardDto,
  SetMarginDto,
  SetVaultBrandLowStockThresholdDto,
  SyncCatalogueDto,
  ToggleProductDto,
  VoidVaultCardDto,
} from './store.dto';
import type { VaultCardStatus } from './vault.service';
import { VaultService } from './vault.service';
import { DisplayIdPipe } from '../common/display-id.pipe';

type Db = NodePgDatabase<typeof schema>;

/**
 * The digital store over HTTP
 * (docs/decisions/2026-12-05-phase-2-store-and-recharge.md).
 *
 * Every route sits behind `V1AuthGuard`. Buying, listing and revealing a
 * code additionally carry `MoneyGateGuard` + `@RequiresMoneyGate()` — the
 * same pairing `WalletV1Controller` uses — because all three move money or
 * hand back a bearer instrument (PRD §9.1). The admin queue is the opposite
 * split: `AdminGuard` + `@RequiresAdmin()` instead, because it moves no
 * money and SUPPORT is deliberately refused there.
 *
 * Every order this controller returns goes through `publicGiftCardOrder()`.
 * `advance()` and `pending()` (Task 8) hand back the raw `GiftCardOrder`
 * row, which carries `providerCostInr` and the four sealed `secret*`
 * columns — a bare `return row` anywhere here would serialise the cost book
 * straight into a response body.
 */
/**
 * The vault's page bounds. Loaded in whole distributor batches, so the table
 * only grows — a default page keeps an operator's first read cheap, and the
 * ceiling keeps a pasted `?limit=50000` from becoming one.
 */
const DEFAULT_VAULT_PAGE = 50;
const MAX_VAULT_PAGE = 200;

@ApiTags('store')
@Controller()
@UseGuards(V1AuthGuard)
export class StoreController {
  private readonly log = new Logger(StoreController.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly storefront: StorefrontService,
    private readonly sourcing: SourcingService,
    private readonly replacements: ReplacementService,
    private readonly purchases: PurchaseService,
    private readonly settlement: StoreSettlementService,
    private readonly secretBox: SecretBox,
    private readonly audit: AuditService,
    @Inject(ENGINE_ADMIN) private readonly engine: EngineAdminClient | null,
    private readonly vault: VaultService,
    private readonly registry: BrandRegistryService,
  ) {}

  @Get('v1/store/catalogue')
  async browse(@CurrentUser() user: AuthUser) {
    const { products, reachability, isStale } = await this.storefront.browse();
    // Vault-only brands carry no catalogue product id, so they cannot be
    // ranked against provider order history. They stay in `products` and
    // render as tiles; they are simply never spotlighted.
    const rankable = products.filter(
      (p): p is RankableProduct => p.productId !== null,
    );
    const recommendedProductIds =
      reachability === 'UNREACHABLE' || rankable.length === 0
        ? []
        : selectRecommendedProductIds(rankable, await this.recentPopularity());
    return ok({
      products: await this.withLastPlayerIds(user.sub, products),
      reachability,
      isStale,
      recommendedProductIds,
    });
  }

  /**
   * Server-computed quote for a custom-amount gift card on a product whose
   * provider reports `allowCustom: true`. Keeps all rupee/USDT math strictly
   * server-side (PRD §5.1) and returns the exact `optionId` and price strings
   * the purchase route echoes against.
   */
  @Get('v1/store/custom-quote')
  async customQuote(
    @Query('keyword') keyword?: string,
    @Query('amount') amount?: string,
  ) {
    const cleanKeyword = (keyword ?? '').trim().toLowerCase();
    const cleanAmount = (amount ?? '').trim();
    if (!cleanKeyword) {
      throw new BadRequestException('keyword is required.');
    }
    if (!/^\d+$/.test(cleanAmount)) {
      throw new BadRequestException('Enter a whole-rupee amount.');
    }
    const quote = await this.storefront.customQuote(cleanKeyword, cleanAmount);
    if (!quote) {
      throw new BadRequestException(
        'Custom amount is unavailable or outside the allowed min/max range for this brand.',
      );
    }
    return ok(quote);
  }

  /**
   * The player ID this customer last used for each game, offered back so they
   * need not retype it — retyping is where the one unrecoverable mistake in
   * this product happens, and the provider has no endpoint that would catch a
   * valid-but-wrong ID.
   *
   * Merged here rather than inside `CatalogueService` for two reasons: that
   * service holds a process-wide cache of the provider's catalogue, which must
   * never acquire a user-scoped field, and it has no database of its own.
   *
   * `COMPLETED` only. An ID that came back `INVALID_UID` is a known-bad value
   * and offering it would hand the customer back the mistake they already
   * made.
   */
  private async withLastPlayerIds<
    T extends { productId: number | null; requiresUid: boolean },
  >(
    userId: string,
    products: T[],
  ): Promise<(T & { lastGamingUid: string | null })[]> {
    // A vault-only brand carries no product id, and never carries
    // `requiresUid` either — the vault is vouchers only, permanently — so
    // the null case drops out here rather than being handled downstream.
    const wanted = products
      .filter((p) => p.requiresUid && p.productId !== null)
      .map((p) => p.productId as number);
    const lastByProduct = new Map<number, string>();

    if (wanted.length > 0) {
      const rows = await this.db
        .selectDistinctOn([schema.giftCardOrder.productId], {
          productId: schema.giftCardOrder.productId,
          gamingUid: schema.giftCardOrder.gamingUid,
        })
        .from(schema.giftCardOrder)
        .where(
          and(
            eq(schema.giftCardOrder.userId, userId),
            eq(schema.giftCardOrder.status, 'COMPLETED'),
            isNotNull(schema.giftCardOrder.gamingUid),
            inArray(schema.giftCardOrder.productId, wanted),
          ),
        )
        .orderBy(
          schema.giftCardOrder.productId,
          desc(schema.giftCardOrder.createdAt),
        );
      for (const row of rows) {
        // `inArray(..., wanted)` already excludes a null productId (SQL's
        // three-valued `IN` never matches NULL), so every row here has one.
        if (row.gamingUid && row.productId !== null) {
          lastByProduct.set(row.productId, row.gamingUid);
        }
      }
    }

    return products.map((p) => ({
      ...p,
      lastGamingUid:
        p.productId === null ? null : (lastByProduct.get(p.productId) ?? null),
    }));
  }

  /**
   * Today's Top 4 recommended gift cards, ranked server-side from recent
   * completed orders + a daily midnight-IST rotation over in-stock brands.
   */
  @Get('v1/store/recommendations')
  async recommendations() {
    const { products, reachability, isStale } = await this.storefront.browse();
    // Same filter as `browse` above, and for the same reason: a vault-only
    // brand has no catalogue product id to rank or to look back up.
    const rankable = products.filter(
      (p): p is RankableProduct => p.productId !== null,
    );
    const productIds =
      reachability === 'UNREACHABLE' || rankable.length === 0
        ? []
        : selectRecommendedProductIds(rankable, await this.recentPopularity(), {
            minCatalogueSizeForSpotlight: 1,
          });
    const byId = new Map(products.map((p) => [p.productId, p]));
    const recommended = productIds
      .map((id) => byId.get(id))
      .filter((p): p is (typeof products)[number] => p !== undefined);
    return ok({
      products: recommended,
      productIds,
      reachability,
      isStale,
      refreshesAt: nextIstMidnightIso(),
    });
  }

  private async recentPopularity(): Promise<ProductPopularity[]> {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000);
    const rows = await this.db
      .select({
        productId: schema.giftCardOrder.productId,
        orderCount: count(),
      })
      .from(schema.giftCardOrder)
      .where(
        and(
          eq(schema.giftCardOrder.status, 'COMPLETED'),
          gte(schema.giftCardOrder.createdAt, thirtyDaysAgo),
          // A vault-served order (store slice 3) has no catalogue product
          // id, and popularity here ranks catalogue products only.
          isNotNull(schema.giftCardOrder.productId),
        ),
      )
      .groupBy(schema.giftCardOrder.productId)
      .orderBy(desc(count()));

    return rows.map((row) => ({
      productId: row.productId as number,
      orderCount: Number(row.orderCount) || 0,
    }));
  }

  @Post('v1/store/orders')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async buy(
    @CurrentUser() user: AuthUser,
    @Body() dto: BuyGiftCardDto,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    const order = await this.purchases.buy({
      userId: user.sub,
      optionId: dto.optionId,
      sourcing: dto.sourcing,
      shownPriceInr: dto.shownPriceInr,
      shownUsdt: dto.shownUsdt,
      gamingUid: dto.gamingUid,
      idempotencyKey,
    });

    // The purchase only locks the money. Handing the row to the provider used
    // to wait for the polling sweep, so a card that Rooter can issue in about
    // half a minute sat untouched for up to a minute before checkout even
    // started — and a second purchase queued behind that same wait. Submit
    // now. A provider fault leaves the row PENDING for the sweep; it must not
    // undo a purchase that has already committed.
    if (order.status !== 'PENDING' || order.source !== 'PROVIDER') {
      return ok(order);
    }
    try {
      const started = await this.settlement.advance(order.id);
      return ok(publicGiftCardOrder(started));
    } catch (err) {
      this.log.error(
        `Gift card order ${order.id} could not be started (${errorName(err)}).`,
      );
      return ok(order);
    }
  }

  /**
   * Tier 3's merchant surface (docs/superpowers/specs/2026-12-15-giftcard-
   * tier3-merchant-sourcing-design.md).
   *
   * Every one of these is gated on `GIFT_CARD_SOURCE`, which is granted desk
   * by desk by an admin and to no role by default — the service checks it
   * rather than a decorator, because the refusal has to name the desk's own
   * approval rather than read as a missing login.
   */
  @Get('v1/merchant/giftcard/feed')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async sourcingFeed(@CurrentUser() user: AuthUser) {
    return ok(await this.sourcing.feed(user.sub, Date.now()));
  }

  /**
   * What this desk accepted and still owes a code for. Declared before the
   * `:id` routes so the literal path is never parsed as a display id.
   */
  @Get('v1/merchant/giftcard/accepted')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async acceptedSourcing(@CurrentUser() user: AuthUser) {
    return ok(await this.sourcing.mine(user.sub, Date.now()));
  }

  /**
   * What this desk has already finished — delivered or given up. Declared
   * before the `:id` routes so the literal path is never parsed as a
   * display id, for the same reason `accepted` is.
   */
  @Get('v1/merchant/giftcard/history')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async sourcingHistory(@CurrentUser() user: AuthUser) {
    return ok(await this.sourcing.history(user.sub));
  }

  @Post('v1/merchant/giftcard/:id/accept')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async acceptSourcing(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    await this.sourcing.accept(id, user.sub, idempotencyKey, Date.now());
    return ok({ accepted: id });
  }

  @Post('v1/merchant/giftcard/:id/deliver')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async deliverSourcing(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: DeliverSourcedCardDto,
    @IdempotencyKey() idempotencyKey: string,
  ) {
    await this.sourcing.deliver(
      id,
      user.sub,
      {
        code: dto.code,
        pin: dto.pin ?? null,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      },
      idempotencyKey,
      Date.now(),
    );
    return ok({ delivered: id });
  }

  /** Giving an order up early, rather than burning the customer's clock. */
  @Post('v1/merchant/giftcard/:id/cancel')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async cancelSourcing(@CurrentUser() user: AuthUser, @Param('id', DisplayIdPipe) id: string) {
    await this.sourcing.cancel(id, user.sub, Date.now());
    return ok({ cancelled: id });
  }

  /**
   * "This code does not work." Owner only, and only inside the complaint
   * window — it moves the order into the `MANUAL_REVIEW` queue slice 1
   * already built, and freezes the desk's bond for an admin.
   */
  @Post('v1/store/orders/:id/complaint')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async complain(@CurrentUser() user: AuthUser, @Param('id', DisplayIdPipe) id: string) {
    await this.sourcing.complain(id, user.sub, Date.now());
    return ok({ underReview: id });
  }

  /** The caller's own orders, newest first. Never a code — see the class doc. */
  @Get('v1/store/orders')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async orders(@CurrentUser() user: AuthUser) {
    const rows = await this.db
      .select({
        order: schema.giftCardOrder,
        expiresAt: schema.vaultCard.expiresAt,
      })
      .from(schema.giftCardOrder)
      .leftJoin(
        schema.vaultCard,
        and(
          eq(schema.vaultCard.soldOrderId, schema.giftCardOrder.id),
          eq(schema.vaultCard.status, 'SOLD'),
        ),
      )
      .where(eq(schema.giftCardOrder.userId, user.sub))
      .orderBy(desc(schema.giftCardOrder.createdAt));
    return ok(rows.map((r) => publicGiftCardOrder(r.order, r.expiresAt ?? null)));
  }

  /**
   * Reveals one order's code and PIN to its owner, one order at a time.
   *
   * An id that belongs to someone else answers 404, not 403: a 403 would
   * confirm the id exists for an account that is not the caller's, which is
   * itself a leak for a bearer instrument. A 409 covers the order existing
   * but not yet having a code to reveal — still settling, held for manual
   * review, or failed.
   */
  @Get('v1/store/orders/:id/code')
  @UseGuards(MoneyGateGuard)
  @RequiresMoneyGate()
  async reveal(@CurrentUser() user: AuthUser, @Param('id', DisplayIdPipe) id: string) {
    const [row] = await this.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.id, id))
      .limit(1);

    if (!row || row.userId !== user.sub) {
      throw new NotFoundException('That gift card order does not exist.');
    }
    // **A sealed secret is the authority on whether there is a code**, not
    // the player ID and not the delivery type. Settlement seals exactly what
    // the provider handed over, so a row holding a secret has something to
    // reveal no matter what else is on it.
    //
    // This used to refuse on `row.gamingUid !== null`, reading a player ID as
    // proof of a top-up. Rooter sells `free-fire-diamonds` as a Google Play
    // redeem code while still collecting a UID, so that test refused — for
    // good, since COMPLETED is terminal — the very codes it had just sealed,
    // and told the customer to go looking in a game nothing was sent to.
    const sealed =
      row.secretCiphertext && row.secretNonce && row.secretTag && row.secretKeyId
        ? {
            ciphertext: row.secretCiphertext,
            nonce: row.secretNonce,
            tag: row.secretTag,
            keyId: row.secretKeyId,
          }
        : null;

    if (!sealed) {
      // Nothing sealed. Either the delivery genuinely owed no code, or the
      // order has not settled — and those are different answers, so they get
      // different words. Saying "not finished settling yet" about a finished
      // top-up would read as a fault the customer should wait out.
      if (row.status === 'COMPLETED' && row.gamingUid !== null) {
        throw new ConflictException(
          `This was a game top-up, not a gift card: it was delivered straight to ${row.gamingUid}, so there is no code to reveal.`,
        );
      }
      throw new ConflictException(
        'That gift card has not finished settling yet.',
      );
    }
    if (row.status !== 'COMPLETED') {
      throw new ConflictException(
        'That gift card has not finished settling yet.',
      );
    }

    const opened = JSON.parse(this.secretBox.open(sealed)) as {
      code: string;
      pin: string;
    };

    const [liveCard] = await this.db
      .select({ expiresAt: schema.vaultCard.expiresAt })
      .from(schema.vaultCard)
      .where(
        and(
          eq(schema.vaultCard.soldOrderId, id),
          eq(schema.vaultCard.status, 'SOLD'),
        ),
      )
      .limit(1);

    return ok({
      code: opened.code,
      pin: opened.pin,
      expiresAt: liveCard?.expiresAt ? liveCard.expiresAt.toISOString() : null,
    });
  }

  /**
   * The `MANUAL_REVIEW` queue — orders the engine is holding, with the
   * customer's USDT still LOCKED because the card may yet be delivered.
   *
   * Resolution is `POST v1/admin/store/orders/:id/resolve` below. It used to
   * be impossible: the engine was a third party's deployment and we held no
   * admin secret for it. The engine is now ours.
   */
  /**
   * Rule 21: a customer says the code we sold them does not work.
   *
   * Replaces it from our own stock, or refunds at the rate frozen on the
   * original order when we have nothing left to give. Our own stock only —
   * a provider card is the provider's path and a merchant-sourced one is
   * paid out of that desk's bond.
   */
  @Post('v1/admin/store/orders/:id/replace')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async replaceCard(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: ReplaceCardDto,
  ) {
    return ok(await this.replacements.replace(id, user.sub, dto.reason));
  }

  @Get('v1/admin/store/held')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async held() {
    const rows = await this.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.status, 'MANUAL_REVIEW'))
      .orderBy(asc(schema.giftCardOrder.createdAt));
    return ok(
      rows.map((row) => ({
        ...publicGiftCardOrder(row),
        // The one field `publicGiftCardOrder` omits that an admin screen
        // legitimately needs: which account this held order belongs to.
        // Still no cost figure and no secret column.
        userId: row.userId,
      })),
    );
  }

  /**
   * The other half of that queue: a complaint about a **desk-sourced** code.
   *
   * `POST .../resolve` above is the engine's half and deliberately refuses
   * these — the engine cannot resolve an order the desks own. Without this
   * route the pair was incomplete in the one direction that costs money:
   * a complaint leaves the order `MANUAL_REVIEW` with the sourcing row still
   * `DELIVERED`, and `sweep`'s bond release requires the order to be
   * `COMPLETED`, so the desk's bond stayed frozen indefinitely and the
   * customer got no answer from anybody.
   *
   * `REFUND` makes the customer whole out of that bond and cancels the
   * order; `DISMISS` releases the bond and the order goes back to
   * `COMPLETED`. Both move money, and both are idempotent in the service on
   * `giftcard-tier3-complaint:<sourcing id>` plus the `bondReleasedAt`
   * guard — the same shape `replaceCard` relies on, which is why neither
   * carries an `Idempotency-Key` header.
   *
   * `AdminGuard` + `@RequiresAdmin()`, like every other mutation on this
   * queue: SUPPORT reads held orders but does not decide whose money the
   * bond becomes.
   */
  @Post('v1/admin/store/orders/:id/complaint')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async resolveSourcingComplaint(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: ResolveComplaintDto,
  ) {
    // The service writes the audit row itself, with the same actor and
    // reason, once the journal has actually posted — so there is no second
    // one here. Recording a decision before knowing it took effect is the
    // mistake `setVaultBrandLowStockThreshold` documents avoiding.
    await this.sourcing.resolveComplaint(
      id,
      user.sub,
      dto.outcome,
      dto.reason,
      Date.now(),
    );
    return ok({ resolved: id, outcome: dto.outcome });
  }

  // ---------------------------------------------------------------------
  // Store slice 3: the vault (Task 6).
  //
  // The two reads sit behind `StaffGuard` + `@RequiresStaff()` — a SUPPORT
  // account reads brands, stock, expiry and outcomes same as a SUPER_ADMIN
  // does. Every mutation, reveal included, sits behind `AdminGuard` +
  // `@RequiresAdmin()`: a reveal moves no money, but it hands over a bearer
  // instrument, which puts it with the mutations rather than the reads.
  // ---------------------------------------------------------------------

  /**
   * The admin list. `withMoney` is never a client parameter — neither a
   * query string nor a body field may influence it, because a SUPPORT
   * account appending `?withMoney=true` and reading what we paid a
   * distributor is exactly the leak rule 18 exists to prevent. It is
   * derived here, and only here, from the caller's own role.
   */
  @Get('v1/admin/store/vault')
  @UseGuards(StaffGuard)
  @RequiresStaff()
  async vaultList(
    @CurrentUser() user: AuthUser,
    @Query('brandSlug') brandSlug?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    if (
      status !== undefined &&
      !(schema.vaultCardStatus.enumValues as readonly string[]).includes(status)
    ) {
      throw new BadRequestException(`"${status}" is not a vault card status.`);
    }

    const withMoney = await hasRole(this.db, user.sub, 'SUPER_ADMIN');
    return ok(
      await this.vault.list({
        brandSlug,
        status: status as VaultCardStatus | undefined,
        q,
        withMoney,
        // Always bounded. The vault grows by whole distributor batches, so
        // an unpaged read of it is a table scan that only gets slower; the
        // `summary` the service returns counts what the page left behind.
        limit: pageSize(limit, DEFAULT_VAULT_PAGE, MAX_VAULT_PAGE),
        offset: pageOffset(offset),
      }),
    );
  }

  /**
   * Brands this registry knows, for the list's own filter — no money field,
   * and the sellable count each brand's low-stock threshold is compared
   * against, so a screen offering to change that threshold can show what it
   * is being measured against.
   */
  @Get('v1/admin/store/vault/brands')
  @UseGuards(StaffGuard)
  @RequiresStaff()
  async vaultBrands() {
    return ok(await this.vault.brandsWithStock());
  }

  /**
   * Loads a batch of our own voucher stock. `LoadReport.rejected` — the
   * per-line rejections with their line numbers and reasons — is the whole
   * point of the report, so it rides straight through to the operator
   * rather than being collapsed to a loaded count.
   */
  @Post('v1/admin/store/vault/batches')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async loadVaultBatch(
    @CurrentUser() user: AuthUser,
    @Body() dto: LoadVaultBatchDto,
  ) {
    return ok(
      await this.vault.loadBatch({
        brandSlug: dto.brandSlug,
        brandName: dto.brandName,
        brandCategory: dto.brandCategory,
        faceValueInr: dto.faceValueInr,
        costInr: dto.costInr,
        priceInr: dto.priceInr,
        expiresAt: dto.expiresAt,
        codes: dto.codes,
        actorId: user.sub,
      }),
    );
  }

  /** Rule 19's soft delete. Refuses a `SOLD` card. */
  @Post('v1/admin/store/vault/:id/void')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async voidVaultCard(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: VoidVaultCardDto,
  ) {
    return ok(await this.vault.voidCard(id, user.sub, dto.reason));
  }

  /**
   * Rule 16: opens an unsold card's sealed code for an operator — typically
   * to check one that was typed wrong on a support ticket. Flags the card
   * exposed but never blocks its sale, and refuses a `SOLD` card outright:
   * that code belongs to its buyer now, through their own
   * `GET v1/store/orders/:id/code`.
   */
  @Post('v1/admin/store/vault/:id/reveal')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async revealVaultCard(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: RevealVaultCardDto,
  ) {
    return ok(await this.vault.reveal(id, user.sub, dto.reason));
  }

  /** Per-brand low-stock threshold (Task 10's housekeeping reads this). */
  @Patch('v1/admin/store/vault/brands/:slug')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async setVaultBrandLowStockThreshold(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
    @Body() dto: SetVaultBrandLowStockThresholdDto,
  ) {
    // The mutation runs first — `setLowStockThreshold` 404s for an unknown
    // slug, and an audit row written before that check would be a
    // permanent, false record of a change that never happened. Audited
    // only once the update is confirmed to have actually taken effect,
    // same discipline as `VaultService.voidCard`/`reveal`.
    const brand = await this.registry.setLowStockThreshold(
      slug,
      dto.lowStockThreshold,
    );
    await this.audit.record({
      actorId: user.sub,
      action: 'VAULT_BRAND_LOW_STOCK_THRESHOLD_SET',
      entity: 'store_brand',
      entityId: slug,
      reason: dto.reason,
      newValue: { lowStockThreshold: dto.lowStockThreshold },
    });
    return ok(brand);
  }

  // ---------------------------------------------------------------------
  // The engine admin proxy.
  //
  // The browser never talks to the engine. Every control below forwards
  // through here so that three things hold that could not hold otherwise:
  // the admin secret stays on the server, `AdminGuard` decides who may press
  // the button, and an audit row is written before the engine is asked.
  // ---------------------------------------------------------------------

  /**
   * Resolves an order the engine is holding.
   *
   * **This route moves no money of ours, and that is deliberate.** The
   * engine's resolve fires its signed callback, and `settleFrom` is what
   * posts our COMPLETED or refund journal. Posting one here as well would
   * double-post against the same order. If the callback never arrives the
   * one-minute sweep finds it — see `docs/RUNBOOK.md`.
   */
  @Post('v1/admin/store/orders/:id/resolve')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async resolveHeldOrder(
    @CurrentUser() user: AuthUser,
    @Param('id', DisplayIdPipe) id: string,
    @Body() dto: ResolveHeldOrderDto,
  ) {
    const engine = this.requireEngine();

    const [row] = await this.db
      .select()
      .from(schema.giftCardOrder)
      .where(eq(schema.giftCardOrder.id, id))
      .limit(1);

    if (!row) {
      throw new NotFoundException('That gift card order does not exist.');
    }
    if (row.status !== 'MANUAL_REVIEW' || !row.providerOrderId) {
      // Anything else has either already settled or has not reached the
      // engine at all. Forwarding would be a request with no possible
      // effect, which reads as success and is worse than a refusal.
      throw new ConflictException(
        'Only an order the engine is holding for manual review can be resolved.',
      );
    }

    // Not every held order is the engine's. A router failure hands the order
    // to the merchant desks and leaves the customer's USDT locked against
    // their claim, and a terminal router report arriving afterwards parks it
    // on this queue (`settlement.service.ts`, the sourcing guard in `apply`)
    // — two overlapping sweeps of one failed order are enough to do it.
    //
    // Resolving one here would do nothing at all: the engine's signed
    // callback returns through `settleFrom`, where that same guard holds the
    // order again and writes neither journal nor status. The admin would see
    // 200 and no change. Refused instead, naming where the order actually is,
    // because an operator who cannot tell these from engine-held ones on the
    // listing can only find out by trying.
    const [sourcing] = await this.db
      .select({ id: schema.giftCardSourcing.id })
      .from(schema.giftCardSourcing)
      .where(eq(schema.giftCardSourcing.orderId, row.id))
      .limit(1);
    if (sourcing) {
      throw new ConflictException(
        'This order went to the merchant desks, so the engine cannot resolve it. Its outcome belongs to the sourcing flow — a desk delivers it, or its window closes and the customer is refunded in full.',
      );
    }

    // The code requirement, decided here because only this far down is it
    // known which kind of order is being resolved. `ResolveHeldOrderDto`
    // validates the shape of a code; it cannot tell a voucher from a top-up.
    //
    // Read off the delivery the engine reported when it put this order into
    // the queue, not off the player ID. A UID-bearing voucher — Rooter's
    // `free-fire-diamonds`, sold as a Google Play code — used to be refused a
    // code here, so an admin holding the very code the customer had paid for
    // had no way to enter it. `UNKNOWN` and null both fall back to asking for
    // one, which is the recoverable direction: a code supplied for a top-up
    // is rejected below, while a code withheld from a voucher settles the
    // order with nothing to reveal and COMPLETED is terminal.
    const isTopup = !owesCode(
      toDeliveryType(row.deliveryType),
      row.gamingUid,
    );
    if (dto.status === 'COMPLETED' && !isTopup && !dto.code) {
      throw new BadRequestException(
        'Resolving a gift card as delivered needs the code you delivered. The engine stores a code only if one is sent, so without it this order would settle with nothing to reveal.',
      );
    }
    if (isTopup && dto.code) {
      // Not merely useless: it would be encrypted and stored against an order
      // whose delivery was a credit to a game account, and the reveal route
      // would then have a secret to hand over for a product that has none.
      throw new BadRequestException(
        `This is a game top-up, delivered to ${row.gamingUid}. There is no code to enter for it.`,
      );
    }

    await this.auditEngineAction(user, 'STORE_ORDER_RESOLVE', dto.reason, {
      entity: 'gift_card_order',
      entityId: row.id,
      // The account a top-up went to, on the record beside who resolved it
      // and why — an operator's judgement about a delivery is only auditable
      // if the thing delivered to is named.
      newValue: {
        status: dto.status,
        note: dto.note,
        gamingUid: row.gamingUid,
      },
    });

    // The id the engine issued, not ours: `external_order_id` is what it
    // echoes back to us, and `provider_order_id` is what it answers to.
    return ok(
      await engine.resolveOrder(row.providerOrderId, {
        status: dto.status,
        code: dto.code,
        pin: dto.pin,
        note: dto.note,
      }),
    );
  }

  @Get('v1/admin/store/engine/health')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async engineHealth() {
    return ok(await this.requireEngine().health());
  }

  /**
   * Stops the engine taking new orders. **Customer money is held while it is
   * paused**: a queued order keeps its USDT LOCKED exactly as a held one
   * does, so the screen must say so before the admin confirms (Task 11).
   */
  @Post('v1/admin/store/engine/pause')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async pauseEngine(
    @CurrentUser() user: AuthUser,
    @Body() dto: PauseEngineDto,
  ) {
    const engine = this.requireEngine();
    await this.auditEngineAction(user, 'STORE_ENGINE_PAUSE', dto.reason);
    return ok(await engine.pause(dto.reason));
  }

  @Post('v1/admin/store/engine/resume')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async resumeEngine(
    @CurrentUser() user: AuthUser,
    @Body() dto: PauseEngineDto,
  ) {
    const engine = this.requireEngine();
    await this.auditEngineAction(user, 'STORE_ENGINE_RESUME', dto.reason);
    return ok(await engine.resume());
  }

  @Get('v1/admin/store/alerts')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async engineAlerts() {
    return ok(await this.requireEngine().alerts(true));
  }

  @Post('v1/admin/store/alerts/:id/ack')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async ackEngineAlert(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AckAlertDto,
  ) {
    const engine = this.requireEngine();
    await this.auditEngineAction(user, 'STORE_ALERT_ACK', dto.reason, {
      entity: 'fulfilment_alert',
      entityId: String(id),
    });
    return ok(await engine.ackAlert(id));
  }

  /** With a keyword, one product. Without, the whole catalogue, for minutes. */
  @Post('v1/admin/store/sync')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async syncCatalogue(
    @CurrentUser() user: AuthUser,
    @Body() dto: SyncCatalogueDto,
  ) {
    const engine = this.requireEngine();
    await this.auditEngineAction(user, 'STORE_CATALOGUE_SYNC', dto.reason, {
      entity: 'fulfilment_catalogue',
      entityId: dto.keyword ?? 'all',
    });
    return ok(await engine.sync(dto.keyword));
  }

  @Get('v1/admin/store/stock')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async engineStock() {
    return ok(await this.requireEngine().stock());
  }

  /** Re-enabling a product is also what clears an auto-pause from UI drift. */
  @Patch('v1/admin/store/products/:keyword')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async toggleProduct(
    @CurrentUser() user: AuthUser,
    @Param('keyword') keyword: string,
    @Body() dto: ToggleProductDto,
  ) {
    const engine = this.requireEngine();
    await this.auditEngineAction(user, 'STORE_PRODUCT_TOGGLE', dto.reason, {
      entity: 'fulfilment_product',
      entityId: keyword,
      newValue: { isActive: dto.isActive },
    });
    return ok(await engine.setProductActive(keyword, dto.isActive));
  }

  /**
   * Every Rooter account the engine drives, so the panel can show all of them
   * at once rather than one at a time. Read-only and credential-free: the
   * engine's summary reports whether a session file exists, never its
   * contents.
   */
  @Get('v1/admin/store/engine/accounts')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async engineAccounts() {
    return ok(await this.requireEngine().accounts());
  }

  /**
   * Signs one Rooter account in from the panel, so re-authenticating does not
   * mean a terminal and a hand-held admin secret.
   *
   * The import is also the only thing that revives an account the circuit
   * breaker marked unhealthy — the engine re-verifies the session live and
   * clears the failure counter and cooldown on success
   * (`account_manager.py:118`). Nothing else ever re-checks a dead session.
   *
   * `dto.cookieOrToken` is a live Rooter credential. It is passed straight to
   * the engine and appears nowhere else: not in the audit row, not in the
   * response, not in a log line. The audit trail records that an import
   * happened, by whom and against which account — never the secret itself.
   */
  @Post('v1/admin/store/engine/accounts/:id/cookie')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async importEngineAccountCookie(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ImportAccountCookieDto,
  ) {
    const engine = this.requireEngine();
    await this.auditEngineAction(
      user,
      'STORE_ENGINE_COOKIE_IMPORT',
      dto.reason,
      { entity: 'fulfilment_account', entityId: String(id) },
    );
    return ok(await engine.importAccountCookie(id, dto.cookieOrToken));
  }

  /**
   * Reads one account's live Rooter wallet balance, by driving the engine's
   * browser at shop.rooter.gg.
   *
   * No typed reason, unlike every other mutation on this proxy. Those record
   * an operator's *decision* — pause fulfilment, resync a price, resolve a
   * held order — and the reason is the decision's justification. This records
   * no decision: it replaces a stale figure with the current one. Asking an
   * admin to justify looking at a balance would only teach them to type "x".
   * The audit row is still written, with a fixed reason, so the trail shows
   * who looked and when — a healthy result clears the account's failure count
   * and cooldown, which is a real state change even though nobody chose it.
   */
  @Post('v1/admin/store/engine/accounts/:id/health-check')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async checkEngineAccount(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const engine = this.requireEngine();
    await this.auditEngineAction(
      user,
      'STORE_ENGINE_ACCOUNT_CHECK',
      'live balance and session check from the admin panel',
      { entity: 'fulfilment_account', entityId: String(id) },
    );
    return ok(await engine.refreshAccountHealth(id));
  }

  @Get('v1/admin/store/margin')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async engineMargin() {
    return ok(await this.requireEngine().margin());
  }

  /**
   * The engine owns the gift card margin (round `rooter-selfhost-r1`, Q2),
   * global and per product. Our own `giftcard.markupBps` defaults to zero so
   * the two cannot compound.
   */
  @Post('v1/admin/store/margin')
  @UseGuards(AdminGuard)
  @RequiresAdmin()
  async setEngineMargin(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetMarginDto,
  ) {
    const engine = this.requireEngine();
    await this.auditEngineAction(user, 'STORE_MARGIN_SET', dto.reason, {
      entity: 'fulfilment_margin',
      entityId: dto.productKeyword ?? 'global',
      newValue: { marginPercent: dto.marginPercent },
    });
    return ok(
      await engine.setMargin({
        marginPercent: dto.marginPercent,
        productKeyword: dto.productKeyword,
      }),
    );
  }

  /**
   * `null` when `ROOTER_BASE_URL` is unset — the same condition that selects
   * the mock fulfilment adapter. 503 rather than 500: there is no engine to
   * administer, and the screen must be able to say that.
   */
  private requireEngine(): EngineAdminClient {
    if (!this.engine) {
      throw new ServiceUnavailableException(
        'No fulfilment engine is configured for this environment.',
      );
    }
    return this.engine;
  }

  /**
   * The audit row, written **before** the engine is asked. A privileged
   * action that then failed is still a privileged action that was attempted,
   * and the record of the attempt is the only thing that survives it.
   *
   * No cost figure ever reaches `newValue`: these rows are read by support
   * screens, and a margin that leaks through an audit row has leaked.
   */
  private async auditEngineAction(
    user: AuthUser,
    action: string,
    reason: string,
    over: {
      entity?: string;
      entityId?: string;
      newValue?: Record<string, unknown>;
    } = {},
  ): Promise<void> {
    await this.audit.record({
      actorId: user.sub,
      action,
      entity: over.entity ?? 'fulfilment_engine',
      entityId: over.entityId ?? 'engine',
      reason,
      newValue: over.newValue,
    });
  }
}
