import { useState } from 'react'
import { Link } from 'react-router-dom'
import { KeyRound, ShieldCheck, Smartphone, ChevronRight } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { OtpPinInput } from '@/components/ui/input'
import { SecuritySetupModal } from '@/features/customer/components/SecuritySetupModal'
import {
  effectiveSecurityMethod,
  securityMethodLabel,
  useAuth,
} from '@/lib/auth'
import { cn } from '@/lib/utils'

/**
 * The merchant desk's account security.
 *
 * Every route behind this has existed since the customer app shipped —
 * `auth/change-password/*`, `auth/mfa/*`, `auth/security/*`, `auth/sessions`
 * — and the merchant panel called none of them, so a desk holding customer
 * money could not change its own password or see what was signed in.
 *
 * The 2FA half reuses `SecuritySetupModal` rather than restating it: that
 * component already owns the TOTP/passcode/email-OTP choice and its
 * verification steps, and a second copy would be a second place to get a
 * security factor wrong.
 *
 * The password half is a plain form over the auth context's own three
 * calls. It is a three-step flow because the engine makes it one: an OTP is
 * requested, verified for a token, and the token spends on the change.
 */
export function MerchantSecurity() {
  const {
    user,
    requestPasswordChangeOtp,
    verifyPasswordChangeOtp,
    confirmPasswordChange,
  } = useAuth()

  const [toast, setToast] = useState<string | null>(null)
  const [securityOpen, setSecurityOpen] = useState(false)

  /** Where the password flow is: nothing sent, code sent, or code accepted. */
  const [stage, setStage] = useState<'idle' | 'code' | 'passwords'>('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [token, setToken] = useState('')
  /** False for a Google-only account, which has no current password to give. */
  const [hasPassword, setHasPassword] = useState(true)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')

  const say = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  const method = effectiveSecurityMethod(user)

  const reset = () => {
    setStage('idle')
    setCode('')
    setToken('')
    setCurrentPassword('')
    setNewPassword('')
    setError('')
  }

  const sendCode = async () => {
    setBusy(true)
    setError('')
    try {
      await requestPasswordChangeOtp()
      setStage('code')
      say('We have emailed you a code.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the code.')
    } finally {
      setBusy(false)
    }
  }

  const verifyCode = async () => {
    setBusy(true)
    setError('')
    try {
      const res = await verifyPasswordChangeOtp(code)
      setToken(res.verificationToken)
      setHasPassword(res.hasPassword)
      setStage('passwords')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That code was not accepted.')
    } finally {
      setBusy(false)
    }
  }

  const savePassword = async () => {
    setBusy(true)
    setError('')
    try {
      await confirmPasswordChange({
        verificationToken: token,
        // Omitted entirely for an account that has none, rather than sent
        // as an empty string the engine would have to interpret.
        ...(hasPassword ? { currentPassword } : {}),
        newPassword,
      })
      reset()
      say('Your password has been changed.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the password.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4 relative">
      <ToastNotification message={toast} onClose={() => setToast(null)} />

      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/merchant/dashboard" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Security
          </h1>
          <p className="text-[11px] text-slate-500">
            Password, two-factor, and signed-in devices
          </p>
        </div>
      </div>

      {/* Two-factor */}
      <div className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-2xl bg-[#f7a83b]/15 text-amber-700 dark:text-[#f7a83b] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <span className="text-xs font-black text-slate-900 dark:text-white block">
                Two-factor authentication
              </span>
              <span className="text-[11px] text-slate-500">
                {/* The factor the engine will actually demand, not a guess. */}
                {method ? securityMethodLabel(method) : 'Not set up yet'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSecurityOpen(true)}
            className="px-3 py-1.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs shrink-0 cursor-pointer active:scale-95 transition-transform"
          >
            {method ? 'Change' : 'Set up'}
          </button>
        </div>
        <p className="text-[10px] text-slate-400 leading-relaxed">
          Withdrawals and sell confirmations are refused without one. Your desk
          holds customer money, so this is the control that matters most here.
        </p>
      </div>

      {/* Password */}
      <div className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs space-y-3">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
            <KeyRound className="w-4.5 h-4.5" />
          </span>
          <div className="min-w-0">
            <span className="text-xs font-black text-slate-900 dark:text-white block">
              Login password
            </span>
            <span className="text-[11px] text-slate-500">
              Changing it needs an emailed code first
            </span>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        {stage === 'idle' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void sendCode()}
            className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Sending…' : 'Change password'}
          </button>
        )}

        {stage === 'code' && (
          <div className="space-y-2.5">
            <p className="text-[11px] text-slate-500">
              Enter the code we emailed to {user?.email}.
            </p>
            <OtpPinInput value={code} onChange={setCode} />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy || code.length < 6}
                onClick={() => void verifyCode()}
                className="flex-1 py-2.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Checking…' : 'Continue'}
              </button>
              <button
                type="button"
                onClick={reset}
                className="px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {stage === 'passwords' && (
          <form
            className="space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault()
              void savePassword()
            }}
          >
            {hasPassword && (
              <input
                type="password"
                required
                autoComplete="current-password"
                placeholder="Current password"
                aria-label="Current password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-900 dark:text-white"
              />
            )}
            <input
              type="password"
              required
              autoComplete="new-password"
              placeholder="New password"
              aria-label="New password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-900 dark:text-white"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 py-2.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Saving…' : 'Save new password'}
              </button>
              <button
                type="button"
                onClick={reset}
                className="px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Devices */}
      <Link
        to="/merchant/sessions"
        className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs flex items-center justify-between gap-3 hover:border-[#f7a83b]/50 transition-all"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
            <Smartphone className="w-4.5 h-4.5" />
          </span>
          <div className="min-w-0">
            <span className="text-xs font-black text-slate-900 dark:text-white block">
              Signed-in devices
            </span>
            <span className="text-[11px] text-slate-500">
              Review and sign out anything you do not recognise
            </span>
          </div>
        </div>
        <ChevronRight className={cn('w-4 h-4 text-slate-400 shrink-0')} />
      </Link>

      <SecuritySetupModal
        open={securityOpen}
        mode={method ? 'change' : 'setup'}
        actionLabel="release escrow or withdraw USDT"
        onClose={() => setSecurityOpen(false)}
        onComplete={(m) => {
          setSecurityOpen(false)
          say(`Two-factor is now ${securityMethodLabel(m)}.`)
        }}
      />
    </div>
  )
}
