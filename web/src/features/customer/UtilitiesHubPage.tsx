import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Car,
  CreditCard,
  Droplets,
  Flame,
  Receipt,
  Search,
  ShieldCheck,
  Smartphone,
  Tv,
  Wifi,
  X,
  Zap,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/language'
import { dp2, fetchOverview, grp2 } from './wallet-adapter'
import { BillPaymentModal } from './components/BillPaymentModal'

type UtilityServiceId =
  | 'recharge'
  | 'dth'
  | 'electricity'
  | 'broadband'
  | 'gas'
  | 'water'
  | 'fastag'
  | 'creditcard'

type ServiceGroup = 'Live Recharges' | 'Home Bills' | 'Travel & Finance'

interface UtilityServiceCard {
  id: UtilityServiceId
  label: string
  operators: string
  group: ServiceGroup
  tint: string
  iconBg: string
  iconColor: string
  icon: typeof Smartphone
  liveRoute?: string
  tag?: string
}

const UTILITY_SERVICES: UtilityServiceCard[] = [
  {
    id: 'recharge',
    label: 'Mobile Recharge',
    operators: 'Jio, Airtel, Vi, BSNL',
    group: 'Live Recharges',
    tint: '#6366f1',
    iconBg: 'bg-indigo-500/15 dark:bg-indigo-500/20',
    iconColor: 'text-indigo-600 dark:text-indigo-300',
    icon: Smartphone,
    liveRoute: '/customer/utilities/mobile-recharge',
    tag: 'Instant Live',
  },
  {
    id: 'dth',
    label: 'DTH / Cable TV',
    operators: 'Tata Play, Airtel, Dish, Sun',
    group: 'Live Recharges',
    tint: '#a855f7',
    iconBg: 'bg-purple-500/15 dark:bg-purple-500/20',
    iconColor: 'text-purple-600 dark:text-purple-300',
    icon: Tv,
    liveRoute: '/customer/utilities/dth',
    tag: 'Instant Live',
  },
  {
    id: 'electricity',
    label: 'Electricity Bill',
    operators: 'BESCOM, Adani, Tata Power',
    group: 'Home Bills',
    tint: '#f59e0b',
    iconBg: 'bg-amber-500/15 dark:bg-amber-500/20',
    iconColor: 'text-amber-600 dark:text-amber-300',
    icon: Zap,
  },
  {
    id: 'broadband',
    label: 'Broadband / Wi-Fi',
    operators: 'JioFiber, Airtel Xstream, ACT',
    group: 'Home Bills',
    tint: '#10b981',
    iconBg: 'bg-emerald-500/15 dark:bg-emerald-500/20',
    iconColor: 'text-emerald-600 dark:text-emerald-300',
    icon: Wifi,
  },
  {
    id: 'gas',
    label: 'Piped Gas (PNG)',
    operators: 'MGL, IGL, Gujarat Gas',
    group: 'Home Bills',
    tint: '#f43f5e',
    iconBg: 'bg-rose-500/15 dark:bg-rose-500/20',
    iconColor: 'text-rose-600 dark:text-rose-300',
    icon: Flame,
  },
  {
    id: 'water',
    label: 'Water Utility',
    operators: 'DJB, BWSSB, MCGM Mumbai',
    group: 'Home Bills',
    tint: '#06b6d4',
    iconBg: 'bg-cyan-500/15 dark:bg-cyan-500/20',
    iconColor: 'text-cyan-600 dark:text-cyan-300',
    icon: Droplets,
  },
  {
    id: 'fastag',
    label: 'FASTag Toll',
    operators: 'ICICI, SBI, HDFC, Paytm',
    group: 'Travel & Finance',
    tint: '#14b8a6',
    iconBg: 'bg-teal-500/15 dark:bg-teal-500/20',
    iconColor: 'text-teal-600 dark:text-teal-300',
    icon: Car,
  },
  {
    id: 'creditcard',
    label: 'Credit Card Bill',
    operators: 'HDFC, SBI, ICICI, Axis Bank',
    group: 'Travel & Finance',
    tint: '#6366f1',
    iconBg: 'bg-indigo-500/15 dark:bg-indigo-500/20',
    iconColor: 'text-indigo-600 dark:text-indigo-300',
    icon: CreditCard,
  },
]

const CATEGORIES: Array<'ALL' | ServiceGroup> = [
  'ALL',
  'Live Recharges',
  'Home Bills',
  'Travel & Finance',
]

export function UtilitiesHub() {
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | ServiceGroup>('ALL')
  const [selectedCat, setSelectedCat] = useState<UtilityServiceId>('electricity')
  const [isModalOpen, setIsModalOpen] = useState(false)

  // Deep-link support: /customer/utilities?service=electricity opens the preview directly
  useEffect(() => {
    const param = searchParams.get('service') as UtilityServiceId | null
    if (!param) return
    const match = UTILITY_SERVICES.find((s) => s.id === param)
    if (!match) return
    if (match.liveRoute) {
      navigate(match.liveRoute, { replace: true })
      return
    }
    setSelectedCat(match.id)
    setIsModalOpen(true)
  }, [searchParams, navigate])

  const overviewQuery = useQuery({
    queryKey: ['overview'],
    queryFn: fetchOverview,
    retry: false,
  })
  const availableUsdt = overviewQuery.data?.wallet?.availableUsdt
    ? dp2(overviewQuery.data.wallet.availableUsdt)
    : null
  const liveRate = overviewQuery.data?.usdtInrRate
    ? grp2(overviewQuery.data.usdtInrRate)
    : null

  const liveServices = useMemo(
    () => UTILITY_SERVICES.filter((s) => !!s.liveRoute),
    [],
  )

  const filteredServices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return UTILITY_SERVICES.filter((s) => {
      if (selectedCategory !== 'ALL' && s.group !== selectedCategory) return false
      if (!q) return true
      return (
        s.label.toLowerCase().includes(q) ||
        s.operators.toLowerCase().includes(q) ||
        s.group.toLowerCase().includes(q)
      )
    })
  }, [searchQuery, selectedCategory])

  const openService = (service: UtilityServiceCard) => {
    if (service.liveRoute) {
      navigate(service.liveRoute)
      return
    }
    setSelectedCat(service.id)
    setIsModalOpen(true)
  }

  const closeModal = () => {
    setIsModalOpen(false)
    if (searchParams.has('service')) {
      const next = new URLSearchParams(searchParams)
      next.delete('service')
      setSearchParams(next, { replace: true })
    }
  }

  return (
    <div className="space-y-4 max-w-xl mx-auto w-full pb-2">
      {/* Header (matches RechargePage sleek header) */}
      <div className="pb-2.5 border-b border-slate-200/80 dark:border-[#1E2D45]/80">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <BackButton fallback="/customer/dashboard" />
            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-base font-black text-slate-900 dark:text-white whitespace-nowrap tracking-tight leading-tight">
                {t('utils.title')}
              </h1>
              <p className="text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate leading-tight">
                {t('utils.subtitle')}
              </p>
            </div>
          </div>

          <Link
            to="/customer/utilities/recharges"
            className="px-3 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-extrabold text-slate-950 bg-gradient-to-r from-[#FFD23F] to-[#FF9500] hover:brightness-105 flex items-center gap-1 transition-all whitespace-nowrap shadow-md shadow-amber-500/20 shrink-0 active:scale-95"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>{t('utils.myRecharges')}</span>
          </Link>
        </div>
      </div>

      {/* Spotlight Hero Banner (sleek dark navy + indigo/gold glow matching RechargePage) */}
      <div className="rounded-[24px] bg-gradient-to-br from-[#0B0F1A] via-[#131834] to-[#0E1626] p-4 sm:p-5 text-white border border-indigo-500/30 shadow-xl shadow-indigo-950/25 relative overflow-hidden">
        <div className="absolute -top-14 -right-10 w-44 h-44 rounded-full bg-indigo-500/25 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-12 left-4 w-36 h-36 rounded-full bg-[#FFD23F]/15 blur-3xl pointer-events-none" />
        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-indigo-500/20 text-indigo-200 border border-indigo-400/35">
              <Zap className="w-2.5 h-2.5 text-[#FFD23F]" />
              {t('utils.heroBadge')}
            </span>
            <h2 className="text-[15px] sm:text-base font-black tracking-tight leading-snug text-white">
              {t('utils.heroTitle')}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-semibold text-slate-200">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Mobile &amp; DTH Live
              </span>
              {availableUsdt && (
                <span className="px-2 py-0.5 rounded-lg bg-[#FFD23F]/15 text-[#FFD23F] border border-[#FFD23F]/30 tabular-nums font-bold">
                  Bal: {availableUsdt} USDT
                </span>
              )}
              {liveRate && (
                <span className="px-2 py-0.5 rounded-lg bg-white/10 border border-white/15 tabular-nums font-medium">
                  1 USDT ≈ ₹{liveRate}
                </span>
              )}
            </div>
          </div>
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-[#6366F1] via-[#4F46E5] to-[#312E81] text-white flex items-center justify-center shadow-lg shadow-indigo-500/40 shrink-0 ring-1 ring-white/20">
            <Zap className="w-6 h-6 sm:w-7 sm:h-7 stroke-[2.2] text-[#FFD23F]" />
          </div>
        </div>
      </div>

      {/* Featured Live Services (Mobile Recharge & DTH) */}
      {selectedCategory === 'ALL' && !searchQuery.trim() && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <h2 className="text-[13px] font-black text-slate-900 dark:text-white tracking-tight">
                Live Instant Recharges
              </h2>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Instant Settlement
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {liveServices.map((srv) => {
              const Icon = srv.icon
              const quickOps =
                srv.id === 'recharge'
                  ? ['Jio', 'Airtel', 'Vi', 'BSNL']
                  : ['Tata Play', 'Airtel', 'Dish', 'Sun']
              return (
                <div
                  key={`live-${srv.id}`}
                  className="group relative flex flex-col justify-between p-3 sm:p-3.5 rounded-[22px] border border-indigo-500/25 dark:border-indigo-500/35 bg-gradient-to-br from-indigo-500/[0.06] via-white to-white dark:from-[#131B35] dark:via-[#0E1626] dark:to-[#0B0F1A] hover:border-indigo-500/70 shadow-sm hover:shadow-lg hover:shadow-indigo-500/15 text-left transition-all duration-200 overflow-hidden"
                >
                  <div
                    className="pointer-events-none absolute -top-8 -right-8 w-24 h-24 rounded-full blur-2xl opacity-25 group-hover:opacity-45 transition-opacity"
                    style={{ backgroundColor: srv.tint }}
                  />
                  <button
                    type="button"
                    onClick={() => openService(srv)}
                    className="relative z-10 text-left w-full cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2 w-full">
                      <div
                        className={cn(
                          'w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ring-1 ring-inset ring-black/5 dark:ring-white/10 shadow-sm transition-transform duration-200 group-hover:scale-105',
                          srv.iconBg,
                          srv.iconColor,
                        )}
                      >
                        <Icon className="w-5 h-5 stroke-[2.2]" />
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        LIVE
                      </span>
                    </div>

                    <p className="mt-2.5 text-[12.5px] sm:text-[13px] font-black text-slate-900 dark:text-white leading-tight tracking-tight">
                      {srv.label}
                    </p>
                  </button>

                  <div className="relative z-10 flex flex-wrap gap-1 mt-2">
                    {quickOps.map((op) => (
                      <Link
                        key={op}
                        to={`${srv.liveRoute}?op=${encodeURIComponent(op)}`}
                        className="px-1.5 py-0.5 rounded-md bg-slate-100/90 dark:bg-[#1A243C] hover:bg-indigo-500 hover:text-white dark:hover:bg-indigo-500 text-[9.5px] font-bold text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-white/5 transition-colors"
                      >
                        {op}
                      </Link>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => openService(srv)}
                    className="relative z-10 mt-3 pt-2.5 border-t border-slate-200/70 dark:border-[#1E2D45] flex items-center justify-between gap-1 w-full cursor-pointer"
                  >
                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                      Min ₹10
                    </span>
                    <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full bg-gradient-to-r from-[#FFD23F] to-[#FF9500] text-[10px] font-black text-slate-950 shadow-sm shadow-amber-500/20 group-hover:brightness-105 transition-all">
                      Recharge
                      <ArrowRight className="w-2.5 h-2.5" />
                    </span>
                  </button>
                </div>
              )
            })}
          </div>

          {/* One-Tap Popular Mobile Plans */}
          <div className="rounded-[22px] border border-slate-200/80 dark:border-[#1E2D45] bg-white dark:bg-[#0E1626] p-3.5 space-y-2.5 shadow-sm">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="font-black text-slate-900 dark:text-white tracking-tight">
                Popular Prepaid Packs
              </span>
              <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                1-tap live USDT quote
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { amt: '199', desc: '1.5GB/day · 28d' },
                { amt: '299', desc: '2GB/day + 5G · 28d' },
                { amt: '719', desc: '1.5GB/day · 84d' },
                { amt: '999', desc: 'Unlim 5G · 84d' },
              ].map((pack) => (
                <Link
                  key={pack.amt}
                  to={`/customer/utilities/mobile-recharge?amount=${pack.amt}`}
                  className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2D45] bg-slate-50/80 dark:bg-[#0B0F1A] hover:border-indigo-500/70 hover:bg-indigo-50/70 dark:hover:bg-indigo-500/10 transition-all text-left block group"
                >
                  <span className="text-xs font-black tabular-nums text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-300 block">
                    ₹{pack.amt}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate mt-0.5">
                    {pack.desc}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Search Bar */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search Mobile Recharge, DTH, Electricity, FASTag, Gas..."
          className="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200/90 dark:border-[#1E2D45] text-xs font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500/60 shadow-xs transition-all"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Category Filter Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedCategory(cat)}
            className={cn(
              'px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 transition-all cursor-pointer border',
              selectedCategory === cat
                ? 'bg-gradient-to-r from-[#6366F1] to-[#4F46E5] text-white border-indigo-400/50 shadow-md shadow-indigo-500/25'
                : 'bg-white dark:bg-[#0E1626] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#1E2D45] hover:border-indigo-500/50 hover:text-indigo-600 dark:hover:text-white',
            )}
          >
            {cat === 'ALL' ? 'All Services' : cat}
          </button>
        ))}
      </div>

      {/* All Bill & Utility Categories Grid (sleek responsive cards matching RechargePage) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs px-0.5">
          <span className="font-black text-slate-900 dark:text-slate-100 tracking-tight">
            All Billers &amp; Utilities ({filteredServices.length})
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            {liveServices.length} Live
          </span>
        </div>

        {filteredServices.length === 0 ? (
          <div className="p-8 rounded-3xl bg-white dark:bg-[#0E1626] border border-dashed border-slate-200 dark:border-[#1E2D45] text-center space-y-2.5">
            <Search className="w-6 h-6 mx-auto text-slate-400" />
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                No matching biller or utility found
              </p>
              <p className="text-[11px] text-slate-400">
                Try clearing your filter or searching another category.
              </p>
            </div>
            {(searchQuery || selectedCategory !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('')
                  setSelectedCategory('ALL')
                }}
                className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-[#FFD23F] to-[#FF9500] text-slate-950 text-[11px] font-extrabold cursor-pointer hover:brightness-105 shadow-sm"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            {filteredServices.map((srv) => {
              const Icon = srv.icon
              const isLive = !!srv.liveRoute
              return (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => openService(srv)}
                  className={cn(
                    'relative rounded-[22px] border bg-white dark:bg-[#0E1626] shadow-sm hover:shadow-xl cursor-pointer hover:-translate-y-0.5 active:scale-[0.98] text-left transition-all duration-200 overflow-hidden flex flex-col justify-between group',
                    isLive
                      ? 'border-indigo-500/35 dark:border-indigo-500/40 hover:border-indigo-400 hover:shadow-indigo-500/20'
                      : 'border-slate-200/90 dark:border-[#1E2D45] hover:border-[#FFD23F]/60 hover:shadow-amber-500/10',
                  )}
                >
                  {/* Top tinted header band with subtle ambient glow */}
                  <div
                    className="relative p-3 pb-2.5 flex items-center justify-between gap-1.5 border-b border-slate-100/90 dark:border-white/[0.06] overflow-hidden"
                    style={{
                      background: `linear-gradient(135deg, ${srv.tint}22 0%, ${srv.tint}08 60%, transparent 100%)`,
                    }}
                  >
                    <div
                      className="pointer-events-none absolute -top-6 -left-6 w-16 h-16 rounded-full blur-2xl opacity-30 group-hover:opacity-55 transition-opacity"
                      style={{ backgroundColor: srv.tint }}
                    />
                    <div
                      className={cn(
                        'relative z-10 w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-sm ring-1 ring-inset ring-black/5 dark:ring-white/15 transition-transform duration-200 group-hover:scale-105',
                        srv.iconBg,
                        srv.iconColor,
                      )}
                    >
                      <Icon className="w-5 h-5 stroke-[2.1]" />
                    </div>

                    <div className="relative z-10 shrink-0">
                      {isLive ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 whitespace-nowrap">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          Live
                        </span>
                      ) : (
                        <DemoBadge />
                      )}
                    </div>
                  </div>

                  {/* Card body */}
                  <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-black text-slate-900 dark:text-white leading-tight tracking-tight truncate">
                        {srv.label}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                        {srv.operators}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-[#1E2D45]/90 flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-400 truncate">
                        {isLive ? 'Instant USDT' : 'BBPS Preview'}
                      </span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-[10px] font-black transition-all shrink-0',
                          isLive
                            ? 'bg-gradient-to-r from-[#6366F1] to-[#4F46E5] text-white shadow-sm shadow-indigo-500/25 group-hover:brightness-110'
                            : 'bg-[#FFD23F]/15 text-[#b45309] dark:text-[#FFD23F] border border-[#FFD23F]/25 group-hover:bg-gradient-to-r group-hover:from-[#FFD23F] group-hover:to-[#FF9500] group-hover:text-slate-950 group-hover:border-transparent',
                        )}
                      >
                        {isLive ? 'Pay' : 'Preview'}
                        <ArrowRight className="w-2.5 h-2.5" />
                      </span>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Out-of-v1 Bill Preview Modal (for Electricity, Broadband, Gas, Water, FASTag, Credit Card) */}
      <BillPaymentModal
        isOpen={isModalOpen}
        onClose={closeModal}
        initialCategory={selectedCat}
      />
    </div>
  )
}
