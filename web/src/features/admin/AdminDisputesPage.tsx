import { useRef, useState } from 'react'
import {
  Scale,
  CheckCircle2,
  XCircle,
  User,
  Store,
  // MessageSquare, // Demo chat transcript hidden
  Split,
  ShieldAlert,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ToastNotification } from '@/components/ui/ToastNotification'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { newIdempotencyKey } from '@/lib/idempotency'
import { fetchDisputes, resolveDispute, type AdminDispute, type DisputeOutcome } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { AdminModal } from './AdminModal'
import { AdminPageHeader, AdminSearchInput, AdminStatusPill } from './AdminUi'
import { dp2, grp2 } from '../customer/wallet-adapter'

const isActiveDispute = (status: string) => status === 'OPEN' || status === 'UNDER_REVIEW'

const customerOf = (d: AdminDispute) => d.buyerName ?? d.customerId
const merchantOf = (d: AdminDispute) => d.merchantName ?? d.merchantUserId ?? 'Unassigned'

/**
 * Who the escrow reaches, per PRD §6.10: RELEASE runs the settlement that
 * would have happened; REFUND returns the escrow to whoever escrowed it.
 */
function recipientOf(d: AdminDispute, outcome: DisputeOutcome): string {
  if (outcome === 'SPLIT') return `${customerOf(d)} & ${merchantOf(d)}`
  if (outcome === 'REFUND_WITH_PENALTY') return `${customerOf(d)} (from merchant bond penalty)`
  const paysMerchant = outcome === 'RELEASE' ? d.side === 'SELL' : d.side === 'BUY'
  return paysMerchant ? merchantOf(d) : customerOf(d)
}

export function AdminDisputes() {
  const q = useQuery({ queryKey: ['admin', 'disputes'], queryFn: fetchDisputes })
  const disputes = q.data ?? []
  const activeDisputesCount = disputes.filter((d) => isActiveDispute(d.status)).length
  const [filter, setFilter] = useState<'ACTIVE' | 'RESOLVED' | 'ALL'>('ACTIVE')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedDispute, setSelectedDispute] = useState<AdminDispute | null>(null)
  const [rulingAction, setRulingAction] = useState<DisputeOutcome | null>(null)
  const [splitCounterpartyUsdt, setSplitCounterpartyUsdt] = useState('')
  const [rulingNote, setRulingNote] = useState('')
  const [rulingError, setRulingError] = useState<string | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const { user } = useAuth()
  const qc = useQueryClient()

  const canResolve = !!user?.roles.includes('SUPER_ADMIN')
  const keyRef = useRef<string>(newIdempotencyKey())

  const openRuling = (disp: AdminDispute, outcome: DisputeOutcome) => {
    keyRef.current = newIdempotencyKey()
    setRulingError(null)
    setRulingNote('')
    setSplitCounterpartyUsdt('')
    setSelectedDispute(disp)
    setRulingAction(outcome)
  }

  const closeRuling = () => {
    setSelectedDispute(null)
    setRulingAction(null)
    setSplitCounterpartyUsdt('')
    setRulingNote('')
    setRulingError(null)
  }

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const filteredDisputes = disputes.filter((d) => {
    if (filter === 'ACTIVE') {
      if (!isActiveDispute(d.status)) return false
    } else if (filter === 'RESOLVED') {
      if (isActiveDispute(d.status)) return false
    }

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase()
      return (
        d.id.toLowerCase().includes(query) ||
        d.orderId.toLowerCase().includes(query) ||
        d.customerId.toLowerCase().includes(query) ||
        (d.merchantUserId ?? '').toLowerCase().includes(query) ||
        (d.utr ?? '').toLowerCase().includes(query)
      )
    }
    return true
  })

  const ruling = useMutation({
    mutationFn: (input: {
      id: string
      outcome: DisputeOutcome
      reason: string
      counterpartyAmount?: string
    }) =>
      resolveDispute(
        input.id,
        {
          outcome: input.outcome,
          reason: input.reason,
          ...(input.counterpartyAmount ? { counterpartyAmount: input.counterpartyAmount } : {}),
        },
        keyRef.current,
      ),
    onSuccess: (resolved) => {
      void qc.invalidateQueries({ queryKey: ['admin', 'disputes'] })
      void qc.invalidateQueries({ queryKey: ['admin', 'overview'] })
      void qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
      showToast(`Dispute ${resolved?.id ?? ''} resolved.`.replace('  ', ' '))
      closeRuling()
    },
    onError: (error: unknown) =>
      setRulingError(
        error instanceof ApiError ? error.message : 'The resolution did not post.',
      ),
  })

  const handleConfirmRuling = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedDispute || !rulingAction) return
    setRulingError(null)

    if (!rulingNote.trim()) {
      setRulingError('An official verification reason is mandatory (PRD §9.4).')
      return
    }
    if (rulingAction === 'SPLIT' && !/^\d+(\.\d{1,18})?$/.test(splitCounterpartyUsdt.trim())) {
      setRulingError('Enter a valid decimal USDT amount for the counterparty split.')
      return
    }

    ruling.mutate({
      id: selectedDispute.id,
      outcome: rulingAction,
      reason: rulingNote.trim(),
      counterpartyAmount: rulingAction === 'SPLIT' ? splitCounterpartyUsdt.trim() : undefined,
    })
  }

  if (q.isError) return <AdminLoadError error={q.error} />

  return (
    <div className="space-y-4 sm:space-y-6">
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Header */}
      <AdminPageHeader
        icon={<Scale className="w-5 h-5" />}
        tone="rose"
        title="P2P Escrow Arbitration & Dispute Resolution"
        subtitle="Platform judicial desk for escrow releases, refunds, partial splits, and merchant bond penalties (PRD §6.10)."
        right={
          <span className="px-3 py-1.5 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs font-black flex items-center gap-1.5">
            <span className={cn('w-2 h-2 rounded-full bg-rose-500', activeDisputesCount > 0 && 'animate-pulse')} />
            <span>{activeDisputesCount} Active Disputes</span>
          </span>
        }
      />

      {/* Filter Tabs & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 min-w-0">
        <div className="min-w-0 flex-1 overflow-hidden">
          <div className="inline-flex flex-nowrap items-center max-w-full overflow-x-auto no-scrollbar p-1 rounded-2xl bg-nx-surface border border-nx-border gap-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setFilter('ACTIVE')}
              className={cn(
                'px-3.5 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0',
                filter === 'ACTIVE'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'text-nx-muted hover:text-nx-text',
              )}
            >
              <span>Active Disputes</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] leading-none bg-black/20 text-current">
                {disputes.filter((d) => isActiveDispute(d.status)).length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setFilter('RESOLVED')}
              className={cn(
                'px-3.5 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0',
                filter === 'RESOLVED'
                  ? 'bg-nx-accent text-white shadow-xs'
                  : 'text-nx-muted hover:text-nx-text',
              )}
            >
              Resolved ({disputes.filter((d) => !isActiveDispute(d.status)).length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('ALL')}
              className={cn(
                'px-3.5 py-1.5 rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0',
                filter === 'ALL'
                  ? 'bg-nx-accent text-white shadow-xs'
                  : 'text-nx-muted hover:text-nx-text',
              )}
            >
              All ({disputes.length})
            </button>
          </div>
        </div>

        <AdminSearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search dispute, order, buyer, UTR..."
          className="w-full md:w-64 lg:w-72 shrink-0"
        />
      </div>

      {/* Disputes List */}
      <div className="space-y-4">
        {q.isPending ? (
          <div className="space-y-4">
            <Skeleton className="h-44 rounded-3xl" />
            <Skeleton className="h-44 rounded-3xl" />
          </div>
        ) : q.isSuccess && filteredDisputes.length === 0 ? (
          <div className="p-12 text-center rounded-3xl bg-nx-surface border border-nx-border space-y-3">
            <div className="w-12 h-12 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-black text-nx-text">Zero Pending Disputes Found</h3>
            <p className="text-xs text-nx-muted max-w-sm mx-auto">
              All peer-to-peer escrow trades are settling cleanly across verified bank and UPI channels.
            </p>
          </div>
        ) : (
          filteredDisputes.map((disp) => (
            <div
              key={disp.id}
              className="p-3.5 sm:p-6 rounded-3xl bg-nx-card border border-nx-border shadow-sm space-y-3 sm:space-y-4 relative overflow-hidden"
            >
              {/* Top Row */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-nx-border">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center font-black shrink-0">
                    <Scale className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-black text-sm text-nx-text">{disp.displayId}</span>
                      <span className="text-nx-muted">·</span>
                      <span className="font-mono text-xs text-nx-muted">Order {disp.orderDisplayId}</span>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-nx-surface border border-nx-border text-nx-text">
                        {disp.side}
                      </span>
                    </div>
                    <p className="text-[11px] text-nx-muted">{new Date(disp.createdAt).toLocaleString('en-IN')}</p>
                  </div>
                </div>

                <AdminStatusPill
                  status={disp.status}
                  label={disp.status === 'OPEN' ? 'ARBITRATION ACTIVE' : disp.status}
                  className="px-3 py-1 text-xs self-start sm:self-auto"
                />
              </div>

              {/* Parties & Amounts */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-2xl bg-nx-surface/70 border border-nx-border space-y-1">
                  <div className="flex items-center gap-1.5 text-nx-muted font-bold uppercase text-[10px]">
                    <User className="w-3.5 h-3.5 text-blue-500" />
                    <span>Customer</span>
                  </div>
                  <p className="font-bold text-nx-text text-sm truncate">{customerOf(disp)}</p>
                  {/* Demo channel badge hidden
                  <p className="text-nx-muted font-mono text-[11px] inline-flex items-center gap-1">
                    Channel <DemoBadge />
                  </p>
                  */}
                </div>

                <div className="p-3.5 rounded-2xl bg-nx-surface/70 border border-nx-border space-y-1">
                  <div className="flex items-center gap-1.5 text-nx-muted font-bold uppercase text-[10px]">
                    <Store className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Merchant Desk</span>
                  </div>
                  <p className="font-bold text-nx-text text-sm truncate">{merchantOf(disp)}</p>
                  <p className="text-nx-muted font-mono text-[11px]">UTR Ref: {disp.utr || 'None'}</p>
                </div>

                <div className="p-3.5 rounded-2xl bg-nx-surface/70 border border-nx-border space-y-1">
                  <div className="text-nx-muted font-bold uppercase text-[10px]">Locked Escrow</div>
                  <p className="font-mono font-black text-nx-mint text-sm">{dp2(disp.usdtAmount)} USDT</p>
                  <p className="text-nx-muted font-mono text-[11px]">
                    ₹{grp2(disp.inrAmount)} (Rate: ₹{grp2(disp.customerRate)})
                  </p>
                </div>
              </div>

              {/* Reason & Outcome */}
              <div className="p-4 rounded-2xl bg-nx-surface/80 border border-nx-border space-y-2 text-xs">
                <div className="space-y-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-500">
                    Dispute Reason Stated:
                  </span>
                  <p className="text-nx-text leading-relaxed font-medium">{disp.reason}</p>
                </div>

                {/* Demo chat transcript badge hidden
                <div className="pt-2 border-t border-nx-border">
                  <span className="text-[10px] font-bold text-nx-muted inline-flex items-center gap-1">
                    <MessageSquare className="w-3 h-3 text-nx-accent" />
                    <span>Trade chat transcript</span>
                    <DemoBadge />
                  </span>
                </div>
                */}

                {disp.outcome && (
                  <div className="pt-2 border-t border-nx-border text-emerald-500 text-xs">
                    <span className="font-black block uppercase text-[10px]">Admin Ruling Recorded:</span>
                    <p className="font-medium">{disp.outcome}</p>
                    {disp.resolvedAt && (
                      <span className="text-[10px] text-nx-muted font-mono">
                        Resolved: {new Date(disp.resolvedAt).toLocaleString('en-IN')}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Ruling Actions */}
              {isActiveDispute(disp.status) && canResolve && (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:flex xl:flex-wrap xl:items-center xl:justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openRuling(disp, 'SPLIT')}
                    className="w-full sm:w-auto px-3.5 py-2.5 rounded-xl bg-nx-surface hover:opacity-90 text-nx-accent font-bold text-xs flex items-center justify-center gap-1.5 border border-nx-border cursor-pointer"
                  >
                    <Split className="w-4 h-4" />
                    <span>Partial Split…</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openRuling(disp, 'REFUND_WITH_PENALTY')}
                    className="w-full sm:w-auto px-3.5 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 font-bold text-xs flex items-center justify-center gap-1.5 border border-rose-500/30 cursor-pointer"
                  >
                    <ShieldAlert className="w-4 h-4" />
                    <span>Refund + Bond Penalty</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openRuling(disp, 'REFUND')}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-300 font-bold text-xs flex items-center justify-center gap-1.5 border border-amber-500/30 cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Refund Escrow to {recipientOf(disp, 'REFUND')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openRuling(disp, 'RELEASE')}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Force Release {dp2(disp.usdtAmount)} USDT to {recipientOf(disp, 'RELEASE')}</span>
                  </button>
                </div>
              )}

              {isActiveDispute(disp.status) && !canResolve && (
                <p className="pt-2 text-[11px] text-nx-muted text-right">
                  Ruling on escrow is <strong className="text-nx-text">SUPER_ADMIN</strong> only (PRD §9.2) — escalate this case.
                </p>
              )}
            </div>
          ))
        )}
      </div>

      {/* Arbitration Ruling Execution Modal */}
      <AdminModal
        open={!!selectedDispute && !!rulingAction}
        onClose={closeRuling}
        title="Execute Arbitration Ruling"
        subtitle={selectedDispute ? `Case ${selectedDispute.displayId} · Order ${selectedDispute.orderDisplayId}` : ''}
        icon={<Scale className="w-4 h-4" />}
        iconClassName={rulingAction === 'RELEASE' ? 'bg-emerald-500/20 text-emerald-500' : 'bg-amber-500/20 text-amber-500'}
        maxWidth="md"
      >
        {selectedDispute && rulingAction && (
          <form onSubmit={handleConfirmRuling} className="space-y-4 text-xs">
            {/* Outcome Selector across all 4 PRD §6.10 paths */}
            <div className="space-y-1.5">
              <label className="font-bold text-nx-text block">Outcome Path (PRD §6.10)</label>
              <select
                value={rulingAction}
                onChange={(e) => {
                  keyRef.current = newIdempotencyKey()
                  setRulingAction(e.target.value as DisputeOutcome)
                }}
                className="w-full px-3 py-2 rounded-xl bg-nx-bg border border-nx-border font-bold text-nx-text focus:outline-none focus:ring-2 focus:ring-nx-accent"
              >
                <option value="RELEASE">RELEASE — Settle full escrow to {recipientOf(selectedDispute, 'RELEASE')}</option>
                <option value="REFUND">REFUND — Return full escrow to {recipientOf(selectedDispute, 'REFUND')}</option>
                <option value="REFUND_WITH_PENALTY">REFUND_WITH_PENALTY — Full refund + merchant bond penalty</option>
                <option value="SPLIT">SPLIT — Custom partial split out of escrow</option>
              </select>
            </div>

            {rulingAction === 'SPLIT' && (
              <div className="space-y-1.5">
                <label className="font-bold text-nx-text block">
                  Counterparty Amount (USDT out of {dp2(selectedDispute.usdtAmount)} USDT) *
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={splitCounterpartyUsdt}
                  onChange={(e) => setSplitCounterpartyUsdt(e.target.value)}
                  placeholder="e.g. 25.00"
                  required
                  className="w-full px-3 py-2 rounded-xl bg-nx-bg border border-nx-border font-mono font-bold text-nx-text focus:outline-none focus:ring-2 focus:ring-nx-accent"
                />
              </div>
            )}

            <div className="p-3.5 rounded-2xl bg-nx-surface border border-nx-border space-y-1.5">
              <span className="text-[10px] font-black uppercase text-nx-muted">Ruling Execution Summary:</span>
              <p className="text-nx-text font-bold">
                {rulingAction === 'RELEASE' && `Release ${dp2(selectedDispute.usdtAmount)} USDT to ${recipientOf(selectedDispute, 'RELEASE')}`}
                {rulingAction === 'REFUND' && `Refund ${dp2(selectedDispute.usdtAmount)} USDT back to ${recipientOf(selectedDispute, 'REFUND')}`}
                {rulingAction === 'REFUND_WITH_PENALTY' &&
                  `Refund escrow & compensate ${customerOf(selectedDispute)} from ${merchantOf(selectedDispute)}'s bond`}
                {rulingAction === 'SPLIT' &&
                  `Split ${splitCounterpartyUsdt || '0'} USDT to counterparty and remainder returned from ${dp2(selectedDispute.usdtAmount)} USDT escrow`}
              </p>
              <p className="text-[11px] text-nx-muted font-mono">
                INR Amount: ₹{grp2(selectedDispute.inrAmount)} (UTR: {selectedDispute.utr || 'N/A'})
              </p>
            </div>

            {rulingError && (
              <p role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 font-semibold">
                {rulingError}
              </p>
            )}

            <div className="space-y-1.5">
              <label className="font-bold text-nx-text block">Official Judicial / Bank Verification Note *</label>
              <textarea
                value={rulingNote}
                onChange={(e) => setRulingNote(e.target.value)}
                placeholder="e.g. Bank statement reviewed, UTR credited to merchant HDFC account on 13/11. Release approved."
                rows={3}
                required
                className="w-full p-3 rounded-xl bg-nx-bg border border-nx-border text-nx-text font-medium placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={closeRuling}
                className="flex-1 py-2.5 rounded-xl bg-nx-surface border border-nx-border text-nx-text font-bold hover:opacity-90 cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={ruling.isPending}
                className={cn(
                  'flex-1 py-2.5 rounded-xl text-white font-black shadow-sm transition-opacity disabled:opacity-50 cursor-pointer',
                  rulingAction === 'RELEASE'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : rulingAction === 'REFUND_WITH_PENALTY'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-amber-600 hover:bg-amber-500',
                )}
              >
                {ruling.isPending ? 'Executing...' : 'Confirm & Execute Ruling'}
              </button>
            </div>
          </form>
        )}
      </AdminModal>
    </div>
  )
}
