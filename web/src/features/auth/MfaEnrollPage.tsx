import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, Copy } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'

import { Button } from '@/components/ui/button'
import { OtpPinInput } from '@/components/ui/input'
import { PLATFORM_NAME } from '@/lib/brand'
import { homeFor, useAuth } from '@/lib/auth'
import { openDesk } from '@/features/merchant/merchant-orders-adapter'
import { AuthLayout } from './pages'
import {
  clearMerchantOnboarding,
  readMerchantOnboarding,
} from './merchant-onboarding'

/**
 * Authenticator enrolment (PRD §9.1). The financial gate: nothing that moves
 * money opens until a code from an authenticator app has been confirmed.
 *
 * A sanctioned new screen (ui-r2-q2): `main` never drew one, so it borrows
 * the auth layout. The secret is shown once and never returned again.
 */
export function MfaEnrollPage() {
  const { user, beginMfa, confirmMfa, refreshUser, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const enrollState =
    (location.state as { merchantOnboarding?: boolean; deskName?: string } | null) ?? null
  const pending = readMerchantOnboarding()
  const isMerchantOnboarding = Boolean(pending || enrollState?.merchantOnboarding)
  const resolvedDeskName =
    pending?.deskName ||
    enrollState?.deskName ||
    (user?.displayName ? `${user.displayName}'s Desk` : 'Merchant Desk')

  const [secret, setSecret] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [deskRetryNeeded, setDeskRetryNeeded] = useState(false)
  const completingMerchantRef = useRef(false)

  const copyKey = async () => {
    try {
      await navigator.clipboard?.writeText(secret)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // clipboard unavailable (e.g. insecure context) — the key stays visible to type
    }
  }

  // The context's functions change identity whenever the user does, so the
  // latest is held in a ref and begin runs exactly once. Re-running it after
  // confirm would POST /auth/mfa/begin against an already-enrolled account.
  const begin = useRef(beginMfa)
  begin.current = beginMfa

  useEffect(() => {
    if (!user || completingMerchantRef.current) return
    // Already enrolled (e.g. revisiting /enrol): go home, never re-begin —
    // /auth/mfa/begin against an enrolled account errors.
    if (user.mfaEnrolledAt) {
      navigate(homeFor(user), { replace: true })
      return
    }
    let live = true
    begin.current()
      .then((s) => live && setSecret(s))
      .catch((e: unknown) =>
        live && setError(e instanceof Error ? e.message : 'Enrolment could not start.'),
      )
    return () => {
      live = false
    }
  }, [user, navigate])

  const finishMerchantDesk = async () => {
    setError('')
    setLoading(true)
    try {
      try {
        await openDesk(resolvedDeskName.slice(0, 80))
      } catch (deskErr) {
        // 409 means the desk was already opened on a prior attempt — continue.
        const msg = deskErr instanceof Error ? deskErr.message : ''
        if (!/already has a merchant desk|409/i.test(msg)) {
          setDeskRetryNeeded(true)
          throw deskErr
        }
      }
      const updatedMe = await refreshUser()
      clearMerchantOnboarding()
      setDeskRetryNeeded(false)
      navigate(homeFor(updatedMe), { replace: true })
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not finish opening your merchant desk.',
      )
    } finally {
      setLoading(false)
    }
  }

  // The standard otpauth URI an authenticator app reads from a QR. Built on
  // the client because /auth/mfa/begin returns only the shared secret.
  const otpauthUri =
    secret && user
      ? `otpauth://totp/${encodeURIComponent(PLATFORM_NAME)}:${encodeURIComponent(
          user.email,
        )}?secret=${secret}&issuer=${encodeURIComponent(
          PLATFORM_NAME,
        )}&algorithm=SHA1&digits=6&period=30`
      : ''

  return (
    <AuthLayout
      title={isMerchantOnboarding ? 'Secure your merchant desk' : 'Add your authenticator'}
      subtitle={
        isMerchantOnboarding
          ? 'Step 3 of 3 — scan the QR code, then enter the 6-digit code to activate your merchant desk.'
          : 'Scan the code with an authenticator app (Google Authenticator, Authy, 1Password), then enter the 6-digit code it shows. This protects every money action.'
      }
    >
      <div className="space-y-4">
        {isMerchantOnboarding && (
          <div className="flex items-center justify-center gap-1.5 text-[10px] font-bold">
            {[
              { step: '1', label: 'Details', active: false },
              { step: '2', label: 'Email OTP', active: false },
              { step: '3', label: 'TOTP', active: true },
            ].map(({ step, label, active }, idx) => (
              <div key={step} className="flex items-center gap-1.5">
                {idx > 0 && <span className="w-4 h-px bg-slate-200 dark:bg-slate-700" />}
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                    active
                      ? 'bg-amber-500/15 text-amber-800 dark:text-[#f7a83b] border-amber-500/40'
                      : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  <span>{active ? `${step}.` : '✓'}</span>
                  <span>{label}</span>
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0c101d] p-4">
          <p className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center">
            Scan with your authenticator app
          </p>
          <div className="mt-3 flex justify-center">
            {otpauthUri ? (
              <div className="rounded-lg bg-white p-3">
                <QRCodeSVG value={otpauthUri} size={160} level="M" />
              </div>
            ) : (
              <div className="h-[184px] w-[184px] animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
            )}
          </div>

          <div className="mt-4 border-t border-slate-200 dark:border-slate-800 pt-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
              Can’t scan? Enter this setup key manually
            </p>
            <div className="mt-1.5 flex items-center justify-center gap-2">
              <p className="font-mono text-sm tracking-widest break-all text-slate-900 dark:text-white">
                {secret || 'Preparing…'}
              </p>
              {secret && (
                <button
                  type="button"
                  onClick={copyKey}
                  aria-label={copied ? 'Setup key copied' : 'Copy setup key'}
                  className="shrink-0 rounded-md p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              )}
            </div>
            <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400 text-center">
              Save it now — it is not shown again.
            </p>
          </div>
        </div>

        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            if (deskRetryNeeded) {
              await finishMerchantDesk()
              return
            }
            setError('')
            setLoading(true)
            if (isMerchantOnboarding) {
              completingMerchantRef.current = true
            }
            try {
              const me = await confirmMfa(code)
              if (isMerchantOnboarding) {
                await finishMerchantDesk()
                return
              }
              navigate(homeFor(me), { replace: true })
            } catch (err) {
              completingMerchantRef.current = false
              setError(err instanceof Error ? err.message : 'That code was not accepted.')
              setLoading(false)
            }
          }}
        >
          <OtpPinInput
            value={code}
            onChange={setCode}
            label="Authenticator code"
            ariaLabelPrefix="Authenticator code digit"
            disabled={loading || deskRetryNeeded}
            showStatus
          />

          {error && (
            <p className="text-xs text-rose-500 text-center font-medium bg-rose-500/10 p-2 rounded-xl border border-rose-500/20">
              {error}
            </p>
          )}

          <Button
            type="submit"
            disabled={loading || (!deskRetryNeeded && (!secret || code.length < 6))}
            className="w-full h-11 rounded-full font-semibold text-sm bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 text-white shadow-lg"
          >
            {loading
              ? isMerchantOnboarding
                ? 'Activating merchant desk…'
                : 'Confirming…'
              : deskRetryNeeded
                ? 'Retry opening merchant desk'
                : isMerchantOnboarding
                  ? 'Confirm & launch desk'
                  : 'Confirm'}
          </Button>
        </form>

        <div className="text-center text-[11px] text-slate-500 dark:text-slate-400">
          {user && <p>Signed in as {user.email}</p>}
          <button
            type="button"
            onClick={async () => {
              clearMerchantOnboarding()
              await logout()
              navigate('/login', { replace: true })
            }}
            className="mt-1 font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            Use a different account
          </button>
        </div>
      </div>
    </AuthLayout>
  )
}
