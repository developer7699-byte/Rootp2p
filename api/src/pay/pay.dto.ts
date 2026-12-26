import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNumberString,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class ResolvePayeeDto {
  /** The raw `upi://pay?...` payload scanned from a shop's QR (PRD §7.8). */
  @ApiProperty({ example: 'upi://pay?pa=shop@okaxis&pn=Chai%20Point' })
  @IsString()
  @MaxLength(2048)
  payload!: string;
}

export class CreatePaymentDto {
  /**
   * The VPA `resolvePayee` already resolved. No name field travels with it —
   * the name a payment is confirmed against is always re-verified server
   * side, never taken from the client (PRD §7.8).
   */
  @ApiProperty({ example: 'shop@okaxis' })
  @IsString()
  @MaxLength(256)
  vpa!: string;

  @ApiProperty({ example: '250' })
  @IsNumberString()
  amountInr!: string;

  /**
   * "I need proof of payment" (Task 7): when ticked, the merchant must
   * upload a screenshot before they can submit the UTR that marks this
   * payment paid. Optional and defaults to `false` — most customers ask
   * for nothing more than the UTR itself.
   */
  @ApiProperty({ required: false, example: false })
  @IsOptional()
  @IsBoolean()
  evidenceRequired?: boolean;

  /**
   * The payload this QR was scanned from, carried through from
   * `resolvePayee` so the merchant can be shown the shop's own code rather
   * than one rebuilt from `vpa`, which would lose the merchant parameters.
   * Optional: a typed UPI ID was scanned from nothing. Refused when its own
   * `pa` is not `vpa` — the two come from one scan and must agree.
   */
  @ApiProperty({ required: false, example: 'upi://pay?pa=shop@okaxis&mc=5411' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  payload?: string;
}
