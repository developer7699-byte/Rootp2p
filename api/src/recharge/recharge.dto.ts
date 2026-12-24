import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumberString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * What a customer is recharging, and what the screen showed them when they
 * tapped pay.
 *
 * Money crosses the boundary as a string — `@IsNumberString()`, never
 * `@IsNumber()` — so neither figure is ever a JavaScript number (PRD §5.1)
 * before it reaches the comparison that decides whether the price moved.
 *
 * Shape only. Whether the operator exists, whether the number suits it and
 * whether the amount clears the vendor's floor are all `RechargeService`'s
 * questions, because the answers come from `operators.ts` and a validation
 * pipe is the wrong place to be reading a code table.
 */
export class BuyRechargeDto {
  @ApiProperty({
    example: 'RC',
    description:
      "The vendor's operator code, from GET /v1/recharge/operators. Never hardcode this list: BSNL is two codes and Vi is still two codes.",
  })
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  operatorCode!: string;

  /**
   * Optional, and absent means `0` — which the vendor accepts as "unknown"
   * and resolves itself. Better than any guess we could make: number
   * portability broke prefix-to-circle mapping years ago. A DTH operator has
   * no circle at all and sending a real one is refused rather than dropped.
   */
  @ApiPropertyOptional({
    example: '0',
    description:
      'Telecom circle code. Omit, or send "0", to let the operator decide. Not accepted for DTH.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,2}$/, { message: 'circleCode must be 1 or 2 digits.' })
  circleCode?: string;

  @ApiProperty({
    example: '9876543210',
    description:
      'The mobile number, or the DTH viewing card / subscriber ID. What it is called depends on the operator — read numberLabel from GET /v1/recharge/operators.',
  })
  @IsString()
  @MinLength(4)
  @MaxLength(30)
  number!: string;

  @ApiPropertyOptional({
    description:
      'Biller extra required by a few boards, such as MSEDC billing unit. Omit when the board does not ask.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  value1?: string;

  @ApiPropertyOptional({
    description: 'Second biller extra, when the board asks for one.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  value2?: string;

  @ApiProperty({
    example: '299',
    description:
      'Rupees, at least ₹10. Mobile and DTH are whole rupees. An electricity or FASTag amount may carry paise.',
  })
  @IsNumberString({ no_symbols: false })
  amountInr!: string;

  /**
   * What the screen told the customer they would pay. Compared against the
   * figure computed here within a tolerance band, so a rate that ticked
   * between render and tap does not bounce the purchase, but one that moved
   * materially sends them back to a fresh screen.
   */
  @ApiProperty({ example: '3.267900000000000000' })
  @IsNumberString({ no_symbols: false })
  shownUsdt!: string;
}
