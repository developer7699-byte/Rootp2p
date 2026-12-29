import { Minus, Plus } from 'lucide-react'
import { clampStoreQty, MAX_STORE_QTY } from '@/features/store/quantity-price'
import { cn } from '@/lib/utils'

export function QuantityStepper({
  value,
  onChange,
  disabled = false,
}: {
  value: number
  onChange: (next: number) => void
  disabled?: boolean
}) {
  const qty = clampStoreQty(value)
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1626] px-3 py-2">
      <div className="min-w-0">
        <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
          Quantity
        </span>
        <span className="text-[10px] text-slate-400">Buy up to {MAX_STORE_QTY} at once</span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          aria-label="Decrease quantity"
          disabled={disabled || qty <= 1}
          onClick={() => onChange(qty - 1)}
          className={cn(
            'w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer transition-colors',
            'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-white',
            'disabled:opacity-40 disabled:cursor-not-allowed',
          )}
        >
          <Minus className="w-4 h-4" />
        </button>
        <span
          aria-live="polite"
          className="min-w-8 text-center text-base font-black tabular-nums text-slate-900 dark:text-white"
        >
          {qty}
        </span>
        <button
          type="button"
          aria-label="Increase quantity"
          disabled={disabled || qty >= MAX_STORE_QTY}
          onClick={() => onChange(qty + 1)}
          className={cn(
            'w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer transition-colors',
            'border-[#f7a83b]/50 bg-gradient-to-r from-[#ffd166] to-[#f7a83b] text-slate-950',
            'disabled:opacity-40 disabled:cursor-not-allowed',
          )}
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
