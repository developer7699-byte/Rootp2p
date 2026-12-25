import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, Length } from 'class-validator';

/**
 * The categories the screens offer. A closed list, not free text: support
 * routes on this field, and a typo'd category is a ticket nobody is assigned.
 */
export const TICKET_CATEGORIES = [
  'ORDER',
  'DEPOSIT',
  'WITHDRAWAL',
  'ACCOUNT',
  'MERCHANT_DESK',
  'OTHER',
] as const;

export class OpenTicketDto {
  @ApiProperty({ enum: TICKET_CATEGORIES, example: 'WITHDRAWAL' })
  @IsIn(TICKET_CATEGORIES)
  category!: (typeof TICKET_CATEGORIES)[number];

  @ApiProperty({ example: 'Withdrawal stuck on QUEUED' })
  @IsString()
  @Length(4, 120)
  subject!: string;

  @ApiProperty({ example: 'I requested a withdrawal two hours ago…' })
  @IsString()
  @Length(1, 4000)
  body!: string;
}

export class ReplyTicketDto {
  @ApiProperty({ example: 'Any update on this?' })
  @IsString()
  @Length(1, 4000)
  body!: string;
}
