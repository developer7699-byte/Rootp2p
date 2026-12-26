import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length } from 'class-validator';

export class SubmitGiftCardApiInquiryDto {
  @ApiProperty({ example: 'Ajay Sharma' })
  @IsString()
  @Length(2, 80)
  name!: string;

  @ApiProperty({ example: 'ajay@example.com' })
  @IsEmail()
  @Length(3, 254)
  email!: string;

  @ApiProperty({
    example: 'We need gift card API access for our store checkout.',
  })
  @IsString()
  @Length(10, 2000)
  message!: string;
}
