import { useState, useMemo } from 'react'
import { Download, Clock, Activity, FileText, ShieldCheck } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { fetchAdminAudit } from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { AdminFilterTabs, AdminPageHeader, AdminSearchInput, AdminToolbar } from './AdminUi'

function formatAuditValue(val: unknown): string {
  if (val === null || val === undefined) return '—'
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return String(val)
  try {
    return JSON.stringify(val)
  } catch {
    return String(val)
  }
}

export function AdminAudit() {
  const q = useQuery({ queryKey: ['admin', 'audit'], queryFn: fetchAdminAudit })
  const auditLogs = Array.isArray(q.data) ? q.data : []
  const [searchQuery, setSearchQuery] = useState('')
  const [filterAction, setFilterAction] = useState<string>('ALL')
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const filteredLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      const action = log.action ?? ''
      const entity = log.entity ?? ''
      const entityId = log.entityId ?? ''
      if (filterAction !== 'ALL') {
        if (filterAction === 'DISPUTES' && !action.includes('DISPUTE')) return false
        if (
          filterAction === 'CAPABILITIES' &&
          !action.includes('CAPABILITY') &&
          !entity.toLowerCase().includes('capability')
        )
          return false
        if (
          filterAction === 'SETTINGS' &&
          !action.includes('SETTING') &&
          !entity.toLowerCase().includes('setting')
        )
          return false
        if (filterAction === 'MERCHANTS' && !action.includes('MERCHANT')) return false
      }
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase()
        return (
          (log.actorId ?? '').toLowerCase().includes(query) ||
          action.toLowerCase().includes(query) ||
          entity.toLowerCase().includes(query) ||
          entityId.toLowerCase().includes(query) ||
          (log.reason ?? '').toLowerCase().includes(query) ||
          (log.ipAddress ?? '').toLowerCase().includes(query)
        )
      }
      return true
    })
  }, [auditLogs, filterAction, searchQuery])

  const exportCsv = () => {
    const headers = ['ID', 'Timestamp', 'Actor', 'Action', 'Entity', 'EntityID', 'OldValue', 'NewValue', 'Reason', 'IP']
    const rows = filteredLogs.map((l) => [
      l.id,
      `"${l.createdAt}"`,
      `"${l.actorId ?? ''}"`,
      l.action,
      `"${l.entity}"`,
      `"${l.entityId}"`,
      `"${formatAuditValue(l.oldValue).replace(/"/g, '""')}"`,
      `"${formatAuditValue(l.newValue).replace(/"/g, '""')}"`,
      `"${(l.reason ?? '').replace(/"/g, '""')}"`,
      l.ipAddress ?? '',
    ])
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `rootp2p_audit_trail_${Date.now()}.csv`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    showToast(`Exported ${filteredLogs.length} audit trail records to CSV`)
  }

  const getActionColor = (action: string | null | undefined) => {
    const safe = action ?? ''
    if (safe.includes('SUSPEND') || safe.includes('REJECT') || safe.includes('DENY')) {
      return 'bg-rose-500/10 text-rose-500 border-rose-500/25'
    }
    if (safe.includes('APPROV') || safe.includes('GRANT') || safe.includes('RELEASE') || safe.includes('RESOLVED')) {
      return 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
    }
    if (safe.includes('DISPUTE')) {
      return 'bg-amber-500/10 text-amber-500 border-amber-500/25'
    }
    if (safe.includes('SETTING')) {
      return 'bg-indigo-500/10 text-indigo-400 border-indigo-500/25'
    }
    return 'bg-sky-500/10 text-sky-500 border-sky-500/25'
  }

  if (q.isError) return <AdminLoadError error={q.error} />

  return (
    <div className="space-y-4 sm:space-y-6">
      {toastMessage && <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />}

      {/* Header */}
      <AdminPageHeader
        icon={<ShieldCheck className="w-5 h-5" />}
        tone="accent"
        title="Security Audit Trail & Activity Logs"
        subtitle="Append-only log of arbitration rulings, capability holds, and engine setting changes (SUPER_ADMIN only)."
        right={
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-nx-surface border border-nx-border px-4 py-2 text-xs font-bold text-nx-text shadow-xs hover:opacity-85 transition-opacity cursor-pointer w-full sm:w-auto"
          >
            <Download className="h-4 w-4" />
            Export Audit CSV
          </button>
        }
      />

      {/* Filters & Search */}
      <AdminToolbar
        left={
          <AdminFilterTabs
            value={filterAction}
            onChange={setFilterAction}
            options={(['ALL', 'DISPUTES', 'CAPABILITIES', 'SETTINGS', 'MERCHANTS'] as const).map((cat) => ({
              value: cat,
              label: cat,
            }))}
          />
        }
        right={
          <AdminSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search actor, action, entity, reason..."
            className="w-full"
          />
        }
      />

      {/* Audit Log Stream */}
      <div className="rounded-2xl border border-nx-border bg-nx-card overflow-hidden shadow-xs">
        <div className="border-b border-nx-border px-5 py-3.5 flex items-center justify-between bg-nx-surface/60">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-nx-mint" />
            <h2 className="text-sm font-black text-nx-text">Real-Time Operational Log</h2>
          </div>
          <span className="text-xs font-mono text-nx-muted">Showing {filteredLogs.length} events</span>
        </div>

        {q.isPending ? (
          <div className="p-5 space-y-3">
            <Skeleton className="h-16 rounded-xl" />
            <Skeleton className="h-16 rounded-xl" />
            <Skeleton className="h-16 rounded-xl" />
          </div>
        ) : q.isSuccess && filteredLogs.length === 0 ? (
          <div className="p-12 text-center text-nx-muted">
            <FileText className="mx-auto h-8 w-8 opacity-40 mb-2" />
            <p className="text-sm">No audit logs matched your filter criteria.</p>
          </div>
        ) : (
          <div className="divide-y divide-nx-border">
            {filteredLogs.map((log) => {
              const hasDiff = log.oldValue !== null || log.newValue !== null
              return (
                <div key={log.id} className="p-3.5 sm:p-5 transition-colors hover:bg-nx-surface/35">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-mono font-bold border', getActionColor(log.action))}>
                          {log.action ?? '—'}
                        </span>
                        <span className="text-xs font-semibold text-nx-text">
                          Entity: <span className="font-mono text-nx-mint">{log.entity ?? '—'}</span> ({log.entityId ?? '—'})
                        </span>
                        <span className="text-xs text-nx-muted font-mono">by {log.actorId ?? 'system'}</span>
                      </div>
                      <p className="text-xs sm:text-sm text-nx-text leading-relaxed">{log.reason ?? '—'}</p>

                      {hasDiff && (
                        <div className="p-2.5 rounded-xl bg-nx-surface border border-nx-border font-mono text-[11px] flex flex-wrap items-center gap-2 text-nx-muted break-all">
                          <span>Before: <strong className="text-rose-500">{formatAuditValue(log.oldValue)}</strong></span>
                          <span>→</span>
                          <span>After: <strong className="text-emerald-500">{formatAuditValue(log.newValue)}</strong></span>
                        </div>
                      )}
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 text-xs text-nx-muted shrink-0">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {log.createdAt ? new Date(log.createdAt).toLocaleString('en-IN') : '—'}
                      </span>
                      <span className="font-mono text-[11px] bg-nx-surface px-2 py-0.5 rounded border border-nx-border">
                        {log.ipAddress ?? '—'}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
