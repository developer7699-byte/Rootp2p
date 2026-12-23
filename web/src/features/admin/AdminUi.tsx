import type { ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

type Tone = 'accent' | 'emerald' | 'mint' | 'rose' | 'amber' | 'sky' | 'blue' | 'default'

const ICON_TONE: Record<Tone, string> = {
  accent: 'bg-nx-accent/15 text-nx-accent border border-nx-accent/25',
  emerald: 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/25',
  mint: 'bg-emerald-500/15 text-nx-mint border border-emerald-500/25',
  rose: 'bg-rose-500/15 text-rose-500 border border-rose-500/25',
  amber: 'bg-amber-500/15 text-amber-500 border border-amber-500/25',
  sky: 'bg-sky-500/15 text-sky-500 border border-sky-500/25',
  blue: 'bg-blue-500/15 text-blue-500 border border-blue-500/25',
  default: 'bg-nx-surface text-nx-text border border-nx-border',
}

const VALUE_TONE: Record<Tone, string> = {
  accent: 'text-nx-accent',
  emerald: 'text-emerald-500',
  mint: 'text-nx-mint',
  rose: 'text-rose-500',
  amber: 'text-amber-500',
  sky: 'text-sky-500',
  blue: 'text-blue-500',
  default: 'text-nx-text',
}

/**
 * Shared executive header card used across all Admin Console screens.
 */
export function AdminPageHeader({
  icon,
  tone = 'accent',
  title,
  subtitle,
  badge,
  right,
}: {
  icon: ReactNode
  tone?: Tone
  title: string
  subtitle: string
  badge?: ReactNode
  right?: ReactNode
}) {
  return (
    <div className="relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 p-3.5 sm:p-5 rounded-3xl bg-gradient-to-br from-nx-card via-nx-card to-nx-surface/70 border border-nx-border shadow-sm">
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div
          className={cn(
            'w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-xs',
            ICON_TONE[tone],
          )}
        >
          {icon}
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base sm:text-2xl font-black tracking-tight text-nx-text leading-tight">
              {title}
            </h1>
            {badge}
          </div>
          <p className="text-[11px] sm:text-xs text-nx-muted leading-relaxed">{subtitle}</p>
        </div>
      </div>

      {right && (
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
          {right}
        </div>
      )}
    </div>
  )
}

/**
 * Unified KPI / metric summary card with optional icon chip and skeleton state.
 */
export function AdminStatCard({
  label,
  value,
  subtext,
  icon,
  tone = 'default',
  loading = false,
}: {
  label: ReactNode
  value: ReactNode
  subtext?: ReactNode
  icon?: ReactNode
  tone?: Tone
  loading?: boolean
}) {
  return (
    <div className="p-3.5 sm:p-5 rounded-2xl bg-nx-card border border-nx-border hover:border-nx-accent/40 sm:hover:-translate-y-0.5 hover:shadow-md transition-all duration-200 shadow-xs space-y-1.5 sm:space-y-2 min-w-0">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-bold uppercase tracking-wider text-[10px] text-nx-muted flex items-center gap-1.5 min-w-0">
          {label}
        </span>
        {icon && (
          <div
            className={cn(
              'w-7 h-7 rounded-xl flex items-center justify-center shrink-0',
              ICON_TONE[tone],
            )}
          >
            {icon}
          </div>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-8 w-28" />
      ) : (
        <div
          className={cn(
            'text-lg sm:text-2xl font-black font-mono tabular-nums tracking-tight break-words',
            VALUE_TONE[tone],
          )}
        >
          {value}
        </div>
      )}

      {subtext && <div className="text-xs text-nx-muted">{subtext}</div>}
    </div>
  )
}

/**
 * Search field with left icon and one-tap clear button.
 */
export function AdminSearchInput({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  className?: string
}) {
  return (
    <div className={cn('relative w-full sm:w-72 shrink-0', className)}>
      <Search className="w-4 h-4 text-nx-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-h-11 pl-9 pr-8 py-2.5 rounded-xl bg-nx-card border border-nx-border text-xs font-semibold text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent transition-shadow"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-nx-muted hover:text-nx-text cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}

const STATUS_STYLE: Record<string, string> = {
  COMPLETED: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  APPROVED: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  SENT: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  ACTIVE: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  RESOLVED: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  RESOLVED_CUSTOMER: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
  RESOLVED_MERCHANT: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
  SPLIT: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
  REFUND_WITH_PENALTY: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
  AVAILABLE: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  SOLD: 'bg-sky-500/10 text-sky-500 border-sky-500/20',
  VOIDED: 'bg-nx-surface text-nx-muted border-nx-border',
  DISPUTED: 'bg-rose-500/15 text-rose-500 border-rose-500/30 animate-pulse',
  OPEN: 'bg-rose-500/15 text-rose-500 border-rose-500/30 animate-pulse',
  REJECTED: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
  SUSPENDED: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
  FAILED: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
  ACCEPTED: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
  QUEUED: 'bg-amber-500/15 text-amber-500 border-amber-500/30 animate-pulse',
  PENDING: 'bg-amber-500/15 text-amber-500 border-amber-500/30 animate-pulse',
  UNDER_REVIEW: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
  PAYMENT_SUBMITTED: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
  IN_PROGRESS: 'bg-sky-500/10 text-sky-500 border-sky-500/25',
  AWAITING_MERCHANT: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  REFUNDED: 'bg-nx-surface text-nx-muted border-nx-border',
  EXPIRED: 'bg-nx-surface text-nx-muted border-nx-border',
  PAUSED: 'bg-nx-surface text-nx-muted border-nx-border',
  CLOSED: 'bg-nx-surface text-nx-muted border-nx-border',
}

/**
 * Semantic status pill following the engine & Admin console colour contract.
 */
export function AdminStatusPill({
  status,
  label,
  className,
}: {
  status: string
  label?: string
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-black border whitespace-nowrap',
        STATUS_STYLE[status] ?? 'bg-nx-surface text-nx-muted border-nx-border',
        className,
      )}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0 opacity-85" />
      <span>{label ?? status}</span>
    </span>
  )
}

export interface AdminFilterTabOption<T extends string> {
  value: T
  label: string
  count?: number
}

/**
 * Uniform horizontally scrollable filter pill bar for all Admin list pages.
 */
export function AdminFilterTabs<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: AdminFilterTabOption<T>[]
  value: T
  onChange: (next: T) => void
  className?: string
}) {
  return (
    <div
      role="tablist"
      className={cn(
        'inline-flex flex-nowrap items-center max-w-full overflow-x-auto no-scrollbar p-1 rounded-2xl bg-nx-surface border border-nx-border gap-1 text-xs font-bold',
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 text-[11px] sm:text-xs',
              active
                ? 'bg-nx-accent text-white shadow-xs'
                : 'text-nx-muted hover:text-nx-text hover:bg-nx-card/60',
            )}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span
                className={cn(
                  'px-1.5 py-0.5 rounded-full text-[10px] font-mono font-black leading-none',
                  active ? 'bg-white/20 text-white' : 'bg-nx-card text-nx-muted border border-nx-border',
                )}
              >
                {opt.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Responsive filter & search toolbar that prevents tab wrapping and search clipping.
 */
export function AdminToolbar({
  left,
  right,
  stackOnCompact = false,
}: {
  left: ReactNode
  right?: ReactNode
  stackOnCompact?: boolean
}) {
  return (
    <div
      className={cn(
        'flex flex-col gap-3 min-w-0',
        stackOnCompact
          ? '2xl:flex-row 2xl:items-center 2xl:justify-between'
          : 'md:flex-row md:items-center md:justify-between',
      )}
    >
      <div className="min-w-0 flex-1 overflow-hidden">{left}</div>
      {right && (
        <div
          className={cn(
            'shrink-0',
            stackOnCompact ? 'w-full sm:w-80 2xl:w-72 sm:self-end 2xl:self-auto' : 'w-full md:w-64 lg:w-72',
          )}
        >
          {right}
        </div>
      )}
    </div>
  )
}

/**
 * Consistent empty state block gated on `isSuccess && rows.length === 0`.
 */
export function AdminEmptyState({
  icon,
  title,
  description,
  tone = 'default',
}: {
  icon: ReactNode
  title: string
  description?: string
  tone?: 'default' | 'emerald'
}) {
  return (
    <div className="p-10 sm:p-12 text-center rounded-2xl bg-nx-card border border-nx-border space-y-2.5">
      <div
        className={cn(
          'w-12 h-12 rounded-2xl mx-auto flex items-center justify-center',
          tone === 'emerald'
            ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/25'
            : 'bg-nx-surface text-nx-muted border border-nx-border',
        )}
      >
        {icon}
      </div>
      <p className="text-sm font-extrabold text-nx-text">{title}</p>
      {description && <p className="text-xs text-nx-muted max-w-md mx-auto leading-relaxed">{description}</p>}
    </div>
  )
}
