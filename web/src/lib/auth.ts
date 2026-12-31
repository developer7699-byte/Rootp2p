import { createContext, useContext } from 'react'

export type SecurityMethod = 'EMAIL_OTP' | 'TOTP' | 'PASSCODE'

export type SessionUser = {
  id: string
  email: string
  displayName: string
  roles: string[]
  status: string
  // Null until the authenticator is enrolled (PRD §9.1 / mandatory for admins).
  mfaEnrolledAt?: string | null
  // Deferred 2FA verification preference (null until configured on Sell/Withdraw or Security tab).
  securityMethod?: SecurityMethod | null
  securityConfigured?: boolean
  passcodeSet?: boolean
  /**
   * Null until the email is verified — the other half of the §9.1 money
   * gate. `GET /v1/me` has always returned it (it spreads the row); this
   * type simply did not declare it, so a screen reading it did not compile
   * even though the value was there at runtime.
   */
  emailVerifiedAt?: string | null
  /**
   * The code this account shares to invite others, and the day it opened.
   * Both are columns on the user row; `/auth/me` returns them so the profile
   * can show what the engine holds instead of a constant.
   */
  referralCode?: string
  createdAt?: string
  /**
   * The word this account expects in every email from the platform. Null
   * until the owner picks one, and the emails claim nothing while it is.
   */
  antiPhishingCode?: string | null
  /**
   * Admin-granted desk capabilities (e.g. `GIFT_CARD_SOURCE`). `/auth/me`
   * has always returned this; the type simply did not declare it.
   */
  capabilities?: string[]
}

/** The three flows that end at the one-time-code screen. */
export type OtpMode = 'login' | 'register' | 'reset'

export type AuthContextValue = {
  user: SessionUser | null
  loading: boolean
  // Engine auth is two-step (PRD §9.1): request a code, then verify it.
  login: (email: string, password: string) => Promise<void>
  verifyLogin: (email: string, code: string) => Promise<SessionUser>
  register: (payload: { email: string; password: string; displayName: string }) => Promise<void>
  /**
   * Google sign-in is one step, not two: Google already vouched for the
   * address, so no email code follows and this returns the signed-in user
   * directly. The authenticator still gates money.
   */
  signInWithGoogle: (idToken: string) => Promise<SessionUser>
  verifyRegister: (email: string, code: string) => Promise<SessionUser>
  resendOtp: (email: string, mode: OtpMode) => Promise<void>
  forgotPassword: (email: string) => Promise<void>
  verifyResetOtp: (email: string, code: string) => Promise<{
    resetToken: string
  }>
  resetPassword: (payload: {
    email: string
    code?: string
    resetToken?: string
    newPassword: string
  }) => Promise<void>
  requestPasswordChangeOtp: () => Promise<void>
  verifyPasswordChangeOtp: (code: string) => Promise<{
    verificationToken: string
    hasPassword: boolean
  }>
  confirmPasswordChange: (payload: {
    verificationToken: string
    currentPassword?: string
    newPassword: string
  }) => Promise<void>
  // Authenticator enrolment (the money gate / TOTP option). beginMfa returns the shared
  // secret, shown once; confirmMfa verifies a code and reloads the user.
  beginMfa: () => Promise<string>
  confirmMfa: (code: string) => Promise<SessionUser>
  // Deferred 2FA verification preference helpers (optional on test mocks).
  setupSecurityEmailOtp?: () => Promise<SessionUser>
  setupSecurityPasscode?: (passcode: string) => Promise<SessionUser>
  requestActionOtp?: () => Promise<void>
  requestSecurityChangeOtp?: () => Promise<void>
  verifySecurityChangeOtp?: (code: string) => Promise<{
    verificationToken: string
    currentMethod: SecurityMethod | null
    mfaEnrolled: boolean
    passcodeSet: boolean
  }>
  confirmSecurityPreference?: (payload: {
    verificationToken: string
    method: SecurityMethod
    passcode?: string
    totpCode?: string
  }) => Promise<SessionUser>
  /**
   * Change your display name, your anti-phishing code, or both
   * (`PATCH /auth/me`). Returns the account as stored.
   */
  updateProfile: (fields: {
    displayName?: string
    antiPhishingCode?: string
  }) => Promise<SessionUser>
  // Reload /auth/me (e.g. after opening a merchant desk grants the MERCHANT role).
  refreshUser: () => Promise<SessionUser>
  logout: () => Promise<void>
}

// The engine's roles (PRD §9.2): CUSTOMER | MERCHANT | SUPPORT | SUPER_ADMIN.
// It issues no 'ADMIN' role, so a gate must name these.
export const STAFF_ROLES = ['SUPPORT', 'SUPER_ADMIN']

// Whether a user may reach a surface gated on `allowed`. SUPER_ADMIN passes
// every gate; the admin surface also admits SUPPORT, mirroring the server's
// StaffGuard — the writes behind it are guarded separately by AdminGuard.
export function admits(user: SessionUser, allowed: string[]): boolean {
  return (
    allowed.some((role) => user.roles.includes(role)) ||
    user.roles.includes('SUPER_ADMIN')
  )
}

// Where a signed-in user lands, by role. SUPPORT shares the admin surface
// (reads only); everything non-merchant is a customer.
export function homeFor(user: SessionUser): string {
  if (user.roles.includes('SUPER_ADMIN') || user.roles.includes('SUPPORT'))
    return '/admin/dashboard'
  if (user.roles.includes('MERCHANT')) return '/merchant/dashboard'
  return '/customer/dashboard'
}

export function hasSecurityFactor(user: SessionUser | null | undefined): boolean {
  return Boolean(user?.securityMethod || user?.mfaEnrolledAt)
}

export function effectiveSecurityMethod(
  user: SessionUser | null | undefined,
): SecurityMethod | null {
  if (!user) return null
  if (user.securityMethod) return user.securityMethod
  if (user.mfaEnrolledAt) return 'TOTP'
  return null
}

export function securityMethodLabel(method: SecurityMethod | null | undefined): string {
  if (method === 'EMAIL_OTP') return 'Email OTP'
  if (method === 'TOTP') return 'Authenticator (TOTP)'
  if (method === 'PASSCODE') return '6-digit Passcode'
  return 'Not set up'
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
