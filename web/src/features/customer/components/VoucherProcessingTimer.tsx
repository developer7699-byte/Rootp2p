import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Clock, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'

const ESTIMATED_WAIT_SECONDS = 40

interface VoucherProcessingTimerProps {
  createdAt?: string
  status?: string
  itemLabel?: string
  ordersPath?: string
  accent?: 'amber' | 'purple'
  onRefresh?: () => void
  onClose?: () => void
  isFetching?: boolean
}

/**
 * Live countdown shown inside the gift-card / game-topup modal while the
 * order is still `PENDING` or `PROCESSING`. Anchored to `createdAt` (clamped
 * against client/server clock skew) and automatically yields as soon as the
 * 2-second status poll observes `COMPLETED`, `FAILED`, or `MANUAL_REVIEW`.
 *
 * The estimate is forty seconds: Rooter checkout itself takes about half a
 * minute once the order is submitted, and a second card can wait behind the
 * one account that is logged in. Past that the countdown is over, so a
 * spinner here would just spin for as long as the customer kept the window
 * open. Instead the screen hands the wait back: the money is safe, the
 * window can be closed, and the order settles into the history list on its
 * own.
 */
export function VoucherProcessingTimer({
  createdAt,
  status,
  itemLabel = 'gift card',
  ordersPath = '/customer/gift-cards/orders',
  accent = 'amber',
  onRefresh,
  onClose,
  isFetching = false,
}: VoucherProcessingTimerProps) {
  const startMs = useMemo(() => {
    const parsed = createdAt ? Date.parse(createdAt) : NaN
    if (Number.isFinite(parsed)) {
      return Math.min(parsed, Date.now())
    }
    return Date.now()
  }, [createdAt])

  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    setNowMs(Date.now())
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(timer)
  }, [startMs])

  const elapsedSec = Math.max(0, Math.floor((nowMs - startMs) / 1000))
  const remainingSec = Math.max(0, ESTIMATED_WAIT_SECONDS - elapsedSec)
  const isOverdue = remainingSec === 0

  const mins = Math.floor(remainingSec / 60)
  const secs = remainingSec % 60
  const formattedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`

  const radius = 38
  const circumference = 2 * Math.PI * radius
  const progress = Math.min(1, elapsedSec / ESTIMATED_WAIT_SECONDS)
  const strokeDashoffset = circumference * (1 - progress)

  const isPurple = accent === 'purple'
  const ringStrokeClass = isPurple ? 'stroke-purple-500' : 'stroke-[#f7a83b]'
  const badgeClasses = isPurple
    ? 'bg-purple-500/10 text-purple-600 dark:text-purple-300 border-purple-500/25'
    : 'bg-[#f7a83b]/15 text-amber-700 dark:text-[#ffd166] border-[#f7a83b]/30'
  const activeStepClasses = isPurple
    ? 'bg-purple-500/15 text-purple-600 dark:text-purple-300 ring-purple-500/25'
    : 'bg-[#f7a83b]/15 text-amber-700 dark:text-[#ffd166] ring-[#f7a83b]/25'

  const checkStatusButton = onRefresh && (
    <button
      type="button"
      onClick={onRefresh}
      disabled={isFetching}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-60"
    >
      <RefreshCw className={cn('w-3 h-3', isFetching && 'animate-spin')} />
      <span>Check status</span>
    </button>
  )

  const historyLink = (
    <Link
      to={ordersPath}
      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
    >
      <span>View History</span>
    </Link>
  )

  if (isOverdue) {
    return (
      <div className="py-3 space-y-4 text-center">
        <div
          className={cn(
            'w-16 h-16 rounded-full flex items-center justify-center mx-auto ring-8',
            isPurple
              ? 'bg-purple-500/15 text-purple-600 dark:text-purple-300 ring-purple-500/10'
              : 'bg-[#f7a83b]/15 text-amber-600 dark:text-[#ffd166] ring-[#f7a83b]/10',
          )}
        >
          <ShieldCheck className="w-8 h-8" />
        </div>

        <div className="space-y-1.5 px-1">
          <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
            This order is taking a little longer
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-xs mx-auto">
            Your money is safe. You can close this window — your {itemLabel} shows up in your order
            list as soon as it is done.
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="w-full py-3 rounded-2xl font-black text-sm bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
          >
            Close
          </button>
        )}

        <div className="flex items-center justify-center gap-2">
          {checkStatusButton}
          {historyLink}
        </div>
      </div>
    )
  }

  return (
    <div className="py-3 space-y-4 text-center">
      {/* Circular Countdown Ring */}
      <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
        <svg className="w-24 h-24 -rotate-90" viewBox="0 0 92 92" aria-hidden="true">
          <circle
            cx="46"
            cy="46"
            r={radius}
            fill="none"
            strokeWidth="6"
            className="stroke-slate-200/80 dark:stroke-slate-800"
          />
          <circle
            cx="46"
            cy="46"
            r={radius}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            className={cn(ringStrokeClass, 'transition-[stroke-dashoffset] duration-700 ease-linear')}
          />
        </svg>

        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-lg font-black tracking-tight text-slate-900 dark:text-white tabular-nums leading-none">
            {formattedTime}
          </span>
          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 mt-1">
            Est. wait
          </span>
        </div>
      </div>

      {/* Live Status Copy */}
      <div className="space-y-1.5 px-1">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border',
            badgeClasses,
          )}
        >
          <Clock className="w-3 h-3" />
          <span>{status === 'PROCESSING' ? 'Issuing Voucher' : 'Processing Order'}</span>
        </span>

        <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white pt-0.5">
          Finalising your {itemLabel}…
        </h4>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed max-w-xs mx-auto">
          Usually ready in about 30 seconds. Your {itemLabel} will unlock automatically as soon as the
          provider issues it.
        </p>
      </div>

      {/* 3-Step Mini Progress Strip */}
      <div className="grid grid-cols-3 gap-1.5 p-2 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800 text-[10px] font-bold">
        <div className="flex flex-col items-center gap-1 py-1 text-emerald-600 dark:text-emerald-400">
          <span className="w-5 h-5 rounded-full bg-emerald-500/15 flex items-center justify-center">
            <Check className="w-3 h-3 stroke-[2.8]" />
          </span>
          <span className="truncate max-w-full">Paid</span>
        </div>

        <div className="flex flex-col items-center gap-1 py-1 text-slate-800 dark:text-slate-100">
          <span
            className={cn(
              'w-5 h-5 rounded-full ring-2 flex items-center justify-center',
              activeStepClasses,
            )}
          >
            <Loader2 className="w-3 h-3 animate-spin" />
          </span>
          <span className="truncate max-w-full">Issuing</span>
        </div>

        <div className="flex flex-col items-center gap-1 py-1 text-slate-400 dark:text-slate-500">
          <span className="w-5 h-5 rounded-full bg-slate-200/70 dark:bg-slate-800 flex items-center justify-center">
            <ShieldCheck className="w-3 h-3" />
          </span>
          <span className="truncate max-w-full">Delivered</span>
        </div>
      </div>

      {/* Manual Refresh + History Escape Hatch */}
      <div className="flex items-center justify-center gap-2 pt-0.5">
        {checkStatusButton}
        {historyLink}
      </div>
    </div>
  )
}
