import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CheckCircle2, ShieldCheck } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { newIdempotencyKey } from '@/lib/idempotency'
import { createQrPayment, type QrPaymentView, type ResolvedPayee } from './pay-adapter'

/**
 * Confirm and pay a shop out of USDT (PRD §7.8).
 *
 * `resolved` arrives as router state from `QrPayScanPage` — this screen
 * never re-derives a name from a VPA on its own, because the server's
 * `verifiedName` is the only name worth showing. The amount box is always
 * empty to start, even when the QR carried one (spec §7.2 step 3): the
 * customer types what they want to pay, every time.
 */
export function QrPayConfirmPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const state = location.state as { resolved?: ResolvedPayee; payload?: string } | null
  const resolved = state?.resolved ?? null
  // The bytes the shop's QR actually carried, when this payee came from a
  // scan or a pasted QR. Sent as-is so the merchant is shown that same code
  // rather than one rebuilt from the VPA.
  const payload = state?.payload ?? null

  const [amountInr, setAmountInr] = useState('')
  const [evidenceRequired, setEvidenceRequired] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [paying, setPaying] = useState(false)
  const [paid, setPaid] = useState<QrPaymentView | null>(null)

  // One Idempotency-Key per attempt, reused across retries of the same
  // attempt (a retried create is idempotent); fresh after success.
  const keyRef = useRef<string>(newIdempotencyKey())

  if (!resolved) {
    return (
      <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-3.5 min-w-0">
        <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
          <BackButton fallback="/customer/pay/scan" />
          <h1 className="text-base font-black text-slate-900 dark:text-white">Pay a shop</h1>
        </div>
        <p className="text-xs text-slate-500">Scan a QR to continue.</p>
        <Link
          to="/customer/pay/scan"
          className="w-full py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs text-center"
        >
          Scan a QR
        </Link>
      </div>
    )
  }

  if (paid) {
    return (
      <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-4 min-w-0 text-center">
        <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto flex items-center justify-center shadow-lg border border-emerald-500/30">
          <CheckCircle2 className="w-8 h-8" />
        </div>
        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 bg-emerald-500/10 px-2 py-0.5 rounded-full">
            Paid
          </span>
          <h2 className="text-2xl font-black text-slate-900 dark:text-white mt-1">₹{paid.amountInr}</h2>
          <p className="text-xs text-slate-400 mt-0.5">to {paid.payeeName ?? resolved.verifiedName}</p>
        </div>
        <Link
          to={`/customer/pay/payments/${paid.id}`}
          className="w-full py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs"
        >
          Track this payment
        </Link>
        <Link
          to="/customer/dashboard"
          className="w-full py-3 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs"
        >
          Done
        </Link>
      </div>
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!amountInr.trim() || paying) return
    setPaying(true)
    setError(null)
    try {
      const view = await createQrPayment(
        {
          vpa: resolved.vpa,
          amountInr: amountInr.trim(),
          evidenceRequired,
          ...(payload ? { payload } : {}),
        },
        keyRef.current,
      )
      keyRef.current = newIdempotencyKey()
      setPaid(view)
    } catch (err) {
      // The server's own words, not ours — the three refusals that can land
      // here (verifier outage, below the floor, not enough balance) are
      // already written for a customer to read.
      setError(err instanceof Error ? err.message : 'That could not be paid.')
    } finally {
      setPaying(false)
    }
  }

  return (
    <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-3.5 min-w-0">
      <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
        <BackButton fallback="/customer/pay/scan" />
        <h1 className="text-base font-black text-slate-900 dark:text-white">Pay</h1>
      </div>

      {/* The verified name is the one thing on this screen that must not be missed. */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-center gap-3 shadow-2xs">
        <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-600 text-white flex items-center justify-center font-black text-base shadow-sm shrink-0">
          {resolved.verifiedName.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0">
          <p className="text-lg font-black text-slate-900 dark:text-white truncate">{resolved.verifiedName}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">{resolved.vpa}</p>
        </div>
        <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0 ml-auto" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-1.5 shadow-2xs">
          <label htmlFor="qr-pay-amount" className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
            Amount (INR)
          </label>
          <div className="flex items-center gap-2">
            <span className="text-2xl font-black text-slate-900 dark:text-white">₹</span>
            <input
              id="qr-pay-amount"
              type="text"
              inputMode="decimal"
              value={amountInr}
              onChange={(e) => setAmountInr(e.target.value)}
              placeholder="0"
              required
              className="w-full text-2xl font-black text-slate-900 dark:text-white bg-transparent focus:outline-none"
            />
          </div>
          {resolved.amountInr && (
            <p className="text-[11px] text-slate-400">This QR suggested ₹{resolved.amountInr} — type what you want to pay.</p>
          )}
        </div>

        <label className="flex items-center gap-2.5 p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={evidenceRequired}
            onChange={(e) => setEvidenceRequired(e.target.checked)}
            className="w-4 h-4 accent-[#f7a83b]"
          />
          <span>I need proof of payment</span>
        </label>

        {error && (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!amountInr.trim() || paying}
          className="w-full py-3.5 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-50 text-slate-950 font-black text-sm cursor-pointer"
        >
          {paying ? 'Paying...' : `Pay ${resolved.verifiedName}`}
        </button>
      </form>
    </div>
  )
}
