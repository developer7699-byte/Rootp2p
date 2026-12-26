import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Check, CheckCircle2, Copy, ImageIcon } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { fetchQrPayment, fetchQrPaymentEvidenceUrl } from './pay-adapter'

/**
 * Status of one QR payment, for the customer who made it (PRD §7.8).
 *
 * `status` is the engine's own state name (`AWAITING_MERCHANT`,
 * `PAYMENT_SUBMITTED`, ...) and `AWAITING_MERCHANT` literally contains the
 * one word this screen may never show. `STATUS_LABEL` is the only place a
 * raw engine status may be read — everywhere else reads the label.
 */
const STATUS_LABEL: Record<string, string> = {
  QUOTED: 'Getting ready',
  AWAITING_MERCHANT: 'In progress',
  ACCEPTED: 'Being paid',
  PAYMENT_SUBMITTED: 'Payment sent — confirming',
  COMPLETED: 'Paid',
  DISPUTED: 'Under review',
  REFUNDED: 'Refunded to your balance',
  EXPIRED: 'Expired',
}

function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? 'In progress'
}

const TERMINAL = new Set(['COMPLETED', 'REFUNDED', 'EXPIRED'])

export function QrPayStatusPage() {
  const { paymentId = '' } = useParams()
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const q = useQuery({
    queryKey: ['pay', 'payment', paymentId],
    queryFn: () => fetchQrPayment(paymentId),
    refetchInterval: (query) => (TERMINAL.has(query.state.data?.status ?? '') ? false : 4000),
  })
  const d = q.data

  const viewEvidence = async () => {
    const { url } = await fetchQrPaymentEvidenceUrl(paymentId)
    setEvidenceUrl(url)
  }

  if (!d) {
    return (
      <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-3.5 min-w-0">
        <BackButton fallback="/customer/pay/payments" />
        {q.isError ? (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {q.error instanceof Error ? q.error.message : 'That payment could not be found.'}
          </p>
        ) : (
          <p className="text-xs text-slate-500">Loading...</p>
        )}
      </div>
    )
  }

  return (
    <div className="max-w-lg mx-auto w-full flex-1 flex flex-col gap-3.5 min-w-0">
      <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-100 dark:border-slate-800/80">
        <BackButton fallback="/customer/pay/payments" />
        <div>
          <h1 className="text-base font-black text-slate-900 dark:text-white">
            Paying {d.payeeName ?? d.vpa} · ₹{d.amountInr}
          </h1>
          <p className="text-[11px] text-slate-500">#{d.displayId}</p>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 shadow-2xs space-y-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Status</span>
        <p className="text-sm font-black text-slate-900 dark:text-white">{statusLabel(d.status)}</p>
      </div>

      {d.paidBy && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-900/50 space-y-2">
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 text-xs font-black">
            <CheckCircle2 className="w-4 h-4" />
            <span>Paid by {d.paidBy.holderName}</span>
          </div>
          {d.utr && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">Reference</span>
              <div className="flex items-center gap-1.5">
                <span className="font-mono font-bold text-slate-900 dark:text-white">{d.utr}</span>
                <button
                  type="button"
                  aria-label="Copy reference"
                  onClick={() => {
                    navigator.clipboard?.writeText(d.utr ?? '')
                    setCopied(true)
                    setTimeout(() => setCopied(false), 2000)
                  }}
                  className="p-1 rounded text-slate-400 hover:text-slate-600"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          )}
          {d.hasEvidence && (
            <div className="pt-1">
              {evidenceUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={evidenceUrl} alt="Payment screenshot" className="rounded-xl max-h-64 w-auto" />
              ) : (
                <button
                  type="button"
                  onClick={() => void viewEvidence()}
                  className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4" />
                  <span>View screenshot</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
