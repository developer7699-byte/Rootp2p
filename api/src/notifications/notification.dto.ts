import { ApiProperty } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsIn } from 'class-validator';
import { EMAIL_OPT_OUT_ALLOWED } from './notification.service';

export class SetNotificationPreferencesDto {
  /**
   * The categories whose email copy to suppress. Validated against the
   * allowed list, so asking to silence SECURITY or DISPUTE is refused rather
   * than accepted and ignored — a caller told nothing would believe it took.
   */
  @ApiProperty({
    isArray: true,
    enum: EMAIL_OPT_OUT_ALLOWED,
    example: ['SETTLEMENT'],
  })
  @IsArray()
  @ArrayUnique()
  @IsIn(EMAIL_OPT_OUT_ALLOWED, { each: true })
  emailOptOut!: string[];
}
