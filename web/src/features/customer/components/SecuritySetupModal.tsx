import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  KeyRound,
  Mail,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { OtpPinInput } from '@/components/ui/input'
import {
  effectiveSecurityMethod,
  securityMethodLabel,
  useAuth,
  type SecurityMethod,
} from '@/lib/auth'
import { PLATFORM_NAME } from '@/lib/brand'
import { cn } from '@/lib/utils'

type SecuritySetupModalProps = {
  open: boolean
  mode: 'setup' | 'change'
  /** Context label shown on the risk banner (e.g. "sell USDT" or "withdraw USDT"). */
  actionLabel?: string
  /** Called on "Go Back" in setup mode or Cancel/X in change mode. */
  onClose: () => void
  /** Called after setup or preference change succeeds. */
  onComplete: (method: SecurityMethod) => void
}

type Step = 'choose' | 'totp_setup' | 'passcode_setup' | 'otp_verify'

type PendingChange = {
  method: SecurityMethod
  passcode?: string
  totpCode?: string
}

export function SecuritySetupModal({
  open,
  mode,
  actionLabel = 'sell or withdraw USDT',
  onClose,
  onComplete,
}: SecuritySetupModalProps) {
  const {
    user,
    beginMfa,
    confirmMfa,
    setupSecurityEmailOtp,
    setupSecurityPasscode,
    requestSecurityChangeOtp,
    verifySecurityChangeOtp,
    confirmSecurityPreference,
  } = useAuth()

  const activeMethod = effectiveSecurityMethod(user)

  const [step, setStep] = useState<Step>('choose')
  const [busy, setBusy] = useState(false)
  const [sendingOtp, setSendingOtp] = useState(false)
  const [otpSent, setOtpSent] = useState(false)
  const [error, setError] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(null)

  // TOTP enrolment state
  const [totpSecret, setTotpSecret] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [copiedSecret, setCopiedSecret] = useState(false)
  const startedTotpRef = useRef(false)

  // Passcode setup state
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')

  const mfaEnrolled = Boolean(user?.mfaEnrolledAt)
  const passcodeSet = Boolean(user?.passcodeSet)

  useEffect(() => {
    if (!open) return
    setStep('choose')
    setBusy(false)
    setSendingOtp(false)
    setOtpSent(false)
    setError('')
    setOtpCode('')
    setPendingChange(null)
    setTotpSecret('')
    setTotpCode('')
    setPin('')
    setConfirmPin('')
    startedTotpRef.current = false
  }, [open, mode])

  const sendChangeOtp = useCallback(async () => {
    if (!requestSecurityChangeOtp) {
      setError('OTP request is unavailable.')
      return false
    }
    setSendingOtp(true)
    setError('')
    try {
      await requestSecurityChangeOtp()
      setOtpSent(true)
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send email OTP.')
      return false
    } finally {
      setSendingOtp(false)
    }
  }, [requestSecurityChangeOtp])

  const proceedToOtp = async (next: PendingChange) => {
    setPendingChange(next)
    setOtpCode('')
    setOtpSent(false)
    setError('')
    setStep('otp_verify')
    await sendChangeOtp()
  }

  const startTotp = async () => {
    if (startedTotpRef.current && totpSecret) return
    startedTotpRef.current = true
    setError('')
    setBusy(true)
    try {
      const secret = await beginMfa()
      setTotpSecret(secret)
    } catch (err) {
      startedTotpRef.current = false
      setError(err instanceof Error ? err.message : 'Could not start authenticator setup.')
    } finally {
      setBusy(false)
    }
  }

  const copySecret = async () => {
    try {
      await navigator.clipboard?.writeText(totpSecret)
      setCopiedSecret(true)
      setTimeout(() => setCopiedSecret(false), 1500)
    } catch {
      // Clipboard may be unavailable; secret stays visible to type manually.
    }
  }

  const otpauthUri =
    totpSecret && user
      ? `otpauth://totp/${encodeURIComponent(PLATFORM_NAME)}:${encodeURIComponent(
          user.email,
        )}?secret=${totpSecret}&issuer=${encodeURIComponent(
          PLATFORM_NAME,
        )}&algorithm=SHA1&digits=6&period=30`
      : ''

  if (!open) return null

  const handleChooseEmailOtp = async () => {
    if (mode === 'change') {
      if (activeMethod === 'EMAIL_OTP') return
      await proceedToOtp({ method: 'EMAIL_OTP' })
      return
    }
    setError('')
    setBusy(true)
    try {
      if (!setupSecurityEmailOtp) throw new Error('Email OTP setup is unavailable.')
      await setupSecurityEmailOtp()
      onComplete('EMAIL_OTP')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not enable Email OTP.')
    } finally {
      setBusy(false)
    }
  }

  const handleChooseTotp = async () => {
    setError('')
    if (mode === 'change') {
      if (activeMethod === 'TOTP') return
      if (mfaEnrolled) {
        await proceedToOtp({ method: 'TOTP' })
        return
      }
    }
    setStep('totp_setup')
    void startTotp()
  }

  const handleConfirmTotp = async () => {
    if (totpCode.length < 6) {
      setError('Enter the 6-digit code from your authenticator app.')
      return
    }
    setError('')
    if (mode === 'change') {
      await proceedToOtp({ method: 'TOTP', totpCode })
      return
    }
    setBusy(true)
    try {
      await confirmMfa(totpCode)
      onComplete('TOTP')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That code did not match.')
    } finally {
      setBusy(false)
    }
  }

  const handleSavePasscode = async () => {
    if (!/^\d{6}$/.test(pin)) {
      setError('Passcode must be exactly 6 digits.')
      return
    }
    if (pin !== confirmPin) {
      setError('Passcodes do not match.')
      return
    }
    setError('')
    if (mode === 'change') {
      await proceedToOtp({ method: 'PASSCODE', passcode: pin })
      return
    }
    setBusy(true)
    try {
      if (!setupSecurityPasscode) throw new Error('Passcode setup is unavailable.')
      await setupSecurityPasscode(pin)
      onComplete('PASSCODE')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save passcode.')
    } finally {
      setBusy(false)
    }
  }

  const handleKeepExistingPasscode = async () => {
    await proceedToOtp({ method: 'PASSCODE' })
  }

  const handleVerifyAndSaveChange = async () => {
    if (!pendingChange) return
    if (otpCode.length < 6) {
      setError('Enter the 6-digit code sent to your email.')
      return
    }
    setError('')
    setBusy(true)
    try {
      if (!verifySecurityChangeOtp || !confirmSecurityPreference) {
        throw new Error('Security update is unavailable.')
      }
      const res = await verifySecurityChangeOtp(otpCode)
      await confirmSecurityPreference({
        verificationToken: res.verificationToken,
        method: pendingChange.method,
        ...(pendingChange.passcode ? { passcode: pendingChange.passcode } : {}),
        ...(pendingChange.totpCode ? { totpCode: pendingChange.totpCode } : {}),
      })
      onComplete(pendingChange.method)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const headerTitle =
    step === 'otp_verify'
      ? 'Confirm with email OTP'
      : step === 'totp_setup'
        ? 'Link authenticator app'
        : step === 'passcode_setup'
          ? mode === 'change' && passcodeSet
            ? 'Update 6-digit passcode'
            : 'Create 6-digit passcode'
          : mode === 'setup'
            ? 'Set up 2FA security'
            : 'Verification method'

  const headerSubtitle =
    step === 'otp_verify'
      ? 'Enter the code we emailed to approve this change'
      : step === 'totp_setup'
        ? 'Google Authenticator, Authy, or 1Password'
        : step === 'passcode_setup'
          ? 'Used to approve withdrawals and payout changes'
          : mode === 'setup'
            ? 'Choose one method to protect your funds'
            : `Currently active: ${securityMethodLabel(activeMethod)}`

  const options = [
    {
      id: 'EMAIL_OTP' as const,
      title: 'Email OTP',
      desc: 'Approve actions with a 6-digit code sent to your inbox.',
      icon: Mail,
      iconClass: 'bg-sky-500/12 text-sky-600 dark:text-sky-400 ring-1 ring-sky-500/20',
      isActive: mode === 'change' && activeMethod === 'EMAIL_OTP',
      actionLabel: 'Active',
      onClick: () => void handleChooseEmailOtp(),
      disabled: mode === 'change' && activeMethod === 'EMAIL_OTP',
    },
    {
      id: 'TOTP' as const,
      title: 'Authenticator App',
      desc: 'Use rotating 6-digit codes from Google Authenticator or Authy.',
      icon: Smartphone,
      iconClass: 'bg-amber-500/12 text-amber-600 dark:text-[#f7a83b] ring-1 ring-amber-500/25',
      isActive: mode === 'change' && activeMethod === 'TOTP',
      actionLabel: mfaEnrolled ? 'Switch' : 'Set up',
      onClick: () => void handleChooseTotp(),
      disabled: mode === 'change' && activeMethod === 'TOTP',
    },
    {
      id: 'PASSCODE' as const,
      title: '6-digit Passcode',
      desc: 'Quick private numeric PIN for instant approvals.',
      icon: KeyRound,
      iconClass: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 ring-1 ring-indigo-500/20',
      isActive: mode === 'change' && activeMethod === 'PASSCODE',
      actionLabel: passcodeSet ? 'Update' : 'Set up',
      onClick: () => {
        setError('')
        setPin('')
        setConfirmPin('')
        setStep('passcode_setup')
      },
      disabled: false,
    },
  ]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-setup-title"
      className="fixed inset-0 z-[60] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
    >
      <div className="bg-white dark:bg-[#0f1422] border border-slate-200/90 dark:border-slate-800/90 rounded-[32px] w-full max-w-[420px] p-6 sm:p-7 space-y-5 shadow-[0_24px_70px_rgba(0,0,0,0.45)] max-h-[92vh] overflow-y-auto no-scrollbar">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <span
              className={cn(
                'w-11 h-11 rounded-2xl flex items-center justify-center shrink-0',
                mode === 'setup' && step === 'choose'
                  ? 'bg-amber-500/12 text-amber-600 dark:text-[#f7a83b] ring-1 ring-amber-500/25'
                  : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20',
              )}
            >
              {mode === 'setup' && step === 'choose' ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </span>
            <div className="min-w-0 space-y-0.5">
              <h2
                id="security-setup-title"
                className="text-lg font-black tracking-tight text-slate-900 dark:text-white leading-tight"
              >
                {headerTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                {headerSubtitle}
              </p>
            </div>
          </div>

          {mode === 'change' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-2 -mr-1 -mt-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* STEP 1: CHOOSE ONE OF THE 3 OPTIONS */}
        {step === 'choose' && (
          <div className="space-y-4">
            {mode === 'setup' && (
              <div className="p-4 rounded-2xl bg-amber-50/90 dark:bg-[#f7a83b]/10 border border-amber-200/80 dark:border-[#f7a83b]/25 space-y-1">
                <p className="text-xs font-black text-amber-900 dark:text-[#f7a83b] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Security risk warning</span>
                </p>
                <p className="text-xs leading-relaxed text-amber-900/80 dark:text-amber-100/75">
                  Your account has no 2FA set up yet. Select a verification method below before you {actionLabel}.
                </p>
              </div>
            )}

            <div className="space-y-3">
              {options.map((opt) => {
                const Icon = opt.icon
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={busy || opt.disabled}
                    onClick={opt.onClick}
                    className={cn(
                      'w-full p-4 rounded-2xl border text-left transition-all flex items-center gap-3.5 group',
                      opt.isActive
                        ? 'border-emerald-500/45 bg-emerald-500/[0.06]'
                        : 'border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/45 hover:border-[#f7a83b]/70 hover:bg-amber-50/40 dark:hover:bg-[#f7a83b]/[0.07] cursor-pointer',
                      opt.disabled && 'cursor-default opacity-95',
                      busy && 'opacity-60',
                    )}
                  >
                    <span
                      className={cn(
                        'w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 transition-transform',
                        !opt.disabled && 'group-hover:scale-105',
                        opt.iconClass,
                      )}
                    >
                      <Icon className="w-5 h-5" />
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                          {opt.title}
                        </span>
                        {opt.isActive && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 shrink-0">
                            <Check className="w-3 h-3 stroke-[2.5]" />
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                        {opt.desc}
                      </p>
                    </div>

                    {!opt.disabled && (
                      <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-amber-600 dark:group-hover:text-[#f7a83b] group-hover:translate-x-0.5 transition-all shrink-0" />
                    )}
                  </button>
                )
              })}
            </div>

            {mode === 'change' && (
              <p className="text-[11px] text-center text-slate-400 dark:text-slate-500 leading-relaxed pt-0.5">
                You will verify a 6-digit email OTP after selecting a new method.
              </p>
            )}

            {error && (
              <p
                role="alert"
                className="text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-2xl p-3"
              >
                {error}
              </p>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full py-3 rounded-2xl border border-slate-200 dark:border-slate-700/80 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
            >
              {mode === 'setup' && <ArrowLeft className="w-3.5 h-3.5" />}
              <span>{mode === 'setup' ? 'Go Back' : 'Done'}</span>
            </button>
          </div>
        )}

        {/* TOTP SETUP STEP */}
        {step === 'totp_setup' && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-5 space-y-4 text-center">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Scan this QR code with your authenticator app
              </p>
              <div className="flex justify-center">
                {otpauthUri ? (
                  <div className="rounded-2xl bg-white p-3 shadow-sm">
                    <QRCodeSVG value={otpauthUri} size={156} level="M" />
                  </div>
                ) : (
                  <div className="h-[180px] w-[180px] animate-pulse rounded-2xl bg-slate-200 dark:bg-slate-800" />
                )}
              </div>

              <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Manual setup key
                </span>
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 max-w-full">
                  <span className="font-mono text-xs font-bold tracking-wider break-all text-slate-900 dark:text-white">
                    {totpSecret || 'Preparing…'}
                  </span>
                  {totpSecret && (
                    <button
                      type="button"
                      onClick={() => void copySecret()}
                      aria-label="Copy setup key"
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      {copiedSecret ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <OtpPinInput
              value={totpCode}
              onChange={(val) => {
                setTotpCode(val)
                if (error) setError('')
              }}
              label="Enter 6-digit authenticator code"
              ariaLabelPrefix="Authenticator code digit"
              disabled={busy}
            />

            {error && (
              <p
                role="alert"
                className="text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-2xl p-3"
              >
                {error}
              </p>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setStep('choose')
                }}
                className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-slate-700/80 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy || !totpSecret || totpCode.length < 6}
                onClick={() => void handleConfirmTotp()}
                className="flex-[1.3] py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-50 text-slate-950 text-xs font-black transition-colors cursor-pointer"
              >
                {busy
                  ? 'Saving…'
                  : mode === 'change'
                    ? 'Continue'
                    : 'Confirm & Enable'}
              </button>
            </div>
          </div>
        )}

        {/* PASSCODE SETUP STEP */}
        {step === 'passcode_setup' && (
          <div className="space-y-5">
            {mode === 'change' && passcodeSet && activeMethod !== 'PASSCODE' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleKeepExistingPasscode()}
                className="w-full py-3 px-4 rounded-2xl bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold transition-colors cursor-pointer flex items-center justify-between"
              >
                <span>Keep existing passcode & switch</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            )}

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="sec-pin-new"
                  className="text-xs font-bold text-slate-600 dark:text-slate-300 block"
                >
                  {mode === 'change' && passcodeSet ? 'New 6-digit passcode' : 'Enter 6-digit passcode'}
                </label>
                <input
                  id="sec-pin-new"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                    setError('')
                  }}
                  placeholder="••••••"
                  className="w-full h-12 px-4 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 text-center font-mono text-lg font-black tracking-[0.45em] text-slate-900 dark:text-white focus:outline-none focus:border-[#f7a83b] focus:ring-2 focus:ring-[#f7a83b]/20 transition-all"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="sec-pin-confirm"
                  className="text-xs font-bold text-slate-600 dark:text-slate-300 block"
                >
                  Confirm 6-digit passcode
                </label>
                <input
                  id="sec-pin-confirm"
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(e) => {
                    setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                    setError('')
                  }}
                  placeholder="••••••"
                  className="w-full h-12 px-4 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 text-center font-mono text-lg font-black tracking-[0.45em] text-slate-900 dark:text-white focus:outline-none focus:border-[#f7a83b] focus:ring-2 focus:ring-[#f7a83b]/20 transition-all"
                />
              </div>

              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Locks for 15 minutes after 5 incorrect attempts.
              </p>
            </div>

            {error && (
              <p
                role="alert"
                className="text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-2xl p-3"
              >
                {error}
              </p>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setStep('choose')
                }}
                className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-slate-700/80 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy || pin.length < 6 || confirmPin.length < 6}
                onClick={() => void handleSavePasscode()}
                className="flex-[1.3] py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-50 text-slate-950 text-xs font-black transition-colors cursor-pointer"
              >
                {busy
                  ? 'Saving…'
                  : mode === 'change'
                    ? 'Continue'
                    : 'Save Passcode'}
              </button>
            </div>
          </div>
        )}

        {/* CHANGE MODE FINAL STEP: CONFIRM WITH EMAIL OTP */}
        {step === 'otp_verify' && pendingChange && (
          <div className="space-y-5">
            {/* Compact change summary pill */}
            <div className="flex items-center justify-center gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 text-xs">
              <span className="font-semibold text-slate-500 dark:text-slate-400">
                {securityMethodLabel(activeMethod)}
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="font-black text-slate-900 dark:text-white">
                {securityMethodLabel(pendingChange.method)}
              </span>
            </div>

            <div className="text-center space-y-1">
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {sendingOtp ? (
                  <>Sending a 6-digit code to your email…</>
                ) : otpSent ? (
                  <>
                    Code sent to your email.
                  </>
                ) : (
                  <>
                    Verify using a 6-digit OTP sent to{' '}
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {user?.email}
                    </strong>
                  </>
                )}
              </p>
              <button
                type="button"
                disabled={sendingOtp || busy}
                onClick={() => void sendChangeOtp()}
                className="text-xs font-bold text-amber-600 dark:text-[#f7a83b] hover:underline disabled:opacity-50 cursor-pointer"
              >
                {sendingOtp ? 'Sending…' : otpSent ? 'Resend OTP' : 'Send OTP'}
              </button>
            </div>

            <OtpPinInput
              value={otpCode}
              onChange={(val) => {
                setOtpCode(val)
                if (error) setError('')
              }}
              label="6-digit email OTP"
              ariaLabelPrefix="Email OTP digit"
              disabled={busy}
            />

            {error && (
              <p
                role="alert"
                className="text-xs font-semibold text-rose-500 bg-rose-500/10 border border-rose-500/20 rounded-2xl p-3"
              >
                {error}
              </p>
            )}

            <div className="flex gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('')
                  setOtpCode('')
                  setStep('choose')
                }}
                className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-slate-700/80 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy || sendingOtp || otpCode.length < 6}
                onClick={() => void handleVerifyAndSaveChange()}
                className="flex-[1.4] py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-50 text-slate-950 text-xs font-black transition-colors cursor-pointer"
              >
                {busy ? 'Updating…' : 'Verify & Save'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
