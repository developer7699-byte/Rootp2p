import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

/**
 * What a shopper is buying, and what the screen showed them when they
 * tapped buy (`PurchaseService.buy`'s exact-match price check and USDT
 * tolerance band). Money crosses the boundary as a string — `@IsNumberString()`,
 * never `@IsNumber()` — so neither figure is ever a JavaScript number
 * (PRD §5.1) before it reaches the comparison that decides whether the
 * price moved under the customer.
 */
export class BuyGiftCardDto {
  /**
   * `<brandSlug>:<faceValueInr>` (or `<brandSlug>:<faceValueInr>:<packId>`
   * when one product sells multiple plans at the same face value). Validated
   * for shape only — whether any source actually holds this option is
   * `PurchaseService.buy`'s question, and a DTO that tried to answer it would
   * be reading the catalogue and the vault from a validation pipe.
   */
  @ApiProperty({ example: 'amazon:500.00' })
  @IsString()
  @Matches(/^[^:\s]+:(?:custom:\d+|\d+(?:\.\d{1,2})?(?::\d+)?)$/, {
    message:
      'optionId must be "<brandSlug>:<faceValueInr>", "<brandSlug>:<faceValueInr>:<packId>", or "<brandSlug>:custom:<amount>".',
  })
  optionId!: string;

  /**
   * Tier 3: the customer saw `SOURCING_AVAILABLE` and agreed to wait while
   * we ask merchant desks for this card. Absent is the ordinary purchase —
   * their money does not move until they say yes.
   */
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  sourcing?: boolean;

  @ApiProperty({ example: '495.00' })
  @IsNumberString()
  shownPriceInr!: string;

  @ApiProperty({ example: '5.103092783505154639' })
  @IsNumberString()
  shownUsdt!: string;

  /**
   * The player ID, for a game top-up. Absent for a voucher.
   *
   * Validated for **shape only**. Whether an ID is required depends on the
   * pack — the engine's `requires_uid` — and validation has not read the
   * pack yet, so `PurchaseService.buy` enforces the requirement where the
   * pack is known. Refusing it here as well would mean two places deciding
   * one rule from different facts.
   *
   * The band: trimmed, 4 to 64 characters, letters and digits only. Both
   * games issue digits today (`DEFAULT_UID_KEYWORDS` in the engine's
   * `catalog_sync.py`), but the provider documents no format and the engine
   * passes the string into a web form, so the class refuses obvious nonsense
   * — markup, quotes, spaces, punctuation — without inventing a format the
   * provider never promised.
   */
  @ApiProperty({ required: false, example: '1700000001' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MinLength(4)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9]+$/, {
    message: 'gamingUid may contain only letters and digits.',
  })
  gamingUid?: string;
}

/**
 * Every mutation on the engine proxy carries a typed reason. `AuditService`
 * refuses an entry without one, and the route writes its audit row *before*
 * forwarding — so without this the request would reach the engine and then
 * fail to be recorded, which is the wrong order to fail in (PRD §9.4).
 */
class EngineMutationDto {
  @ApiProperty({ example: 'provider price feed is wrong' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class PauseEngineDto extends EngineMutationDto {}

export class AckAlertDto extends EngineMutationDto {}

export class SyncCatalogueDto extends EngineMutationDto {
  /**
   * One product, or absent for every product. Absent is the slow one: it
   * drives the engine's browser across the whole catalogue for minutes.
   */
  @ApiProperty({ example: 'flipkart', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  keyword?: string;
}

export class ToggleProductDto extends EngineMutationDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isActive!: boolean;
}

/**
 * A Rooter sign-in handed to one engine account: a raw `user_auth` token, or
 * an exported cookie JSON (Playwright storage_state or EditThisCookie). The
 * engine accepts all three shapes and decides between them itself
 * (`import_cookie_detailed`, `rooter_client.py:851`), so this stays a free
 * string rather than guessing the format on this side of the wire.
 *
 * **This field is a live credential.** `writeOnly` keeps it out of the
 * generated docs' response examples, and nothing downstream may log it,
 * echo it, or put it on the audit row — the audit records *that* an import
 * happened and by whom, never what was imported.
 *
 * The lower bound matches the engine's own `min_length=5`; the upper one is
 * sized for a full storage_state JSON, which is far larger than a bare token.
 */
export class ImportAccountCookieDto extends EngineMutationDto {
  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIs…',
    writeOnly: true,
    description: 'Raw user_auth token or exported cookie JSON. Never logged.',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  @MaxLength(200_000)
  cookieOrToken!: string;
}

export class SetMarginDto extends EngineMutationDto {
  /**
   * The engine's own bound (`SetMarginRequest`: `ge=0.0, le=50.0`), enforced
   * here so an out-of-range figure is refused before it costs a round trip —
   * and so the error says which bound, rather than relaying a 400 whose
   * wording belongs to another service.
   *
   * A margin is a percentage, not money: it never reaches the ledger and
   * never multiplies a balance, so `@IsNumber` is correct here where it would
   * be forbidden on an amount (PRD §5.1).
   */
  @ApiProperty({ example: 2.5, nullable: true })
  @ValidateIf((o: SetMarginDto) => o.marginPercent !== null)
  @IsNumber()
  @Min(0)
  @Max(50)
  marginPercent!: number | null;

  /** Absent sets the global margin; present sets that product's override. */
  @ApiProperty({ example: 'swiggy', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  productKeyword?: string;
}

export class ResolveHeldOrderDto extends EngineMutationDto {
  /**
   * The two words the engine accepts (`resolve_manual_review`). Anything else
   * is refused here rather than forwarded: `MANUAL_REVIEW` in particular would
   * read as "leave it held", which is not a resolution at all.
   */
  @ApiProperty({ example: 'COMPLETED', enum: ['COMPLETED', 'FAILED'] })
  @IsIn(['COMPLETED', 'FAILED'])
  status!: 'COMPLETED' | 'FAILED';

  /**
   * The card, for a resolution the admin is completing by hand.
   *
   * **Shape only here.** Whether a code is required depends on what kind of
   * order this is, and validation has not read the row: a voucher resolved
   * COMPLETED must carry one, a **game top-up has none to carry** — it was
   * delivered into a player's account — and demanding one would leave a held
   * top-up unresolvable as delivered, with the customer's USDT locked and no
   * way out but a compensating journal. `StoreController.resolveHeldOrder`
   * decides it, after loading the row.
   *
   * Why it is decided at all: the engine does not check. `resolve_manual_review`
   * is `if code: order.encrypted_code = ...` (`order_engine.py:794`), so a
   * voucher resolution with no code leaves the column null, marks the order
   * COMPLETED, and fires the webhook anyway. Our settlement would then debit
   * the customer, book the money as revenue, and seal `{code: null}` against
   * an order that is terminal and so never revisited. The browser already
   * refuses it (`AdminGiftCardsPage.tsx`), but a guard that lives only in the
   * browser is not a guard — `curl`, a stale tab, or any regression on that
   * screen reaches the route directly.
   */
  @ApiProperty({ required: false })
  // Trimmed before it is validated AND before it is forwarded: the engine
  // does `code.strip()` and then tests `if code:`, so a code of spaces would
  // pass `@IsNotEmpty()` here and still store nothing there.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  code?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pin?: string;

  /** Goes on the engine's own order event trail, beside our audit row. */
  @ApiProperty({ example: 'delivered by hand after the provider held it' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note!: string;
}

/**
 * Store slice 3 (the vault), Task 6: loading a batch of our own voucher
 * stock through the HTTP surface. Shape only — `VaultService.loadBatch`
 * itself parses and refuses a malformed figure as a 400 (PRD §5.1: money
 * crosses the boundary as a string, `@IsNumberString()` not `@IsNumber()`),
 * and the fixed `reason` its own audit row carries is not a client
 * parameter.
 */
export class LoadVaultBatchDto {
  @ApiProperty({ example: 'own-stock' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  brandSlug!: string;

  /** Only used when `brandSlug` names a brand this registry has never seen. */
  @ApiProperty({ required: false, example: 'Own Stock Brand' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  brandName?: string;

  @ApiProperty({ required: false, example: 'Shopping' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  brandCategory?: string;

  @ApiProperty({ example: '500.00' })
  @IsNumberString()
  faceValueInr!: string;

  @ApiProperty({ example: '470.00' })
  @IsNumberString()
  costInr!: string;

  /** Omitted means rule 17's default. */
  @ApiProperty({ required: false, example: '495.00' })
  @IsOptional()
  @IsNumberString()
  priceInr?: string;

  /**
   * ISO date. Omitted or explicitly `null` is a card with no expiry —
   * `@IsOptional()` already treats both the same way, skipping `@IsString()`
   * for either, so no separate `@ValidateIf` is needed here.
   */
  @ApiProperty({ required: false, nullable: true, example: '2027-06-30' })
  @IsOptional()
  @IsString()
  expiresAt?: string | null;

  /** One `code,pin` per line, pasted straight from the distributor's sheet. */
  @ApiProperty({ example: 'CODE1,1234\nCODE2' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2_000_000)
  codes!: string;
}

/**
 * Store slice 3, Task 6: rule 19's soft delete. `VaultService.voidCard`
 * refuses a `SOLD` card and writes the audit row this reason feeds.
 */
export class VoidVaultCardDto extends EngineMutationDto {}

/**
 * Store slice 3, Task 6: rule 16's privileged reveal. `VaultService.reveal`
 * refuses a blank reason and a `SOLD` card, and never logs the opened code.
 */
export class RevealVaultCardDto extends EngineMutationDto {}

/** Store slice 3, Task 6. Mirrors `BrandRegistryService.setLowStockThreshold`'s own bound. */
export class SetVaultBrandLowStockThresholdDto extends EngineMutationDto {
  @ApiProperty({ example: 5 })
  @IsInt()
  @Min(0)
  @Max(10_000)
  lowStockThreshold!: number;
}

/**
 * What a desk types when it has bought the card (round
 * `giftcard-tier3-merchants-r2` Q6: "they give code pin and expiry date if
 * available").
 *
 * The code is validated for presence and nothing else. Voucher code formats
 * differ per brand and a guess would refuse real cards — the same decision
 * `42eda2c` already took for the vault loader.
 */
export class DeliverSourcedCardDto {
  @ApiProperty({ example: 'AMZN-4K2P-99XQ' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiPropertyOptional({ example: '4821' })
  @IsOptional()
  @IsString()
  pin?: string;

  /** ISO date. Absent is a voucher that does not expire, or one whose expiry the desk was not given. */
  @ApiPropertyOptional({ example: '2027-06-30' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

/** An admin deciding a complaint about a sourced code. */
export class ResolveComplaintDto {
  @ApiProperty({ example: 'REFUND', enum: ['REFUND', 'DISMISS'] })
  @IsIn(['REFUND', 'DISMISS'])
  outcome!: 'REFUND' | 'DISMISS';

  @ApiProperty({ example: 'customer showed a zero balance on the voucher' })
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

/** An admin replacing a dead voucher code from our own stock (rule 21). */
export class ReplaceCardDto {
  @ApiProperty({ example: 'customer reports the code was already redeemed' })
  @IsString()
  @IsNotEmpty()
  reason!: string;
}
