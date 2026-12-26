import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Eye, EyeOff, ArrowDown, ArrowUp, ArrowRight } from 'lucide-react'
import { UsdtLogo } from '@/components/brand/UsdtLogo'
import { t } from '@/lib/copy'

interface TotalAssetsCardProps {
  totalUsdt?: string
  inrEstimate?: string
  usdtInrRate?: string
  onOpenDeposit?: () => void
  onOpenBuy?: () => void
  onOpenSell?: () => void
}

export function TotalAssetsCard({
  totalUsdt = '0.00',
  inrEstimate = '0.00',
  onOpenDeposit,
  onOpenBuy,
  onOpenSell,
}: TotalAssetsCardProps) {
  const [isVisible, setIsVisible] = useState(true)

  return (
    <div className="w-full rounded-[24px] sm:rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100/90 dark:border-slate-800/80 p-3.5 min-[380px]:p-4 sm:p-5 shadow-xs space-y-3.5 sm:space-y-4">
      {/* 1. Top Row: Balance Info on Left + Deposit Pill on Right */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 min-[380px]:gap-3">
          <div className="space-y-0.5 min-[380px]:space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
              <span className="text-xs sm:text-sm font-medium truncate">{t('dash.totalAssets')}</span>
              <button
                type="button"
                onClick={() => setIsVisible(!isVisible)}
                className="p-0.5 rounded hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer shrink-0"
                title={isVisible ? 'Hide balance' : 'Show balance'}
                aria-label="Toggle balance visibility"
              >
                {isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              </button>
            </div>

            {/* Large Responsive Balance Display */}
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="text-[26px] min-[380px]:text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums leading-tight truncate">
                {isVisible ? `$${totalUsdt}` : '$••••••'}
              </span>
            </div>
          </div>

          {/* Top-Right Deposit Pill Button (Deposit →) */}
          <div className="shrink-0">
            {onOpenDeposit ? (
              <button
                type="button"
                onClick={onOpenDeposit}
                className="px-3.5 min-[380px]:px-4 py-2 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-1 sm:gap-1.5 shadow-sm shadow-amber-400/25 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
              >
                <span>{t('dash.deposit')}</span>
                <ArrowRight className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
              </button>
            ) : (
              <Link to="/customer/wallet/deposit" className="inline-block">
                <button
                  type="button"
                  className="px-3.5 min-[380px]:px-4 py-2 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-1 sm:gap-1.5 shadow-sm shadow-amber-400/25 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                >
                  <span>{t('dash.deposit')}</span>
                  <ArrowRight className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
                </button>
              </Link>
            )}
          </div>
        </div>

        {/* Tether USDT Network Badge */}
        <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 pt-0.5">
          <UsdtLogo className="w-4 h-4 shadow-2xs" />
          <span className="text-[11px] min-[380px]:text-xs text-slate-500 dark:text-slate-400 font-medium">
            {t('dash.usdtNetworks')}
          </span>
          {inrEstimate ? (
            <span className="text-[11px] text-slate-400 font-mono">
              (≈ ₹{isVisible ? inrEstimate : '••••'})
            </span>
          ) : null}
        </div>
      </div>

      {/* 2. Bottom Row: Two Responsive Equal-Width Action Buttons (Buy ↓ and Sell Crypto ↑) */}
      <div className="grid grid-cols-2 gap-2 min-[380px]:gap-2.5 pt-0.5">
        {/* Buy Button */}
        {onOpenBuy ? (
          <button
            type="button"
            onClick={onOpenBuy}
            className="w-full py-2.5 min-[380px]:py-3 px-3 min-[380px]:px-4 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-sm shadow-amber-400/25 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <span>{t('dash.buyShort')}</span>
            <ArrowDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5] shrink-0" />
          </button>
        ) : (
          <Link to="/customer/buy" className="block w-full">
            <button
              type="button"
              className="w-full py-2.5 min-[380px]:py-3 px-3 min-[380px]:px-4 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-sm shadow-amber-400/25 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            >
              <span>{t('dash.buyShort')}</span>
              <ArrowDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5] shrink-0" />
            </button>
          </Link>
        )}

        {/* Sell Crypto Button */}
        {onOpenSell ? (
          <button
            type="button"
            onClick={onOpenSell}
            className="w-full py-2.5 min-[380px]:py-3 px-3 min-[380px]:px-4 rounded-2xl bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer border border-slate-200/80 dark:border-slate-700/80 whitespace-nowrap"
          >
            <span>{t('dash.sell')}</span>
            <ArrowUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5] shrink-0" />
          </button>
        ) : (
          <Link to="/customer/sell" className="block w-full">
            <button
              type="button"
              className="w-full py-2.5 min-[380px]:py-3 px-3 min-[380px]:px-4 rounded-2xl bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer border border-slate-200/80 dark:border-slate-700/80 whitespace-nowrap"
            >
              <span>{t('dash.sell')}</span>
              <ArrowUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5] shrink-0" />
            </button>
          </Link>
        )}
      </div>
    </div>
  )
}
