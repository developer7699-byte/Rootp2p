import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import {
  Store,
  Building2,
  Sliders,
  TrendingUp,
  Moon,
  Sun,
  ShieldCheck,
  Headphones,
  LogOut,
  ChevronRight,
  Sparkles,
  CheckCircle2,
  X,
  Mail,
  Copy,
  Send,
  MessageSquare,
  Bell,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { TelegramAppIcon, XAppIcon } from '@/components/brand/SocialIcons'
import { useAuth } from '@/lib/auth'
import { useTheme } from '@/lib/theme'
import { t } from '@/lib/copy'
import {
  SUPPORT_EMAIL,
  SUPPORT_HOURS,
  SUPPORT_TELEGRAM,
  SUPPORT_X,
} from '@/lib/brand'
import {
  fetchDesk,
  fetchMerchantStats,
  isDeskOpen,
  openDesk,
  setDeskAvailability,
  setDeskLimits,
} from './merchant-orders-adapter'
import { fetchPaymentMethods } from '@/features/customer/payment-methods-adapter'
import {
  documentStatusCopy,
  fetchMerchantDocuments,
} from './merchant-documents-adapter'
import { MerchantKycModal } from './components/MerchantKycModal'
import { dp2 } from '@/features/customer/wallet-adapter'
import { cn } from '@/lib/utils'
import { ToastNotification } from '@/components/ui/ToastNotification'

export function MerchantProfile() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const { theme, toggle } = useTheme()
  const qc = useQueryClient()
  const { data: desk, isError: deskError } = useQuery({
    queryKey: ['merchant-desk'],
    queryFn: fetchDesk,
  })
  const { data: accounts = [] } = useQuery({
    queryKey: ['payment-methods'],
    queryFn: fetchPaymentMethods,
  })
  const { data: stats } = useQuery({
    queryKey: ['merchant-stats'],
    queryFn: fetchMerchantStats,
    retry: false,
  })
  const [newDeskName, setNewDeskName] = useState('')
  const openMut = useMutation({
    mutationFn: openDesk,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['merchant-desk'] }),
  })

  /**
   * Pausing both sides at once, which is what this one button means. The
   * engine takes them separately, so a per-side control can be added later
   * without touching the route.
   *
   * The feed is invalidated too: a paused desk is offered nothing, and
   * leaving a stale list of orders it can no longer accept on screen is how
   * a merchant learns about the pause from a 403.
   */
  const pauseMut = useMutation({
    mutationFn: setDeskAvailability,
    onSuccess: (next) => {
      void qc.invalidateQueries({ queryKey: ['merchant-desk'] })
      void qc.invalidateQueries({ queryKey: ['merchant-feed'] })
      showToast(
        next.buyEnabled || next.sellEnabled
          ? 'Desk resumed — you will be offered orders again.'
          : 'Desk paused — no new orders will be offered.',
      )
    },
    onError: (e: unknown) =>
      showToast(
        e instanceof Error ? e.message : 'Could not change the desk status.',
      ),
  })

  const deskName = desk?.deskName ?? ''
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [isLimitsModalOpen, setIsLimitsModalOpen] = useState(false)
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false)
  const [isVerifyOpen, setIsVerifyOpen] = useState(false)

  // The desk's real verification state. This page used to print the raw
  // `merchant_profile.status` enum — a locked merchant read the word
  // "APPLIED" with no explanation and no way to act on it from here.
  const { data: documents } = useQuery({
    queryKey: ['merchant-documents'],
    queryFn: fetchMerchantDocuments,
    retry: false,
  })
  const deskVerified = documents?.tradingUnlocked ?? false
  const verifyCopy = documents ? documentStatusCopy(documents) : null
  const [newMin, setNewMin] = useState('')
  const [newMax, setNewMax] = useState('')

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  // Per-desk limits are a platform setting in the engine (`order.minUsdt`,
  // `order.maxUsdt`), not a desk column, so there is nothing to save. The
  // control stays and says so, rather than toasting a change nobody made.
  const limitsMut = useMutation({
    mutationFn: setDeskLimits,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['merchant-desk'] })
      // A narrower desk is offered fewer orders, so a stale feed would list
      // work it can no longer accept.
      void qc.invalidateQueries({ queryKey: ['merchant-feed'] })
      setIsLimitsModalOpen(false)
      showToast('Limits saved.')
    },
    onError: (e: unknown) =>
      showToast(e instanceof Error ? e.message : 'Could not save those limits.'),
  })

  const handleSaveLimits = (e: React.FormEvent) => {
    e.preventDefault()
    // An empty field clears that bound back to the platform's own, which is
    // a different intent from leaving it untouched.
    limitsMut.mutate({
      minOrderUsdt: newMin.trim() === '' ? null : newMin.trim(),
      maxOrderUsdt: newMax.trim() === '' ? null : newMax.trim(),
    })
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-2 relative overflow-x-clip">
      {/* Toast Notification */}
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Top Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <BackButton fallback="/merchant/dashboard" />
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate">
              {t('merchantProfile.title')}
            </h1>
            <p className="text-[11px] text-slate-500 truncate">{t('merchantProfile.subtitle')}</p>
          </div>
        </div>
      </div>

      {/* Hero Desk Card */}
      <div className="rounded-3xl bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] text-slate-950 dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] dark:text-white p-4 sm:p-5 shadow-md dark:shadow-xl border border-[#f7a83b]/55 dark:border-[#f7a83b]/35 relative overflow-hidden space-y-3.5 sm:space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[#f7a83b] text-slate-950 border border-amber-300/60 dark:bg-[#f7a83b]/20 dark:text-[#f7a83b] dark:border-[#f7a83b]/30 flex items-center justify-center font-bold shadow-sm shrink-0">
              <Store className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-base font-black tracking-tight truncate">{deskName || 'Merchant Desk'}</h2>
                {deskVerified && (
                  <span className="px-1 py-0.2 rounded-full bg-[#f7a83b] text-slate-950 text-[9px] font-black shrink-0">
                    ✓
                  </span>
                )}
              </div>
              {/* Two different facts, and the merchant needs both: whether
                  the documents are through, and whether the platform has the
                  desk open. While unverified the first is the blocking one
                  and leads; once cleared, the operational status is what
                  matters — an ACTIVE desk and an INACTIVE one the dispute
                  tracker shut must never read the same. */}
              <p className="text-[11px] text-amber-900/80 dark:text-amber-200/80 font-semibold truncate">
                {verifyCopy && !deskVerified
                  ? verifyCopy.title
                  : (desk?.status ?? '—')}
              </p>
              <p className="text-[10px] text-amber-950/60 dark:text-slate-400 font-mono pt-0.5 truncate">{user?.email}</p>
            </div>
          </div>
        </div>

        {/*
          The explanation, not just the headline. Only `verifyCopy.title`
          was ever rendered, so the reason a desk was refused — or the
          reason the dispute tracker paused it — had nowhere to appear and
          the merchant was left with a status word and nothing to act on.
        */}
        {verifyCopy && !deskVerified && (
          <div
            className={cn(
              'p-3 rounded-2xl border text-[11px] leading-relaxed',
              verifyCopy.tone === 'rejected'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                : verifyCopy.tone === 'waiting'
                  ? 'bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-300'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300',
            )}
          >
            {verifyCopy.body}
          </div>
        )}

        {desk === null && !deskError && (
          <form
            className="flex flex-wrap sm:flex-nowrap gap-2 pt-2 border-t border-[#f7a83b]/30 dark:border-[#f7a83b]/20"
            onSubmit={(e) => {
              e.preventDefault()
              if (!newDeskName.trim()) return
              openMut.mutate(newDeskName.trim(), {
                onSuccess: () => showToast('Desk opened!'),
                onError: (err) => showToast(`Failed: ${err.message}`),
              })
            }}
          >
            <input
              type="text"
              required
              placeholder="Desk name"
              value={newDeskName}
              onChange={(e) => setNewDeskName(e.target.value)}
              className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-white/80 dark:bg-white/10 border border-[#f7a83b]/40 dark:border-white/20 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-amber-200/50"
            />
            <button
              type="submit"
              disabled={openMut.isPending}
              className="px-3.5 py-1.5 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-[10px] cursor-pointer disabled:opacity-60 shrink-0"
            >
              Open desk
            </button>
          </form>
        )}

        {/* Online Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#f7a83b]/30 dark:border-[#f7a83b]/20 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                'w-2.5 h-2.5 rounded-full shrink-0',
                isDeskOpen(desk) ? 'bg-[#f59e26] dark:bg-[#f7a83b] animate-pulse' : 'bg-slate-400 dark:bg-slate-500'
              )}
            />
            <span className="text-[11px] font-bold text-slate-900 dark:text-amber-100 truncate">
              {isDeskOpen(desk)
                ? t('merchantProfile.online')
                : t('merchantProfile.offline')}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              const open = isDeskOpen(desk)
              pauseMut.mutate({ buyEnabled: !open, sellEnabled: !open })
            }}
            disabled={pauseMut.isPending || !desk || desk.status !== 'ACTIVE'}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-[10.5px] transition-transform active:scale-95 cursor-pointer shadow-2xs shrink-0 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>
              {isDeskOpen(desk)
                ? t('merchantProfile.pause')
                : t('merchantProfile.resume')}
            </span>
          </button>
        </div>
      </div>

      {/* Desk Settings Group */}
      <div className="space-y-2">
        <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 px-1 block">
          {t('merchantProfile.preferences')}
        </span>

        <div className="rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 shadow-2xs overflow-hidden text-xs">
          {/* Settlement Accounts */}
          <Link
            to="/merchant/payment-methods"
            className="px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Building2 className="w-4 h-4 text-blue-500 shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white truncate">{t('merchantProfile.settlementAccounts')}</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-400 shrink-0 whitespace-nowrap">
              <span>{accounts.length} Accounts</span>
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </Link>

          {/* Trade Limits */}
          <button
            type="button"
            onClick={() => {
              setNewMin(desk?.minOrderUsdt ? dp2(desk.minOrderUsdt) : '')
              setNewMax(desk?.maxOrderUsdt ? dp2(desk.maxOrderUsdt) : '')
              setIsLimitsModalOpen(true)
            }}
            className="w-full px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group cursor-pointer text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Sliders className="w-4 h-4 text-[#f59e26] shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white truncate">{t('merchantProfile.tradingLimits')}</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-400 shrink-0 whitespace-nowrap">
              <span className="font-mono text-[11px] sm:text-xs">
                {desk?.minOrderUsdt || desk?.maxOrderUsdt
                  ? `${dp2(desk.minOrderUsdt ?? desk.platformMinUsdt)} - ${dp2(desk.maxOrderUsdt ?? desk.platformMaxUsdt)} USDT`
                  : 'Platform default'}
              </span>
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </button>

          {/* Earnings & Tier */}
          <Link
            to="/merchant/earnings"
            className="px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <TrendingUp className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white truncate">{t('merchantProfile.earningsTier')}</span>
            </div>
            {/*
              This said "Gold 1.50%", which describes a commission the
              platform pays a desk. No such flow exists: on a sell the
              merchant's margin is their own spread, realised in rupees
              outside the system, and on a buy the merchant *pays* the
              platform a fee (PRD §16). There is no tier table, no rate, and
              nothing posts one — so the row shows what the engine does know
              and the earnings page behind it shows the rest.
            */}
            <div className="flex items-center gap-1.5 text-slate-400 shrink-0 whitespace-nowrap">
              <span className="font-mono text-[11px] sm:text-xs">
                {stats ? `${dp2(stats.settledUsdt)} USDT settled` : '—'}
              </span>
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </Link>

          {/* Desk verification. The dashboard modal is the only other way in;
              a merchant who navigated here to find out why they cannot trade
              was shown a bare enum and left with nowhere to go. */}
          <button
            type="button"
            onClick={() => setIsVerifyOpen(true)}
            className="w-full px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group cursor-pointer text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <ShieldCheck
                className={cn(
                  'w-4 h-4 shrink-0',
                  deskVerified ? 'text-emerald-500' : 'text-amber-500',
                )}
              />
              <span className="font-bold text-slate-900 dark:text-white truncate">
                Desk verification
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
              {/* Short, because the header line above already carries the
                  full sentence — the same words twice is noise. */}
              <span
                className={cn(
                  'font-bold text-[11px] sm:text-xs',
                  deskVerified
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-[#f7a83b]',
                )}
              >
                {!documents
                  ? '—'
                  : deskVerified
                    ? 'Verified'
                    : documents.status === 'UNDER_REVIEW'
                      ? 'In review'
                      : documents.status === 'REJECTED'
                        ? 'Action needed'
                        : 'Required'}
              </span>
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </button>

          {/* Appearance Toggle */}
          <button
            type="button"
            onClick={(e) => {
              toggle(e)
              showToast(theme === 'dark' ? 'Switched to Light Mode' : 'Switched to Dark Mode')
            }}
            className="w-full px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group cursor-pointer text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              {theme === 'dark' ? <Moon className="w-4 h-4 text-indigo-400 shrink-0" /> : <Sun className="w-4 h-4 text-amber-500 shrink-0" />}
              <span className="font-bold text-slate-900 dark:text-white truncate">{t('merchantProfile.appearance')}</span>
            </div>
            <span className="font-bold text-slate-400 shrink-0 whitespace-nowrap">
              {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
            </span>
          </button>

          {/* Arbitrator Support */}
          <button
            type="button"
            onClick={() => setIsSupportModalOpen(true)}
            className="w-full px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group cursor-pointer text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <ShieldCheck className="w-4 h-4 text-[#f59e26] shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white truncate">{t('merchantProfile.supportDesk')}</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-400 shrink-0 whitespace-nowrap">
              {SUPPORT_HOURS && (
                <span className="text-amber-700 dark:text-[#f7a83b] font-bold">{SUPPORT_HOURS}</span>
              )}
              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </button>

          {/* Sign Out */}
          <button
            type="button"
            onClick={async () => {
              await logout()
              navigate('/login')
            }}
            className="w-full px-3.5 sm:px-4 py-3.5 flex items-center justify-between gap-2.5 text-rose-500 hover:bg-rose-500/10 transition-colors group cursor-pointer text-left font-bold"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('merchantProfile.logout')}</span>
            </div>
            <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform shrink-0" />
          </button>
        </div>
      </div>

      <MerchantKycModal
        open={isVerifyOpen}
        deskName={deskName}
        onClose={() => setIsVerifyOpen(false)}
      />

      {/* Ticket Limits Modal */}
      {isLimitsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
          <form
            onSubmit={handleSaveLimits}
            className="w-full max-w-[360px] max-h-[90%] overflow-y-auto bg-white dark:bg-[#111827] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                Set Trading Ticket Limits
              </h3>
              <button
                type="button"
                onClick={() => setIsLimitsModalOpen(false)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label htmlFor="desk-min" className="text-slate-500 font-bold">
                  Smallest order you take (USDT)
                </label>
                <input
                  id="desk-min"
                  type="text"
                  inputMode="decimal"
                  placeholder={`Platform minimum: ${desk ? dp2(desk.platformMinUsdt) : '—'}`}
                  value={newMin}
                  onChange={(e) => setNewMin(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="desk-max" className="text-slate-500 font-bold">
                  Largest order you take (USDT)
                </label>
                <input
                  id="desk-max"
                  type="text"
                  inputMode="decimal"
                  placeholder={`Platform maximum: ${desk ? dp2(desk.platformMaxUsdt) : '—'}`}
                  value={newMax}
                  onChange={(e) => setNewMax(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <p className="text-[10px] text-slate-400 leading-relaxed">
              Leave a field empty to use the platform's own bound. You can
              narrow the range your desk takes, not widen it.
            </p>

            <button
              type="submit"
              disabled={limitsMut.isPending}
              className="w-full py-2.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 cursor-pointer disabled:opacity-50"
            >
              {limitsMut.isPending ? 'Saving…' : 'Save Limits'}
            </button>
          </form>
        </div>
      )}

      {/* Merchant Desk Arbitrator Support Modal */}
      {isSupportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-[360px] max-h-[90%] overflow-y-auto bg-white dark:bg-[#111827] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#f59e26]" />
                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                  Merchant Arbitrator Support
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsSupportModalOpen(false)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-[#f7a83b]/15 border border-[#f7a83b]/30 space-y-1.5">
                <span className="text-[10px] uppercase font-bold text-amber-800 dark:text-[#f7a83b] block">
                  Desk support
                </span>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  A ticket is the tracked route — support sees your desk and its
                  orders alongside it. Email and Telegram below are for anything
                  that cannot wait for one.
                </p>
              </div>

              {/* The same tickets the customer panel reads, so a desk problem
                  lands in the queue rather than an inbox. */}
              <Link
                to="/merchant/support"
                onClick={() => setIsSupportModalOpen(false)}
                className="w-full py-2.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-md shadow-amber-500/20"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Open a Support Ticket</span>
              </Link>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200 truncate">
                  {SUPPORT_EMAIL}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(SUPPORT_EMAIL)
                    showToast('Support email copied to clipboard!')
                  }}
                  className="p-1.5 rounded-lg bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 font-bold text-[10px] flex items-center gap-1 cursor-pointer border"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>

              <a
                href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Merchant Desk Dispute - ${deskName || 'RootP2P Desk'}`)}`}
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Email Arbitrator Desk</span>
              </a>

              <a
                href={SUPPORT_TELEGRAM}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-700 dark:text-sky-300 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <TelegramAppIcon className="w-4 h-4 shrink-0" />
                <span>Official Telegram (@Rootp2pofficial)</span>
              </a>

              <a
                href={SUPPORT_X}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <XAppIcon className="w-4 h-4 shrink-0" />
                <span>Follow on X (@ROOTP2P)</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

