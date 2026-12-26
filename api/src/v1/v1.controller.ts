import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../common/http';
import { CurrentUser, type AuthUser } from '../auth/current-user';
import { MfaService } from '../auth/v1/mfa.service';
import { SecurityFactorService } from '../auth/v1/security-factor.service';
import {
  SessionService,
  type DeviceInfo,
} from '../auth/v1/session.service';
import { Device } from '../auth/device.decorator';
import { MoneyGateGuard, RequiresMoneyGate } from '../auth/v1/money-gate.guard';
import { AdminGuard, RequiresAdmin } from '../auth/v1/admin.guard';
import { RequiresStaff, StaffGuard } from '../auth/v1/staff.guard';
import { AdminReadService } from './admin-read.service';
import { CHAIN_SERVICES, type ChainServices } from '../chain/chain.module';
import { PlatformSettingsService } from '../settings/platform-settings.service';
import type { SettingKey } from '../settings/platform-settings';
import { V1AuthGuard } from './v1-auth.guard';
import { V1Service } from './v1.service';
import type { CapabilityKey } from '../capability/capability.types';
import {
  ChangeSecurityPreferenceDto,
  ChangeSettingDto,
  ConfirmChangePasswordDto,
  DenyCapabilityDto,
  EmailCodeDto,
 ForgotPasswordDto,
  GoogleSignInDto,
  LoginDto,
  MfaCodeDto,
  RefreshDto,
  RegisterV1Dto,
  ResendOtpDto,
  ResetPasswordDto,
  SetupPasscodeDto,
  UpdateProfileDto,
  VerifyChangePasswordOtpDto,
  VerifyResetOtpDto,
  VerifySecurityChangeOtpDto,
} from './v1.dto';

/**
 * PRD §13.5. The credential routes get a far smaller budget than the general
 * API: they mail codes, they verify codes, and they are where a brute force
 * starts. Ten a minute is generous for a person and useless for a script.
 */
const CREDENTIAL_LIMIT = { default: { ttl: 60_000, limit: 10 } };

@ApiTags('v1')
@Controller('v1')
export class V1Controller {
  constructor(
    private readonly v1: V1Service,
    private readonly mfa: MfaService,
    private readonly securityFactor: SecurityFactorService,
    private readonly sessions: SessionService,
    private readonly settings: PlatformSettingsService,
    private readonly adminRead: AdminReadService,
    @Inject(CHAIN_SERVICES) private readonly chain: ChainServices | null,
  ) {}

  @Post('admin/seed')
  seed() {
    // Pre-auth bootstrap (creates the roles/capabilities admins are built
    // from), so it cannot sit behind AdminGuard. Fail-closed instead: it runs
    // only when ALLOW_SEED=true is explicitly set, and is refused everywhere
    // else — including an environment that never sets NODE_ENV. (INT-0
    // security finding.)
    if (process.env.ALLOW_SEED !== 'true') {
      throw new ForbiddenException('seed is disabled; set ALLOW_SEED=true');
    }
    return this.v1.seed().then(ok);
  }

  @Post('auth/register')
  @Throttle(CREDENTIAL_LIMIT)
  async register(@Body() dto: RegisterV1Dto) {
    return ok(
      await this.v1.register(
        dto.email,
        dto.password,
        dto.displayName,
        dto.referralCode,
      ),
    );
  }

  /** The code sent at registration. Returns a session (PRD §9.1). */
  @Post('auth/register/verify')
  @Throttle(CREDENTIAL_LIMIT)
  async verifyEmail(@Body() dto: EmailCodeDto, @Device() device: DeviceInfo) {
    return ok(await this.v1.verifyEmail(dto.email, dto.code, device));
  }

  /** Step one: email and password. No session yet — a code goes out. */
  @Post('auth/login')
  @Throttle(CREDENTIAL_LIMIT)
  async login(@Body() dto: LoginDto) {
    return ok(await this.v1.login(dto.email, dto.password));
  }

  /** Step two: the emailed code becomes a session. */
  @Post('auth/login/verify')
  @Throttle(CREDENTIAL_LIMIT)
  async loginVerify(@Body() dto: EmailCodeDto, @Device() device: DeviceInfo) {
    return ok(await this.v1.loginVerify(dto.email, dto.code, device));
  }

  /** Resend a fresh code for an already-open REGISTER / LOGIN / RESET_PASSWORD challenge. */
  @Post('auth/otp/resend')
  @Throttle(CREDENTIAL_LIMIT)
  async resendOtp(@Body() dto: ResendOtpDto) {
    return ok(await this.v1.resendOtp(dto.email, dto.purpose));
  }

  /** Step one of password recovery: sends a 6-digit RESET_PASSWORD code. */
  @Post('auth/forgot-password')
  @Throttle(CREDENTIAL_LIMIT)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return ok(await this.v1.forgotPassword(dto.email));
  }

  /** Step two of password recovery: verifies OTP and returns a short-lived reset token. */
  @Post('auth/forgot-password/verify')
  @Throttle(CREDENTIAL_LIMIT)
  async verifyResetOtp(@Body() dto: VerifyResetOtpDto) {
    return ok(await this.v1.verifyResetOtp(dto.email, dto.code));
  }

  /** Step three of password recovery: resets password (via resetToken or code) and revokes sessions. */
  @Post('auth/reset-password')
  @Throttle(CREDENTIAL_LIMIT)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return ok(
      await this.v1.resetPassword(
        dto.email,
        dto.code,
        dto.newPassword,
        dto.resetToken,
      ),
    );
  }

  /** Authenticated password change step 1: send OTP to user's email. */
  @Post('auth/change-password/request')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async requestChangePasswordOtp(@CurrentUser() user: AuthUser) {
    return ok(await this.v1.requestPasswordChangeOtp(user.sub));
  }

  /** Authenticated password change step 2: verify email OTP before password entry. */
  @Post('auth/change-password/verify-otp')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async verifyChangePasswordOtp(
    @CurrentUser() user: AuthUser,
    @Body() dto: VerifyChangePasswordOtpDto,
  ) {
    return ok(await this.v1.verifyPasswordChangeOtp(user.sub, dto.code));
  }

  /** Authenticated password change step 3: verify current password + set new password. */
  @Post('auth/change-password/confirm')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async confirmChangePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ConfirmChangePasswordDto,
  ) {
    return ok(
      await this.v1.confirmPasswordChange(user.sub, {
        verificationToken: dto.verificationToken,
        currentPassword: dto.currentPassword,
        newPassword: dto.newPassword,
      }),
    );
  }

  /**
   * Enrolling the authenticator that gates every money operation. The secret
   * is shown once, here, and never again.
   */
  @Post('auth/mfa/begin')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async beginMfa(@CurrentUser() user: AuthUser) {
    return ok(await this.mfa.beginEnrolment(user.sub));
  }

  @Post('auth/mfa/confirm')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async confirmMfa(@CurrentUser() user: AuthUser, @Body() dto: MfaCodeDto) {
    await this.mfa.confirmEnrolment(user.sub, dto.code);
    return ok({ enrolled: true });
  }

  /** Current 2FA verification preference status. */
  @Get('auth/security')
  @UseGuards(V1AuthGuard)
  async securityStatus(@CurrentUser() user: AuthUser) {
    return ok(await this.securityFactor.getStatus(user.sub));
  }

  /** First-time setup (when no factor is configured yet): Email OTP. */
  @Post('auth/security/setup/email-otp')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async setupSecurityEmailOtp(@CurrentUser() user: AuthUser) {
    return ok(await this.securityFactor.setupEmailOtp(user.sub));
  }

  /** First-time setup (when no factor is configured yet): 6-digit passcode. */
  @Post('auth/security/setup/passcode')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async setupSecurityPasscode(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetupPasscodeDto,
  ) {
    return ok(await this.securityFactor.setupPasscode(user.sub, dto.passcode));
  }

  /** Send an email OTP to verify a withdrawal or allowlist action (EMAIL_OTP mode). */
  @Post('auth/security/action-otp')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async requestSecurityActionOtp(@CurrentUser() user: AuthUser) {
    return ok(await this.securityFactor.requestActionOtp(user.sub));
  }

  /** Settings → Security step 1: email OTP before changing verification preference. */
  @Post('auth/security/change/request')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async requestSecurityChangeOtp(@CurrentUser() user: AuthUser) {
    return ok(await this.securityFactor.requestChangeOtp(user.sub));
  }

  /** Settings → Security step 2: verify email OTP and issue short-lived token. */
  @Post('auth/security/change/verify-otp')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async verifySecurityChangeOtp(
    @CurrentUser() user: AuthUser,
    @Body() dto: VerifySecurityChangeOtpDto,
  ) {
    return ok(await this.securityFactor.verifyChangeOtp(user.sub, dto.code));
  }

  /** Settings → Security step 3: apply new verification preference. */
  @Post('auth/security/change/confirm')
  @Throttle(CREDENTIAL_LIMIT)
  @UseGuards(V1AuthGuard)
  async confirmSecurityPreference(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangeSecurityPreferenceDto,
  ) {
    return ok(await this.securityFactor.changePreference(user.sub, dto));
  }

  /**
   * Google sign-in in one step (questions round oauth1, Q2/Q3). The browser
   * gets an ID token from Google and posts it here; a verified Google email
   * is the mailbox proof the email code would otherwise provide, so this
   * returns a session directly. The authenticator still gates every money
   * operation.
   */
  @Post('auth/google')
  @Throttle(CREDENTIAL_LIMIT)
  async google(@Body() dto: GoogleSignInDto, @Device() device: DeviceInfo) {
    return ok(await this.v1.signInWithGoogle(dto.idToken, device));
  }

  /**
   * The public client ID, so the sign-in button knows whether Google is
   * configured before it draws itself. Nothing secret is here: this value
   * travels in every token request the browser makes.
   */
  @Get('auth/google/config')
  googleConfig() {
    return ok(this.v1.googleConfig());
  }

  @Post('auth/refresh')
  async refresh(@Body() dto: RefreshDto) {
    return ok(await this.sessions.rotate(dto.refreshToken));
  }

  @Get('auth/me')
  @UseGuards(V1AuthGuard)
  async me(@CurrentUser() user: AuthUser) {
    return ok(await this.v1.me(user.sub));
  }

  /**
   * Change your display name, your anti-phishing code, or both. Returns the
   * whole account, so the browser replaces the session user with what the
   * database now holds rather than with what it hoped it wrote.
   */
  @Patch('auth/me')
  @UseGuards(V1AuthGuard)
  async updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return ok(
      await this.v1.updateProfile(user.sub, {
        displayName: dto.displayName,
        antiPhishingCode: dto.antiPhishingCode,
      }),
    );
  }

  /**
   * The devices signed in to this account (PRD §19), newest refresh first.
   * `current` marks the one asking, which is the device this list must not
   * offer to sign out from under the user by accident.
   */
  @Get('auth/sessions')
  @UseGuards(V1AuthGuard)
  async sessions_(@CurrentUser() user: AuthUser) {
    const devices = await this.sessions.devices(user.sub);
    return ok(
      devices.map((device) => ({
        ...device,
        current: device.id === user.sid,
      })),
    );
  }

  /**
   * Sign out.
   *
   * Dropping the tokens in the browser is not the same thing: the refresh
   * token stays valid for its full week, so the session kept appearing in
   * the device list with nothing behind it. This ends the family the caller
   * is on. The access token it holds is a stateless JWT and lives out its
   * fifteen minutes, which is why money operations re-check a factor.
   */
  @Post('auth/logout')
  @UseGuards(V1AuthGuard)
  async logout(@CurrentUser() user: AuthUser) {
    return ok({ ended: await this.sessions.revokeDevice(user.sub, user.sid) });
  }

  /**
   * Sign out every other device. The caller's own stays, because a control
   * that signs you out too is indistinguishable from Log out and is not what
   * "revoke other devices" means.
   */
  @Post('auth/sessions/revoke-others')
  @UseGuards(V1AuthGuard)
  async revokeOtherSessions(@CurrentUser() user: AuthUser) {
    return ok({
      revoked: await this.sessions.revokeOtherDevices(user.sub, user.sid),
    });
  }

  @Delete('auth/sessions/:id')
  @UseGuards(V1AuthGuard)
  async revokeSession(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const revoked = await this.sessions.revokeDevice(user.sub, id);
    if (!revoked) {
      throw new NotFoundException('That device is not signed in.');
    }
    return ok({ id });
  }

  /**
   * A money operation, gated on an enrolled authenticator (PRD §9.1). The
   * guard — not this method — is what enforces it.
   */
  @Get('wallet/balances')
  @UseGuards(V1AuthGuard, MoneyGateGuard)
  @RequiresMoneyGate()
  async balances(@CurrentUser() user: AuthUser) {
    return ok(await this.v1.walletBalances(user.sub));
  }

  @Post('admin/capabilities/deny')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async deny(@Body() dto: DenyCapabilityDto) {
    return ok(
      await this.v1.denyCapability(
        dto.userId,
        dto.capability as CapabilityKey,
        dto.reason,
      ),
    );
  }

  @Post('admin/capabilities/grant')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async grant(@Body() dto: DenyCapabilityDto) {
    return ok(
      await this.v1.grantCapability(
        dto.userId,
        dto.capability as CapabilityKey,
        dto.reason,
      ),
    );
  }

  /**
   * The commercial numbers (PRD §6, §7). Readable so an admin can see what
   * the engine is actually running on, which is not always what anyone
   * remembers setting.
   */
  @Get('admin/settings')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async listSettings() {
    return ok(await this.settings.all());
  }

  /** Every change is bounded, attributed and given a reason (PRD §9.4). */
  @Put('admin/settings/:key')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async changeSetting(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Body() dto: ChangeSettingDto,
  ) {
    await this.settings.set(key as SettingKey, dto.value, {
      actorId: user.sub,
      reason: dto.reason,
    });
    return ok(await this.settings.all());
  }

  /**
   * The read surface. PRD §9.2: SUPPORT reads everything and moves no money,
   * so these admit both staff roles while every route that writes does not.
   */
  @Get('admin/overview')
  @UseGuards(V1AuthGuard, StaffGuard)
  @RequiresStaff()
  async overview() {
    return ok(await this.adminRead.overview());
  }

  @Get('admin/users')
  @UseGuards(V1AuthGuard, StaffGuard)
  @RequiresStaff()
  async users() {
    return ok(await this.adminRead.users());
  }

  @Get('admin/orders')
  @UseGuards(V1AuthGuard, StaffGuard)
  @RequiresStaff()
  async adminOrders() {
    return ok(await this.adminRead.orders());
  }

  @Get('admin/ledger')
  @UseGuards(V1AuthGuard, StaffGuard)
  @RequiresStaff()
  async adminLedger() {
    return ok(await this.adminRead.ledger());
  }

  @Get('admin/audit')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async audit() {
    return ok(await this.v1.auditTrail());
  }

  /**
   * Hot and gas wallet custody, live from the chain (PRD §8.1, §8.3, §13.1).
   *
   * SUPER_ADMIN only, unlike the reads above it. PRD §9.2 lets SUPPORT read
   * operational data, but this is the treasury — what the company itself
   * holds and how healthy its float is. The addresses are public on chain;
   * the float position is not support's business.
   *
   * Several RPC calls per request, because `check()` walks every deposit
   * address. Fetch it on load and on an explicit refresh, never on a short
   * poll.
   */
  @Get('admin/custody')
  @UseGuards(V1AuthGuard, AdminGuard)
  @RequiresAdmin()
  async custody() {
    const custody = this.chain?.custody;
    // No token contract is the ordinary state of a fresh environment
    // (DEPENDENCIES §2.4). Say so; do not answer with zeros.
    if (!custody) return ok({ configured: false as const });

    return ok(await custody.read());
  }
}
