import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { TrendingUp, ShieldCheck, CheckCircle2, Receipt, ArrowLeftRight, Info, Gift, Lock } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { Skeleton } from '@/components/ui/skeleton'
import { dp2, grp2 } from '@/features/customer/wallet-adapter'
import { fetchDesk, fetchMerchantStats, isDeskOpen } from './merchant-orders-adapter'
import { cn } from '@/lib/utils'
import { t } from '@/lib/copy'

/**
 * Live merchant desk settlement volume & platform fee totals from
 * `GET /v1/p2p/merchant/stats` (PRD §6.4: merchant rupee spread is realized
 * outside the system, so only authoritative settled USDT/INR totals and
 * platform fees paid are displayed).
 */
export function MerchantEarnings({ view = 'earnings' }: { view?: 'earnings' | 'performance' }) {
  const statsQ = useQuery({ queryKey: ['merchant-stats'], queryFn: fetchMerchantStats })
  const deskQ = useQuery({ queryKey: ['merchant-desk'], queryFn: fetchDesk })

  const stats = statsQ.data
  const giftCard = stats?.giftCard
  const isPerformance = view === 'performance'

  /**
   * The desk's real state, not a fixed "LIVE". This badge used to be the
   * string literal `LIVE`, which it rendered for a paused desk, a desk the
   * platform had stopped, and a merchant with no desk at all — the same
   * defect the dashboard header had. `deskQ` was already loaded here for the
   * Desk Status row below, so the answer was on the page the whole time.
   *
   * LIVE only when the desk is ACTIVE *and* taking a side; an ACTIVE desk
   * with both sides switched off is PAUSED, which is what the merchant did.
   */
  const deskBadge = deskQ.isError
    ? 'Status unavailable'
    : deskQ.isLoading
      ? '…'
      : deskQ.data == null
        ? 'No desk'
        : isDeskOpen(deskQ.data)
          ? 'LIVE'
          : deskQ.data.status === 'ACTIVE'
            ? 'PAUSED'
            : deskQ.data.status
  const deskLive = !deskQ.isError && isDeskOpen(deskQ.data)

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/merchant/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              {isPerformance ? 'Desk Settlement Performance' : t('merchantEarnings.title')}
            </h1>
            <p className="text-[11px] text-slate-500">
              {isPerformance
                ? 'Live completed trade throughput & fee summary'
                : 'Authoritative settled volume & platform fees paid'}
            </p>
          </div>
        </div>
        <span
          className={cn(
            'px-2.5 py-0.5 rounded-full text-[10px] font-black border shrink-0',
            deskLive
              ? 'bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border-[#f7a83b]/35'
              : 'bg-slate-900/5 dark:bg-white/5 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-white/10',
          )}
        >
          {deskBadge}
        </span>
      </div>

      {statsQ.isError && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-400 font-semibold">
          Could not load merchant desk statistics right now.
        </div>
      )}

      {/* Hero Overview Card */}
      <div className="rounded-3xl bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] border border-[#f7a83b]/55 dark:border-[#f7a83b]/35 p-5 space-y-4 shadow-md dark:shadow-xl">
        <div className="flex justify-between items-center text-xs">
          <span className="font-bold text-slate-700 dark:text-slate-300">
            {isPerformance ? 'Lifetime Settled USDT' : 'Total Settled Volume (INR)'}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-white/70 dark:bg-[#f7a83b]/20 text-amber-900 dark:text-[#f7a83b] border border-[#f7a83b]/30">
            {deskQ.data?.deskName ?? 'Merchant Desk'}
          </span>
        </div>

        {statsQ.isPending ? (
          <Skeleton className="h-10 w-44 rounded-xl" />
        ) : (
          <div>
            <span className="text-3xl sm:text-4xl font-black text-slate-900 dark:text-white font-mono block">
              {stats
                ? isPerformance
                  ? `${dp2(stats.settledUsdt)} USDT`
                  : `₹${grp2(stats.settledInr)}`
                : '—'}
            </span>
            <span className="text-xs text-amber-900/80 dark:text-amber-200/80 font-mono">
              {stats
                ? isPerformance
                  ? `≈ ₹${grp2(stats.settledInr)} across ${stats.completedTrades} completed trades`
                  : `${dp2(stats.settledUsdt)} USDT · ${stats.completedTrades} completed trades`
                : '—'}
            </span>
          </div>
        )}

        {/* 2 Stats Split */}
        <div className="grid grid-cols-2 gap-2 pt-2 text-xs">
          <div className="p-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
            <span className="text-slate-500 dark:text-slate-400 text-[10px] block uppercase font-bold">
              Today Settled
            </span>
            <span className="font-mono font-black text-amber-700 dark:text-[#f7a83b] text-sm block">
              {stats ? `${dp2(stats.todaySettledUsdt)} USDT` : '—'}
            </span>
            <span className="text-[10px] text-slate-500 block font-mono">
              {stats ? `₹${grp2(stats.todaySettledInr)}` : '—'}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
            <span className="text-slate-500 dark:text-slate-400 text-[10px] block uppercase font-bold">
              Platform Fees Paid
            </span>
            <span className="font-mono font-black text-slate-900 dark:text-white text-sm block">
              {stats ? `${dp2(stats.platformFeesPaidUsdt)} USDT` : '—'}
            </span>
            <span className="text-[10px] text-slate-500 block">Settled BUY fees</span>
          </div>
        </div>

        {/* How the desk is judged, not just what it moved. Both figures come
            from the same `/p2p/merchant/stats` call above — this screen is
            titled "Performance" and showed neither until now. */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="p-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
            <span className="text-slate-500 dark:text-slate-400 text-[10px] block uppercase font-bold">
              Customer Rating
            </span>
            <span className="font-mono font-black text-slate-900 dark:text-white text-sm block">
              {stats?.averageRating ?? '—'}
            </span>
            <span className="text-[10px] text-slate-500 block">
              {/* Never render a mean of 0.00: an unrated desk has not earned it. */}
              {stats
                ? stats.ratingCount > 0
                  ? `from ${stats.ratingCount} ${stats.ratingCount === 1 ? 'rating' : 'ratings'}`
                  : 'No ratings yet'
                : '—'}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
            <span className="text-slate-500 dark:text-slate-400 text-[10px] block uppercase font-bold">
              Completion Rate
            </span>
            <span className="font-mono font-black text-slate-900 dark:text-white text-sm block">
              {stats?.completionRate ? `${stats.completionRate}%` : '—'}
            </span>
            <span className="text-[10px] text-slate-500 block">
              {stats?.completionRate
                ? 'Completed over assigned'
                : 'No orders assigned yet'}
            </span>
          </div>
        </div>
      </div>

      {/* Desk Metrics Breakdown */}
      <div className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs space-y-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-amber-500" />
          <div>
            <h2 className="text-xs font-black text-slate-900 dark:text-white">
              {isPerformance ? 'Execution & Desk Status' : 'Settlement Accounting (PRD §6.4)'}
            </h2>
            <p className="text-[10px] text-slate-400">PostgreSQL ledger aggregation (string-exact)</p>
          </div>
        </div>

        <div className="space-y-2 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
            <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              Completed P2P Trades
            </span>
            <span className="font-bold font-mono text-slate-900 dark:text-white">
              {stats ? stats.completedTrades : '—'}
            </span>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
            <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-amber-500" />
              Desk Status
            </span>
            <span className="font-bold text-slate-900 dark:text-white">
              {deskQ.data?.status ?? '—'}
            </span>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
            <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Receipt className="w-3.5 h-3.5 text-sky-500" />
              Desk Liquidity Vault
            </span>
            <Link to="/merchant/wallet" className="font-bold text-amber-700 dark:text-[#f7a83b] hover:underline flex items-center gap-1">
              <span>Inspect Vault</span>
              <ArrowLeftRight className="w-3 h-3" />
            </Link>
          </div>
        </div>

        <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300">
          <Info className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Merchant rupee margins settle outside the ledger (PRD §6.4). Only verified USDT/INR settled volume and
            platform BUY fees are tracked on-ledger.
          </p>
        </div>
      </div>

      {/*
        The sourcing side, kept as its own card rather than folded into the
        totals above. These stats counted P2P trades only, so a desk that
        had earned a gift-card payout saw none of it here.

        Two different trades with two different risks — a P2P settlement
        pays a spread realised in rupees outside the system, a sourcing job
        pays a fixed USDT payout against a bond — so they are added up
        separately and never into one "volume".

        Hidden entirely for a desk that has never sourced, rather than shown
        as a row of zeros for work it does not do.
      */}
      {giftCard && giftCard.deliveredJobs > 0 && (
        <div className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs space-y-3">
          <div className="flex items-center gap-2">
            <Gift className="w-5 h-5 text-amber-500" />
            <div>
              <h2 className="text-xs font-black text-slate-900 dark:text-white">
                Gift Card Sourcing
              </h2>
              <p className="text-[10px] text-slate-400">
                Payouts frozen at accept, so this is what was actually paid
              </p>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300">Cards delivered</span>
              <span className="font-bold font-mono text-slate-900 dark:text-white">
                {giftCard.deliveredJobs}
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300">Payouts earned</span>
              <span className="font-bold font-mono text-emerald-600 dark:text-emerald-400">
                {dp2(giftCard.payoutUsdt)} USDT
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300">Today</span>
              <span className="font-bold font-mono text-slate-900 dark:text-white">
                {dp2(giftCard.todayPayoutUsdt)} USDT
              </span>
            </div>

            {/* The delivery journal deliberately does not release the bond —
                a complaint window has to close first. A desk seeing only the
                payout was looking at less than the whole story. */}
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                Bond still held
              </span>
              <span className="font-bold font-mono text-slate-900 dark:text-white">
                {dp2(giftCard.bondHeldUsdt)} USDT
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
