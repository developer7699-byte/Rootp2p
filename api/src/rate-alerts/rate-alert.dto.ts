import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, Matches } from 'class-validator';

export class CreateRateAlertDto {
  @ApiProperty({ enum: ['ABOVE', 'BELOW'] })
  @IsIn(['ABOVE', 'BELOW'])
  direction!: 'ABOVE' | 'BELOW';

  /**
   * A decimal string, never a number: money crosses the application boundary
   * as a string (PRD §5.1), and this one is compared against a
   * `NUMERIC(20,2)` column.
   */
  @ApiProperty({ example: '92.50' })
  @IsString()
  @Matches(/^\d{1,18}(\.\d{1,2})?$/, {
    message: 'Enter a price like 92.50, with at most two decimal places.',
  })
  targetInr!: string;
}
