import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { QrCode } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { fetchQrPayments } from './pay-adapter'
import { PullToRefresh } from '@/features/customer/components/PullToRefresh'

/**
 * The customer's own QR payments — their own list, never the trading
 * history (PRD §7.8 vocabulary rule: QR pay is never shown beside a trade).
 */
export function QrPayListPage() {
  const q = useQuery({ queryKey: ['pay', 'payments'], queryFn: fetchQrPayments })
  const rows = q.data ?? []

  return (
    <PullToRefresh onRefresh={() => q.refetch()}>
    <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-3.5 min-w-0">
      <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
        <BackButton fallback="/customer/pay/scan" />
        <h1 className="text-base font-black text-slate-900 dark:text-white">Your payments</h1>
      </div>

      {q.isLoading ? (
        <p className="text-xs text-slate-500">Loading...</p>
      ) : rows.length === 0 ? (
        <div className="p-8 text-center rounded-3xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
          <QrCode className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No payments yet</p>
          <p className="text-[11px] text-slate-500">Scan a shop's QR to pay out of your USDT balance.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => (
            <Link
              key={r.id}
              to={`/customer/pay/payments/${r.id}`}
              className="flex items-center justify-between p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/90 shadow-2xs"
            >
              <div className="min-w-0">
                <p className="text-xs font-black text-slate-900 dark:text-white truncate">{r.payeeName ?? r.vpa}</p>
                <p className="text-[10px] text-slate-400 font-mono">#{r.displayId}</p>
              </div>
              <span className="text-sm font-black text-slate-900 dark:text-white shrink-0">₹{r.amountInr}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
    </PullToRefresh>
  )
}
