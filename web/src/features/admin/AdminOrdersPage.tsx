import { useEffect, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { ArrowLeftRight, CheckCircle2, Clock, Lock, ShieldAlert } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { fetchAdminOrders, type AdminOrderRow } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { AdminModal } from './AdminModal'
import { AdminFilterTabs, AdminPageHeader, AdminSearchInput, AdminStatCard, AdminStatusPill, AdminToolbar } from './AdminUi'
import { dp2, grp2 } from '../customer/wallet-adapter'
import { PullToRefresh } from '../customer/components/PullToRefresh'

/** Engine order vocabulary (PRD §6.6). */
type OrderFilter =
  | 'ALL'
  | 'AWAITING_MERCHANT'
  | 'ACCEPTED'
  | 'PAYMENT_SUBMITTED'
  | 'COMPLETED'
  | 'DISPUTED'
  | 'REFUNDED'
  | 'EXPIRED'

export function AdminOrders() {
  const { orderId } = useParams()
  const { pathname } = useLocation()
  const isEscrowView = pathname.includes('/escrow')

  const q = useQuery({ queryKey: ['admin', 'orders'], queryFn: fetchAdminOrders })
  const orders = q.data ?? []
  const [filter, setFilter] = useState<OrderFilter>(isEscrowView ? 'ACCEPTED' : 'ALL')
  const [searchQuery, setSearchQuery] = useState(orderId ?? '')
  const [selectedOrder, setSelectedOrder] = useState<AdminOrderRow | null>(null)
  const detail = selectedOrder

  useEffect(() => {
    if (!orderId || orders.length === 0) return
    const match = orders.find((o) => o.orderId === orderId)
    if (match) setSelectedOrder(match)
  }, [orderId, orders])

  const filteredOrders = orders.filter((o) => {
    if (filter !== 'ALL' && o.status !== filter) return false
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase()
      return (
        o.orderId.toLowerCase().includes(query) ||
        o.customerId.toLowerCase().includes(query) ||
        (o.buyerName ?? '').toLowerCase().includes(query) ||
        (o.merchantUserId ?? '').toLowerCase().includes(query) ||
        (o.merchantName ?? '').toLowerCase().includes(query)
      )
    }
    return true
  })

  if (q.isError) return <AdminLoadError error={q.error} />

  return (
    <PullToRefresh onRefresh={() => q.refetch()}>
    <div className="space-y-6">
      {/* Header */}
      <AdminPageHeader
        icon={<ArrowLeftRight className="w-5 h-5" />}
        tone="accent"
        title={isEscrowView ? 'Active Escrow Custody Book' : 'Platform Escrow Book & Order Lifecycle'}
        subtitle={
          isEscrowView
            ? 'Focused view of locked escrow orders (ACCEPTED, PAYMENT_SUBMITTED, DISPUTED) awaiting settlement.'
            : 'Live P2P customer orders, merchant assignments, platform fees, and escrow states.'
        }
        right={
          <span className="px-3 py-1.5 rounded-full bg-nx-surface border border-nx-border text-xs font-mono text-nx-muted">
            Showing {filteredOrders.length} of up to 200 most recent ({orders.length} loaded)
          </span>
        }
      />

      {/* 4 Summary Stat Pills */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <AdminStatCard
          label="Escrow Locked (Accepted)"
          tone="amber"
          loading={q.isPending}
          icon={<Lock className="w-4 h-4" />}
          value={`${orders.filter((o) => o.status === 'ACCEPTED').length} Orders`}
        />
        <AdminStatCard
          label="Payment Submitted"
          tone="blue"
          loading={q.isPending}
          icon={<Clock className="w-4 h-4" />}
          value={`${orders.filter((o) => o.status === 'PAYMENT_SUBMITTED').length} Orders`}
        />
        <AdminStatCard
          label="Disputed"
          tone="rose"
          loading={q.isPending}
          icon={<ShieldAlert className="w-4 h-4" />}
          value={`${orders.filter((o) => o.status === 'DISPUTED').length} Orders`}
        />
        <AdminStatCard
          label="Completed"
          tone="emerald"
          loading={q.isPending}
          icon={<CheckCircle2 className="w-4 h-4" />}
          value={`${orders.filter((o) => o.status === 'COMPLETED').length} Orders`}
        />
      </div>

      {/* Filter Tabs & Search */}
      <AdminToolbar
        stackOnCompact
        left={
          <AdminFilterTabs
            value={filter}
            onChange={setFilter}
            options={
              (
                [
                  'ALL',
                  'AWAITING_MERCHANT',
                  'ACCEPTED',
                  'PAYMENT_SUBMITTED',
                  'COMPLETED',
                  'DISPUTED',
                  'REFUNDED',
                  'EXPIRED',
                ] as const
              ).map((s) => ({
                value: s,
                label: s.replace(/_/g, ' '),
                count: s === 'ALL' ? orders.length : orders.filter((o) => o.status === s).length,
              }))
            }
          />
        }
        right={
          <AdminSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search order, customer, merchant..."
            className="w-full"
          />
        }
      />

      {/* Orders List (Mobile Cards + Desktop Table) */}
      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-nx-border">
          {q.isPending ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-24 rounded-2xl" />
              ))}
            </div>
          ) : filteredOrders.length === 0 ? (
            <p className="p-10 text-center text-xs text-nx-muted">No orders matched this filter.</p>
          ) : (
            filteredOrders.map((o) => (
              <div key={o.orderId} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md text-[10px] font-black',
                          o.side === 'BUY' ? 'bg-amber-500/15 text-amber-500' : 'bg-sky-500/15 text-sky-500',
                        )}
                      >
                        {o.side}
                      </span>
                      <span className="font-mono font-bold text-nx-text truncate">{o.displayId}</span>
                    </div>
                    <span className="text-[10px] text-nx-muted block mt-0.5">
                      {new Date(o.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <AdminStatusPill status={o.status} />
                </div>

                <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-nx-surface/60 border border-nx-border">
                  <div className="min-w-0">
                    <p className="font-bold text-nx-text truncate">{o.buyerName ?? o.customerId}</p>
                    <p className="text-[11px] text-nx-muted truncate">
                      Desk: {o.merchantName ?? o.merchantUserId ?? 'Unassigned'}
                    </p>
                  </div>
                  <div className="text-right font-mono shrink-0">
                    <p className="font-bold text-nx-text">₹{grp2(o.inrAmount)}</p>
                    <p className="text-[11px] text-nx-mint">{dp2(o.usdtAmount)} USDT</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedOrder(o)}
                  className="w-full py-2 rounded-xl bg-nx-surface border border-nx-border hover:opacity-85 text-nx-text font-bold text-[11px] cursor-pointer"
                >
                  Inspect Order Details
                </button>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/60">
                <th scope="col" className="py-3.5 pl-4">Order ID</th>
                <th scope="col" className="py-3.5">Side</th>
                <th scope="col" className="py-3.5">Customer</th>
                <th scope="col" className="py-3.5">Merchant</th>
                <th scope="col" className="py-3.5">Amount (INR / USDT)</th>
                <th scope="col" className="py-3.5">Status</th>
                <th scope="col" className="py-3.5 text-right pr-4">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {q.isPending ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="p-4">
                      <Skeleton className="h-9 rounded-xl" />
                    </td>
                  </tr>
                ))
              ) : filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-nx-muted">
                    No orders matched this filter.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((o) => (
                  <tr key={o.orderId} className="hover:bg-nx-surface/40 transition-colors">
                    <td className="py-3.5 pl-4 font-mono font-bold text-nx-text">
                      {o.displayId}
                      <span className="text-[10px] text-nx-muted block font-normal">
                        {new Date(o.createdAt).toLocaleString('en-IN')}
                      </span>
                    </td>

                    <td className="py-3.5">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md text-[10px] font-black',
                          o.side === 'BUY'
                            ? 'bg-amber-500/15 text-amber-500'
                            : 'bg-sky-500/15 text-sky-500',
                        )}
                      >
                        {o.side}
                      </span>
                    </td>

                    <td className="py-3.5 font-bold text-nx-text">{o.buyerName ?? o.customerId}</td>
                    <td className="py-3.5 text-nx-muted">{o.merchantName ?? o.merchantUserId ?? 'Unassigned'}</td>

                    <td className="py-3.5 font-mono">
                      <span className="font-bold text-nx-text block">₹{grp2(o.inrAmount)}</span>
                      <span className="text-[11px] text-nx-mint">{dp2(o.usdtAmount)} USDT</span>
                    </td>

                    <td className="py-3.5">
                      <AdminStatusPill status={o.status} />
                    </td>

                    <td className="py-3.5 text-right pr-4">
                      <button
                        type="button"
                        onClick={() => setSelectedOrder(o)}
                        className="px-3 py-1.5 rounded-xl bg-nx-surface border border-nx-border hover:opacity-80 text-nx-text font-bold text-[11px] transition-opacity cursor-pointer"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Order Detail Modal */}
      <AdminModal
        open={!!detail}
        onClose={() => setSelectedOrder(null)}
        title={detail ? `Order Inspector ${detail.displayId}` : 'Order Inspector'}
        subtitle="Live escrow state & ledger quote snapshot"
        icon={<ArrowLeftRight className="w-4 h-4" />}
        maxWidth="lg"
      >
        {detail && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px]">Customer</span>
                <p className="font-bold text-nx-text truncate">{detail.buyerName ?? detail.customerId}</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px]">Merchant Desk</span>
                <p className="font-bold text-nx-text truncate">{detail.merchantName ?? detail.merchantUserId ?? 'Unassigned'}</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px]">Crypto Escrow</span>
                <p className="font-mono font-bold text-nx-mint text-sm">{dp2(detail.usdtAmount)} USDT</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px]">Fiat Settlement</span>
                <p className="font-mono font-bold text-nx-text text-sm">₹{grp2(detail.inrAmount)}</p>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-nx-surface border border-nx-border text-xs space-y-1.5 font-mono">
              <div className="flex justify-between">
                <span className="text-nx-muted">Side:</span>
                <span className="text-nx-text font-bold">{detail.side}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-nx-muted">Exchange Rate:</span>
                <span className="text-nx-text">₹{grp2(detail.customerRate)} / USDT</span>
              </div>
              <div className="flex justify-between">
                <span className="text-nx-muted">Platform Fee:</span>
                <span className="text-nx-text">{dp2(detail.platformFeeUsdt)} USDT</span>
              </div>
              {/* Demo Payment Channel / UTR placeholder hidden
              <div className="flex justify-between">
                <span className="text-nx-muted">Payment Channel / UTR:</span>
                <span className="text-nx-muted inline-flex items-center gap-1">on order detail <DemoBadge /></span>
              </div>
              */}
              <div className="flex justify-between">
                <span className="text-nx-muted">Current Status:</span>
                <span className="text-nx-accent font-bold">{detail.status}</span>
              </div>
            </div>

            {detail.status !== 'COMPLETED' &&
              detail.status !== 'REFUNDED' &&
              detail.status !== 'EXPIRED' && (
                <div className="pt-2 border-t border-nx-border space-y-1.5">
                  <span className="text-[10px] font-black uppercase text-amber-500 block">
                    Correction Rule (PRD §5.1)
                  </span>
                  <p className="text-[11px] text-nx-muted">
                    Direct order overrides do not exist on v1. Corrections post as compensating journals through{' '}
                    <strong className="text-nx-text">Arbitration & Disputes</strong>.
                  </p>
                </div>
              )}
          </div>
        )}
      </AdminModal>
    </div>
    </PullToRefresh>
  )
}

export function AdminOrderDetail() {
  return <AdminOrders />
}
