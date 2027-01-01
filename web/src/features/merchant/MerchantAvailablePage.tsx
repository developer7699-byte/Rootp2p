import { useRef, useState } from 'react'
import { Store, Search } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BackButton } from '@/components/ui/BackButton'
import { AcceptOrderModal } from './components/MerchantModals'
import { PayeeRequiredBanner } from './components/PayeeRequiredBanner'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { QueryErrorState } from '@/components/ui/QueryErrorState'
import { ApiError } from '@/lib/api'
import { newIdempotencyKey } from '@/lib/idempotency'
import { dp2, grp2 } from '@/features/customer/wallet-adapter'
import { acceptOrder, fetchMerchantFeed, type FeedOrder } from './merchant-orders-adapter'
import { PullToRefresh } from '@/features/customer/components/PullToRefresh'

export function MerchantAvailable() {
  const qc = useQueryClient()
  const feed = useQuery({
    queryKey: ['merchant-feed'],
    queryFn: fetchMerchantFeed,
    refetchInterval: 4000,
  })
  const orders = feed.data ?? []
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedOrder, setSelectedOrder] = useState<FeedOrder | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [acceptError, setAcceptError] = useState<string | null>(null)

  // One Idempotency-Key per accept attempt on an order, REUSED across retries of
  // the same order (a retried accept is idempotent); fresh key for a new order
  // and after a success.
  const keyRef = useRef<string>(newIdempotencyKey())
  const keyOrderRef = useRef<string | null>(null)
  const keyFor = (orderId: string): string => {
    if (keyOrderRef.current !== null && keyOrderRef.current !== orderId) {
      keyRef.current = newIdempotencyKey()
    }
    keyOrderRef.current = orderId
    return keyRef.current
  }

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const accept = useMutation({
    mutationFn: ({ order: o, paymentMethodId }: { order: FeedOrder; paymentMethodId?: string }) =>
      acceptOrder(o.orderId, keyFor(o.orderId), paymentMethodId),
    onMutate: () => setAcceptError(null),
    onSuccess: (_d, { order: o }) => {
      keyRef.current = newIdempotencyKey()
      keyOrderRef.current = null
      setSelectedOrder(null)
      showToast(`Order #${o.orderId} accepted. ${dp2(o.obligationUsdt)} USDT locked in escrow.`)
      void qc.invalidateQueries({ queryKey: ['wallet'] })
      void qc.invalidateQueries({ queryKey: ['merchant-feed'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409 && err.code === 'ORDER_ALREADY_ASSIGNED') {
        setAcceptError('Already taken: another merchant desk accepted this order first.')
        void qc.invalidateQueries({ queryKey: ['merchant-feed'] })
        return
      }
      setAcceptError(`Failed: ${err instanceof Error ? err.message : 'Request failed'}`)
    },
  })

  const filteredOrders = orders.filter((o) =>
    searchQuery ? o.orderId.toLowerCase().includes(searchQuery.toLowerCase()) : true,
  )

  const closeModal = () => {
    setSelectedOrder(null)
    setAcceptError(null)
  }

  return (
    <PullToRefresh onRefresh={() => feed.refetch()}>
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4 relative">
      {/* Toast Notification */}
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/merchant/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-1.5">
              <span>Available Order Book</span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/30 font-mono font-bold">
                {orders.length}
              </span>
            </h1>
            <p className="text-[11px] text-slate-500">Pick up orders to lock escrow & earn fees</p>
          </div>
        </div>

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

      {/* Available Orders List */}
      <div className="space-y-3">
        {feed.isError ? (
          <QueryErrorState
            title="Could not load the order book"
            error={feed.error}
            onRetry={() => void feed.refetch()}
          />
        ) : filteredOrders.length === 0 ? (
          <div className="p-8 text-center rounded-3xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
            <Store className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No available orders matching filter</p>
            <p className="text-[11px] text-slate-500">New customer orders will appear here automatically.</p>
          </div>
        ) : (
          filteredOrders.map((order) => (
            <div
              key={order.orderId}
              className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/90 shadow-2xs hover:border-[#f7a83b]/50 transition-all space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={
                        order.side === 'BUY'
                          ? 'px-1.5 py-0.5 rounded-md text-[9px] font-black bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b]'
                          : 'px-1.5 py-0.5 rounded-md text-[9px] font-black bg-sky-500/10 text-sky-700 dark:text-sky-300'
                      }
                    >
                      {order.side}
                    </span>
                    <span className="font-extrabold text-xs text-slate-900 dark:text-white truncate">
                      {order.side === 'BUY' ? 'Customer buying USDT' : 'Customer selling USDT'}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono block pt-0.5">
                    Order #{order.orderId}
                  </span>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-base font-black text-slate-900 dark:text-white font-mono block">
                    ₹{grp2(order.inrAmount)}
                  </span>
                  <span className="text-xs text-amber-700 dark:text-[#f7a83b] font-mono font-bold">
                    {dp2(order.usdtAmount)} USDT
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2.5 border-t border-slate-100 dark:border-slate-800/70">
                <span className="text-[10px] text-slate-400">
                  Escrow lock {dp2(order.obligationUsdt)} USDT
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAcceptError(null)
                    setSelectedOrder(order)
                  }}
                  className="py-2 px-5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 active:scale-95 transition-all cursor-pointer"
                >
                  Accept Order
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <AcceptOrderModal
        order={selectedOrder}
        isOpen={!!selectedOrder}
        onClose={closeModal}
        onConfirm={(paymentMethodId) => selectedOrder && accept.mutate({ order: selectedOrder, paymentMethodId })}
        pending={accept.isPending}
        error={acceptError}
      />
    </div>
    </PullToRefresh>
  )
}

