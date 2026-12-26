import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Smartphone, Zap, Tv, Gift, ArrowRight, Gamepad2 } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { t } from '@/lib/copy'
import {
  fetchCatalogue,
  isGamingProduct,
  type GiftCardProduct,
} from '@/features/store/store-adapter'
import { brandAsset } from '@/features/store/brand-assets'
import { fetchOperators } from '@/features/recharge/recharge-adapter'
import { dp2, grp2 } from '../wallet-adapter'

interface QuickUtilitiesSectionProps {
  onOpenBills: (cat: 'gaming' | 'recharge' | 'electricity' | 'dth') => void
  onOpenGifts?: () => void
}

const FALLBACK_VOUCHERS = [
  { id: 'flipkart', name: 'Flipkart', logo: '/brands/flipkart.svg', colour: '#2874F0', tag: 'Popular' },
  { id: 'myntra', name: 'Myntra', logo: '/brands/myntra.svg', colour: '#FF3F6C', tag: 'Fashion' },
  { id: 'swiggy', name: 'Swiggy', logo: '/brands/swiggy.svg', colour: '#FC8019', tag: 'Food' },
  { id: 'blinkit', name: 'Blinkit', logo: '/brands/blinkit.svg', colour: '#F8CB46', tag: '10-Min' },
] as const

function formatInrShort(value: string): string {
  const formatted = grp2(value)
  return formatted.endsWith('.00') ? formatted.slice(0, -3) : formatted
}

export function QuickUtilitiesSection({ onOpenBills }: QuickUtilitiesSectionProps) {
  const catalogue = useQuery({
    queryKey: ['store', 'catalogue'],
    queryFn: fetchCatalogue,
    retry: false,
    staleTime: 60_000,
  })

  // The brands under the Mobile and DTH tiles are the vendor's own table,
  // on the key the recharge screens already use. Electricity names no board:
  // the boards live behind `GET v1/recharge/billers`, and fetching eighty-
  // eight of them to print two names on a dashboard tile is not worth a call.
  const operators = useQuery({
    queryKey: ['recharge', 'operators'],
    queryFn: fetchOperators,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })
  const brandsFor = (service: 'MOBILE' | 'DTH', fallback: string) => {
    const names = (operators.data?.operators ?? [])
      .filter((o) => o.service === service)
      .slice(0, 3)
      .map((o) => o.name)
    return names.length > 0 ? names.join(' • ') : fallback
  }

  const utilityItems = [
    {
      id: 'gaming',
      name: t('dash.gameTopup'),
      desc: t('dash.gameTopupDesc'),
      icon: Gamepad2,
      color: 'text-rose-600 dark:text-rose-400',
      bg: 'bg-rose-500/12',
      cat: 'gaming' as const,
      badge: 'HOT',
    },
    {
      id: 'recharge',
      name: t('dash.mobilePrepaid'),
      desc: brandsFor('MOBILE', 'Prepaid & postpaid'),
      icon: Smartphone,
      color: 'text-[#d97706] dark:text-[#ffd166]',
      bg: 'bg-amber-500/12',
      cat: 'recharge' as const,
    },
    {
      id: 'electricity',
      name: t('dash.electricity'),
      desc: 'Fetch your board’s bill',
      icon: Zap,
      color: 'text-amber-600 dark:text-amber-400',
      bg: 'bg-yellow-500/15',
      cat: 'electricity' as const,
    },
    {
      id: 'dth',
      name: t('dash.dthRecharge'),
      desc: brandsFor('DTH', 'TV & cable'),
      icon: Tv,
      color: 'text-blue-600 dark:text-blue-400',
      bg: 'bg-blue-500/12',
      cat: 'dth' as const,
    },
  ]

  const liveVouchers: GiftCardProduct[] = (catalogue.data?.products ?? [])
    .filter((p) => !isGamingProduct(p) && p.packs.some((pack) => pack.inStock))
    .slice(0, 4)

  return (
    <div className="space-y-4">
      {/* 1. Quick Utility Rails */}
      <div className="rounded-[24px] sm:rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-3.5 min-[380px]:p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-[#f7a83b] shrink-0" />
            <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
              {t('dash.instantBillPay')}
            </h3>
          </div>
          <Link
            to="/customer/utilities"
            className="text-[11px] font-bold text-[#d97706] dark:text-[#ffd166] hover:underline flex items-center gap-0.5 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span>{t('dash.allBillers')}</span>
            <ArrowRight className="w-3 h-3" />
          </Link>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {utilityItems.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenBills(item.cat)}
                className="p-3 rounded-2xl bg-slate-50/90 dark:bg-slate-800/45 hover:bg-amber-50/60 dark:hover:bg-slate-800 border border-slate-100 dark:border-slate-800 hover:border-[#f7a83b]/55 transition-all text-left group cursor-pointer min-w-0 space-y-2 hover:-translate-y-0.5 active:scale-[0.98]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={cn(
                      'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105',
                      item.bg,
                      item.color,
                    )}
                  >
                    <Icon className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  {'badge' in item && item.badge && (
                    <span className="px-1.5 py-0.5 rounded-full text-[8.5px] font-black border shrink-0 bg-gradient-to-r from-amber-400 to-[#f7a83b] text-slate-950 border-amber-400/50 shadow-xs">
                      {item.badge}
                    </span>
                  )}
                </div>

                <div className="min-w-0">
                  <span className="text-[12px] font-black text-slate-900 dark:text-white block leading-tight group-hover:text-[#d97706] dark:group-hover:text-[#ffd166] transition-colors">
                    {item.name}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 truncate">
                    {item.desc}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* 2. Featured Digital Vouchers (Live Logos & Real Catalogue Prices) */}
      <div className="rounded-[24px] sm:rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-3.5 min-[380px]:p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Gift className="w-3.5 h-3.5 text-[#f7a83b] shrink-0" />
            <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
              {t('dash.popularVouchers')}
            </h3>
          </div>
          <Link
            to="/customer/gift-cards"
            className="text-[11px] font-bold text-[#d97706] dark:text-[#ffd166] hover:underline flex items-center gap-0.5 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span>{t('dash.allBrands')}</span>
            <ArrowRight className="w-3 h-3" />
          </Link>
        </div>

        {catalogue.isLoading ? (
          <div className="grid grid-cols-2 gap-2.5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[78px] rounded-2xl" />
            ))}
          </div>
        ) : liveVouchers.length > 0 ? (
          <div className="grid grid-cols-2 gap-2.5">
            {liveVouchers.map((p) => {
              const asset = brandAsset(p.keyword)
              const inStockPacks = p.packs.filter((pack) => pack.inStock)
              const firstPack = inStockPacks[0]
              return (
                <Link
                  key={p.productId ?? p.keyword}
                  to="/customer/gift-cards"
                  className="p-2.5 sm:p-3 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/45 hover:border-[#f7a83b]/60 hover:bg-amber-50/50 dark:hover:bg-slate-800 text-left transition-all group cursor-pointer block min-w-0 space-y-2 hover:-translate-y-0.5 active:scale-[0.98]"
                >
                  <div className="flex items-center justify-between gap-2">
                    {asset.logo ? (
                      <div className="w-8 h-8 rounded-xl bg-white p-1 border border-slate-100 shadow-2xs shrink-0 flex items-center justify-center">
                        <img src={asset.logo} alt="" className="w-full h-full object-contain" />
                      </div>
                    ) : (
                      <span
                        className="w-8 h-8 rounded-xl text-white text-xs font-black grid place-items-center shrink-0"
                        style={{ backgroundColor: asset.colour }}
                      >
                        {p.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="text-[8.5px] font-black px-2 py-0.5 rounded-full bg-[#f7a83b]/15 text-[#b45309] dark:text-[#ffd166] border border-[#f7a83b]/25 shrink-0 whitespace-nowrap">
                      {inStockPacks.length} {inStockPacks.length === 1 ? 'Pack' : 'Packs'}
                    </span>
                  </div>

                  <div className="min-w-0">
                    <span className="text-[11.5px] sm:text-xs font-black text-slate-900 dark:text-white truncate block group-hover:text-[#d97706] dark:group-hover:text-[#ffd166] transition-colors">
                      {p.name}
                    </span>
                    <div className="flex items-baseline justify-between gap-1 mt-0.5 font-mono">
                      <span className="text-[10.5px] font-bold text-slate-700 dark:text-slate-300 tabular-nums">
                        {firstPack ? `Min ₹${formatInrShort(firstPack.priceInr)}` : 'Instant PIN'}
                      </span>
                      {firstPack?.usdtAmount && (
                        <span className="text-[9.5px] text-emerald-600 dark:text-emerald-400 font-bold truncate tabular-nums">
                          {dp2(firstPack.usdtAmount)} USDT
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {FALLBACK_VOUCHERS.map((v) => (
              <Link
                key={v.id}
                to="/customer/gift-cards"
                className="p-2.5 sm:p-3 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/45 hover:border-[#f7a83b]/60 text-left transition-all group cursor-pointer block min-w-0 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="w-8 h-8 rounded-xl bg-white p-1 border border-slate-100 shadow-2xs shrink-0 flex items-center justify-center">
                    <img src={v.logo} alt="" className="w-full h-full object-contain" />
                  </div>
                  <span className="text-[8.5px] font-black px-2 py-0.5 rounded-full bg-[#f7a83b]/15 text-[#b45309] dark:text-[#ffd166] border border-[#f7a83b]/25 shrink-0">
                    {v.tag}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11.5px] sm:text-xs font-black text-slate-900 dark:text-white truncate">
                    {v.name}
                  </span>
                  <span className="text-[10px] font-bold text-[#d97706] dark:text-[#ffd166] shrink-0">
                    Shop →
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
