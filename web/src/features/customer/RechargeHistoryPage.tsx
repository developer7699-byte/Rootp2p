import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, CheckCircle2, AlertTriangle } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import {
  fetchMyRecharges,
  type RechargeOrder,
} from '@/features/recharge/recharge-adapter'
import { OperatorBrandMark } from '@/features/recharge/OperatorBrandMark'
import { formatOrderDateTime } from '@/features/store/store-adapter'
import { dp2, grp2 } from './wallet-adapter'
import { PullToRefresh } from './components/PullToRefresh'

/**
 * The customer's own recharges.
 *
 * Its own screen rather than rows folded into the wallet activity feed: that
 * feed is built from ledger journals, and a pending recharge deliberately
 * writes no journal until it settles. It would therefore be invisible there
 * during exactly the window a customer most wants to look it up — the minutes
 * when their USDT is locked and the operator has not answered. This reads the
 * order table, so a pending recharge is visible from the moment it is placed.
 */

function statusLabel(order: RechargeOrder): {
  text: string
  tone: string
  icon: typeof Clock
} {
  switch (order.status) {
    case 'COMPLETED':
      return {
        text: 'Recharged',
        tone: 'text-emerald-600 dark:text-emerald-400',
        icon: CheckCircle2,
      }
    case 'FAILED':
      return {
        text: 'Failed — refunded',
        tone: 'text-rose-600 dark:text-rose-400',
        icon: AlertTriangle,
      }
    case 'MANUAL_REVIEW':
      return {
        text: 'Held for review',
        tone: 'text-amber-600 dark:text-amber-400',
        icon: AlertTriangle,
      }
    default:
      // PENDING and PROCESSING. The money has left the spendable balance and
      // has not been spent; saying "held" is the only honest word for it.
      return {
        text: 'In progress — funds held',
        tone: 'text-amber-600 dark:text-amber-400',
        icon: Clock,
      }
  }
}

export function RechargeHistoryPage() {
  const [pages, setPages] = useState(1)
  const orders = useQuery({
    queryKey: ['recharge', 'orders', pages],
    queryFn: async () => {
      const chunks = await Promise.all(
        Array.from({ length: pages }, (_, index) => fetchMyRecharges(index * 25, 25)),
      )
      return chunks.flat()
    },
    retry: false,
  })

  const rows = orders.data ?? []
  const canLoadMore = rows.length === pages * 25

  return (
    <PullToRefresh onRefresh={() => orders.refetch()}>
    <div className="space-y-4 max-w-lg mx-auto w-full pb-24">
      <div className="rounded-[24px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E2B45] px-3.5 min-[380px]:px-4 py-3.5 shadow-[0_14px_40px_-14px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_50px_-14px_rgba(0,0,0,0.65)]">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <BackButton fallback="/customer/utilities" />
            <div className="min-w-0">
              <h1 className="text-[18px] min-[380px]:text-[20px] font-black text-slate-900 dark:text-white tracking-tight truncate">
                My Recharges & Bills
              </h1>
              <p className="text-[12px] font-medium text-slate-500 dark:text-[#94A3B8]">Newest first</p>
            </div>
          </div>
          <Link
            to="/customer/utilities/mobile-recharge"
            className="min-h-9 px-3 rounded-full bg-gradient-to-r from-[#FFD23F] to-[#FF9500] text-slate-950 text-[11px] font-black shadow-sm hover:brightness-105 shrink-0 inline-flex items-center"
          >
            + New Recharge
          </Link>
        </div>
      </div>

      {orders.isPending && (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full rounded-2xl" />
          ))}
        </div>
      )}

      {orders.isError && (
        <p className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-xs font-bold">
          Your recharges could not be loaded.
        </p>
      )}

      {orders.isSuccess && rows.length === 0 && (
        <div className="p-6 rounded-[24px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E2B45] text-center space-y-2">
          <p className="text-sm font-black text-slate-900 dark:text-white">
            No recharges yet
          </p>
          <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
            Top up a mobile or DTH, or pay a postpaid, electricity or FASTag
            bill, from your USDT balance.
          </p>
          <Link
            to="/customer/utilities/mobile-recharge"
            className="inline-block mt-1 px-4 py-2 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold"
          >
            Recharge a mobile
          </Link>
        </div>
      )}

      {/* Server order, preserved. It already returns newest first, and
          re-sorting here would be a second opinion that could disagree with
          how the route pages. */}
      <div className="space-y-2">
        {rows.map((order) => {
          const status = statusLabel(order)
          const StatusIcon = status.icon
          return (
            <div
              key={order.id}
              className="p-3.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#1E2D45] shadow-sm space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-black text-slate-900 dark:text-white">
                  <OperatorBrandMark
                    code={order.operatorCode}
                    name={order.operatorName}
                    className={
                      order.operatorCode === 'TTV' ||
                      order.operatorCode === 'STV' ||
                      order.operatorCode === 'DTV'
                        ? 'h-5 w-10 rounded-sm'
                        : 'w-5 h-5 rounded-md'
                    }
                  />
                  {order.operatorName}
                </span>
                <span className="font-mono font-black text-sm text-slate-900 dark:text-white">
                  ₹{grp2(order.amountInr)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono text-slate-500">
                  {order.number}
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  {dp2(order.usdtAmount)} USDT
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span className="font-mono truncate">
                  ID: {order.displayId ?? order.id}
                </span>
                <span className="whitespace-nowrap shrink-0">
                  {formatOrderDateTime(order.createdAt)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                <span
                  className={cn(
                    'flex items-center gap-1 text-[11px] font-bold',
                    status.tone,
                  )}
                >
                  <StatusIcon className="w-3 h-3 shrink-0" />
                  {status.text}
                </span>
                {/* Only ever present on a completed recharge — the server
                    withholds it otherwise, because the vendor overloads that
                    field with reasons that name our own float and IP. */}
                {order.operatorRef && (
                  <span className="text-[10px] font-mono text-slate-400 truncate max-w-[45%]">
                    {order.operatorRef}
                  </span>
                )}
                {order.status === 'FAILED' && order.errorCode && (
                  <span className="text-[10px] font-mono text-slate-400">
                    {order.errorCode}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {canLoadMore && (
        <button
          type="button"
          onClick={() => setPages((n) => n + 1)}
          className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200"
        >
          Load more
        </button>
      )}
    </div>
    </PullToRefresh>
  )
}
