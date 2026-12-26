import {
  IsDefined,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterV1Dto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsString()
  @IsNotEmpty()
  displayName!: string;

  /**
   * An invite code, from a share link's `?ref=`. Optional and never
   * validated into an error: an unknown code must not stop a sign-up, and
   * refusing one would tell a stranger which codes are real.
   */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  referralCode?: string;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;
}

export class GoogleSignInDto {
  /** The ID token Google Identity Services hands the browser. */
  @IsString()
  @IsNotEmpty()
  idToken!: string;
}

export class EmailCodeDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  code!: string;
}

export class ResendOtpDto {
  @IsEmail()
  email!: string;

  @IsIn(['REGISTER', 'LOGIN', 'RESET_PASSWORD'])
  purpose!: 'REGISTER' | 'LOGIN' | 'RESET_PASSWORD';
}

export class ForgotPasswordDto {
  @IsEmail()
  email!: string;
}

export class VerifyResetOtpDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsNotEmpty()
  code!: string;
}

export class ResetPasswordDto {
  @IsEmail()
  email!: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  resetToken?: string;

  @IsString()
  @MinLength(8)
  newPassword!: string;
}

export class VerifyChangePasswordOtpDto {
  @IsString()
  @IsNotEmpty()
  code!: string;
}

export class ConfirmChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  verificationToken!: string;

  @IsOptional()
  @IsString()
  currentPassword?: string;

  @IsString()
  @MinLength(8)
  newPassword!: string;
}

export class MfaCodeDto {
  @IsString()
  @IsNotEmpty()
  code!: string;
}

export class SetupPasscodeDto {
  @IsString()
  @IsNotEmpty()
  passcode!: string;
}

export class VerifySecurityChangeOtpDto {
  @IsString()
  @IsNotEmpty()
  code!: string;
}

export class ChangeSecurityPreferenceDto {
  @IsString()
  @IsNotEmpty()
  verificationToken!: string;

  @IsIn(['EMAIL_OTP', 'TOTP', 'PASSCODE'])
  method!: 'EMAIL_OTP' | 'TOTP' | 'PASSCODE';

  @IsOptional()
  @IsString()
  passcode?: string;

  @IsOptional()
  @IsString()
  totpCode?: string;
}

export class RefreshDto {
  @IsString()
  @IsNotEmpty()
  refreshToken!: string;
}

export class ChangeSettingDto {
  /**
   * A number for an integer setting, a decimal string for a money one. Money
   * never arrives as a JavaScript number (PRD §5.1).
   */
  @IsDefined()
  value!: string | number;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class DenyCapabilityDto {
  @IsString()
  @IsNotEmpty()
  userId!: string;

  @IsString()
  @IsNotEmpty()
  capability!: string;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

/**
 * The self-service profile edit. Shape only — the trim, the bounds and the
 * code's alphabet live in `V1Service.updateProfile`, so one place owns them
 * whatever the caller. Either field may be sent alone.
 */
export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  antiPhishingCode?: string;
}
