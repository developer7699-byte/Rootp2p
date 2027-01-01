import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  Store,
  ShieldCheck,
  TrendingUp,
  ArrowDown,
  ArrowUp,
  Lock,
  History,
  ChevronRight,
  Building2,
  Sliders,
  Bell,
  UserCheck,
  Eye,
  EyeOff,
  Wallet,
  RefreshCw,
  Gift,
  LifeBuoy,
  ShieldAlert,
} from 'lucide-react'
import { UsdtLogo } from '@/components/brand/UsdtLogo'
import { cn } from '@/lib/utils'
import { useAuth } from '@/lib/auth'
import { useBalanceRefresh } from '@/lib/useBalanceRefresh'
import { AnimatedBalance } from '@/components/ui/AnimatedBalance'
import { t } from '@/lib/copy'
import { dp2, grp2, fetchWallet } from '@/features/customer/wallet-adapter'
import { fetchOrders, type OrderDetail } from '@/features/customer/orders-adapter'
import { isTerminal } from '@/features/customer/order-actions'
import {
  fetchMerchantFeed,
  fetchDesk,
  fetchMerchantStats,
} from './merchant-orders-adapter'
import { merchantAction } from './merchant-actions'
import { MerchantKycModal } from './components/MerchantKycModal'
import { fetchMerchantDocuments } from './merchant-documents-adapter'

// Rating, completion rate and today's earnings were all unbacked for the
// whole of v1 and rendered a permanent dash. They are real now: ratings come
// from `merchant_review` and the rest from `GET /p2p/merchant/stats`, which
// PostgreSQL aggregates so no money is summed in a JavaScript number
// (PRD §5.1). This is only the fallback for a figure still loading or
// genuinely absent — a desk nobody has rated shows "No ratings yet", never
// a zero.
const NA = '—'

export function MerchantHome() {
  const { user } = useAuth()
  const [isBalanceVisible, setIsBalanceVisible] = useState(true)
  // The prompt used to fire off a sessionStorage flag set once at signup, so
  // a merchant who dismissed it never saw it again — and it gated nothing
  // anyway. It now follows the desk's real verification state: a locked desk
  // is shown it every visit, because a locked desk has no other way to learn
  // why its feed is empty.
  const documents = useQuery({
    queryKey: ['merchant-documents'],
    queryFn: fetchMerchantDocuments,
    retry: false,
  })
  const deskVerified = documents.data?.tradingUnlocked ?? false
  const [dismissedKyc, setDismissedKyc] = useState(false)
  const showKycModal =
    documents.data !== undefined && !deskVerified && !dismissedKyc

  const closeKycModal = () => setDismissedKyc(true)

  const wallet = useQuery({ queryKey: ['wallet'], queryFn: fetchWallet })
  const {
    isRefreshing: isWalletRefreshing,
    refreshTick: walletRefreshTick,
    justRefreshed: walletJustRefreshed,
    triggerRefresh: triggerWalletRefresh,
  } = useBalanceRefresh(() => wallet.refetch(), wallet.isFetching)
  const feed = useQuery({
    queryKey: ['merchant-feed'],
    queryFn: fetchMerchantFeed,
    refetchInterval: 4000,
  })
  const orders = useQuery({
    queryKey: ['merchant-orders'],
    queryFn: fetchOrders,
    refetchInterval: 4000,
  })
  const desk = useQuery({ queryKey: ['merchant-desk'], queryFn: fetchDesk })
  // `GET /p2p/merchant/stats` has returned today's settled USDT and INR all
  // along; this screen simply never called it and rendered "Not tracked in
  // v1" over figures the engine already had.
  const stats = useQuery({
    queryKey: ['merchant-stats'],
    queryFn: fetchMerchantStats,
  })

  const snap = wallet.data
  const feedOrders = feed.data ?? []
  const mine = (orders.data ?? []).filter((o) => o.role === 'MERCHANT')

  // Orders needing the merchant now, engine vocabulary, both sides: BUY → confirm
  // receipt; SELL → submit the UTR (SELL went live 2026-12-03).
  const actionRequired = mine.filter((o) => {
    const a = merchantAction(o)
    return a === 'CONFIRM_RECEIPT' || a === 'SUBMIT_UTR'
  })
  const activeCount = mine.filter((o) => !isTerminal(o.status)).length
  // Integer read from COMPLETED orders — not money, safe client-side.
  const settledTrades = mine.filter((o) => o.status === 'COMPLETED').length

  const deskName = desk.data?.deskName ?? (desk.isLoading ? '…' : 'Your Desk')
  const deskStatus = desk.data?.status ?? null
  const noDesk = !desk.isLoading && !desk.isError && desk.data == null

  const money = (s: string | undefined, suffix = ' USDT') =>
    s === undefined ? NA : isBalanceVisible ? `${dp2(s)}${suffix}` : '••••'

  // A gift card order neither our stock nor Rooter can serve is broadcast to
  // desks an admin has granted GIFT_CARD_SOURCE. Quick Actions is the only
  // reachable "everything else" surface for the merchant panel, so the tile
  // is appended here rather than left behind a URL nobody can click to.
  const quickActions: {
    label: string
    icon: typeof Store
    to: string
    badge?: string
  }[] = [
    { label: t('merchantQuick.available') || 'Available', icon: Store, to: '/merchant/available-orders', badge: feedOrders.length > 0 ? `${feedOrders.length}` : undefined },
    { label: t('merchantQuick.escrows') || 'Escrows', icon: Lock, to: '/merchant/active-orders', badge: activeCount > 0 ? `${activeCount}` : undefined },
    { label: t('merchantQuick.allOrders') || 'All Orders', icon: History, to: '/merchant/orders' },
    { label: t('merchantQuick.earnings') || 'Earnings', icon: TrendingUp, to: '/merchant/earnings' },
    { label: t('merchantQuick.banks') || 'Banks / UPI', icon: Building2, to: '/merchant/payment-methods' },
    { label: t('merchantQuick.limits') || 'Limits', icon: Sliders, to: '/merchant/settings' },
    { label: t('merchantQuick.alerts') || 'Alerts', icon: Bell, to: '/merchant/notifications' },
    { label: t('merchantQuick.profile') || 'Desk Profile', icon: UserCheck, to: '/merchant/profile' },
    // `/merchant/support` has been routed since the shared ticket surface
    // landed, and was reachable only from a modal inside the profile screen.
    // Password, 2FA and signed-in devices. The engine has served all three
    // since the customer app shipped; the merchant panel called none of them.
    { label: t('merchantQuick.security') || 'Security', icon: ShieldAlert, to: '/merchant/security' },
    { label: t('merchantQuick.support') || 'Support', icon: LifeBuoy, to: '/merchant/support' },
    ...(user?.capabilities?.includes('GIFT_CARD_SOURCE')
      ? [{ label: t('merchantQuick.giftCardDesk') || 'Gift Card Desk', icon: Gift, to: '/merchant/gift-card-desk' }]
      : []),
  ]

  return (
    <div className="space-y-3.5 sm:space-y-4 max-w-lg mx-auto w-full pb-3 relative">
      {/* 1. DESK IDENTITY & STATUS */}
      <div className="rounded-3xl bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] text-slate-950 dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] dark:text-white p-4.5 sm:p-5 shadow-md dark:shadow-xl border border-[#f7a83b]/55 dark:border-[#f7a83b]/35 relative overflow-hidden space-y-3.5">
        <div className="absolute -top-12 -right-12 w-36 h-36 bg-[#f7a83b]/25 dark:bg-[#f7a83b]/15 rounded-full blur-2xl pointer-events-none" />
        <div className="flex items-start justify-between gap-3 relative z-10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[#f7a83b] text-slate-950 border border-amber-300/60 dark:bg-[#f7a83b]/20 dark:text-[#f7a83b] dark:border-[#f7a83b]/40 flex items-center justify-center font-bold shadow-sm shrink-0">
              <Store className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="text-base font-black tracking-tight truncate">{deskName}</h1>
                {deskVerified && (
                  <span className="px-1 py-0.2 rounded-full bg-[#f7a83b] text-slate-950 text-[9px] font-black shrink-0">✓</span>
                )}
              </div>
              <p className="text-[11px] text-amber-900/80 dark:text-amber-200/75 font-semibold">
                {settledTrades} {t('merchantWallet.settledTrades')} ·{' '}
                {t('merchantDash.rating')}{' '}
                {stats.data?.averageRating
                  ? `${stats.data.averageRating} (${stats.data.ratingCount})`
                  : 'No ratings yet'}
              </p>
            </div>
          </div>
          <span
            className={cn(
              'px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center gap-1 backdrop-blur-sm shrink-0 shadow-2xs border',
              deskVerified
                ? 'bg-white/75 dark:bg-[#f7a83b]/15 text-amber-900 dark:text-[#f7a83b] border-[#f7a83b]/45 dark:border-[#f7a83b]/35'
                : 'bg-slate-900/5 dark:bg-white/5 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-white/10',
            )}
          >
            <ShieldCheck className="w-3 h-3" />
            <span>
              {deskVerified ? t('merchantWallet.verifiedDesk') : 'Unverified'}
            </span>
          </span>
        </div>

        <div className="pt-2 flex items-center justify-between border-t border-[#f7a83b]/30 dark:border-[#f7a83b]/20 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'w-2.5 h-2.5 rounded-full',
                deskStatus === 'ACTIVE' ? 'bg-[#f59e26] dark:bg-[#f7a83b] animate-pulse' : 'bg-slate-400 dark:bg-slate-500',
              )}
            />
            <span className="font-bold text-[11px] text-slate-900 dark:text-amber-100">
              {desk.isError
                ? 'Desk status unavailable'
                : noDesk
                  ? 'No desk yet'
                  : deskStatus
                    ? `Desk ${deskStatus}`
                    : 'Desk status unavailable'}
            </span>
          </div>
          {noDesk ? (
            <Link
              to="/merchant/profile"
              className="px-3 py-1 rounded-full text-[10px] font-black bg-[#f7a83b] text-slate-950 hover:bg-[#f59e26] shadow-2xs"
            >
              Open Desk
            </Link>
          ) : null}
        </div>
      </div>

      {/* 2. LIQUIDITY VAULT */}
      <div className="w-full rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100/90 dark:border-slate-800/80 p-4 sm:p-5 shadow-xs space-y-4 relative overflow-hidden">
        {isWalletRefreshing && (
          <div className="absolute inset-0 pointer-events-none bg-gradient-to-r from-transparent via-amber-200/35 dark:via-amber-300/15 to-transparent animate-shimmer-fast z-0" />
        )}
        <div className="space-y-1 relative z-10">
          <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold truncate">{t('merchantWallet.deskVault')}</span>
              <button
                type="button"
                onClick={() => setIsBalanceVisible(!isBalanceVisible)}
                className="p-0.5 rounded text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
                aria-label="Toggle balance visibility"
              >
                {isBalanceVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              </button>
              {walletJustRefreshed && !isWalletRefreshing && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 animate-balance-pop shrink-0">
                  {t('merchantWallet.updated')}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] font-mono text-amber-800 dark:text-[#f7a83b] font-bold bg-[#f7a83b]/15 border border-[#f7a83b]/30 px-2 py-0.5 rounded-full">
                ₹{snap?.usdtInrRate ? dp2(snap.usdtInrRate) : NA}
              </span>
              <button
                type="button"
                disabled={isWalletRefreshing}
                onClick={() => void triggerWalletRefresh()}
                aria-label="Refresh USDT balance"
                title="Refresh USDT balance"
                className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-0.5 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 shadow-2xs active:scale-95 transition-all cursor-pointer disabled:opacity-80"
              >
                <UsdtLogo className="w-3.5 h-3.5" />
                <span>{isWalletRefreshing ? t('merchantWallet.refreshing') : t('merchantWallet.refresh')}</span>
                <RefreshCw className={cn('w-3 h-3 stroke-[2.5]', isWalletRefreshing && 'animate-spin')} />
              </button>
            </div>
          </div>

          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white font-mono tabular-nums">
              {snap ? (
                <AnimatedBalance
                  value={isBalanceVisible ? `$${dp2(snap.wallet.totalUsdt)}` : '$••••••'}
                  isRefreshing={isWalletRefreshing}
                  refreshTick={walletRefreshTick}
                  skeletonClassName="h-[1.2em] w-40"
                  skeletonTone="neutral"
                />
              ) : (
                NA
              )}
            </span>
            {snap?.wallet.inrEstimate && isBalanceVisible ? (
              <span className="text-xs text-slate-400 font-medium font-mono">
                <AnimatedBalance
                  value={`(≈ ₹${grp2(snap.wallet.inrEstimate)})`}
                  isRefreshing={isWalletRefreshing}
                  refreshTick={walletRefreshTick}
                  skeletonClassName="h-[1.2em] w-24"
                  skeletonTone="neutral"
                />
              </span>
            ) : null}
          </div>
          {wallet.isError ? (
            <p className="text-[11px] text-rose-500">Failed: could not load the desk balance.</p>
          ) : null}

          {/* Available / Locked escrow (BUY) / Bond collateral (SELL) — three
              buckets side by side, never summed (no decimal lib on web). */}
          <div className="grid grid-cols-3 gap-2 pt-2 text-[11px]">
            <div className="p-2.5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-800 space-y-0.5 min-w-0">
              <span className="text-slate-500 dark:text-slate-400 text-[10px] font-semibold flex items-center gap-1 truncate">
                <Wallet className="w-2.5 h-2.5 shrink-0 text-[#f59e26] dark:text-[#f7a83b]" />
                <span className="truncate">{t('merchantWallet.available')}</span>
              </span>
              <span className="font-mono font-bold text-slate-900 dark:text-white text-xs block truncate">
                <AnimatedBalance
                  value={money(snap?.wallet.availableUsdt)}
                  isRefreshing={isWalletRefreshing}
                  refreshTick={walletRefreshTick}
                  skeletonClassName="h-[1.2em] w-16"
                  skeletonTone="neutral"
                />
              </span>
            </div>
            <div className="p-2.5 rounded-2xl bg-amber-500/8 border border-amber-500/20 space-y-0.5 min-w-0">
              <span className="text-amber-700 dark:text-[#f7a83b] text-[10px] font-semibold flex items-center gap-1 truncate">
                <Lock className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">{t('merchantWallet.escrow')}</span>
              </span>
              <span className="font-mono font-bold text-amber-800 dark:text-amber-300 text-xs block truncate">
                <AnimatedBalance
                  value={money(snap?.wallet.lockedUsdt)}
                  isRefreshing={isWalletRefreshing}
                  refreshTick={walletRefreshTick}
                  skeletonClassName="h-[1.2em] w-16"
                />
              </span>
            </div>
            <div className="p-2.5 rounded-2xl bg-sky-500/8 border border-sky-500/20 space-y-0.5 min-w-0">
              <span className="text-sky-700 dark:text-sky-300 text-[10px] font-semibold flex items-center gap-1 truncate">
                <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">{t('merchantWallet.bond')}</span>
              </span>
              <span className="font-mono font-bold text-sky-700 dark:text-sky-300 text-xs block truncate">
                <AnimatedBalance
                  value={money(snap?.wallet.bondedUsdt)}
                  isRefreshing={isWalletRefreshing}
                  refreshTick={walletRefreshTick}
                  skeletonClassName="h-[1.2em] w-16"
                  skeletonTone="neutral"
                />
              </span>
            </div>
          </div>
        </div>

        {/* Deposit / Withdraw open the real wallet flow (INT-3a/INT-3b) */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <Link
            to="/merchant/wallet"
            className="h-12 px-2.5 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 shadow-sm shadow-amber-500/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
          >
            <span>{t('merchantDash.deposit')}</span>
            <ArrowDown className="w-4 h-4 stroke-[2.5] shrink-0" />
          </Link>
          <Link
            to="/merchant/wallet"
            className="h-12 px-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer border border-slate-200/80 dark:border-slate-700/80 whitespace-nowrap"
          >
            <span>{t('merchantDash.withdraw')}</span>
            <ArrowUp className="w-4 h-4 stroke-[2.5] shrink-0" />
          </Link>
        </div>
      </div>

      {/* 3. PERFORMANCE STATS — 2×2 grid, every tile from the engine */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs space-y-1">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">
              {t('merchantDash.todayVolume')}
            </span>
            <TrendingUp className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
          </div>
          <p className="text-base font-black text-slate-900 dark:text-white font-mono tracking-tight">
            {stats.data ? `₹${grp2(stats.data.todaySettledInr)}` : NA}
          </p>
          <span className="text-[10px] text-slate-400 block font-mono truncate">
            {stats.data ? `${dp2(stats.data.todaySettledUsdt)} USDT` : 'Loading…'}
          </span>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs space-y-1">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">
              {t('merchantDash.todayNetFee')}
            </span>
            <ShieldCheck className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
          </div>
          <p className="text-base font-black text-slate-900 dark:text-white font-mono tracking-tight">
            {stats.data ? dp2(stats.data.platformFeesPaidUsdt) : NA}
          </p>
          <span className="text-[10px] text-slate-400 block font-medium">
            USDT fees paid, lifetime
          </span>
        </div>
        <div className="p-3.5 rounded-2xl bg-gradient-to-br from-[#fffaf0] to-white dark:from-[#191622] dark:to-[#111827] border border-[#f7a83b]/40 dark:border-[#f7a83b]/30 shadow-2xs space-y-1">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 dark:text-[#f7a83b] truncate">
              {t('merchantDash.activeEscrows')}
            </span>
            <Lock className="w-3.5 h-3.5 text-[#f59e26] dark:text-[#f7a83b] shrink-0" />
          </div>
          <p className="text-base font-black text-slate-900 dark:text-white font-mono tracking-tight">
            {activeCount} {t('merchantDash.orders')}
          </p>
          <span className="text-[10px] text-amber-700 dark:text-amber-300 block font-mono truncate">
            {money(snap?.wallet.lockedUsdt, '')} locked · {money(snap?.wallet.bondedUsdt, '')} bond
          </span>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs space-y-1">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 truncate">
              {t('merchantDash.completion')}
            </span>
            <History className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
          </div>
          <p className="text-base font-black text-slate-900 dark:text-white font-mono tracking-tight">
            {stats.data?.completionRate ? `${stats.data.completionRate}%` : NA}
          </p>
          <span className="text-[10px] text-slate-400 block font-medium">
            {stats.data?.completionRate
              ? 'Completed over assigned'
              : 'No orders assigned yet'}
          </span>
        </div>
      </div>

      {/* 4. QUICK ACTIONS */}
      <div className="w-full rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100/90 dark:border-slate-800/80 p-3.5 sm:p-4 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            {t('merchantDash.quickActions')}
          </span>
          <span className="text-[10px] font-bold text-amber-700 dark:text-[#f7a83b]">
            {t('merchantDash.deskTools')}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-y-3 min-[380px]:gap-y-3.5 gap-x-1.5 min-[380px]:gap-x-2">
          {quickActions.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="flex flex-col items-center justify-start group cursor-pointer text-center relative min-w-0 w-full py-0.5"
            >
              <div className="relative mb-1.5">
                {item.badge && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 text-[9px] font-black rounded-full bg-[#f7a83b] text-slate-950 shadow-xs ring-2 ring-white dark:ring-[#111827] flex items-center justify-center z-10">
                    {item.badge}
                  </span>
                )}
                <div className="w-11 h-11 min-[380px]:w-12 min-[380px]:h-12 sm:w-13 sm:h-13 rounded-2xl flex items-center justify-center transition-all duration-200 bg-slate-50/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 group-hover:bg-[#f7a83b]/15 dark:group-hover:bg-[#f7a83b]/15 group-hover:border-[#f7a83b]/45 group-hover:scale-105 group-active:scale-95 border border-slate-200/70 dark:border-slate-700/60 shadow-2xs">
                  <item.icon className="w-4.5 h-4.5 min-[380px]:w-5 min-[380px]:h-5 stroke-[1.8] group-hover:text-[#f59e26] dark:group-hover:text-[#f7a83b] transition-colors" />
                </div>
              </div>
              <span className="text-[10px] min-[380px]:text-[11px] font-semibold text-slate-700 dark:text-slate-300 leading-tight line-clamp-2 max-w-full px-0.5 group-hover:text-slate-950 dark:group-hover:text-white transition-colors">
                {item.label}
              </span>
            </Link>
          ))}
        </div>
      </div>

      {/* 5. ACTION REQUIRED (live orders needing the merchant) */}
      {orders.isError ? (
        <p className="text-[11px] text-rose-500 px-1">Failed: could not load your orders.</p>
      ) : actionRequired.length > 0 ? (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-black uppercase tracking-wider text-rose-500 dark:text-rose-400 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
              {t('merchantDash.actionRequiredTitle')}
            </h2>
            <span className="text-[10px] font-mono text-slate-400 font-bold">{actionRequired.length} {t('merchantDash.pending')}</span>
          </div>
          <div className="space-y-2">
            {actionRequired.map((order) => (
              <ActionCard key={order.orderId} order={order} />
            ))}
          </div>
        </div>
      ) : null}

      {/* 6. LIVE CUSTOMER ORDER BOOK */}
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#f7a83b] animate-pulse" />
            {t('merchantDash.liveOrdersTitle')}
          </h2>
          <Link
            to="/merchant/available-orders"
            className="text-[11px] font-bold text-amber-700 dark:text-[#f7a83b] hover:underline flex items-center gap-0.5"
          >
            <span>{t('merchantDash.viewAll')} ({feedOrders.length})</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="space-y-2">
          {feed.isError ? (
            <div className="p-6 text-center rounded-2xl bg-rose-500/5 border border-rose-500/20">
              <p className="text-[11px] text-rose-500">
                Failed: could not load the order feed. A desk and collateral are required to receive orders.
              </p>
            </div>
          ) : feedOrders.length === 0 ? (
            <div className="p-6 text-center rounded-3xl bg-white dark:bg-[#111827] border border-dashed border-slate-200 dark:border-slate-800 space-y-2 shadow-2xs">
              <div className="w-10 h-10 rounded-2xl bg-[#f7a83b]/15 text-amber-700 dark:text-[#f7a83b] mx-auto flex items-center justify-center">
                <Store className="w-5 h-5" />
              </div>
              <p className="text-xs font-bold text-slate-700 dark:text-slate-200">{t('merchantDash.noLiveOrders')}</p>
              <p className="text-[11px] text-slate-400">{t('merchantDash.noLiveOrdersDesc')}</p>
              <Link
                to="/merchant/available-orders"
                className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-[#f7a83b] hover:underline pt-0.5"
              >
                <span>{t('merchantDash.openOrderBook')}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ) : (
            feedOrders.slice(0, 3).map((order) => (
              <div
                key={order.orderId}
                className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs hover:border-[#f7a83b]/50 transition-all space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          'px-1.5 py-0.5 rounded-md text-[9px] font-black tracking-wide',
                          order.side === 'BUY'
                            ? 'bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b]'
                            : 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
                        )}
                      >
                        {order.side}
                      </span>
                      <span className="font-extrabold text-xs text-slate-900 dark:text-white truncate">
                        {order.side === 'BUY' ? 'Customer buying USDT' : 'Customer selling USDT'}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono block pt-0.5">Order #{order.orderId}</span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono font-black text-sm text-slate-900 dark:text-white block">
                      ₹{grp2(order.inrAmount)}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">{dp2(order.usdtAmount)} USDT</span>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800/60 text-xs">
                  <span className="text-[10px] font-bold text-slate-400">
                    Escrow lock {dp2(order.obligationUsdt)} USDT
                  </span>
                  {/* Named for what it does. Accepting bonds USDT and needs
                      a settlement account chosen, which is the Available
                      screen's flow — a second accept button here would be a
                      second place that locks collateral. */}
                  <Link
                    to="/merchant/available-orders"
                    className="py-1.5 px-3.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs shadow-xs active:scale-95 transition-all cursor-pointer"
                  >
                    View order
                  </Link>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <MerchantKycModal
        open={showKycModal}
        deskName={desk.data?.deskName}
        onClose={closeKycModal}
      />
    </div>
  )
}

function ActionCard({ order }: { order: OrderDetail }) {
  const action = merchantAction(order)
  const label = action === 'CONFIRM_RECEIPT' ? 'Verify & Release' : 'Submit UTR'
  return (
    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border-2 border-[#f7a83b]/55 shadow-md space-y-2.5">
      <div className="flex justify-between items-start">
        <div>
          <span className="text-[10px] font-mono font-bold text-slate-400 block">Order #{order.orderId}</span>
          <span className="text-sm font-black text-slate-900 dark:text-white font-mono">
            ₹{grp2(order.inrAmount)}
          </span>
          <span className="text-xs text-slate-500 font-mono pl-1.5">({dp2(order.usdtAmount)} USDT)</span>
        </div>
        <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b]">
          {order.status}
        </span>
      </div>
      <Link
        to={`/merchant/orders/${order.orderId}`}
        className="block w-full py-2 px-3 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 text-xs font-black shadow-xs cursor-pointer active:scale-95 transition-all text-center"
      >
        {label}
      </Link>
    </div>
  )
}
