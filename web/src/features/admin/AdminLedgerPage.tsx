import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BookOpen, ArrowDownLeft, ArrowUpRight, Filter, Layers } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { dp2 } from '../customer/wallet-adapter'
import { fetchAdminLedger } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { AdminFilterTabs, AdminPageHeader, AdminSearchInput, AdminStatCard } from './AdminUi'

type AccountTypeFilter = 'ALL' | 'AVAILABLE' | 'LOCKED' | 'BONDED' | 'REVENUE' | 'EXTERNAL'

export function AdminLedgerPage() {
  const { transactionId } = useParams()
  const q = useQuery({ queryKey: ['admin', 'ledger'], queryFn: fetchAdminLedger })
  const entries = Array.isArray(q.data) ? q.data : []

  const [accountFilter, setAccountFilter] = useState<AccountTypeFilter>('ALL')
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'CREDIT' | 'DEBIT'>('ALL')
  const [searchQuery, setSearchQuery] = useState(transactionId ?? '')

  const filtered = entries.filter((e) => {
    if (accountFilter !== 'ALL' && e.accountType !== accountFilter) return false
    if (directionFilter !== 'ALL' && e.direction !== directionFilter) return false
    if (searchQuery.trim()) {
      const term = searchQuery.toLowerCase().trim()
      return (
        (e.id ?? '').toLowerCase().includes(term) ||
        (e.transactionId ?? '').toLowerCase().includes(term) ||
        (e.accountId ?? 'platform').toLowerCase().includes(term) ||
        (e.memo ?? '').toLowerCase().includes(term) ||
        (e.idempotency ?? '').toLowerCase().includes(term)
      )
    }
    return true
  })

  if (q.isError) return <AdminLoadError error={q.error} />

  const creditCount = entries.filter((e) => e.direction === 'CREDIT').length
  const debitCount = entries.filter((e) => e.direction === 'DEBIT').length
  const uniqueTxCount = new Set(entries.map((e) => e.transactionId)).size

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <AdminPageHeader
        icon={<BookOpen className="w-5 h-5" />}
        tone="accent"
        title="Double-Entry Ledger & Journal Entries"
        subtitle="Immutable double-entry journal postings from the live engine ledger, newest first."
        right={
          <span className="px-3 py-1.5 rounded-full bg-nx-surface border border-nx-border text-xs font-mono text-nx-muted">
            Showing {filtered.length} of up to 200 most recent ({entries.length} loaded)
          </span>
        }
      />

      {/* Summary Counts (integer metrics only — money never summed client-side) */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <AdminStatCard
          label="Loaded Postings"
          tone="default"
          loading={q.isPending}
          icon={<BookOpen className="w-4 h-4" />}
          value={entries.length}
        />
        <AdminStatCard
          label="Distinct Transactions"
          tone="accent"
          loading={q.isPending}
          icon={<Layers className="w-4 h-4" />}
          value={uniqueTxCount}
        />
        <AdminStatCard
          label="Credit Legs"
          tone="emerald"
          loading={q.isPending}
          icon={<ArrowDownLeft className="w-4 h-4" />}
          value={creditCount}
        />
        <AdminStatCard
          label="Debit Legs"
          tone="amber"
          loading={q.isPending}
          icon={<ArrowUpRight className="w-4 h-4" />}
          value={debitCount}
        />
      </div>

      {/* Filters & Search */}
      <div className="space-y-3">
        <div className="min-w-0 w-full overflow-hidden">
          <AdminFilterTabs
            value={accountFilter}
            onChange={setAccountFilter}
            options={(['ALL', 'AVAILABLE', 'LOCKED', 'BONDED', 'REVENUE', 'EXTERNAL'] as const).map((bucket) => ({
              value: bucket,
              label: bucket,
              count: bucket === 'ALL' ? entries.length : entries.filter((e) => e.accountType === bucket).length,
            }))}
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
          <div className="inline-flex p-1 rounded-2xl bg-nx-surface border border-nx-border gap-1 text-xs font-bold self-start shrink-0">
            {(['ALL', 'CREDIT', 'DEBIT'] as const).map((dir) => (
              <button
                key={dir}
                type="button"
                onClick={() => setDirectionFilter(dir)}
                className={cn(
                  'px-3 py-1.5 rounded-xl transition-all cursor-pointer text-[11px] whitespace-nowrap',
                  directionFilter === dir
                    ? dir === 'CREDIT'
                      ? 'bg-emerald-600 text-white'
                      : dir === 'DEBIT'
                        ? 'bg-amber-600 text-white'
                        : 'bg-nx-accent text-white'
                    : 'text-nx-muted hover:text-nx-text',
                )}
              >
                {dir}
              </button>
            ))}
          </div>

          <AdminSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search tx ID, account, memo..."
            className="w-full sm:w-72"
          />
        </div>
      </div>

      {/* Ledger List (Mobile Cards + Desktop Table) */}
      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-nx-border">
          {q.isPending ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-24 rounded-2xl" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-nx-muted">
              <Filter className="w-7 h-7 mx-auto mb-2 opacity-40" />
              <p className="text-xs font-semibold">No ledger entries match the active filters.</p>
            </div>
          ) : (
            filtered.map((entry) => {
              const isCredit = entry.direction === 'CREDIT'
              return (
                <div key={entry.id} className="p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-nx-text block">
                        {entry.transactionId ? `${entry.transactionId.slice(0, 12)}…` : '—'}
                      </span>
                      <span className="text-[10px] text-nx-muted font-mono">
                        {entry.at ? new Date(entry.at).toLocaleString('en-IN') : '—'}
                      </span>
                    </div>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black border shrink-0',
                        isCredit
                          ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                          : 'bg-amber-500/10 text-amber-500 border-amber-500/25',
                      )}
                    >
                      {isCredit ? <ArrowDownLeft className="w-3 h-3" /> : <ArrowUpRight className="w-3 h-3" />}
                      {entry.direction}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-nx-surface/60 border border-nx-border">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-nx-card border border-nx-border text-nx-text shrink-0">
                        {entry.accountType}
                      </span>
                      <span className="font-mono text-[11px] text-nx-muted truncate">
                        {entry.accountId ? `${entry.accountId.slice(0, 10)}…` : 'PLATFORM'}
                      </span>
                    </div>
                    <span className="font-mono font-black text-nx-text shrink-0">
                      {isCredit ? '+' : '−'}
                      {dp2(entry.amount ?? '0')} {entry.assetSymbol}
                    </span>
                  </div>

                  {entry.memo && <p className="text-[11px] text-nx-muted truncate">{entry.memo}</p>}
                </div>
              )
            })
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/60">
                <th scope="col" className="py-3.5 pl-4">Timestamp / Tx ID</th>
                <th scope="col" className="py-3.5">Bucket</th>
                <th scope="col" className="py-3.5">Direction</th>
                <th scope="col" className="py-3.5">Amount</th>
                <th scope="col" className="py-3.5">Account ID</th>
                <th scope="col" className="py-3.5">Memo</th>
                <th scope="col" className="py-3.5 pr-4">Idempotency Key</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {q.isPending ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="p-4">
                      <Skeleton className="h-9 rounded-xl" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-nx-muted">
                    <Filter className="w-7 h-7 mx-auto mb-2 opacity-40" />
                    <p className="text-xs font-semibold">No ledger entries match the active filters.</p>
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const isCredit = entry.direction === 'CREDIT'
                  return (
                    <tr key={entry.id} className="hover:bg-nx-surface/40 transition-colors">
                      <td className="py-3.5 pl-4 font-mono">
                        <span className="font-bold text-nx-text block">
                          {entry.transactionId ? `${entry.transactionId.slice(0, 12)}…` : '—'}
                        </span>
                        <span className="text-[10px] text-nx-muted">
                          {entry.at ? new Date(entry.at).toLocaleString('en-IN') : '—'}
                        </span>
                      </td>
                      <td className="py-3.5">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-nx-surface border border-nx-border text-nx-text">
                          {entry.accountType}
                        </span>
                      </td>
                      <td className="py-3.5">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black border',
                            isCredit
                              ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                              : 'bg-amber-500/10 text-amber-500 border-amber-500/25',
                          )}
                        >
                          {isCredit ? (
                            <ArrowDownLeft className="w-3 h-3" />
                          ) : (
                            <ArrowUpRight className="w-3 h-3" />
                          )}
                          {entry.direction}
                        </span>
                      </td>
                      <td className="py-3.5 font-mono font-bold text-nx-text">
                        {isCredit ? '+' : '−'}
                        {dp2(entry.amount ?? '0')} {entry.assetSymbol}
                      </td>
                      <td className="py-3.5 font-mono text-[11px] text-nx-muted">
                        {entry.accountId ? `${entry.accountId.slice(0, 12)}…` : 'PLATFORM'}
                      </td>
                      <td className="py-3.5 text-nx-text max-w-[240px] truncate" title={entry.memo ?? ''}>
                        {entry.memo || '—'}
                      </td>
                      <td className="py-3.5 pr-4 font-mono text-[10px] text-nx-muted">
                        {entry.idempotency || '—'}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
