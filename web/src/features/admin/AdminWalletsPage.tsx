import { Link, useLocation } from 'react-router-dom'
import {
  ShieldCheck,
  RefreshCw,
  Lock,
  // ExternalLink, // Demo BEP-20 vaults hidden
  // Copy,
  // Check,
  Smartphone,
  Wallet,
  TrendingUp,
  // Layers,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { UsdtLogo } from '@/components/brand/UsdtLogo'
// import { useAdminStore } from '@/lib/admin-store'
import { useAuth } from '@/lib/auth'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { AnimatedBalance } from '@/components/ui/AnimatedBalance'
// import { ToastNotification } from '@/components/ui/ToastNotification'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/lib/language'
import { useBalanceRefresh } from '@/lib/useBalanceRefresh'
import { dp2, grp2 } from '../customer/wallet-adapter'
import {
  fetchAdminCustody,
  fetchAdminRechargeBalance,
  fetchOverview,
} from './admin-adapter'
import { AdminWithdrawalsSection } from './AdminWithdrawalsSection'
import { AdminLoadError } from './AdminLoadError'
import { AdminPageHeader } from './AdminUi'

/**
 * Four decimals, because gas is decided in the fourth: the floor defaults to
 * 0.05 BNB and `dp2` would round a dry wallet to 0.00 and a healthy one to
 * 0.08. String in, string out — no Number() touches it (PRD §5.1).
 */
function dp4(s: string): string {
  const [whole, frac = ''] = (s || '0').split('.')
  return `${whole}.${(frac + '0000').slice(0, 4)}`
}

/**
 * Is the non-negative decimal `a` below `b`? Compared as digits, never through
 * Number(). This is the one comparison the browser makes, and it makes it
 * against the same `wallet.gasFloorBnb` the sweeper refuses at — a threshold
 * written into CSS would drift from the one that actually halts sweeping
 * (PRD §8.3).
 */
function isBelow(a: string, b: string): boolean {
  const trim = (w: string) => w.replace(/^0+(?=\d)/, '')
  const [aw, af = ''] = (a || '0').split('.')
  const [bw, bf = ''] = (b || '0').split('.')
  const [x, y] = [trim(aw), trim(bw)]
  if (x.length !== y.length) return x.length < y.length
  if (x !== y) return x < y
  const width = Math.max(af.length, bf.length)
  return af.padEnd(width, '0') < bf.padEnd(width, '0')
}

export function AdminWallets() {
  const { t } = useLanguage()
  const { pathname } = useLocation()
  const { user } = useAuth()
  const isSuperAdmin = !!user?.roles.includes('SUPER_ADMIN')
  const isWithdrawalsView = pathname.includes('/withdrawals')
  const isFinancialsView = pathname.includes('/financials')

  // const { settings, addAuditLog } = useAdminStore()
  // const baseUsdtRate = Number.isFinite(settings?.baseUsdtRate) ? settings.baseUsdtRate : 90
  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: fetchOverview })
  const {
    isRefreshing: isUsdtRefreshing,
    refreshTick: usdtRefreshTick,
    justRefreshed: usdtJustRefreshed,
    triggerRefresh: triggerUsdtRefresh,
  } = useBalanceRefresh(() => overview.refetch(), overview.isFetching)
  const rechargeFloat = useQuery({
    queryKey: ['admin', 'recharge', 'balance'],
    queryFn: fetchAdminRechargeBalance,
    enabled: isSuperAdmin,
    retry: false,
  })
  const custody = useQuery({
    queryKey: ['admin', 'custody'],
    queryFn: fetchAdminCustody,
    enabled: isSuperAdmin,
    retry: false,
    // Several RPC calls per request — `check()` walks every deposit address.
    // On load and on an explicit refresh only, never on a poll.
    refetchOnWindowFocus: false,
  })
  const live = overview.data
  const vault = custody.data?.configured ? custody.data : null

  /* Demo custody preview state & static vaults commented out
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [isVerifyingReserves, setIsVerifyingReserves] = useState(false)
  const [lastAuditTimestamp, setLastAuditTimestamp] = useState('Not checked yet')

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard?.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  // Was a 900ms timer that answered "are we solvent" with a spinner. It now
  // refetches the custody route, which answers it with the chain.
  const runReserveAudit = async () => {
    setIsVerifyingReserves(true)
    try {
      const { data } = await custody.refetch()
      setLastAuditTimestamp(new Date().toLocaleTimeString())
      addAuditLog('PROOF_OF_RESERVES_CHECK', 'SOLVENCY', 'Reserves checked against BSC custody and the ledger')
      showToast(
        data?.configured
          ? data.reconciliation.clean
            ? 'Reserves check complete: ledger and chain agree.'
            : `Reserves check complete: drift of ${dp2(data.reconciliation.drift)} USDT.`
          : 'The chain is not configured in this environment.',
      )
    } finally {
      setIsVerifyingReserves(false)
    }
  }

  const fiatNodalAccounts = [
    { bank: 'HDFC Bank Ltd', accNo: '••••9102', role: 'P2P Reference Rail', balance: 2500000 },
    { bank: 'ICICI Bank Ltd', accNo: '••••3821', role: 'IMPS Settlement Pool', balance: 1800000 },
    { bank: 'Axis Bank Ltd', accNo: '••••1109', role: 'Backup Merchant Buffer', balance: 1250000 },
  ]
  */

  return (
    <div className="space-y-6">
      {/* {toastMessage && <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />} */}

      {/* Header */}
      <AdminPageHeader
        icon={<Wallet className="w-5 h-5" />}
        tone="emerald"
        title={
          isWithdrawalsView
            ? 'Withdrawal Review & Custody Ceilings'
            : isFinancialsView
              ? 'Platform Financials, Custody & Reserves'
              : 'System Vaults, Custody & Reserves'
        }
        subtitle={
          isWithdrawalsView
            ? 'Live manual review queue for queued BEP-20 withdrawals (PRD §8.4) alongside authoritative engine ledger totals.'
            : 'Authoritative engine ledger totals and live BEP-20 withdrawal review queue (PRD §8.4).'
        }
        right={
          <Link
            to="/admin/settings"
            className="flex-1 sm:flex-initial text-center rounded-xl border border-nx-border bg-nx-surface px-3.5 py-2 text-xs font-bold text-nx-text hover:opacity-85 whitespace-nowrap"
          >
            Gas & Sweep Bounds →
          </Link>
        }
      />

      {/* Prioritise Live Withdrawal Queue at top when on /admin/withdrawals */}
      {isWithdrawalsView && <AdminWithdrawalsSection />}

      {/* Live Ledger vs Demo Custody Banner */}
      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-500">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-bold text-sm text-emerald-500">BEP-20 Custody & Ledger Reconciliation</h3>
                <span className="rounded-full bg-nx-card px-2.5 py-0.5 text-[10px] font-mono font-bold text-nx-text border border-nx-border">
                  BNB Smart Chain (BSC)
                </span>
                {usdtJustRefreshed && !isUsdtRefreshing && (
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-500 border border-emerald-500/30 animate-balance-pop">
                    {t('admin.walletsSynced')}
                  </span>
                )}
              </div>
              <p className="text-xs text-nx-muted mt-0.5 font-mono flex flex-wrap items-center gap-x-1.5">
                <span>Live Escrow Locked:</span>
                <AnimatedBalance
                  value={live ? `${dp2(live.escrowLockedUsdt ?? '0')} USDT` : '—'}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-20"
                  skeletonTone="neutral"
                />
                <span>· Live Bond Pool:</span>
                <AnimatedBalance
                  value={live ? `${dp2(live.bondedUsdt ?? '0')} USDT` : '—'}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-20"
                  skeletonTone="neutral"
                />
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            {isSuperAdmin && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-nx-card px-3 py-1.5 text-xs font-mono font-bold text-nx-text border border-nx-border">
                <Smartphone className="h-3.5 w-3.5 text-nx-accent" />
                <span>
                  A1Topup Float:{' '}
                  {rechargeFloat.isPending
                    ? '…'
                    : rechargeFloat.isSuccess
                      ? rechargeFloat.data.balanceInr
                        ? `₹${grp2(rechargeFloat.data.balanceInr)}`
                        : 'Unavailable'
                      : 'Unavailable'}
                </span>
                {rechargeFloat.data?.plan && (
                  <span className="text-nx-muted">
                    · {rechargeFloat.data.plan.planName}
                    {rechargeFloat.data.plan.hitsLeftToday != null
                      ? ` · ${rechargeFloat.data.plan.hitsLeftToday} hits left`
                      : ''}
                  </span>
                )}
              </span>
            )}
            <button
              type="button"
              disabled={isUsdtRefreshing}
              onClick={() => void triggerUsdtRefresh()}
              aria-label="Refresh USDT ledger balances"
              title="Refresh live USDT ledger balances"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] px-3 py-1.5 text-xs font-black text-slate-950 shadow-xs active:scale-95 transition-all cursor-pointer disabled:opacity-80"
            >
              <UsdtLogo className="w-3.5 h-3.5" />
              <span>{isUsdtRefreshing ? t('admin.walletsRefreshing') : t('admin.walletsRefresh')}</span>
              <RefreshCw className={cn('h-3.5 w-3.5 stroke-[2.5]', isUsdtRefreshing && 'animate-spin')} />
            </button>
          </div>
        </div>
      </div>

      {/* 3 Live Ledger KPI Cards (Demo custody card hidden) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-nx-border bg-nx-card p-5 min-w-0 shadow-xs hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Live Escrow Locked</p>
            <div className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-500 border border-amber-500/25 flex items-center justify-center shrink-0">
              <Lock className="w-3.5 h-3.5" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="mt-2 h-8 w-32" />
          ) : (
            <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-amber-500 break-words">
              {live ? (
                <AnimatedBalance
                  value={`${dp2(live.escrowLockedUsdt ?? '0')} USDT`}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-32"
                />
              ) : (
                '—'
              )}
            </p>
          )}
          <p className="mt-1 text-xs text-nx-muted">Authoritative LOCKED ledger</p>
        </div>

        <div className="rounded-2xl border border-nx-border bg-nx-card p-5 min-w-0 shadow-xs hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Live Merchant Bond Pool</p>
            <div className="w-7 h-7 rounded-xl bg-sky-500/15 text-sky-500 border border-sky-500/25 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-3.5 h-3.5" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="mt-2 h-8 w-32" />
          ) : (
            <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-sky-500 break-words">
              {live ? (
                <AnimatedBalance
                  value={`${dp2(live.bondedUsdt ?? '0')} USDT`}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-32"
                  skeletonTone="neutral"
                />
              ) : (
                '—'
              )}
            </p>
          )}
          <p className="mt-1 text-xs text-nx-muted">Authoritative BONDED ledger</p>
        </div>

        <div className="rounded-2xl border border-nx-border bg-nx-card p-5 min-w-0 shadow-xs hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Live Platform Revenue</p>
            <div className="w-7 h-7 rounded-xl bg-emerald-500/15 text-nx-mint border border-emerald-500/25 flex items-center justify-center shrink-0">
              <TrendingUp className="w-3.5 h-3.5" />
            </div>
          </div>
          {overview.isPending ? (
            <Skeleton className="mt-2 h-8 w-32" />
          ) : (
            <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-nx-mint break-words">
              {live ? (
                <AnimatedBalance
                  value={`${dp2(live.revenueUsdt ?? '0')} USDT`}
                  isRefreshing={isUsdtRefreshing}
                  refreshTick={usdtRefreshTick}
                  skeletonClassName="h-[1.2em] w-32"
                  skeletonTone="neutral"
                />
              ) : (
                '—'
              )}
            </p>
          )}
          <p className="mt-1 text-xs text-nx-muted">Authoritative REVENUE ledger</p>
        </div>

        {/* Demo KPI Card + Static Custody Vaults & Fiat Nodal Pools commented out
        <div className="rounded-2xl border border-nx-border bg-nx-card p-5 min-w-0 shadow-xs hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Hot Wallet USDT</p>
            <div className="w-7 h-7 rounded-xl bg-orange-500/15 text-orange-500 border border-orange-500/25 flex items-center justify-center shrink-0">
              <Flame className="w-3.5 h-3.5" />
            </div>
          </div>
          {isSuperAdmin && custody.isPending ? (
            <Skeleton className="mt-2 h-8 w-32" />
          ) : (
            <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-orange-500 break-words">
              {vault ? `${dp2(vault.hot.usdt)} USDT` : '—'}
            </p>
          )}
          <p className="mt-1 text-xs text-nx-muted">
            {!isSuperAdmin
              ? 'Super admins only'
              : vault
                ? 'Live on-chain hot wallet'
                : 'Chain not configured'}
          </p>
        </div>
        */}
      </div>

      {/* Show Live Withdrawal Queue below KPI cards when viewing Wallets / Financials */}
      {!isWithdrawalsView && <AdminWithdrawalsSection />}

      {/* Demo On-Chain Vault Infrastructure & Fiat Nodal Pools commented out until live custody telemetry routes exist */}
    </div>
  )
}
