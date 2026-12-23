import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Sliders, ShieldCheck, Info } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { Skeleton } from '@/components/ui/skeleton'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { AdminLoadError } from './AdminLoadError'
import { AdminModal } from './AdminModal'
import { AdminFilterTabs, AdminPageHeader, AdminSearchInput, AdminToolbar } from './AdminUi'
import {
  SETTING_FAMILIES,
  fetchAdminSettings,
  updateAdminSetting,
  type SettingKey,
  type SettingView,
} from './admin-adapter'

function familyFromPath(pathname: string): string {
  if (pathname.endsWith('/fees')) return 'Rate & Quote'
  if (pathname.endsWith('/limits')) return 'Withdrawals & Risk Caps'
  if (pathname.endsWith('/platform')) return 'Merchant Desk & Disputes'
  return 'ALL'
}

export function AdminSettings() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const qc = useQueryClient()
  const canEdit = !!user?.roles.includes('SUPER_ADMIN')

  const q = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: fetchAdminSettings,
  })
  const registry = q.data ?? {}

  const [activeFamily, setActiveFamily] = useState<string>(() => familyFromPath(pathname))
  useEffect(() => {
    setActiveFamily(familyFromPath(pathname))
  }, [pathname])
  const [searchQuery, setSearchQuery] = useState('')
  const [editingKey, setEditingKey] = useState<SettingKey | null>(null)
  const [nextValue, setNextValue] = useState('')
  const [reason, setReason] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const editingSetting: SettingView | null = editingKey ? registry[editingKey] ?? null : null

  const openEditor = (key: SettingKey, current: SettingView) => {
    setEditingKey(key)
    setNextValue(String(current.value))
    setReason('')
    setFormError(null)
  }

  const closeEditor = () => {
    setEditingKey(null)
    setNextValue('')
    setReason('')
    setFormError(null)
  }

  const mutation = useMutation({
    mutationFn: (input: { key: SettingKey; value: string | number; reason: string }) =>
      updateAdminSetting(input.key, { value: input.value, reason: input.reason }),
    onSuccess: (updated) => {
      qc.setQueryData(['admin', 'settings'], updated)
      void qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
      const changed = editingKey
      closeEditor()
      showToast(`Updated ${changed} and recorded entry in audit trail.`)
    },
    onError: (err: unknown) => {
      setFormError(err instanceof ApiError ? err.message : 'Setting update was rejected.')
    },
  })

  const handleConfirmChange = (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingKey || !editingSetting) return
    setFormError(null)

    const trimmedReason = reason.trim()
    if (!trimmedReason) {
      setFormError('A typed reason is mandatory for audit compliance (PRD §9.4).')
      return
    }

    const raw = nextValue.trim()
    if (!raw) {
      setFormError('Enter a valid value.')
      return
    }

    let payloadValue: string | number = raw
    if (editingSetting.kind === 'INTEGER') {
      if (!/^-?\d+$/.test(raw)) {
        setFormError('This parameter requires a whole integer.')
        return
      }
      const n = Number(raw)
      if (n < Number(editingSetting.min) || n > Number(editingSetting.max)) {
        setFormError(`Value must be between ${editingSetting.min} and ${editingSetting.max}.`)
        return
      }
      payloadValue = n
    } else {
      if (!/^\d+(\.\d{1,18})?$/.test(raw)) {
        setFormError('Enter a valid positive decimal string (up to 18 decimals).')
        return
      }
      const num = Number(raw)
      if (Number.isNaN(num) || num < Number(editingSetting.min) || num > Number(editingSetting.max)) {
        setFormError(`Value must be between ${editingSetting.min} and ${editingSetting.max}.`)
        return
      }
      payloadValue = raw
    }

    mutation.mutate({
      key: editingKey,
      value: payloadValue,
      reason: trimmedReason,
    })
  }

  const visibleFamilies = SETTING_FAMILIES.filter((f) => activeFamily === 'ALL' || f.family === activeFamily).map((f) => {
    const matchingKeys = f.keys.filter((k) => {
      if (!searchQuery.trim()) return true
      const term = searchQuery.toLowerCase()
      const desc = registry[k]?.description ?? ''
      return k.toLowerCase().includes(term) || desc.toLowerCase().includes(term)
    })
    return { ...f, keys: matchingKeys }
  }).filter((f) => f.keys.length > 0)

  if (q.isError) return <AdminLoadError error={q.error} />

  return (
    <div className="space-y-4 sm:space-y-6">
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Page Header */}
      <AdminPageHeader
        icon={<Sliders className="w-5 h-5" />}
        tone="accent"
        title="Platform Control & Commercial Registry"
        subtitle="Live engine parameters governing Customer quotes, Merchant collateral, P2P windows, withdrawals, and disputes."
        right={
          <span className="px-3 py-1.5 rounded-full bg-nx-surface border border-nx-border text-xs font-mono text-nx-muted">
            Live Registry: <strong className="text-nx-text">{Object.keys(registry).length || 27} Keys</strong>
          </span>
        }
      />

      {/* Role & Scope Guardrail Notice */}
      <div className="rounded-2xl border border-nx-border bg-nx-surface p-4 flex items-start gap-3 text-xs">
        <Info className="w-4 h-4 text-nx-accent shrink-0 mt-0.5" />
        <div className="space-y-1 text-nx-muted leading-relaxed">
          <p>
            Every setting here is read per transaction by the live engine and bounded against typos. Changing a key posts an attributed row to the audit log.
            {!canEdit && ' Your role is read-only — SUPER_ADMIN approval is required to modify parameters.'}
          </p>
          <p className="text-[11px]">
            Custody keys & provider secrets remain environment-only (PRD §9.4). For per-user risk holds, use{' '}
            <strong className="text-nx-text">Users & Capabilities</strong>.
          </p>
        </div>
      </div>

      {/* Family Tabs + Search */}
      <AdminToolbar
        stackOnCompact
        left={
          <AdminFilterTabs
            value={activeFamily}
            onChange={setActiveFamily}
            options={[
              { value: 'ALL', label: 'All Families' },
              ...SETTING_FAMILIES.map((f) => ({
                value: f.family,
                label: f.family,
                count: f.keys.length,
              })),
            ]}
          />
        }
        right={
          <AdminSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Filter keys or descriptions..."
            className="w-full"
          />
        }
      />

      {/* Registry Cards by Family */}
      {q.isPending ? (
        <div className="space-y-4">
          <Skeleton className="h-44 rounded-2xl" />
          <Skeleton className="h-44 rounded-2xl" />
        </div>
      ) : visibleFamilies.length === 0 ? (
        <div className="p-10 text-center rounded-2xl border border-nx-border bg-nx-surface text-xs text-nx-muted">
          No engine parameters matched your filter.
        </div>
      ) : (
        <div className="space-y-5">
          {visibleFamilies.map((group) => (
            <section
              key={group.family}
              className="rounded-2xl border border-nx-border bg-nx-card overflow-hidden shadow-xs"
            >
              <div className="px-3.5 sm:px-5 py-3.5 border-b border-nx-border bg-nx-surface/60 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <h2 className="text-sm font-black text-nx-text">{group.family}</h2>
                  <p className="text-xs text-nx-muted">{group.subtitle}</p>
                </div>
                <span className="text-[10px] font-mono text-nx-muted uppercase tracking-wider">
                  {group.keys.length} parameters
                </span>
              </div>

              <div className="divide-y divide-nx-border">
                {group.keys.map((key) => {
                  const s = registry[key]
                  if (!s) return null
                  const isModified = String(s.value) !== String(s.default)

                  return (
                    <div
                      key={key}
                      className="p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 hover:bg-nx-surface/35 transition-colors"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="text-xs font-mono font-black text-nx-text">{key}</code>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-nx-surface text-nx-muted border border-nx-border">
                            {s.kind}
                          </span>
                          {isModified && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 text-amber-500 border border-amber-500/30">
                              Overridden
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-nx-muted leading-relaxed">{s.description}</p>
                        <p className="text-[11px] font-mono text-nx-muted">
                          Default: <span className="text-nx-text">{String(s.default)}</span> · Bounds:{' '}
                          <span className="text-nx-text">{String(s.min)}</span> to{' '}
                          <span className="text-nx-text">{String(s.max)}</span>
                        </p>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                        <div className="text-left sm:text-right">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-nx-muted block">
                            Active Value
                          </span>
                          <span className="text-base sm:text-lg font-black font-mono text-nx-mint">
                            {String(s.value)}
                          </span>
                        </div>

                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => openEditor(key, s)}
                            className="min-h-10 px-3.5 py-2 rounded-xl bg-nx-accent hover:opacity-90 text-white font-bold text-xs shadow-xs cursor-pointer transition-opacity whitespace-nowrap"
                          >
                            Change…
                          </button>
                        ) : (
                          <span className="text-[11px] font-semibold text-nx-muted">SUPER_ADMIN only</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Edit Setting Modal */}
      <AdminModal
        open={!!editingKey && !!editingSetting}
        onClose={closeEditor}
        title="Modify Engine Parameter"
        subtitle={editingKey ?? ''}
        icon={<ShieldCheck className="w-4 h-4" />}
        maxWidth="md"
      >
        {editingKey && editingSetting && (
          <form onSubmit={handleConfirmChange} className="space-y-4 text-xs">
            <div className="p-3.5 rounded-2xl bg-nx-surface border border-nx-border space-y-1">
              <p className="text-nx-text font-semibold leading-relaxed">{editingSetting.description}</p>
              <p className="text-[11px] font-mono text-nx-muted">
                Current: <strong className="text-nx-text">{String(editingSetting.value)}</strong> · Allowed:{' '}
                {String(editingSetting.min)} – {String(editingSetting.max)} ({editingSetting.kind})
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="font-bold text-nx-text block">
                New Value ({editingSetting.kind === 'MONEY_USDT' ? 'Decimal String' : 'Integer'}) *
              </label>
              <input
                type="text"
                inputMode={editingSetting.kind === 'MONEY_USDT' ? 'decimal' : 'numeric'}
                value={nextValue}
                onChange={(e) => setNextValue(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-nx-bg border border-nx-border font-mono font-bold text-sm text-nx-text focus:outline-none focus:ring-2 focus:ring-nx-accent"
              />
            </div>

            <div className="space-y-1.5">
              <label className="font-bold text-nx-text block">Audit Reason (Mandatory) *</label>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Widening payer UTR window to 25 mins for evening UPI bank batch congestion."
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-nx-bg border border-nx-border font-medium text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
              />
            </div>

            {formError && (
              <p role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 font-semibold">
                {formError}
              </p>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={closeEditor}
                className="flex-1 py-2.5 rounded-xl bg-nx-surface border border-nx-border text-nx-text font-bold hover:opacity-90 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={mutation.isPending}
                className="flex-1 py-2.5 rounded-xl bg-nx-accent text-white font-black shadow-sm hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {mutation.isPending ? 'Saving...' : 'Confirm & Record'}
              </button>
            </div>
          </form>
        )}
      </AdminModal>
    </div>
  )
}
