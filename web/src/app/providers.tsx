import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '@/lib/api'
import { AuthContext, type OtpMode, type SecurityMethod, type SessionUser } from '@/lib/auth'
import { clearReferralCode, pendingReferralCode } from '@/lib/referral-code'
import { ThemeProvider } from '@/lib/theme'

const queryClient = new QueryClient()

type Session = { accessToken: string; refreshToken: string }

const OTP_PURPOSE: Record<OtpMode, string> = {
  login: 'LOGIN',
  register: 'REGISTER',
  reset: 'RESET_PASSWORD',
}

function storeSession(s: Session) {
  localStorage.setItem('nx.access', s.accessToken)
  localStorage.setItem('nx.refresh', s.refreshToken)
}

function clearSession() {
  localStorage.removeItem('nx.access')
  localStorage.removeItem('nx.refresh')
}

// The engine reports SUPER_ADMIN; the UI routes on roles.includes('ADMIN').
// Keep the engine roles and add the UI alias so existing checks keep working.
function normalizeUser(me: SessionUser): SessionUser {
  const roles = new Set(me.roles)
  if (roles.has('SUPER_ADMIN')) roles.add('ADMIN')
  return { ...me, roles: [...roles] }
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)

  // On mount, resolve an existing session to the real user — or to null.
  // No auto-login, no fabricated mock user.
  const loadMe = useCallback(async () => {
    try {
      if (localStorage.getItem('nx.access')) {
        const me = await api<SessionUser>('/auth/me')
        setUser(normalizeUser(me))
      } else {
        setUser(null)
      }
    } catch {
      clearSession()
      setUser(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadMe()
  }, [loadMe])

  const value = useMemo(
    () => ({
      user,
      loading,
      login: async (email: string, password: string) => {
        // Step one: a code is emailed. No session yet.
        await api('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        })
      },
      verifyLogin: async (email: string, code: string) => {
        const session = await api<Session>('/auth/login/verify', {
          method: 'POST',
          body: JSON.stringify({ email, code }),
        })
        storeSession(session)
        try {
          const me = normalizeUser(await api<SessionUser>('/auth/me'))
          setUser(me)
          return me
        } catch (err) {
          clearSession()
          throw err
        }
      },
      register: async (payload: { email: string; password: string; displayName: string }) => {
        // The invite code the visit arrived with, if any. Sent here rather
        // than collected on the form: the person signing up did not type it
        // and should not have to. An unknown code is ignored by the engine,
        // so a stale one costs an attribution and never the sign-up.
        const referralCode = pendingReferralCode()
        await api('/auth/register', {
          method: 'POST',
          body: JSON.stringify(
            referralCode ? { ...payload, referralCode } : payload,
          ),
        })
        clearReferralCode()
      },
      verifyRegister: async (email: string, code: string) => {
        const session = await api<Session>('/auth/register/verify', {
          method: 'POST',
          body: JSON.stringify({ email, code }),
        })
        storeSession(session)
        try {
          const me = normalizeUser(await api<SessionUser>('/auth/me'))
          setUser(me)
          return me
        } catch (err) {
          clearSession()
          throw err
        }
      },
      forgotPassword: async (email: string) => {
        await api('/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        })
      },
      resendOtp: async (email: string, mode: OtpMode) => {
        const purpose =
          mode === 'register'
            ? 'REGISTER'
            : mode === 'reset'
              ? 'RESET_PASSWORD'
              : 'LOGIN'
        await api('/auth/otp/resend', {
          method: 'POST',
          body: JSON.stringify({ email, purpose }),
        })
      },
      verifyResetOtp: async (email: string, code: string) => {
        return api<{ resetToken: string }>('/auth/forgot-password/verify', {
          method: 'POST',
          body: JSON.stringify({ email, code }),
        })
      },
      resetPassword: async (payload: {
        email: string
        code?: string
        resetToken?: string
        newPassword: string
      }) => {
        await api('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      },
      requestPasswordChangeOtp: async () => {
        await api('/auth/change-password/request', {
          method: 'POST',
        })
      },
      verifyPasswordChangeOtp: async (code: string) => {
        return api<{ verificationToken: string; hasPassword: boolean }>(
          '/auth/change-password/verify-otp',
          {
            method: 'POST',
            body: JSON.stringify({ code }),
          },
        )
      },
      confirmPasswordChange: async (payload: {
        verificationToken: string
        currentPassword?: string
        newPassword: string
      }) => {
        await api('/auth/change-password/confirm', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      },
      signInWithGoogle: async (idToken: string) => {
        const session = await api<Session>('/auth/google', {
          method: 'POST',
          body: JSON.stringify({ idToken }),
        })
        storeSession(session)
        try {
          const me = normalizeUser(await api<SessionUser>('/auth/me'))
          setUser(me)
          return me
        } catch (err) {
          clearSession()
          throw err
        }
      },
      beginMfa: async () => {
        const { secret } = await api<{ secret: string }>('/auth/mfa/begin', {
          method: 'POST',
        })
        return secret
      },
      confirmMfa: async (code: string) => {
        await api('/auth/mfa/confirm', {
          method: 'POST',
          body: JSON.stringify({ code }),
        })
        const me = normalizeUser(await api<SessionUser>('/auth/me'))
        setUser(me)
        return me
      },
      setupSecurityEmailOtp: async () => {
        await api('/auth/security/setup/email-otp', { method: 'POST' })
        const me = normalizeUser(await api<SessionUser>('/auth/me'))
        setUser(me)
        return me
      },
      setupSecurityPasscode: async (passcode: string) => {
        await api('/auth/security/setup/passcode', {
          method: 'POST',
          body: JSON.stringify({ passcode }),
        })
        const me = normalizeUser(await api<SessionUser>('/auth/me'))
        setUser(me)
        return me
      },
      requestActionOtp: async () => {
        await api('/auth/security/action-otp', { method: 'POST' })
      },
      requestSecurityChangeOtp: async () => {
        await api('/auth/security/change/request', { method: 'POST' })
      },
      verifySecurityChangeOtp: async (code: string) => {
        return api<{
          verificationToken: string
          currentMethod: SecurityMethod | null
          mfaEnrolled: boolean
          passcodeSet: boolean
        }>('/auth/security/change/verify-otp', {
          method: 'POST',
          body: JSON.stringify({ code }),
        })
      },
      confirmSecurityPreference: async (payload: {
        verificationToken: string
        method: SecurityMethod
        passcode?: string
        totpCode?: string
      }) => {
        await api('/auth/security/change/confirm', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        const me = normalizeUser(await api<SessionUser>('/auth/me'))
        setUser(me)
        return me
      },
      updateProfile: async (fields: {
        displayName?: string
        antiPhishingCode?: string
      }) => {
        const me = normalizeUser(
          await api<SessionUser>('/auth/me', {
            method: 'PATCH',
            body: JSON.stringify(fields),
          }),
        )
        setUser(me)
        return me
      },
      refreshUser: async () => {
        const me = normalizeUser(await api<SessionUser>('/auth/me'))
        setUser(me)
        return me
      },
      logout: async () => {
        // Ends the session server-side as well. Dropping the tokens here
        // leaves the refresh token valid for its full week, which is what
        // kept signed-out browsers listed as signed-in devices. Best effort:
        // a failed call must not strand the user signed in locally.
        try {
          await api('/auth/logout', { method: 'POST' })
        } catch {
          // Already expired or unreachable — the local session goes anyway.
        }
        clearSession()
        setUser(null)
      },
    }),
    [user, loading],
  )

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
