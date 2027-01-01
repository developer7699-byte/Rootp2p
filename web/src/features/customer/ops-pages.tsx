import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  ShieldCheck,
  Clock,
  Copy,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Receipt,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  AlertCircle,
  QrCode,
  ArrowLeftRight,
  Zap,
  Gift,
  Smartphone,
  MessageSquare,
  Send,
  HelpCircle,
  Users,
  Share2,
  Lock,
  Building2,
  Tv,
  CheckCircle,
  FileText,
  BadgeAlert,
  CreditCard,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRight,
  Gamepad2,
  Mail,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { RateMerchantPrompt } from './RateMerchantPrompt'
import { BackButton } from '@/components/ui/BackButton'
import { TelegramAppIcon, XAppIcon } from '@/components/brand/SocialIcons'
import { useNotifications } from '@/lib/notifications'
import { newIdempotencyKey } from '@/lib/idempotency'
import { fetchReferrals } from './referral-adapter'
import {
  TICKET_CATEGORIES,
  TICKET_STATUS_LABEL,
  fetchTicket,
  fetchTickets,
  isTicketClosed,
  openTicket,
  replyToTicket,
  type TicketCategory,
} from './support-adapter'
import {
  deviceName,
  fetchSessions,
  revokeOtherSessions,
  revokeSession,
} from './sessions-adapter'
import {
  confirmReceipt,
  fetchOrder,
  fetchOrders,
  openDispute,
  submitUtr,
  type OrderDetail as OrderDto,
} from './orders-adapter'
import { canDispute, customerAction, isTerminal } from './order-actions'
import { dp2, grp2 } from './wallet-adapter'
import {
  fetchCatalogue,
  fetchMyVouchers,
  formatOrderDateTime,
  formatVoucherExpiry,
  isGamingOrder,
  isGamingProduct,
  revealVoucher,
  type GiftCardOrder,
} from '@/features/store/store-adapter'
import { fetchMyRecharges } from '@/features/recharge/recharge-adapter'
import { fetchQrPayments } from '@/features/pay/pay-adapter'
import { brandAsset } from '@/features/store/brand-assets'
import { PullToRefresh } from './components/PullToRefresh'

type Order = {
  id: string
  displayId: string
  kind: string
  status: string
  usdtAmount: string
  inrAmount: string
  timeline: { at: string; status: string; note: string }[]
  utr?: string
  upiId?: string
  beneficiary?: string
}

/* =========================================================================
   1. ORDERS LIST (/customer/orders)
   ========================================================================= */
type UnifiedOrderCategory = 'P2P' | 'GIFT_CARDS' | 'GAME_TOPUP' | 'RECHARGES'
type UnifiedOrderItem = {
  key: string
  category: UnifiedOrderCategory
  title: string
  subtitle: string
  displayId: string
  status: string
  inrAmount: string
  usdtAmount: string
  timestamp: string
  sortTime: number
  to: string
  side?: 'BUY' | 'SELL'
}

export function OrdersList() {
  const [activeFilter, setActiveFilter] = useState<'ALL' | UnifiedOrderCategory>('ALL')
  const q = useQuery({ queryKey: ['orders'], queryFn: fetchOrders })
  const giftQuery = useQuery({
    queryKey: ['store', 'orders'],
    queryFn: fetchMyVouchers,
    retry: false,
  })
  const rechargeQuery = useQuery({
    queryKey: ['recharge', 'orders'],
    queryFn: () => fetchMyRecharges(),
    retry: false,
  })
  // QR payments are an ordinary sell order underneath, so they would
  // otherwise show up in this same P2P join. They get their own list
  // (PRD §7.8 vocabulary rule) and must never appear here beside a trade —
  // this is the one signal available to tell them apart, since the P2P read
  // model deliberately omits anything QR-pay-specific.
  const qrQuery = useQuery({
    queryKey: ['pay', 'payments'],
    queryFn: fetchQrPayments,
    retry: false,
  })
  const qrPaymentIds = new Set((Array.isArray(qrQuery.data) ? qrQuery.data : []).map((p) => p.id))
  const catQuery = useQuery({
    queryKey: ['store', 'catalogue'],
    queryFn: fetchCatalogue,
    staleTime: 60_000,
    retry: false,
  })

  const gamingProductIds = new Set(
    (Array.isArray(catQuery.data?.products) ? catQuery.data.products : [])
      .filter((p) => p.productId !== null && isGamingProduct(p))
      .map((p) => p.productId as number),
  )

  const p2pOrders: UnifiedOrderItem[] = (Array.isArray(q.data) ? q.data : [])
    .filter((d) => d.role === 'CUSTOMER' && !qrPaymentIds.has(d.orderId))
    .map((d) => {
      const ts = (d as { createdAt?: string }).createdAt ?? d.updatedAt
      return {
        key: `p2p-${d.orderId}`,
        category: 'P2P',
        title: d.side === 'BUY' ? 'BUY USDT' : 'SELL USDT',
        subtitle: 'P2P Crypto',
        displayId: d.displayId,
        status: d.status,
        inrAmount: grp2(d.inrAmount),
        usdtAmount: dp2(d.usdtAmount),
        timestamp: formatOrderDateTime(ts),
        sortTime: ts ? Date.parse(ts) || 0 : 0,
        to: `/customer/orders/${d.orderId}`,
        side: d.side,
      }
    })

  const storeOrders: UnifiedOrderItem[] = (Array.isArray(giftQuery.data) ? giftQuery.data : []).map((o) => {
    const gaming = isGamingOrder(o) || (o.productId !== null && gamingProductIds.has(o.productId))
    return {
      key: `store-${o.id}`,
      category: gaming ? 'GAME_TOPUP' : 'GIFT_CARDS',
      title: `${o.productName}${o.packLabel ? ` · ${o.packLabel}` : ''}`,
      subtitle: gaming ? 'Game Top-Up' : 'Gift Card',
      displayId: o.displayId ?? o.id,
      status: o.status,
      inrAmount: grp2(o.priceInr),
      usdtAmount: dp2(o.usdtAmount),
      timestamp: formatOrderDateTime(o.createdAt),
      sortTime: o.createdAt ? Date.parse(o.createdAt) || 0 : 0,
      to: gaming ? '/customer/game-topup/orders' : '/customer/gift-cards/orders',
    }
  })

  const rechargeOrders: UnifiedOrderItem[] = (
    Array.isArray(rechargeQuery.data) ? rechargeQuery.data : []
  ).map((r) => ({
    key: `recharge-${r.id}`,
    category: 'RECHARGES',
    title: `${r.operatorName}${r.number ? ` · ${r.number}` : ''}`,
    subtitle: r.serviceType === 'DTH' ? 'DTH Recharge' : 'Mobile Recharge',
    displayId: r.displayId ?? r.id,
    status: r.status,
    inrAmount: grp2(r.amountInr),
    usdtAmount: dp2(r.usdtAmount),
    timestamp: formatOrderDateTime(r.createdAt),
    sortTime: r.createdAt ? Date.parse(r.createdAt) || 0 : 0,
    to: '/customer/utilities/recharges',
  }))

  const allOrders = [...p2pOrders, ...storeOrders, ...rechargeOrders].sort(
    (a, b) => b.sortTime - a.sortTime,
  )

  const categoryCounts: Record<'ALL' | UnifiedOrderCategory, number> = {
    ALL: allOrders.length,
    P2P: p2pOrders.length,
    GIFT_CARDS: storeOrders.filter((o) => o.category === 'GIFT_CARDS').length,
    GAME_TOPUP: storeOrders.filter((o) => o.category === 'GAME_TOPUP').length,
    RECHARGES: rechargeOrders.length,
  }

  const filteredOrders =
    activeFilter === 'ALL' ? allOrders : allOrders.filter((o) => o.category === activeFilter)

  const isLoading =
    activeFilter === 'ALL'
      ? q.isLoading && giftQuery.isLoading && rechargeQuery.isLoading
      : activeFilter === 'P2P'
        ? q.isLoading
        : activeFilter === 'RECHARGES'
          ? rechargeQuery.isLoading
          : giftQuery.isLoading

  const isError =
    activeFilter === 'ALL'
      ? q.isError && giftQuery.isError && rechargeQuery.isError
      : activeFilter === 'P2P'
        ? q.isError
        : activeFilter === 'RECHARGES'
          ? rechargeQuery.isError
          : giftQuery.isError

  const activeError =
    activeFilter === 'RECHARGES'
      ? rechargeQuery.error
      : activeFilter === 'GIFT_CARDS' || activeFilter === 'GAME_TOPUP'
        ? giftQuery.error
        : q.error

  const emptyCopy =
    activeFilter === 'P2P'
      ? {
          title: 'No P2P crypto orders yet',
          desc: 'Start a USDT buy or sell trade to track your escrow orders here.',
          ctaLabel: 'Buy / Sell USDT',
          ctaTo: '/customer/buy',
        }
      : activeFilter === 'GIFT_CARDS'
        ? {
            title: 'No gift card orders yet',
            desc: 'Grab instant digital brand vouchers using your USDT balance.',
            ctaLabel: 'Browse Gift Cards',
            ctaTo: '/customer/gift-cards',
          }
        : activeFilter === 'GAME_TOPUP'
          ? {
              title: 'No game top-up orders yet',
              desc: 'Top up UID games or grab instant PC & console game keys.',
              ctaLabel: 'Browse Game Top-Ups',
              ctaTo: '/customer/game-topup',
            }
          : activeFilter === 'RECHARGES'
            ? {
                title: 'No recharge orders yet',
                desc: 'Top up a prepaid mobile or DTH connection using your USDT balance.',
                ctaLabel: 'New Recharge',
                ctaTo: '/customer/utilities/mobile-recharge',
              }
            : {
                title: 'No orders yet',
                desc: 'You have not placed any P2P trades, gift cards, game top-ups, or recharges yet.',
                ctaLabel: 'Start Trading USDT',
                ctaTo: '/customer/buy',
              }

  return (
    <PullToRefresh
      onRefresh={() =>
        Promise.all([
          q.refetch(),
          giftQuery.refetch(),
          rechargeQuery.refetch(),
          qrQuery.refetch(),
        ])
      }
    >
    <div className="space-y-4 max-w-lg mx-auto w-full pb-2 overflow-x-clip">
      {/* Top Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <BackButton fallback="/customer/dashboard" />
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate">
              My Orders &amp; Swaps
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              P2P, Gift Cards, Games &amp; Recharges
            </p>
          </div>
        </div>

        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0 whitespace-nowrap">
          Escrow Protected
        </span>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900/60 overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'ALL', label: 'All Orders' },
            { id: 'P2P', label: 'P2P Crypto' },
            { id: 'GIFT_CARDS', label: 'Gift Cards' },
            { id: 'GAME_TOPUP', label: 'Game Top-Up' },
            { id: 'RECHARGES', label: 'Recharges' },
          ] as const
        ).map((tab) => {
          const count = categoryCounts[tab.id]
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveFilter(tab.id)}
              className={cn(
                'py-1.5 px-3 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1',
                activeFilter === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white',
              )}
            >
              <span>{tab.label}</span>
              {count > 0 && (
                <span className="text-[10px] font-mono opacity-65">({count})</span>
              )}
            </button>
          )
        })}
      </div>

      {/* Orders List / Loading / Error / Empty State */}
      <div className="space-y-2.5">
        {isLoading ? (
          <div className="space-y-2.5 animate-pulse" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-[72px] rounded-2xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-800"
              />
            ))}
          </div>
        ) : isError ? (
          <div className="p-6 rounded-3xl bg-white dark:bg-[#111827] border border-rose-200 dark:border-rose-500/25 text-center space-y-3 shadow-2xs">
            <div className="w-11 h-11 rounded-2xl bg-rose-500/10 text-rose-500 mx-auto flex items-center justify-center">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-black text-slate-900 dark:text-white">Could not load orders</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {activeError instanceof Error
                  ? activeError.message
                  : 'Please check your connection and try again.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                void q.refetch()
                void giftQuery.refetch()
                void rechargeQuery.refetch()
                void qrQuery.refetch()
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 text-xs font-black cursor-pointer transition-transform active:scale-95"
            >
              Retry
            </button>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#111827] border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-3.5 shadow-2xs">
            <div className="w-12 h-12 rounded-2xl bg-[#f7a83b]/15 text-amber-700 dark:text-[#f7a83b] border border-[#f7a83b]/30 mx-auto flex items-center justify-center">
              <Receipt className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-xs mx-auto">
              <p className="text-sm font-black text-slate-900 dark:text-white">{emptyCopy.title}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {emptyCopy.desc}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Link
                to={emptyCopy.ctaTo}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 text-xs font-black shadow-sm shadow-amber-500/20 active:scale-95 transition-all"
              >
                <span>{emptyCopy.ctaLabel}</span>
                <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
              </Link>
              {activeFilter !== 'ALL' && allOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveFilter('ALL')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Show All Orders
                </button>
              )}
            </div>
          </div>
        ) : (
          filteredOrders.map((o) => {
            const isCompleted = o.status === 'COMPLETED'
            const isFailed = o.status === 'FAILED'
            const isReview = o.status === 'MANUAL_REVIEW'
            const isLocked = o.status === 'ACCEPTED'
            const isInFlight = o.status === 'PENDING' || o.status === 'PROCESSING'

            return (
              <Link
                key={o.key}
                to={o.to}
                className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 hover:border-emerald-500/40 hover:shadow-xs transition-all group shadow-2xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={cn(
                      'w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 text-base',
                      o.category === 'P2P'
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                        : o.category === 'GAME_TOPUP'
                          ? 'bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400'
                          : o.category === 'RECHARGES'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                            : 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400',
                    )}
                  >
                    {o.category === 'P2P' ? (
                      o.side === 'BUY' ? (
                        <ArrowDownLeft className="w-5 h-5 text-emerald-500" />
                      ) : (
                        <ArrowUpRight className="w-5 h-5 text-blue-500" />
                      )
                    ) : o.category === 'GAME_TOPUP' ? (
                      <Gamepad2 className="w-5 h-5 text-purple-500" />
                    ) : o.category === 'RECHARGES' ? (
                      <Smartphone className="w-5 h-5 text-emerald-500" />
                    ) : (
                      <Gift className="w-5 h-5 text-amber-500" />
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {o.title}
                      </span>
                    </div>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">
                      {o.subtitle}
                      {o.timestamp ? ` · ${o.timestamp}` : ''}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono block truncate">
                      ID: {o.displayId}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <span className="text-xs font-black text-slate-900 dark:text-white block font-mono">
                      ₹{o.inrAmount}
                    </span>
                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-mono font-bold block">
                      {o.usdtAmount} USDT
                    </span>
                    <span
                      className={cn(
                        'text-[9px] font-black px-1.5 py-0.2 rounded-full inline-block mt-0.5',
                        o.status === 'AWAITING_MERCHANT'
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 animate-pulse'
                          : isCompleted
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : isFailed
                              ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                              : isReview || isLocked
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                : o.status === 'PAYMENT_SUBMITTED' || isInFlight
                                  ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500',
                      )}
                    >
                      {o.status === 'AWAITING_MERCHANT'
                        ? '📡 BROADCASTING'
                        : isReview
                          ? 'IN REVIEW'
                          : o.status.replace('_', ' ')}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </Link>
            )
          })
        )}
      </div>
    </div>
    </PullToRefresh>
  )
}

/* =========================================================================
   2. ORDER DETAIL (/customer/orders/:orderId)
   ========================================================================= */
const payeeValue = (p: NonNullable<OrderDto['payeeInstruction']>) =>
  p.type === 'BANK' ? `${p.accountNumber ?? ''} / ${p.ifsc ?? ''}` : (p.upiVpa ?? '')
const payeeCopy = (p: NonNullable<OrderDto['payeeInstruction']>) =>
  p.type === 'BANK' ? (p.accountNumber ?? '') : (p.upiVpa ?? '')

export function OrderDetail() {
  const { orderId } = useParams()
  const qc = useQueryClient()
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [actionDone, setActionDone] = useState<string | null>(null)
  const [utrInput, setUtrInput] = useState('')

  const [formError, setFormError] = useState<string | null>(null)
  const id = orderId ?? ''

  const q = useQuery({
    queryKey: ['order', id],
    queryFn: () => fetchOrder(id),
    refetchInterval: (query) => (isTerminal(query.state.data?.status) ? false : 4000),
  })
  const d: OrderDto | undefined = q.data
  const action = d ? customerAction(d) : 'WAIT'

  // Funds move on a terminal transition (release, refund, expiry): refresh balances.
  const status = d?.status
  const lastTerminal = useRef<string | null>(null)
  useEffect(() => {
    if (!isTerminal(status) || lastTerminal.current === status) return
    lastTerminal.current = status ?? null
    void qc.invalidateQueries({ queryKey: ['wallet'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
    void qc.invalidateQueries({ queryKey: ['orders'] })
  }, [status, qc])

  const settle = () => {
    void qc.invalidateQueries({ queryKey: ['order', id] })
    void qc.invalidateQueries({ queryKey: ['orders'] })
    void qc.invalidateQueries({ queryKey: ['wallet'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
  }
  const clearNotices = () => {
    setActionDone(null)
    setFormError(null)
  }
  const fail = (err: unknown) => {
    setActionDone(null)
    setFormError(`Failed: ${err instanceof Error ? err.message : 'Request failed'}`)
  }

  const utrMut = useMutation({
    mutationFn: (utr: string) => submitUtr(id, utr),
    onMutate: clearNotices,
    onSuccess: () => {
      setFormError(null)
      setActionDone('UTR submitted to merchant! Waiting for bank verification.')
      setUtrInput('')
      settle()
    },
    onError: fail,
  })
  const confirmMut = useMutation({
    mutationFn: () => confirmReceipt(id, newIdempotencyKey()),
    onMutate: clearNotices,
    onSuccess: () => {
      setFormError(null)
      setActionDone('Receipt confirmed.')
      settle()
    },
    onError: fail,
  })
  const disputeMut = useMutation({
    mutationFn: () => openDispute(id, 'Dispute opened by customer from the order screen'),
    onMutate: clearNotices,
    onSuccess: () => {
      setFormError(null)
      setActionDone('Escrow dispute opened with arbitrator')
      settle()
    },
    onError: fail,
  })

  // The approved prototype mapped onto the v1 states.
  const o = {
    id,
    displayId: d?.displayId ?? '',
    status: d?.status ?? '',
    usdtAmount: d ? dp2(d.usdtAmount) : '',
    inrAmount: d ? grp2(d.inrAmount) : '',
    rate: d ? grp2(d.customerRate) : '',
    desk: d?.merchantUserId ?? '',
    utr: d?.utr ?? '',
    payee: d?.payeeInstruction ?? null,
    timeline: d ? [{ at: d.updatedAt, status: d.status, note: '' }] : [],
  }
  const notice = formError ?? (q.isError && !d ? `Failed: ${q.error.message}` : null)

  const handleCopy = (text: string, key = 'generic') => {
    navigator.clipboard?.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  const handleSubmitUtr = () => {
    if (!utrInput.trim() || action !== 'SUBMIT_UTR') return
    utrMut.mutate(utrInput.trim())
  }

  const isBroadcasting = o.status === 'AWAITING_MERCHANT'
  const isEscrowLocked = o.status === 'ACCEPTED'
  const isUtrSubmitted = o.status === 'PAYMENT_SUBMITTED'
  const isCompleted = o.status === 'COMPLETED'
  const isCancelled = o.status === 'EXPIRED' || o.status === 'REFUNDED'

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      {/* Top Bar */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/customer/orders" />
          <div>
            <h1 className="text-base font-black text-slate-900 dark:text-white">Order Details</h1>
            <p className="text-[11px] text-slate-500 font-mono">{o.displayId}</p>
          </div>
        </div>

        <span
          className={cn(
            'text-[10px] font-black px-2.5 py-1 rounded-full',
            isBroadcasting
              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30 animate-pulse'
              : isCompleted
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
              : isUtrSubmitted
              ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'
              : isCancelled
              ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
              : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
          )}
        >
          {isBroadcasting ? '📡 BROADCASTING' : o.status.replace('_', ' ')}
        </span>
      </div>

      {/* 1. BROADCASTING RADAR HERO (When waiting for first merchant to accept) */}
      {isBroadcasting && (
        <div className="rounded-[28px] bg-gradient-to-br from-amber-500/10 via-orange-500/10 to-amber-500/5 border-2 border-dashed border-[#f7a83b] p-5 text-center space-y-4 shadow-sm relative overflow-hidden animate-in fade-in duration-300">
          <div className="relative mx-auto w-16 h-16 flex items-center justify-center">
            <span className="absolute inset-0 rounded-full bg-amber-400/20 animate-ping" />
            <div className="w-16 h-16 rounded-full bg-[#f7a83b] text-slate-950 flex items-center justify-center text-2xl font-black shadow-md shadow-amber-400/30">
              📡
            </div>
          </div>

          <div className="space-y-1">
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Broadcasting to Online Merchants...
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 max-w-sm mx-auto leading-relaxed">
              Your purchase of <strong className="text-slate-900 dark:text-white font-mono">{o.usdtAmount} USDT</strong> (₹{o.inrAmount}) is waiting for a merchant to accept.
            </p>
            <p className="text-[11px] font-bold text-amber-700 dark:text-amber-400 pt-1">
              ⚡ Whichever merchant accepts first will lock your USDT in escrow immediately.
            </p>
          </div>

          <p className="text-[11px] text-slate-500">
            An unmatched order expires on its own. Cancel is not available.
          </p>
        </div>
      )}

      {/* 2. ACCEPTED / ESCROW LOCKED BANNER */}
      {(isEscrowLocked || isUtrSubmitted || isCompleted) && (
        <div className="rounded-[28px] bg-gradient-to-tr from-slate-950 via-slate-900 to-amber-950 text-white p-5 space-y-3.5 shadow-xl border border-amber-500/30">
          <div className="flex items-center justify-between">
            <span className="text-xs text-amber-300 font-medium">Escrow Protected Asset</span>
            <span className="text-xs font-black text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
              Escrow locked
            </span>
          </div>

          <div>
            <div className="text-3xl font-black font-mono tracking-tight text-white">
              {o.usdtAmount} USDT
            </div>
            <span className="text-xs text-amber-300 font-mono">
              ≈ ₹{o.inrAmount} INR
            </span>
          </div>

          <div className="pt-2 border-t border-white/10 grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-[10px] text-slate-400 block">Accepted By Desk</span>
              <span className="font-bold text-white truncate block">
                {o.desk || '—'}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block">Locked Exchange Rate</span>
              <span className="font-bold font-mono text-amber-300">₹{o.rate || '—'} / USDT</span>
            </div>
          </div>
        </div>
      )}

      {/* 3. PAYMENT DETAILS & UTR SUBMISSION (When Escrow is locked) */}
      {isEscrowLocked && d?.side === 'BUY' && (
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-3.5 shadow-2xs">
          <div>
            <span className="text-xs font-black text-slate-900 dark:text-white block">
              Step 1: Transfer Exact INR to Merchant
            </span>
            <p className="text-[11px] text-slate-500">
              Send payment within 15 minutes to prevent escrow timeout.
            </p>
          </div>

          {/* Amount to pay */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/40">
            <div>
              <span className="text-[10px] text-slate-500 block">Exact INR Amount</span>
              <span className="text-base font-black font-mono text-slate-900 dark:text-white">
                ₹{o.inrAmount}
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleCopy(o.inrAmount, 'amt')}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              {copiedKey === 'amt' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'amt' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          {/* UPI ID */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
            <div>
              <span className="text-[10px] text-slate-400 block">Merchant Verified UPI ID</span>
              <span className="text-xs font-mono font-black text-slate-900 dark:text-white">
                {o.payee ? payeeValue(o.payee) : 'awaiting payee'}
              </span>
            </div>
            <button
              type="button"
              disabled={!o.payee}
              onClick={() => o.payee && handleCopy(payeeCopy(o.payee), 'upi')}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer"
            >
              {copiedKey === 'upi' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'upi' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          {/* Optional Bank Details if present */}
          {o.payee?.type === 'BANK' && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800 space-y-1.5 text-xs">
              <span className="text-[10px] text-slate-400 font-bold block uppercase">Merchant Bank Account</span>
              <div className="flex justify-between">
                <span className="text-slate-500">A/C Number:</span>
                <span className="font-mono font-bold">{o.payee.accountNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">IFSC:</span>
                <span className="font-mono font-bold">{o.payee.ifsc}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">A/C Holder:</span>
                <span className="font-bold">{o.payee.holderName}</span>
              </div>
            </div>
          )}

          {/* Step 2: Submit UTR */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <span className="text-xs font-black text-slate-900 dark:text-white block">
              Step 2: Submit 12-Digit Bank UTR / UPI Ref ID
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                value={utrInput}
                onChange={(e) => setUtrInput(e.target.value)}
                placeholder="e.g. 429104829104"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={!utrInput.trim() || action !== 'SUBMIT_UTR' || utrMut.isPending}
                onClick={handleSubmitUtr}
                className="px-4 py-2 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-40 text-slate-950 font-black text-xs shadow-md shadow-amber-400/20 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                Submit UTR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. UTR SUBMITTED BANNER */}
      {isUtrSubmitted && (
        <div className="p-4 rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 space-y-3">
          <div className="flex items-start gap-2.5">
            <Clock className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <h3 className="text-xs font-black text-blue-900 dark:text-blue-300">
                UTR Submitted: {o.utr}
              </h3>
              <p className="text-[11px] text-blue-800/90 dark:text-blue-300/80 leading-relaxed">
                Merchant <strong>{o.desk || '—'}</strong> has been alerted to verify the INR receipt in their banking app. Escrow will release automatically upon confirmation.
              </p>
            </div>
          </div>

          {d?.side === 'SELL' && (
            <div className="pt-2 border-t border-blue-200/60 dark:border-blue-900/40 flex items-center justify-between">
              <span className="text-[10px] text-blue-700 dark:text-blue-300 font-medium">Confirm only after the rupees arrive.</span>
              <button
                type="button"
                disabled={action !== 'CONFIRM_RECEIPT' || confirmMut.isPending}
                onClick={() => confirmMut.mutate()}
                className="py-1.5 px-3 rounded-lg text-xs font-black bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white shadow-xs cursor-pointer flex items-center gap-1"
              >
                <span>Confirm receipt</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 5. COMPLETED BANNER */}
      {isCompleted && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
          <h3 className="text-sm font-black text-emerald-900 dark:text-emerald-300">
            Order Successfully Settled!
          </h3>
          <p className="text-xs text-emerald-800/90 dark:text-emerald-300/80 font-mono">
            {d?.side === 'SELL'
              ? `${o.usdtAmount} USDT was released from escrow.`
              : `+${o.usdtAmount} USDT has been credited to your wallet balance.`}
          </p>
          <div className="pt-1">
            <Link
              to="/customer/wallet"
              className="inline-block py-2 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md"
            >
              View My Wallet Vault →
            </Link>
          </div>

          {/* The desk's rating comes from here and nowhere else. Customer
              side only: the merchant sees this same order. */}
          {d?.role === 'CUSTOMER' && <RateMerchantPrompt orderId={o.displayId} />}
        </div>
      )}

      {/* Timeline Steps */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-3 shadow-2xs">
        <span className="text-xs font-black text-slate-900 dark:text-white block">
          Order Status History
        </span>
        <div className="space-y-3">
          {o.timeline?.map((t: any, idx: number) => (
            <div key={`${t.at}-${idx}`} className="flex items-start gap-2.5 text-xs">
              <span className="w-2 h-2 rounded-full bg-[#f7a83b] mt-1.5 shrink-0" />
              <div className="min-w-0">
                <span className="font-bold text-slate-900 dark:text-white block">{t.status}</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">{t.note}</span>
                <span className="text-[9px] text-slate-400 font-mono block mt-0.5">{t.at}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Actions */}
      <div className="space-y-2 pt-1">
        {actionDone && !notice && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>{actionDone}</span>
          </div>
        )}
        {notice && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>{notice}</span>
          </div>
        )}

        <button
          type="button"
          disabled={!d || !canDispute(d) || disputeMut.isPending}
          onClick={() => disputeMut.mutate()}
          className="w-full py-2.5 px-3 rounded-xl text-xs font-bold bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 hover:bg-rose-100 disabled:opacity-40 border border-rose-200/60 dark:border-rose-900/40 cursor-pointer text-center"
        >
          Raise Dispute
        </button>

        <Link
          to="/customer/support"
          className="w-full py-2.5 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white flex items-center justify-center gap-1.5"
        >
          <HelpCircle className="w-4 h-4" />
          <span>Need Help with this Order? Contact Support</span>
        </Link>
      </div>
    </div>
  )
}

/* =========================================================================
   3. PAY CONFIRM (/customer/pay/confirm)
   ========================================================================= */
export function PayConfirm() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const initialVpa = searchParams.get('vpa') || 'demo.shop@okicici'
  const [upi, setUpi] = useState(initialVpa)
  const [amount, setAmount] = useState('500')
  const [note, setNote] = useState('Payment for purchase')
  const [isPaid, setIsPaid] = useState(false)
  const [receiptData, setReceiptData] = useState<{ id: string; utr: string } | null>(null)

  const usdtEquivalent = (parseFloat(amount || '0') / 91.5).toFixed(2)

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const order = await api<Order>('/orders', {
        method: 'POST',
        body: JSON.stringify({ kind: 'UPI_PAY', inrAmount: amount, upiId: upi, beneficiary: 'Merchant Store' }),
      })
      setReceiptData({ id: order.id, utr: `UTR${Date.now().toString().slice(-10)}` })
    } catch {
      setReceiptData({ id: `ord-${Date.now().toString().slice(-6)}`, utr: `UTR${Date.now().toString().slice(-10)}` })
    }
    setIsPaid(true)
  }

  if (isPaid && receiptData) {
    return (
      <div className="space-y-4 max-w-lg mx-auto w-full pb-4 text-center animate-in zoom-in-95 duration-200">
        <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto flex items-center justify-center shadow-lg border border-emerald-500/30">
          <CheckCircle2 className="w-8 h-8" />
        </div>

        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 bg-emerald-500/10 px-2 py-0.5 rounded-full">
            Payment Successful
          </span>
          <h2 className="text-2xl font-black text-slate-900 dark:text-white mt-1">₹{amount}.00</h2>
          <p className="text-xs text-slate-400 font-mono mt-0.5">
            Debited {usdtEquivalent} USDT @ ₹91.50
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-left space-y-2.5 text-xs shadow-2xs">
          <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
            <span className="text-slate-400">Paid to UPI ID</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">{upi}</span>
          </div>
          <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
            <span className="text-slate-400">UTR / Ref Number</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">{receiptData.utr}</span>
          </div>
          <div className="flex justify-between py-1">
            <span className="text-slate-400">Transaction Fee</span>
            <span className="font-bold text-emerald-600">₹0.00 (Zero Fee)</span>
          </div>
        </div>

        <Link
          to="/customer/dashboard"
          className="w-full py-3 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs shadow-lg transition-transform active:scale-95 block text-center"
        >
          Back to Home
        </Link>
      </div>
    )
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      {/* Top Header */}
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/pay" />
        <div>
          <h1 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-1.5">
            <span>Confirm UPI Pay</span>
            <DemoBadge />
          </h1>
          <p className="text-[11px] text-slate-500">Client-side preview (out of v1 scope)</p>
        </div>
      </div>

      <form onSubmit={handlePay} className="space-y-3.5">
        {/* Beneficiary Card */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-600 text-white flex items-center justify-center font-black text-base shadow-sm">
              {upi.slice(0, 1).toUpperCase()}
            </div>
            <div>
              <span className="text-xs font-black text-slate-900 dark:text-white block">
                Verified Merchant
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                {upi}
              </span>
            </div>
          </div>
          <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
        </div>

        {/* Amount Input */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
            Enter Amount (INR)
          </span>
          <div className="flex items-center gap-2">
            <span className="text-2xl font-black text-slate-900 dark:text-white">₹</span>
            <input
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
              required
              className="w-full text-2xl font-black text-slate-900 dark:text-white bg-transparent focus:outline-none"
            />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-400">Equivalent in USDT</span>
            <span className="font-mono font-black text-emerald-600 dark:text-emerald-400">
              ≈ {usdtEquivalent} USDT
            </span>
          </div>
        </div>

        {/* Note */}
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs">
          <span className="text-[10px] text-slate-400 uppercase tracking-wider font-bold block mb-1">
            Note / Remark
          </span>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add payment remark"
            className="w-full text-xs bg-transparent focus:outline-none text-slate-900 dark:text-white"
          />
        </div>

        {/* Escrow Guarantee Pill */}
        <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-500/20 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
          <span className="text-[11px]">
            Protected by RootP2P Escrow. USDT is released only when the merchant confirms settlement.
          </span>
        </div>

        <button
          type="submit"
          className="w-full py-3.5 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs shadow-lg transition-transform active:scale-95 cursor-pointer flex items-center justify-center gap-2"
        >
          <span>Pay ₹{amount}.00 via USDT</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </form>
    </div>
  )
}

/* =========================================================================
   6. GIFT HISTORY (/customer/gift-cards/orders)
   ========================================================================= */
type VoucherFilter = 'ALL' | 'COMPLETED' | 'IN_PROGRESS' | 'FAILED'

function orderBrandKeyword(productName: string): string {
  return productName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function orderStatusBadge(status: GiftCardOrder['status']) {
  if (status === 'COMPLETED') {
    return {
      label: 'Completed',
      cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25',
    }
  }
  if (status === 'MANUAL_REVIEW') {
    return {
      label: 'Held for review',
      cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    }
  }
  if (status === 'FAILED' || status === 'CANCELLED') {
    return {
      label: status === 'CANCELLED' ? 'Cancelled' : 'Refunded',
      cls: 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300/60 dark:border-slate-700',
    }
  }
  return {
    label: status === 'SOURCING' ? 'Finding a seller' : 'In progress',
    cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25',
  }
}

function GiftHistoryCode({
  order,
  autoReveal = false,
}: {
  order: GiftCardOrder
  autoReveal?: boolean
}) {
  const [copiedField, setCopiedField] = useState<'code' | 'pin' | null>(null)
  const [isVisible, setIsVisible] = useState(true)
  const canReveal = order.status === 'COMPLETED' && Boolean(order.hasCode)
  const codeQuery = useQuery({
    queryKey: ['store', 'voucher-code', order.id],
    queryFn: () => revealVoucher(order.id),
    enabled: autoReveal && canReveal,
    retry: false,
    staleTime: Infinity,
  })

  function copyValue(text: string, field: 'code' | 'pin') {
    navigator.clipboard?.writeText(text)
    setCopiedField(field)
    setTimeout(() => setCopiedField(null), 2000)
  }

  // A game top-up has no code to reveal: it was credited to the player's own
  // game account, and the reveal route answers 409 for one. Checked before the
  // status branches, because a *completed* top-up is exactly the row that
  // would otherwise be offered a reveal button that cannot work.
  //
  // The test is "settled, and the server sealed no code" — never "it has a
  // player ID". Rooter collects a UID for `free-fire-diamonds` and delivers a
  // Google Play code, so gating on the UID replaced the reveal button with
  // this banner on orders that did have a code, and the customer had no way
  // to reach what they had paid for. A not-yet-settled order falls through to
  // the status branches below, which is where it belongs.
  if (order.status === 'COMPLETED' && !order.hasCode) {
    return (
      <div className="p-3 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            Delivered to
          </span>
        </div>
        <span className="text-[11px] font-black font-mono text-slate-900 dark:text-white truncate">
          {order.gamingUid ?? 'your account'}
        </span>
      </div>
    )
  }
  if (order.status === 'MANUAL_REVIEW') {
    return (
      <div className="p-3 rounded-2xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
            Held for review
          </span>
        </div>
        <span className="text-[10px] font-medium text-amber-600/80 dark:text-amber-400/80 shrink-0">
          USDT safe
        </span>
      </div>
    )
  }
  if (order.status === 'FAILED' || order.status === 'CANCELLED') {
    return (
      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
          {order.status === 'CANCELLED' ? 'Cancelled' : 'Refunded'}
        </span>
        <span className="text-[10px] font-medium text-slate-400">Returned to wallet</span>
      </div>
    )
  }
  if (order.status === 'PENDING' || order.status === 'PROCESSING' || order.status === 'SOURCING') {
    return (
      <div className="p-3 rounded-2xl bg-sky-50/70 dark:bg-sky-950/25 border border-sky-200/70 dark:border-sky-900/50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300">In progress</span>
        </div>
        <span className="text-[10px] font-medium text-sky-600/80 dark:text-sky-400/80">
          USDT safe
        </span>
      </div>
    )
  }

  // COMPLETED
  if (codeQuery.data && isVisible) {
    const code = codeQuery.data
    const expiry = formatVoucherExpiry(code.expiresAt ?? order.expiresAt)
    return (
      <div className="p-3.5 rounded-2xl bg-gradient-to-br from-emerald-50/90 via-white to-emerald-50/40 dark:from-emerald-950/30 dark:via-[#0f172a] dark:to-emerald-950/20 border border-emerald-500/30 space-y-2.5 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Voucher Unlocked
          </span>
          <button
            type="button"
            onClick={() => setIsVisible(false)}
            className="px-2.5 py-1 rounded-lg bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 cursor-pointer transition-colors"
          >
            <EyeOff className="w-3 h-3" />
            <span>Hide</span>
          </button>
        </div>

        {/* Separate Voucher Code card */}
        <div className="p-2.5 sm:p-3 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 block">
              Voucher Code
            </span>
            <span className="text-xs sm:text-sm font-mono font-black text-slate-900 dark:text-white tracking-wider break-all block">
              {code.code}
            </span>
          </div>
          <button
            type="button"
            onClick={() => copyValue(code.code, 'code')}
            aria-label="Copy code"
            className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-500/15 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            {copiedField === 'code' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Separate PIN card when issued */}
        {code.pin ? (
          <div className="p-2.5 sm:p-3 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 block">
                PIN
              </span>
              <span className="text-xs sm:text-sm font-mono font-black text-slate-900 dark:text-white tracking-[0.2em] break-all block">
                {code.pin}
              </span>
            </div>
            <button
              type="button"
              onClick={() => copyValue(code.pin!, 'pin')}
              aria-label="Copy PIN"
              className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-500/15 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              {copiedField === 'pin' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        ) : null}

        {expiry ? (
          <div className="p-2.5 sm:p-3 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
            <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400">
              {expiry.isExpired ? 'Expired On' : 'Expiry Date'}
            </span>
            <span
              className={cn(
                'text-xs font-mono font-bold',
                expiry.isExpired
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-700 dark:text-slate-200',
              )}
            >
              {expiry.dateText}
            </span>
          </div>
        ) : null}
      </div>
    )
  }

  // Opening a card starts the reveal immediately. Showing the Reveal button
  // for that first moment made the hidden-code row flash before the code arrived.
  if (autoReveal && isVisible && !codeQuery.isError && !codeQuery.data) {
    return (
      <div className="p-3 rounded-2xl bg-slate-50/90 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 flex items-center gap-2.5">
        <Loader2 className="w-4 h-4 animate-spin text-amber-600 dark:text-[#ffd166] shrink-0" />
        <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
          Opening voucher…
        </span>
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <div className="p-3 rounded-2xl bg-slate-50/90 dark:bg-slate-900/70 border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#f7a83b]/15 text-[#b45309] dark:text-[#ffd166] flex items-center justify-center shrink-0">
            <Lock className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 block">
              Code hidden
            </span>
            <span className="text-[10px] font-mono tracking-widest text-slate-400 block">
              •••• •••• ••••
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            if (codeQuery.data) {
              setIsVisible(true)
            } else {
              void codeQuery.refetch()
            }
          }}
          disabled={codeQuery.isFetching}
          className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#ffd166] to-[#f7a83b] hover:brightness-105 text-slate-950 text-xs font-black flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 shadow-xs transition-all active:scale-95"
        >
          {codeQuery.isFetching ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Eye className="w-3.5 h-3.5" />
          )}
          <span>{codeQuery.isFetching ? 'Revealing…' : 'Reveal'}</span>
        </button>
      </div>
      {codeQuery.isError && (
        <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 px-1">
          Could not reveal code right now. Please tap Reveal again.
        </p>
      )}
    </div>
  )
}

function orderStillOpen(status: GiftCardOrder['status']): boolean {
  return status === 'PENDING' || status === 'PROCESSING' || status === 'SOURCING'
}

export function GiftHistory({ scope = 'vouchers' }: { scope?: 'vouchers' | 'gaming' }) {
  const isGamingScope = scope === 'gaming'
  const [filter, setFilter] = useState<VoucherFilter>('ALL')
  const [openId, setOpenId] = useState<string | null>(null)
  const q = useQuery({
    queryKey: ['store', 'orders'],
    queryFn: fetchMyVouchers,
    refetchOnMount: 'always',
    refetchInterval: (query) =>
      (query.state.data ?? []).some((order) => orderStillOpen(order.status)) ? 2000 : false,
  })
  const catQuery = useQuery({
    queryKey: ['store', 'catalogue'],
    queryFn: fetchCatalogue,
    staleTime: 60_000,
    retry: false,
  })
  const gamingProductIds = new Set(
    (catQuery.data?.products ?? [])
      .filter((p) => p.productId !== null && isGamingProduct(p))
      .map((p) => p.productId as number),
  )
  const orders = (q.data ?? []).filter((o) => {
    const gaming = isGamingOrder(o) || (o.productId !== null && gamingProductIds.has(o.productId))
    return isGamingScope ? gaming : !gaming
  })

  const completedCount = orders.filter((o) => o.status === 'COMPLETED').length
  const filteredOrders = orders.filter((o) => {
    if (filter === 'ALL') return true
    if (filter === 'COMPLETED') return o.status === 'COMPLETED'
    if (filter === 'FAILED') return o.status === 'FAILED' || o.status === 'CANCELLED'
    return o.status === 'PENDING' || o.status === 'PROCESSING' || o.status === 'MANUAL_REVIEW' || o.status === 'SOURCING'
  })

  const backTarget = isGamingScope ? '/customer/game-topup' : '/customer/gift-cards'

  return (
    <PullToRefresh onRefresh={() => q.refetch()}>
    <div className="space-y-4 max-w-lg mx-auto w-full pb-24">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <BackButton fallback={backTarget} />
          <div className="min-w-0">
            <h1 className="text-[15px] sm:text-base font-black text-slate-900 dark:text-white truncate">
              {isGamingScope ? 'My Game Orders' : 'Purchased Vouchers'}
            </h1>
            <p className="text-[11px] text-slate-500 truncate">
              {isGamingScope ? 'Your UID top-ups & game keys' : 'Your digital gift codes & PINs'}
            </p>
          </div>
        </div>

        <Link
          to={backTarget}
          className="px-3 py-1.5 rounded-xl text-xs font-extrabold text-slate-950 bg-gradient-to-r from-[#ffd166] to-[#f7a83b] hover:brightness-105 flex items-center gap-1 shrink-0 shadow-xs transition-all whitespace-nowrap"
        >
          {isGamingScope ? <Gamepad2 className="w-3.5 h-3.5" /> : <Gift className="w-3.5 h-3.5" />}
          <span>{isGamingScope ? 'Top Up More' : 'Buy More'}</span>
        </Link>
      </div>

      {/* Vault Summary Card (when orders exist) */}
      {!q.isLoading && !q.isError && orders.length > 0 && (
        <div className="rounded-[24px] bg-gradient-to-br from-[#111524] via-[#1b1812] to-[#0d121f] p-4 text-white border border-[#f7a83b]/30 shadow-lg relative overflow-hidden">
          <div className="absolute -top-10 -right-10 w-32 h-32 rounded-full bg-[#f7a83b]/20 blur-2xl pointer-events-none" />
          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-[#f7a83b]/20 text-[#ffd166] border border-[#f7a83b]/35">
                <Receipt className="w-2.5 h-2.5" />
                {isGamingScope ? 'My Game Vault' : 'My Voucher Vault'}
              </span>
              <p className="text-sm font-black tracking-tight">
                {orders.length}{' '}
                {isGamingScope
                  ? orders.length === 1
                    ? 'Game Order'
                    : 'Game Orders'
                  : orders.length === 1
                    ? 'Voucher Purchased'
                    : 'Vouchers Purchased'}
              </p>
              <p className="text-[11px] text-slate-300">
                {isGamingScope
                  ? `${completedCount} delivered & ready to play`
                  : `${completedCount} ready to reveal & redeem anytime`}
              </p>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#ffd166] to-[#f7a83b] text-slate-950 flex items-center justify-center shadow-md shrink-0">
              {isGamingScope ? (
                <Gamepad2 className="w-5 h-5 stroke-[2.2]" />
              ) : (
                <ShieldCheck className="w-5 h-5 stroke-[2.2]" />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Filter Pills */}
      {!q.isLoading && !q.isError && orders.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              ['ALL', 'All'],
              ['COMPLETED', 'Ready'],
              ['IN_PROGRESS', 'In Progress'],
              ['FAILED', 'Refunded'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={cn(
                'px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 transition-all cursor-pointer border',
                filter === key
                  ? 'bg-gradient-to-r from-slate-900 to-slate-800 dark:from-[#ffd166] dark:to-[#f7a83b] text-white dark:text-slate-950 border-transparent shadow-sm'
                  : 'bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-[#f7a83b]/40',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="space-y-3">
        {q.isLoading && (
          <div className="space-y-3 animate-pulse" aria-busy="true">
            <div className="h-24 rounded-[24px] bg-slate-200/80 dark:bg-slate-800/70" />
            {[0, 1, 2].map((n) => (
              <div
                key={n}
                className="h-28 rounded-3xl bg-slate-200/70 dark:bg-slate-800/60"
              />
            ))}
          </div>
        )}

        {q.isError && (
          <div className="p-8 text-center rounded-3xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200/70 dark:border-rose-900/40 text-rose-700 dark:text-rose-300 text-xs font-semibold">
            Your vouchers could not be loaded just now.
          </div>
        )}

        {!q.isLoading && !q.isError && orders.length === 0 && (
          <div className="p-8 text-center rounded-3xl bg-white dark:bg-[#111827] border border-dashed border-slate-200 dark:border-slate-800 space-y-3 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-[#f7a83b]/15 text-[#d97706] dark:text-[#ffd166] flex items-center justify-center mx-auto">
              {isGamingScope ? <Gamepad2 className="w-6 h-6" /> : <Gift className="w-6 h-6" />}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-black text-slate-900 dark:text-white">
                {isGamingScope
                  ? "You haven't placed a game top-up yet."
                  : "You haven't bought a gift card yet."}
              </p>
              <p className="text-[11px] text-slate-500">
                {isGamingScope
                  ? 'Top up UID games or grab instant PC & console game keys using USDT.'
                  : 'Shop top gift card brands directly with USDT for instant code delivery.'}
              </p>
            </div>
            <Link
              to={backTarget}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#ffd166] to-[#f7a83b] text-slate-950 text-xs font-black shadow-sm hover:brightness-105 transition-all"
            >
              <span>{isGamingScope ? 'Browse Game Top-Ups' : 'Browse Gift Cards'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}

        {!q.isLoading &&
          !q.isError &&
          orders.length > 0 &&
          filteredOrders.length === 0 && (
            <div className="p-8 text-center rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-slate-400 text-xs font-semibold">
              No vouchers match this filter.
            </div>
          )}

        {filteredOrders.map((o) => {
          const asset = brandAsset(orderBrandKeyword(o.productName))
          const badge = orderStatusBadge(o.status)
          const expiry = formatVoucherExpiry(o.expiresAt)
          const open = openId === o.id
          return (
            <div
              key={o.id}
              className="rounded-3xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden"
            >
              <button
                type="button"
                aria-expanded={open}
                aria-label={`${open ? 'Close' : 'Open'} ${o.productName}`}
                onClick={() => setOpenId(open ? null : o.id)}
                className="w-full p-3.5 flex items-start justify-between gap-3 text-left cursor-pointer"
                style={{ backgroundColor: `${asset.colour}10` }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {asset.logo ? (
                    <div className="w-10 h-10 rounded-2xl bg-white shadow-sm ring-1 ring-black/5 flex items-center justify-center p-1.5 shrink-0">
                      <img src={asset.logo} alt="" className="w-full h-full object-contain" />
                    </div>
                  ) : (
                    <span
                      className="w-10 h-10 rounded-2xl shrink-0 flex items-center justify-center text-sm font-black text-white shadow-sm"
                      style={{ backgroundColor: asset.colour }}
                    >
                      {o.productName.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs sm:text-[13px] font-black text-slate-900 dark:text-white truncate">
                        {o.productName}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-white/90 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700">
                        {o.packLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        {formatOrderDateTime(o.createdAt)}
                      </span>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[9px] font-black border',
                          badge.cls,
                        )}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 block truncate">
                      ID: {o.displayId ?? o.id}
                    </span>
                    {expiry ? (
                      <span
                        className={cn(
                          'text-[10px] font-semibold block',
                          expiry.isExpired
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400',
                        )}
                      >
                        {expiry.isExpired ? 'Expired' : 'Expires'} {expiry.dateText}
                      </span>
                    ) : null}
                    {o.status === 'COMPLETED' && !o.hasCode ? (
                      <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 block truncate">
                        Delivered to{' '}
                        <span className="font-mono">{o.gamingUid ?? 'your account'}</span>
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="text-right shrink-0 space-y-0.5">
                  {o.faceValueInr && (
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 block tabular-nums whitespace-nowrap">
                      Voucher <span className="font-mono font-bold text-slate-700 dark:text-slate-200">₹{grp2(o.faceValueInr)}</span>
                    </span>
                  )}
                  <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white block font-mono tabular-nums whitespace-nowrap">
                    <span className="text-[10px] font-sans font-bold text-amber-600 dark:text-[#ffd166] mr-1">Paid</span>
                    ₹{grp2(o.priceInr)}
                  </span>
                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums block whitespace-nowrap">
                    {dp2(o.usdtAmount)} USDT
                  </span>
                  <ChevronDown
                    className={cn(
                      'w-4 h-4 ml-auto mt-1 text-slate-400 transition-transform',
                      open && 'rotate-180 text-amber-600 dark:text-[#ffd166]',
                    )}
                  />
                </div>
              </button>

              {open ? (
                <div className="p-3.5 border-t border-slate-100 dark:border-slate-800/80">
                  <GiftHistoryCode order={o} autoReveal />
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
    </PullToRefresh>
  )
}

/* =========================================================================
   7. UTILITY FLOW (/customer/utilities/:service)
   ========================================================================= */
/**
 * The remaining demo-mock utility tiles — electricity and bill payment only.
 *
 * Mobile prepaid and DTH left this component on 2026-12-17 for `RechargePage`,
 * which is live against A1Topup. **The prop type is narrowed deliberately**:
 * what this screen does to a recharge is exactly what the real one exists to
 * prevent — four hardcoded operator buttons that cannot express BSNL's two
 * products or Vi's two networks, and a USDT figure computed as
 * `parseFloat(amount) / 91.5` against a rate nailed to the source. A route
 * that tried to mount this for `MOBILE` or `DTH` again will not compile.
 *
 * These two stay mock under the 2026-11-28 UI exception: PRD §3 keeps
 * utilities out of v1, and A1Topup's 88 electricity codes are deliberately
 * untranscribed — there is no catalogue endpoint to check one against, and a
 * mistyped code pays the wrong board with no error from the vendor.
 */
export function UtilityFlow({ service }: { service: 'ELECTRICITY' | 'BILL' }) {
  const navigate = useNavigate()
  const [operator, setOperator] = useState('Jio')
  const [consumerId, setConsumerId] = useState('9876543210')
  const [amount, setAmount] = useState('299')
  const [receipt, setReceipt] = useState<string | null>(null)

  const usdtVal = (parseFloat(amount || '0') / 91.5).toFixed(2)

  const handlePay = (e: React.FormEvent) => {
    e.preventDefault()
    setReceipt(`BBPS-${Date.now().toString().slice(-8)}`)
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/utilities" />
        <div>
          <h1 className="text-base font-black text-slate-900 dark:text-white uppercase flex items-center gap-1.5">
            <span>{service}</span>
            <DemoBadge />
          </h1>
          <p className="text-[11px] text-slate-500">BBPS Preview (out of v1 scope)</p>
        </div>
      </div>

      {!receipt ? (
        <form onSubmit={handlePay} className="space-y-3.5">
          <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-3 shadow-2xs">
            <div>
              <span className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                Select Operator / Board
              </span>
              <div className="flex gap-2">
                {['Jio', 'Airtel', 'Vi', 'BSNL'].map((op) => (
                  <button
                    key={op}
                    type="button"
                    onClick={() => setOperator(op)}
                    className={cn(
                      'flex-1 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer',
                      operator === op
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 font-black'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    )}
                  >
                    {op}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                Mobile Number / Consumer ID
              </span>
              <input
                type="text"
                value={consumerId}
                onChange={(e) => setConsumerId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold focus:outline-none"
              />
            </div>

            <div>
              <span className="text-[10px] text-slate-400 font-bold uppercase block mb-1">
                Recharge Amount (INR)
              </span>
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-lg font-mono font-black focus:outline-none"
              />
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-between text-xs">
              <span className="text-slate-400">USDT Required</span>
              <span className="font-mono font-black text-emerald-600 dark:text-emerald-400">
                ≈ {usdtVal} USDT
              </span>
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-3.5 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs shadow-lg transition-transform active:scale-95 cursor-pointer"
          >
            Pay with USDT Vault
          </button>
        </form>
      ) : (
        <div className="p-5 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3 shadow-2xs">
          <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">Recharge Successful!</h2>
          <p className="text-xs text-slate-500 font-mono">Ref ID: {receipt}</p>
          <button
            type="button"
            onClick={() => navigate('/customer/utilities')}
            className="w-full py-2.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold"
          >
            Back to Bills
          </button>
        </div>
      )}
    </div>
  )
}

/* =========================================================================
   8. NOTIFICATION CENTER (/customer/notifications)
   ========================================================================= */
export function NoticeCenter() {
  const [filter, setFilter] = useState<'ALL' | 'ORDERS' | 'SYSTEM'>('ALL')
  const { notifications, unreadCount, markAllAsRead, markAsRead, isLoading, isError, refetch } = useNotifications()

  const filtered = notifications.filter((n) => filter === 'ALL' || n.type === filter)

  const iconFor = (rawType: string) => {
    switch (rawType) {
      case 'GIFT_CARD':
        return {
          icon: Gift,
          cls: 'bg-[#f7a83b]/15 text-[#b45309] dark:text-[#ffd166] border border-[#f7a83b]/30',
        }
      case 'DEPOSIT':
        return {
          icon: ArrowDownLeft,
          cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20',
        }
      case 'DISPUTE':
        return {
          icon: AlertCircle,
          cls: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20',
        }
      case 'SETTLEMENT':
        return {
          icon: ArrowLeftRight,
          cls: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20',
        }
      default:
        return {
          icon: ShieldCheck,
          cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700',
        }
    }
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-24">
      {/* Top Header */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <BackButton fallback="/customer/dashboard" />
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate">
              Notifications
            </h1>
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <span>Live alerts &amp; order updates</span>
              {unreadCount > 0 && (
                <span className="inline-flex items-center px-1.5 py-0.2 rounded-full text-[9px] font-black bg-[#f7a83b]/20 text-[#b45309] dark:text-[#ffd166] border border-[#f7a83b]/35">
                  {unreadCount} new
                </span>
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={markAllAsRead}
          disabled={unreadCount === 0}
          className={cn(
            'text-xs font-extrabold transition-all shrink-0',
            unreadCount > 0
              ? 'text-[#b45309] dark:text-[#f7a83b] hover:underline active:scale-95 cursor-pointer'
              : 'text-slate-400 dark:text-slate-500 cursor-default opacity-75',
          )}
        >
          {unreadCount > 0 ? 'Mark all read' : 'All read ✓'}
        </button>
      </div>

      {/* Filter Chips */}
      <div className="flex gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-800">
        {[
          { id: 'ALL', label: `All (${notifications.length})` },
          { id: 'ORDERS', label: 'Orders & Vouchers' },
          { id: 'SYSTEM', label: 'System & Security' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id as 'ALL' | 'ORDERS' | 'SYSTEM')}
            className={cn(
              'flex-1 py-1.5 px-2.5 rounded-xl text-xs font-extrabold transition-all cursor-pointer truncate',
              filter === t.id
                ? 'bg-gradient-to-r from-slate-900 to-slate-800 dark:from-[#ffd166] dark:to-[#f7a83b] text-white dark:text-slate-950 shadow-xs'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Notices List */}
      <div className="space-y-2.5">
        {filtered.map((n) => {
          const meta = iconFor(n.rawType)
          const Icon = meta.icon
          return (
            <div
              key={n.id}
              onClick={() => {
                if (n.unread) markAsRead(n.id)
              }}
              className={cn(
                'p-3.5 sm:p-4 rounded-3xl border transition-all space-y-2.5 relative',
                n.unread
                  ? 'bg-gradient-to-br from-[#fffaf0] via-white to-white dark:from-[#1f1a12] dark:via-[#111827] dark:to-[#111827] border-[#f7a83b]/50 shadow-xs cursor-pointer hover:border-[#f7a83b]'
                  : 'bg-white dark:bg-[#111827] border-slate-100 dark:border-slate-800/80 opacity-85 hover:opacity-100',
              )}
            >
              <div className="flex items-start gap-3">
                <div className={cn('w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 mt-0.5', meta.cls)}>
                  <Icon className="w-4 h-4" />
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {n.unread && <span className="w-2 h-2 rounded-full bg-[#f7a83b] animate-pulse shrink-0" />}
                      <h3
                        className={cn(
                          'text-xs sm:text-[13px] font-black leading-snug truncate',
                          n.unread ? 'text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-300',
                        )}
                      >
                        {n.title}
                      </h3>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {n.unread && (
                        <span className="text-[9px] font-black text-slate-950 bg-[#f7a83b] px-1.5 py-0.5 rounded-full">
                          NEW
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap">{n.time}</span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{n.body}</p>

                  {n.actionTo && n.actionLabel && (
                    <div className="pt-1">
                      <Link
                        to={n.actionTo}
                        onClick={(e) => {
                          e.stopPropagation()
                          if (n.unread) markAsRead(n.id)
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#ffd166] to-[#f7a83b] hover:brightness-105 text-slate-950 text-[11px] font-black shadow-2xs transition-all active:scale-95"
                      >
                        <span>{n.actionLabel}</span>
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}

        {isLoading && (
          <p className="text-xs text-slate-500 text-center py-8">Loading notifications…</p>
        )}
        {isError && (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs font-semibold text-rose-500">Could not load notifications.</p>
            <button type="button" onClick={() => void refetch()} className="text-xs font-bold text-emerald-600">
              Retry
            </button>
          </div>
        )}
        {!isLoading && !isError && filtered.length === 0 && (
          <div className="p-10 text-center rounded-3xl bg-white dark:bg-[#111827] border border-dashed border-slate-200 dark:border-slate-800 text-slate-400 space-y-2 shadow-xs">
            <div className="w-11 h-11 rounded-2xl bg-[#f7a83b]/15 text-[#b45309] dark:text-[#ffd166] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
              All caught up!
            </p>
            <p className="text-[11px] text-slate-400">
              No notifications in this category right now.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

/* =========================================================================
   9. SUPPORT DESK & TICKETS (/customer/support)
   ========================================================================= */
/**
 * The support desk (`/v1/support/tickets`).
 *
 * The two hardcoded tickets this screen used to show — an escrow delay and a
 * gift-voucher query — are gone, and so is the form that pretended to submit
 * one. The tables behind this have existed since the first schema; nothing
 * read them until now, which is why both panels shipped with a conversation
 * no agent could see.
 *
 * The FAQ stays as written copy. It answers nothing from the engine and is
 * not pretending to.
 *
 * This screen is the only support surface the signed-in app has. The profile
 * page used to carry a second one — a "Contact Support" modal holding the
 * email, Telegram and X links — so a customer chasing one problem met two
 * doors that knew nothing of each other. Those channels live at the bottom of
 * this page now, under the ticket form that is the channel support can
 * actually answer against an account.
 */
export function SupportDesk({ basePath = '/customer' }: { basePath?: string } = {}) {
  const qc = useQueryClient()
  const [showCreate, setShowCreate] = useState(false)
  const [category, setCategory] = useState<TicketCategory>('ORDER')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [copiedEmail, setCopiedEmail] = useState(false)

  const tickets = useQuery({
    queryKey: ['support-tickets'],
    queryFn: fetchTickets,
    retry: false,
  })

  const create = useMutation({
    mutationFn: () =>
      openTicket({ category, subject: subject.trim(), body: message.trim() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['support-tickets'] })
      setShowCreate(false)
      setSubject('')
      setMessage('')
      setError(null)
    },
    onError: (e: unknown) =>
      setError(e instanceof Error ? e.message : 'Could not open the ticket.'),
  })

  const faqs = [
    { q: 'How does the USDT escrow protect me?', a: 'When an order is accepted, the seller’s USDT is locked by the platform and cannot be moved by either side. It is released only once the person receiving the rupees confirms they arrived.' },
    { q: 'What happens if the rupees never arrive?', a: 'Do not confirm receipt. The order times out into a dispute and the escrow stays locked — it is never released on a timer.' },
    { q: 'Why does a new withdrawal address have a waiting period?', a: 'A newly added address waits out a cooldown before it can be paid to, so that if someone else adds one to your account you have time to see the alert and stop it.' },
  ]

  const handleCreateTicket = (e: React.FormEvent) => {
    e.preventDefault()
    if (!subject.trim() || !message.trim()) return
    create.mutate()
  }

  const rows = tickets.data ?? []

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback={`${basePath}/dashboard`} />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              Help &amp; Support
            </h1>
            <p className="text-[11px] text-slate-500">Your tickets and their replies</p>
          </div>
        </div>
      </div>

      {/* Open a ticket */}
      <div className="rounded-[28px] bg-gradient-to-tr from-[#0a2316] via-[#0d3420] to-[#0a2316] p-4.5 text-white shadow-xl border border-emerald-500/30 flex items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h2 className="text-sm font-black">Something wrong with an order?</h2>
          <p className="text-[11px] text-emerald-200/80">
            Open a ticket and support can see your account alongside it.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs shrink-0 cursor-pointer shadow-md transition-transform active:scale-95"
        >
          {showCreate ? 'Close' : 'Open Ticket'}
        </button>
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreateTicket}
          className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 shadow-md animate-in fade-in"
        >
          <span className="text-xs font-black text-slate-900 dark:text-white">
            Create Support Ticket
          </span>

          <div className="space-y-1">
            <label htmlFor="ticket-category" className="text-[11px] font-bold text-slate-500">
              What is this about?
            </label>
            <select
              id="ticket-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as TicketCategory)}
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:outline-none text-slate-900 dark:text-white"
            >
              {TICKET_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject / issue summary"
            required
            minLength={4}
            maxLength={120}
            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:outline-none text-slate-900 dark:text-white"
          />

          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe the problem. Include the order or transaction number if you have one."
            rows={3}
            required
            maxLength={4000}
            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:outline-none resize-none text-slate-900 dark:text-white"
          />

          {error && <p className="text-[11px] font-bold text-rose-500">{error}</p>}

          <button
            type="submit"
            disabled={create.isPending || !subject.trim() || !message.trim()}
            className="w-full py-2.5 rounded-xl bg-[#0a2316] text-white font-bold text-xs cursor-pointer disabled:opacity-50"
          >
            {create.isPending ? 'Submitting…' : 'Submit Support Request'}
          </button>
        </form>
      )}

      {/* Your tickets */}
      <div className="space-y-2">
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-400">
          Your Tickets
        </h3>

        {tickets.isLoading ? (
          <p className="p-6 text-center text-xs text-slate-400">Loading your tickets…</p>
        ) : tickets.isError ? (
          <p className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/20 text-xs font-bold text-rose-600 dark:text-rose-400">
            Could not load your tickets.
          </p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
            You have not opened any tickets.
          </p>
        ) : (
          <div className="space-y-2">
            {rows.map((t) => (
              <Link
                key={t.id}
                to={`${basePath}/support/${t.id}`}
                className="p-3 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 hover:border-emerald-500/40 transition-all shadow-2xs group block"
              >
                <div className="min-w-0">
                  <span className="text-xs font-black text-slate-900 dark:text-white truncate block">
                    {t.subject}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {t.displayId} · {t.messageCount}{' '}
                    {t.messageCount === 1 ? 'message' : 'messages'}
                    {t.lastMessageAt &&
                      ` · ${new Date(t.lastMessageAt).toLocaleDateString([], {
                        day: 'numeric',
                        month: 'short',
                      })}`}
                  </span>
                </div>
                <span
                  className={cn(
                    'text-[9px] font-black px-2 py-0.5 rounded-full shrink-0',
                    isTicketClosed(t.status)
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : t.status === 'WAITING_FOR_USER'
                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  )}
                >
                  {TICKET_STATUS_LABEL[t.status]}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Instant FAQ Accordion */}
      <div className="space-y-2 pt-1">
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-400">
          Frequently Asked Questions
        </h3>
        <div className="space-y-2">
          {faqs.map((f, idx) => (
            <details
              key={idx}
              className="p-3 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-xs shadow-2xs group cursor-pointer"
            >
              <summary className="font-extrabold text-slate-900 dark:text-white flex items-center justify-between list-none">
                <span>{f.q}</span>
                <span className="text-slate-400 transition-transform group-open:rotate-180">▼</span>
              </summary>
              <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-2">
                {f.a}
              </p>
            </details>
          ))}
        </div>
      </div>

      {/* Direct channels, for anything a ticket does not suit */}
      <div className="space-y-2 pt-1">
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-400">
          Reach Us Directly
        </h3>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-3 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <Mail className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h4 className="text-xs font-black text-slate-900 dark:text-white">Email Support</h4>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                A ticket is faster — support can see your account beside it.
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2">
            <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 truncate">
              support@rootp2p.com
            </span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText('support@rootp2p.com')
                setCopiedEmail(true)
                setTimeout(() => setCopiedEmail(false), 2000)
              }}
              className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-all shrink-0 cursor-pointer flex items-center gap-1"
              title={copiedEmail ? 'Copied' : 'Copy the support address'}
            >
              {copiedEmail ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="text-[10px] font-bold">{copiedEmail ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <a
            href="mailto:support@rootp2p.com?subject=Support%20Request%20-%20RootP2P%20User"
            className="w-full py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 active:scale-95 text-white text-xs font-bold transition-all shadow-md shadow-teal-600/20 flex items-center justify-center gap-2"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Email</span>
          </a>

          <a
            href="https://t.me/Rootp2pofficial"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-2.5 px-4 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 active:scale-95 text-sky-700 dark:text-sky-300 text-xs font-bold transition-all flex items-center justify-center gap-2"
          >
            <TelegramAppIcon className="w-4 h-4 shrink-0" />
            <span>Join Telegram (@Rootp2pofficial)</span>
          </a>

          <a
            href="https://x.com/ROOTP2P"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 active:scale-95 text-slate-800 dark:text-slate-100 text-xs font-bold transition-all flex items-center justify-center gap-2"
          >
            <XAppIcon className="w-4 h-4 shrink-0" />
            <span>Follow on X (@ROOTP2P)</span>
          </a>
        </div>
      </div>
    </div>
  )
}

/* =========================================================================
   10. TICKET DETAIL (/customer/support/:ticketId)
   ========================================================================= */
/**
 * One ticket's conversation (`/v1/support/tickets/:id`).
 *
 * The scripted agent is gone. This screen used to answer the user itself:
 * 1.2 seconds after any message it appended "UTR received and verified with
 * banking switch! Your escrow has been marked complete." — a sentence about
 * money, written by the browser, that no agent had said and no escrow had
 * acted on.
 *
 * A closed ticket shows its history with no composer, because the engine
 * refuses the reply and a box that always errors is worse than no box.
 */
export function TicketDetail({ basePath = '/customer' }: { basePath?: string } = {}) {
  const { ticketId } = useParams()
  const qc = useQueryClient()
  const [inputVal, setInputVal] = useState('')
  const [error, setError] = useState<string | null>(null)

  const ticket = useQuery({
    queryKey: ['support-ticket', ticketId],
    queryFn: () => fetchTicket(ticketId ?? ''),
    enabled: Boolean(ticketId),
    retry: false,
  })

  const send = useMutation({
    mutationFn: (body: string) => replyToTicket(ticketId ?? '', body),
    onSuccess: () => {
      setInputVal('')
      setError(null)
      void qc.invalidateQueries({ queryKey: ['support-ticket', ticketId] })
      void qc.invalidateQueries({ queryKey: ['support-tickets'] })
    },
    onError: (e: unknown) =>
      setError(e instanceof Error ? e.message : 'Could not send that message.'),
  })

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault()
    const body = inputVal.trim()
    if (!body || send.isPending) return
    send.mutate(body)
  }

  if (ticket.isLoading) {
    return (
      <div className="max-w-lg mx-auto w-full p-8 text-center text-xs text-slate-400">
        Loading the conversation…
      </div>
    )
  }

  if (ticket.isError || !ticket.data) {
    return (
      <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
        <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
          <BackButton fallback={`${basePath}/support`} />
          <h1 className="text-base font-black text-slate-900 dark:text-white">Ticket</h1>
        </div>
        <p className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/20 text-xs font-bold text-rose-600 dark:text-rose-400">
          No such ticket.
        </p>
      </div>
    )
  }

  const t = ticket.data
  const closed = isTicketClosed(t.status)

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4 flex flex-col h-[700px] max-h-[80vh]">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
        <BackButton fallback={`${basePath}/support`} />
        <div className="min-w-0">
          <h1 className="text-base font-black text-slate-900 dark:text-white truncate">
            {t.subject}
          </h1>
          <p className="text-[11px] text-slate-500 font-mono">
            {t.displayId} · {TICKET_STATUS_LABEL[t.status]}
          </p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto space-y-2.5 p-1 no-scrollbar">
        {t.messages.map((m) => (
          <div
            key={m.id}
            className={cn(
              'max-w-[80%] rounded-2xl p-3 text-xs leading-relaxed space-y-1',
              m.mine
                ? 'ml-auto bg-[#0a2316] text-white rounded-br-xs'
                : 'mr-auto bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white rounded-bl-xs'
            )}
          >
            <p className="whitespace-pre-wrap break-words">{m.body}</p>
            <span
              className={cn(
                'text-[9px] block text-right font-mono',
                m.mine ? 'text-emerald-300' : 'text-slate-400'
              )}
            >
              {m.fromSupport && 'Support · '}
              {new Date(m.createdAt).toLocaleString([], {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          </div>
        ))}
      </div>

      {error && (
        <p className="text-[11px] font-bold text-rose-500 shrink-0">{error}</p>
      )}

      {closed ? (
        <p className="text-[11px] text-slate-500 shrink-0 pt-2 border-t border-slate-100 dark:border-slate-800">
          This ticket is {TICKET_STATUS_LABEL[t.status].toLowerCase()}. Open a new
          one and mention {t.displayId} if the problem comes back.
        </p>
      ) : (
        <form
          onSubmit={handleSend}
          className="flex gap-2 shrink-0 pt-2 border-t border-slate-100 dark:border-slate-800"
        >
          <input
            type="text"
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder="Type your message…"
            maxLength={4000}
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs focus:outline-none text-slate-900 dark:text-white"
          />
          <button
            type="submit"
            disabled={send.isPending || !inputVal.trim()}
            aria-label="Send message"
            className="p-2.5 rounded-xl bg-[#0a2316] text-white hover:bg-emerald-950 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      )}
    </div>
  )
}

/* =========================================================================
   11. ACCOUNT LIVE (Dedicated views per route: referrals, rewards, settings,
       security, sessions, verification)
   ========================================================================= */
export type AccountSection =
  | 'referrals'
  | 'rewards'
  | 'settings'
  | 'security'
  | 'sessions'
  | 'verification'

/**
 * The devices signed in to this account (`GET /auth/sessions`).
 *
 * This screen used to assert "Current Browser" over the one session it could
 * see, which was whichever browser was reading it — a user with a session
 * left open on a shared machine was told nothing was there. The engine has
 * always kept the rows; nothing read them.
 *
 * Signing a device out kills its refresh token at once. The access token it
 * is holding is a stateless JWT and keeps working until it expires, up to
 * fifteen minutes, which is why the screen says so rather than implying the
 * device is locked out this instant.
 */
/**
 * Signed-in devices. Panel-agnostic on purpose — the merchant desk reads the
 * same `GET /auth/sessions`, and a second copy of this would be a second
 * place to get session revocation wrong.
 */
function SessionsSection({ basePath = '/customer' }: { basePath?: string }) {
  const { user, logout } = useAuth()
  const qc = useQueryClient()
  const [notice, setNotice] = useState<string | null>(null)

  const sessions = useQuery({
    queryKey: ['sessions'],
    queryFn: fetchSessions,
    retry: false,
  })

  const announce = (msg: string) => {
    setNotice(msg)
    setTimeout(() => setNotice(null), 4000)
  }

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['sessions'] })
  }

  const revokeOne = useMutation({
    mutationFn: (id: string) => revokeSession(id),
    onSuccess: () => {
      invalidate()
      announce('That device has been signed out.')
    },
    onError: (e: unknown) =>
      announce(e instanceof Error ? e.message : 'Could not sign that device out.'),
  })

  const revokeOthers = useMutation({
    mutationFn: () => revokeOtherSessions(),
    onSuccess: (count) => {
      invalidate()
      announce(
        count === 0
          ? 'No other devices were signed in.'
          : `Signed out ${count} other device${count === 1 ? '' : 's'}.`,
      )
    },
    onError: (e: unknown) =>
      announce(e instanceof Error ? e.message : 'Could not sign the other devices out.'),
  })

  const devices = sessions.data ?? []
  const others = devices.filter((d) => !d.current)
  const busy = revokeOne.isPending || revokeOthers.isPending

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback={`${basePath}/dashboard`} />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Signed-In Devices
          </h1>
          <p className="text-[11px] text-slate-500">
            Every device holding a session for {user?.email ?? 'this account'}
          </p>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-2xl bg-slate-900 text-white text-[11px] font-bold dark:bg-white dark:text-slate-900">
          {notice}
        </div>
      )}

      {sessions.isLoading ? (
        <div className="p-8 text-center text-xs text-slate-400">
          Loading your devices…
        </div>
      ) : sessions.isError ? (
        <div className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/20 text-xs text-rose-600 dark:text-rose-400 font-bold">
          Could not load your signed-in devices.
        </div>
      ) : (
        <div className="space-y-2">
          {devices.map((device) => (
            <div
              key={device.id}
              className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3 shadow-2xs"
            >
              <div className="flex items-start gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-black text-slate-900 dark:text-white">
                      {deviceName(device.userAgent)}
                    </span>
                    {device.current && (
                      <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                        This device
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 font-mono break-all">
                    {device.ipAddress ?? 'IP not recorded'}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Last active{' '}
                    {new Date(device.lastSeenAt).toLocaleString([], {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
              </div>

              {!device.current && (
                <button
                  type="button"
                  onClick={() => revokeOne.mutate(device.id)}
                  disabled={busy}
                  className="text-[10px] font-black px-2.5 py-1.5 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  Sign out
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-3 shadow-2xs">
        <p className="text-[11px] text-slate-500">
          Signing a device out ends its session immediately. A page it already
          has open can stay usable for up to 15 minutes, until its access token
          expires — every money operation re-checks your security factor
          regardless.
        </p>

        <button
          type="button"
          onClick={() => revokeOthers.mutate()}
          disabled={busy || others.length === 0}
          className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-xs disabled:opacity-40 cursor-pointer"
        >
          {others.length === 0
            ? 'No other devices signed in'
            : `Sign out ${others.length} other device${others.length === 1 ? '' : 's'}`}
        </button>

        <button
          type="button"
          onClick={() => {
            void logout()
          }}
          className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs cursor-pointer"
        >
          Sign Out of This Device
        </button>
      </div>
    </div>
  )
}

/**
 * Refer and earn (`GET /v1/referrals`).
 *
 * The screen this replaces showed a "$342.50 USDT" balance under a
 * "VIP Tier 2 • 30% Commission" badge, a code of `ROOTP2P-VIP-99`, and three
 * invented traders with rupee earnings beside them. None of it existed: no
 * commission rate has been agreed, no revenue account holds one, and no
 * journal posts one.
 *
 * So there is no earnings figure here, and there must not be one until a
 * commission is a posting rule — at which point it is a ledger balance like
 * any other. What the engine does know is shown instead: the code, who used
 * it, and what they have settled.
 */
function ReferralsSection() {
  const [copied, setCopied] = useState(false)

  const q = useQuery({
    queryKey: ['referrals'],
    queryFn: fetchReferrals,
    retry: false,
  })

  const copyLink = () => {
    if (!q.data) return
    navigator.clipboard?.writeText(q.data.shareUrl)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/dashboard" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Refer &amp; Earn
          </h1>
          <p className="text-[11px] text-slate-500">
            Invite traders and watch what they settle
          </p>
        </div>
      </div>

      {q.isLoading ? (
        <p className="p-8 text-center text-xs text-slate-400">Loading…</p>
      ) : q.isError || !q.data ? (
        <p className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/20 text-xs font-bold text-rose-600 dark:text-rose-400">
          Could not load your referrals.
        </p>
      ) : (
        <>
          {/* Hero: the two figures the engine actually holds. */}
          <div className="rounded-[28px] bg-gradient-to-tr from-emerald-600 via-teal-600 to-blue-600 p-5 text-white shadow-xl space-y-3">
            <span className="text-[10px] font-black uppercase tracking-wider bg-white/20 px-2.5 py-0.5 rounded-full inline-block">
              Your invites
            </span>
            <div>
              <div className="text-3xl font-black font-mono tracking-tight">
                {q.data.totalReferrals}
              </div>
              <span className="text-xs text-emerald-100">
                {q.data.totalReferrals === 1 ? 'trader joined' : 'traders joined'}
              </span>
            </div>

            <div className="pt-2 border-t border-white/20 text-xs">
              <span className="text-[10px] text-emerald-100 block">
                Settled by the people you invited
              </span>
              <span className="font-bold font-mono text-white">
                {dp2(q.data.totalSettledUsdt)} USDT
              </span>
            </div>
          </div>

          {/* Referral code */}
          <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2.5 shadow-2xs">
            <span className="text-xs font-black text-slate-900 dark:text-white block">
              Your Referral Code
            </span>
            <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
              <span className="text-sm font-black font-mono text-emerald-600 dark:text-emerald-400 tracking-wider break-all">
                {q.data.code}
              </span>
              <button
                type="button"
                onClick={copyLink}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[#0a2316] text-white hover:bg-emerald-950 transition-colors cursor-pointer shrink-0"
              >
                {copied ? 'Copied Link' : 'Copy Link'}
              </button>
            </div>
            <p className="text-[10px] text-slate-400 break-all font-mono">
              {q.data.shareUrl}
            </p>
          </div>

          {/* Who joined */}
          <div className="space-y-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-400">
              Traders You Invited
            </h3>

            {q.data.referrals.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                Nobody has signed up with your code yet.
              </p>
            ) : (
              <div className="space-y-2">
                {q.data.referrals.map((r, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs shadow-2xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900 dark:text-white block truncate">
                        {r.name}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        Joined{' '}
                        {new Date(r.joinedAt).toLocaleDateString([], {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-black text-slate-900 dark:text-white font-mono block">
                        {dp2(r.settledUsdt)} USDT
                      </span>
                      <span className="text-[9px] text-slate-400">
                        {r.completedTrades}{' '}
                        {r.completedTrades === 1 ? 'trade' : 'trades'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export function AccountLive({
  title,
  section,
  basePath = '/customer',
}: {
  title: string
  section?: AccountSection
  /** Which panel is hosting this, so its back-links go home. */
  basePath?: string
}) {
  const { user, logout } = useAuth()
  const { theme, toggle } = useTheme()
  const [copiedRef, setCopiedRef] = useState(false)

  const resolvedSection: AccountSection =
    section ??
    (title.toLowerCase().includes('reward')
      ? 'rewards'
      : title.toLowerCase().includes('referral')
        ? 'referrals'
        : title.toLowerCase().includes('security')
          ? 'security'
          : title.toLowerCase().includes('session')
            ? 'sessions'
            : title.toLowerCase().includes('verif')
              ? 'verification'
              : 'settings')

  const hasMfa = !!user?.mfaEnrolledAt
  const hasVerifiedEmail = !!user?.emailVerifiedAt

  if (resolvedSection === 'rewards') {
    return (
      <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
        <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
          <BackButton fallback="/customer/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              Rewards &amp; Cashback
            </h1>
            <p className="text-[11px] text-slate-500">Not live yet</p>
          </div>
        </div>

        {/* The sample balance and tier badge that used to sit here were not
            ledger-backed. PRD §5 rule 1: a balance comes from the ledger or
            it is not shown. Referrals are real and live, so this points at
            them rather than inventing a second currency. */}
        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3 shadow-2xs">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            There is no rewards balance yet. When cashback exists it will be
            real USDT in your wallet, posted to the ledger like every other
            movement — not a separate figure on this screen.
          </p>
          <Link
            to="/customer/referrals"
            className="inline-block px-4 py-2 rounded-xl bg-[#0a2316] text-white font-bold text-xs"
          >
            See Refer &amp; Earn
          </Link>
        </div>
      </div>
    )
  }

  if (resolvedSection === 'referrals') {
    return <ReferralsSection />
  }

  if (resolvedSection === 'settings') {
    return (
      <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
        <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
          <BackButton fallback="/customer/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">App Settings</h1>
            <p className="text-[11px] text-slate-500">Appearance &amp; quick account links</p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-3.5 shadow-2xs">
          <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <span className="text-xs font-black text-slate-900 dark:text-white block">Theme Mode</span>
              <span className="text-[11px] text-slate-500">Current: {theme === 'dark' ? 'Dark' : 'Light'}</span>
            </div>
            <button
              type="button"
              onClick={toggle}
              className="px-3 py-1.5 rounded-xl bg-[#f7a83b] text-slate-950 font-black text-xs cursor-pointer"
            >
              Switch to {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>

          <div className="flex items-center justify-between py-2">
            <div>
              <span className="text-xs font-black text-slate-900 dark:text-white block">Profile &amp; Payment Rails</span>
              <span className="text-[11px] text-slate-500">Manage payout bank accounts &amp; UPI handles</span>
            </div>
            <Link to="/customer/profile" className="text-xs font-bold text-emerald-600 hover:underline">
              Open Profile →
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (resolvedSection === 'sessions') {
    return <SessionsSection basePath={basePath} />
  }

  // 'security' or 'verification' — strictly live account fields, no invented KYC tiers
  const isVerification = resolvedSection === 'verification'
  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/dashboard" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            {isVerification ? 'Account Verification Status' : 'Account Security'}
          </h1>
          <p className="text-[11px] text-slate-500">
            {isVerification
              ? 'Email verification & authenticator readiness (PRD §9.1)'
              : 'Two-factor authenticator & money-gate protection'}
          </p>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-3.5 shadow-2xs">
        <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
          <div>
            <span className="text-xs font-black text-slate-900 dark:text-white block">Email Address</span>
            <span className="text-[11px] text-slate-500 font-mono">{user?.email ?? '—'}</span>
          </div>
          <span
            className={cn(
              'text-[10px] font-black px-2 py-0.5 rounded-full',
              hasVerifiedEmail ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600',
            )}
          >
            {hasVerifiedEmail ? 'Verified' : 'Unverified'}
          </span>
        </div>

        <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
          <div>
            <span className="text-xs font-black text-slate-900 dark:text-white block">2FA Authenticator (TOTP)</span>
            <span className="text-[11px] text-slate-500">Required for deposits, withdrawals &amp; P2P trades</span>
          </div>
          {hasMfa ? (
            <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600">
              Enrolled
            </span>
          ) : (
            <Link
              to="/enrol"
              className="text-[10px] font-black px-2.5 py-1 rounded-full bg-rose-600 text-white hover:bg-rose-500"
            >
              Enrol Now
            </Link>
          )}
        </div>

        <div className="flex items-center justify-between py-2">
          <div>
            <span className="text-xs font-black text-slate-900 dark:text-white block">Document KYC</span>
            <span className="text-[11px] text-slate-500">Not served in v1 — gated by email OTP &amp; TOTP</span>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
            Not in v1
          </span>
        </div>
      </div>
    </div>
  )
}

/* =========================================================================
   12. PAY SCAN LIVE (/customer/pay/scan)
   ========================================================================= */
export function PayScanLive() {
  const navigate = useNavigate()
  return (
    <div className="p-4 text-center">
      <Link
        to="/customer/pay/scan"
        className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs"
      >
        Open QR Scanner
      </Link>
    </div>
  )
}
