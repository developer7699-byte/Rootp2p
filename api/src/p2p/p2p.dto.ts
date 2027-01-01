import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsISO8601,
  IsIn,
  IsInt,
  Max,
  Min,
  IsNumberString,
  ValidateIf,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateQuoteDto {
  @ApiProperty({ enum: ['BUY', 'SELL'] })
  @IsIn(['BUY', 'SELL'])
  side!: 'BUY' | 'SELL';

  /**
   * Exactly one of the two (PRD §6.2). Both are decimal strings — a
   * JavaScript number never holds money, and that includes the wire.
   */
  @ApiProperty({ required: false, example: '100' })
  @IsOptional()
  @IsNumberString()
  usdtAmount?: string;

  @ApiProperty({ required: false, example: '9700' })
  @IsOptional()
  @IsNumberString()
  inrAmount?: string;
}

export class ConfirmOrderDto {
  @ApiProperty()
  @IsString()
  quoteId!: string;

  /**
   * SELL only: which of the customer's payment methods receives the rupees.
   * Omitted means their default. (PRD §6.3.)
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;
}

export class AcceptOrderDto {
  /**
   * Which of the merchant's payment methods is in play, for whichever side
   * of the money this accept turns out to need. BUY: which method receives
   * the rupees (PRD §6.4). QR pay SELL: which account the merchant will pay
   * the shop from (Task 5) — the name the shop's soundbox announcement must
   * match. An ordinary SELL ignores this field; there is nothing for the
   * merchant to declare. Omitted means the merchant's default method.
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;
}

export class SubmitUtrDto {
  @ApiProperty({ example: 'UTR123456789' })
  @IsString()
  @MaxLength(64)
  utr!: string;
}

export class OpenDeskDto {
  @ApiProperty({ example: 'Bandra Desk' })
  @IsString()
  @MaxLength(80)
  deskName!: string;
}

/**
 * The order sizes this desk takes. Both optional; `null` clears a limit and
 * returns that side to the platform's own bound, which is not the same as
 * omitting the field (which leaves it as it is).
 */
export class SetDeskLimitsDto {
  @ApiProperty({ required: false, nullable: true, example: '10.00' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumberString({}, { message: 'Enter a USDT amount, or null to clear it.' })
  minOrderUsdt?: string | null;

  @ApiProperty({ required: false, nullable: true, example: '5000.00' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumberString({}, { message: 'Enter a USDT amount, or null to clear it.' })
  maxOrderUsdt?: string | null;
}

/**
 * Which sides the desk is taking. Both optional, so a merchant can pause one
 * side without restating the other — an omitted field keeps what is stored
 * rather than defaulting to closed.
 */
export class SetDeskAvailabilityDto {
  @ApiProperty({ required: false, example: false })
  @IsOptional()
  @IsBoolean()
  buyEnabled?: boolean;

  @ApiProperty({ required: false, example: true })
  @IsOptional()
  @IsBoolean()
  sellEnabled?: boolean;
}

/**
 * An admin's verdict on a desk's identity documents (2026-12-29).
 *
 * `reason` is optional on an approval and required on a rejection — the
 * service enforces that pairing, because a validator cannot see which
 * decision it is attached to.
 */
export class ReviewMerchantDocumentsDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'], example: 'APPROVE' })
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @ApiProperty({ required: false, example: 'Passbook is unreadable.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/**
 * A customer's verdict on the desk that served a settled order
 * (2026-12-29). One per order, enforced by a unique index rather than here.
 */
export class SubmitReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5, example: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiProperty({ required: false, example: 'Paid within two minutes.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/**
 * One page of the caller's own orders.
 *
 * `before`/`beforeId` are the last row the client already rendered, not an
 * offset — the list is ordered by `updatedAt` and re-sorts as orders move,
 * so an offset would skip rows and repeat others mid-scroll. Both or
 * neither: half a cursor is not a position.
 */
export class ListOrdersQueryDto {
  @ApiProperty({ required: false, minimum: 1, maximum: 200, example: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiProperty({ required: false, example: '2027-01-01T10:00:00.000Z' })
  @ValidateIf((o: ListOrdersQueryDto) => o.beforeId !== undefined)
  @IsISO8601()
  before?: string;

  @ApiProperty({ required: false, format: 'uuid' })
  @ValidateIf((o: ListOrdersQueryDto) => o.before !== undefined)
  @IsUUID()
  beforeId?: string;
}
