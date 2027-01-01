import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useInfiniteQuery } from '@tanstack/react-query'
import { History, Search, ChevronRight } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { cn } from '@/lib/utils'
import { t } from '@/lib/copy'
import { dp2, grp2 } from '@/features/customer/wallet-adapter'
import { isTerminal } from '../customer/order-actions'
import { fetchOrdersPage, type OrderDetail } from '../customer/orders-adapter'
import { merchantAction } from './merchant-actions'
import { PayeeRequiredBanner } from './components/PayeeRequiredBanner'
import { PullToRefresh } from '@/features/customer/components/PullToRefresh'

const STATUS_LABEL: Record<string, string> = {
  PAYMENT_SUBMITTED: 'UTR SUBMITTED',
  ACCEPTED: 'AWAITING INR',
}

function StatusBadge({ order }: { order: OrderDetail }) {
  const label = STATUS_LABEL[order.status] ?? order.status.replace(/_/g, ' ')
  const tone =
    order.status === 'PAYMENT_SUBMITTED'
      ? 'bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/30 animate-pulse'
      : order.status === 'ACCEPTED'
      ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
      : order.status === 'DISPUTED'
      ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
  return <span className={cn('px-2.5 py-0.5 rounded-full text-[9px] font-black', tone)}>{label}</span>
}

/** One request's worth of history. The engine caps a page at 200. */
const PAGE_SIZE = 50

export function MerchantOrders({ filter: defaultFilter }: { filter?: 'active' | 'done' | string }) {
  /**
   * Paged, because the engine returns at most one page per request and this
   * screen used to ask for exactly one — a desk past its first 50 orders
   * could not reach the rest of its own history, and the Completed tab
   * quietly stopped growing.
   *
   * The cursor is the last row of the previous page, so it survives the
   * list re-sorting underneath it as orders move.
   */
  const orders = useInfiniteQuery({
    queryKey: ['merchant-orders'],
    queryFn: ({ pageParam }) =>
      fetchOrdersPage({ limit: PAGE_SIZE, after: pageParam }),
    initialPageParam: undefined as
      | Pick<OrderDetail, 'orderId' | 'updatedAt'>
      | undefined,
    // A short page is the last page: there is nothing after it to ask for.
    getNextPageParam: (last) =>
      last.length < PAGE_SIZE
        ? undefined
        : { orderId: last[last.length - 1].orderId, updatedAt: last[last.length - 1].updatedAt },
  })
  // `minePaged` returns both roles: keep only the orders this desk is the merchant on.
  const mine = (orders.data?.pages.flat() ?? []).filter((o) => o.role === 'MERCHANT')
  const [activeTab, setActiveTab] = useState<'ALL' | 'ACTIVE' | 'COMPLETED'>(
    defaultFilter === 'active' ? 'ACTIVE' : defaultFilter === 'done' ? 'COMPLETED' : 'ALL',
  )
  const [searchQuery, setSearchQuery] = useState('')

  const activeCount = mine.filter((o) => !isTerminal(o.status)).length

  const filteredOrders = mine.filter((o) => {
    if (searchQuery && !o.orderId.toLowerCase().includes(searchQuery.toLowerCase())) return false
    if (activeTab === 'ACTIVE') return !isTerminal(o.status)
    if (activeTab === 'COMPLETED') return isTerminal(o.status)
    return true
  })

  return (
    <PullToRefresh onRefresh={() => orders.refetch()}>
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4 relative">
      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/merchant/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              {t('merchantOrders.title')}
            </h1>
            <p className="text-[11px] text-slate-500">{t('merchantOrders.subtitle')}</p>
          </div>
        </div>

        <Link
          to="/merchant/available-orders"
          className="text-xs font-bold text-amber-700 dark:text-[#f7a83b] flex items-center gap-1 hover:underline"
        >
          <span>Available</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      <PayeeRequiredBanner />

      {/* Search Input */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search by order ID..."
          className="w-full pl-9 pr-4 py-2 rounded-2xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#f7a83b]/45"
        />
      </div>

      {/* Tabs */}
      <div className="flex p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 gap-1 text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('ALL')}
          className={cn(
            'flex-1 py-1.5 rounded-xl font-bold transition-all cursor-pointer',
            activeTab === 'ALL'
              ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-500 hover:text-slate-800'
          )}
        >
          {t('merchantOrders.tabAll')} ({mine.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ACTIVE')}
          className={cn(
            'flex-1 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5',
            activeTab === 'ACTIVE'
              ? 'bg-white dark:bg-[#1e293b] text-amber-700 dark:text-[#f7a83b] shadow-xs'
              : 'text-slate-500 hover:text-slate-800'
          )}
        >
          <span>{t('merchantOrders.tabActive')}</span>
          {activeCount > 0 && (
            <span className="w-2 h-2 rounded-full bg-[#f7a83b] animate-pulse" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('COMPLETED')}
          className={cn(
            'flex-1 py-1.5 rounded-xl font-bold transition-all cursor-pointer',
            activeTab === 'COMPLETED'
              ? 'bg-white dark:bg-[#1e293b] text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-500 hover:text-slate-800'
          )}
        >
          {t('merchantOrders.tabCompleted')}
        </button>
      </div>

      {/* Orders List */}
      <div className="space-y-3">
        {orders.isError && !orders.data ? (
          <p role="alert" className="p-3 text-xs font-semibold text-rose-600 dark:text-rose-400">
            Failed: {orders.error.message}
          </p>
        ) : filteredOrders.length === 0 ? (
          <div className="p-8 text-center rounded-3xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
            <History className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No orders found in this view</p>
            <Link
              to="/merchant/available-orders"
              className="inline-block text-xs font-bold text-amber-700 dark:text-[#f7a83b] hover:underline pt-1"
            >
              Browse Available Orders →
            </Link>
          </div>
        ) : (
          filteredOrders.map((order) => {
            const ready = merchantAction(order) === 'CONFIRM_RECEIPT'
            return (
              <div
                key={order.orderId}
                className={cn(
                  'p-4 rounded-3xl bg-white dark:bg-[#111827] border transition-all space-y-3 shadow-2xs',
                  ready
                    ? 'border-2 border-[#f7a83b]/60 dark:border-[#f7a83b]/50'
                    : 'border-slate-100 dark:border-slate-800/80 hover:border-slate-300',
                )}
              >
                <div className="flex items-start justify-between">
                  <div>
                    <span className="font-extrabold text-xs text-slate-900 dark:text-white font-mono">
                      #{order.orderId}
                    </span>
                    <span className="text-[10px] text-slate-400 block pt-0.5">
                      {order.side} · {order.updatedAt}
                    </span>
                  </div>
                  <StatusBadge order={order} />
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-slate-400 block text-[9px] uppercase font-bold">Settlement Value</span>
                    <span className="text-sm font-black text-slate-900 dark:text-white font-mono">
                      ₹{grp2(order.inrAmount)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 block text-[9px] uppercase font-bold">Escrow USDT</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {dp2(order.usdtAmount)} USDT
                    </span>
                  </div>
                </div>

                {order.utr && (
                  <div className="text-[11px] text-slate-500 px-1">
                    UTR: <strong className="font-mono text-slate-900 dark:text-white">{order.utr}</strong>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/60">
                  <Link
                    to={`/merchant/orders/${order.orderId}`}
                    className={cn(
                      'w-full py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all',
                      ready
                        ? 'bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black shadow-xs shadow-amber-500/20'
                        : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300',
                    )}
                  >
                    <span>{ready ? 'Verify & Release USDT' : 'View Full Order Details'}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            )
          })
        )}

        {/* The tabs filter a page that has already been fetched, so older
            orders stay out of reach until this asks for them. */}
        {orders.hasNextPage && (
          <button
            type="button"
            onClick={() => void orders.fetchNextPage()}
            disabled={orders.isFetchingNextPage}
            className="w-full py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs transition-all cursor-pointer disabled:opacity-60"
          >
            {orders.isFetchingNextPage ? 'Loading…' : 'Load older orders'}
          </button>
        )}
      </div>
    </div>
    </PullToRefresh>
  )
}
