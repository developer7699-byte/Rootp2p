import { useEffect, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { Users, ShieldCheck, ShieldBan, CheckCircle2, KeyRound, Mail } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { Skeleton } from '@/components/ui/skeleton'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { AdminLoadError } from './AdminLoadError'
import { AdminModal } from './AdminModal'
import { AdminFilterTabs, AdminPageHeader, AdminSearchInput, AdminStatCard, AdminStatusPill, AdminToolbar } from './AdminUi'
import { CopyableId } from '@/components/ui/CopyableId'
import {
  CAPABILITY_KEYS,
  CAPABILITY_META,
  denyUserCapability,
  fetchAdminUsers,
  grantUserCapability,
  type AdminUser,
  type CapabilityKey,
} from './admin-adapter'

const ROLE_BADGE_STYLES: Record<string, string> = {
  SUPER_ADMIN: 'bg-nx-accent/15 text-nx-accent border-nx-accent/30',
  SUPPORT: 'bg-sky-500/10 text-sky-400 border-sky-500/25',
  MERCHANT: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
  CUSTOMER: 'bg-nx-surface text-nx-muted border-nx-border',
}

function RoleBadges({ roles }: { roles?: string[] }) {
  const list = roles ?? []
  if (list.length === 0) {
    return <span className="text-[11px] text-nx-muted">—</span>
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {list.map((role) => (
        <span
          key={role}
          className={cn(
            'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border whitespace-nowrap',
            ROLE_BADGE_STYLES[role] ?? 'bg-nx-surface text-nx-muted border-nx-border',
          )}
        >
          {role}
        </span>
      ))}
    </div>
  )
}

export function AdminUsers() {
  const { userId } = useParams()
  const { pathname } = useLocation()
  const isFraudView = pathname.includes('/fraud-monitoring')

  const { user } = useAuth()
  const qc = useQueryClient()
  const canManageCaps = !!user?.roles.includes('SUPER_ADMIN')

  const q = useQuery({ queryKey: ['admin', 'users'], queryFn: fetchAdminUsers })
  const users = q.data ?? []

  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>(
    isFraudView ? 'SUSPENDED' : 'ALL',
  )
  const [searchQuery, setSearchQuery] = useState(userId ?? '')
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null)
  const [selectedCap, setSelectedCap] = useState<CapabilityKey>('WITHDRAW')
  const [capEffect, setCapEffect] = useState<'DENY' | 'ALLOW'>('DENY')
  const [capReason, setCapReason] = useState('')
  const [capError, setCapError] = useState<string | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  useEffect(() => {
    if (!userId || users.length === 0) return
    const match = users.find((u) => u.id === userId)
    if (match) setSelectedUser(match)
  }, [userId, users])

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const openInspector = (u: AdminUser) => {
    setSelectedUser(u)
    setSelectedCap('WITHDRAW')
    setCapEffect('DENY')
    setCapReason('')
    setCapError(null)
  }

  const closeInspector = () => {
    setSelectedUser(null)
    setCapReason('')
    setCapError(null)
  }

  const capMutation = useMutation({
    mutationFn: (input: {
      userId: string
      capability: CapabilityKey
      effect: 'DENY' | 'ALLOW'
      reason: string
    }) =>
      input.effect === 'DENY'
        ? denyUserCapability({ userId: input.userId, capability: input.capability, reason: input.reason })
        : grantUserCapability({ userId: input.userId, capability: input.capability, reason: input.reason }),
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
      setCapReason('')
      setCapError(null)
      showToast(
        `${vars.effect === 'DENY' ? 'Denied' : 'Granted'} ${vars.capability} for ${selectedUser?.displayName ?? vars.userId}.`,
      )
    },
    onError: (err: unknown) => {
      setCapError(err instanceof ApiError ? err.message : 'Capability update could not be recorded.')
    },
  })

  const handleApplyCapability = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedUser) return
    setCapError(null)

    const trimmed = capReason.trim()
    if (!trimmed) {
      setCapError('A typed reason is mandatory for every capability override (PRD §9.3).')
      return
    }

    capMutation.mutate({
      userId: selectedUser.id,
      capability: selectedCap,
      effect: capEffect,
      reason: trimmed,
    })
  }

  const filteredUsers = users.filter((u) => {
    if (statusFilter !== 'ALL' && u.status !== statusFilter) return false
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase()
      return (
        u.displayName.toLowerCase().includes(query) ||
        u.email.toLowerCase().includes(query) ||
        u.id.toLowerCase().includes(query)
      )
    }
    return true
  })

  if (q.isError) return <AdminLoadError error={q.error} />

  const mfaCount = users.filter((u) => !!u.mfaEnrolledAt).length
  const verifiedCount = users.filter((u) => !!u.emailVerifiedAt).length

  return (
    <div className="space-y-4 sm:space-y-6">
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Header */}
      <AdminPageHeader
        icon={<Users className="w-5 h-5" />}
        tone="accent"
        title={isFraudView ? 'Fraud Monitoring & Capability Holds' : 'Platform User Directory & Capabilities'}
        subtitle={
          isFraudView
            ? 'Review suspended accounts, MFA enrollment gaps, and place deny-wins capability risk holds (PRD §9.3).'
            : 'Inspect customer & merchant accounts, MFA readiness, email verification, and live PRD §9.3 capability holds.'
        }
        right={
          <span className="px-3 py-1.5 rounded-full bg-nx-surface border border-nx-border text-xs font-mono text-nx-muted">
            Registered: <strong className="text-nx-text">{users.length}</strong>
          </span>
        }
      />

      {/* 4 Live Summary Stat Pills */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <AdminStatCard
          label="Active Accounts"
          tone="default"
          loading={q.isPending}
          icon={<Users className="w-4 h-4" />}
          value={users.filter((u) => u.status === 'ACTIVE').length}
        />
        <AdminStatCard
          label="Email Verified"
          tone="emerald"
          loading={q.isPending}
          icon={<Mail className="w-4 h-4" />}
          value={verifiedCount}
        />
        <AdminStatCard
          label="MFA Enrolled"
          tone="accent"
          loading={q.isPending}
          icon={<KeyRound className="w-4 h-4" />}
          value={mfaCount}
        />
        <AdminStatCard
          label="Suspended"
          tone="rose"
          loading={q.isPending}
          icon={<ShieldBan className="w-4 h-4" />}
          value={users.filter((u) => u.status === 'SUSPENDED').length}
        />
      </div>

      {/* Filter Toolbar */}
      <AdminToolbar
        left={
          <AdminFilterTabs
            value={statusFilter}
            onChange={setStatusFilter}
            options={(['ALL', 'ACTIVE', 'SUSPENDED'] as const).map((s) => ({
              value: s,
              label: s,
              count: s === 'ALL' ? users.length : users.filter((u) => u.status === s).length,
            }))}
          />
        }
        right={
          <AdminSearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search by name, email, ID..."
            className="w-full"
          />
        }
      />

      {/* Users List (Mobile Cards + Desktop Table) */}
      <div className="rounded-2xl bg-nx-card border border-nx-border shadow-sm overflow-hidden">
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-nx-border">
          {q.isPending ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-24 rounded-2xl" />
              ))}
            </div>
          ) : filteredUsers.length === 0 ? (
            <p className="p-10 text-center text-xs text-nx-muted">No users matched this filter.</p>
          ) : (
            filteredUsers.map((u) => (
              <div key={u.id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                      {(u.displayName || u.email).slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <span className="font-bold text-nx-text block truncate">{u.displayName}</span>
                      <span className="text-[11px] text-nx-muted font-mono truncate block">{u.email}</span>
                    </div>
                  </div>
                  <AdminStatusPill status={u.status} />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <RoleBadges roles={u.roles} />
                  {u.emailVerifiedAt ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                      <CheckCircle2 className="w-3 h-3" /> Email Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-nx-surface text-nx-muted border border-nx-border">
                      Email Pending
                    </span>
                  )}
                  {u.mfaEnrolledAt ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-nx-accent/15 text-nx-accent border border-nx-accent/25">
                      <KeyRound className="w-3 h-3" /> MFA Enrolled
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/10 text-amber-500 border border-amber-500/20">
                      MFA Missing
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => openInspector(u)}
                  className="w-full py-2 rounded-xl bg-nx-accent hover:opacity-90 text-white font-bold text-[11px] cursor-pointer"
                >
                  Inspect &amp; Capabilities
                </button>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-nx-border text-nx-muted font-bold uppercase text-[10px] tracking-wider bg-nx-surface/60">
                <th scope="col" className="py-3.5 pl-4">User</th>
                <th scope="col" className="py-3.5">Role</th>
                <th scope="col" className="py-3.5">Email Verified</th>
                <th scope="col" className="py-3.5">Authenticator (MFA)</th>
                {/* Demo KYC / Vault column hidden
                <th scope="col" className="py-3.5">
                  KYC / Vault <DemoBadge />
                </th>
                */}
                <th scope="col" className="py-3.5">Status</th>
                <th scope="col" className="py-3.5 text-right pr-4">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nx-border font-medium">
              {q.isPending ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="p-4">
                      <Skeleton className="h-9 rounded-xl" />
                    </td>
                  </tr>
                ))
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-10 text-center text-nx-muted">
                    No users matched this filter.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-nx-surface/40 transition-colors">
                    <td className="py-3.5 pl-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                          {(u.displayName || u.email).slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <span className="font-bold text-nx-text block truncate">{u.displayName}</span>
                          <span className="text-[11px] text-nx-muted font-mono truncate block">{u.email}</span>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5">
                      <RoleBadges roles={u.roles} />
                    </td>

                    <td className="py-3.5">
                      {u.emailVerifiedAt ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                          <CheckCircle2 className="w-3 h-3" /> Verified
                        </span>
                      ) : (
                        <span className="text-[11px] text-nx-muted">Pending</span>
                      )}
                    </td>

                    <td className="py-3.5">
                      {u.mfaEnrolledAt ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-nx-accent/15 text-nx-accent border border-nx-accent/25">
                          <KeyRound className="w-3 h-3" /> Enrolled
                        </span>
                      ) : (
                        <span className="text-[11px] text-amber-500 font-semibold">Not enrolled</span>
                      )}
                    </td>

                    {/* Demo KYC / Vault cell hidden
                    <td className="py-3.5 text-[11px] text-nx-muted font-mono">—</td>
                    */}

                    <td className="py-3.5">
                      <AdminStatusPill status={u.status} />
                    </td>

                    <td className="py-3.5 text-right pr-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openInspector(u)}
                        className="px-3 py-1.5 rounded-xl bg-nx-accent hover:opacity-90 text-white font-bold text-[11px] transition-opacity cursor-pointer"
                      >
                        Inspect & Capabilities
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* User Inspection & Capability Control Modal */}
      <AdminModal
        open={!!selectedUser}
        onClose={closeInspector}
        title={selectedUser?.displayName ?? 'User Inspector'}
        subtitle={selectedUser?.email}
        icon={<Users className="w-4 h-4" />}
        maxWidth="lg"
      >
        {selectedUser && (
          <div className="space-y-4 text-xs">
            {/* Identity & Security Details */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-1 col-span-2 sm:col-span-1">
                <span className="text-nx-muted text-[10px] font-bold uppercase block">Role</span>
                <RoleBadges roles={selectedUser.roles} />
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px] font-bold uppercase">Account Status</span>
                <p className="font-black text-nx-text">{selectedUser.status}</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px] font-bold uppercase">Email</span>
                <p className="font-black text-nx-text">{selectedUser.emailVerifiedAt ? 'Verified' : 'Unverified'}</p>
              </div>
              <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-0.5">
                <span className="text-nx-muted text-[10px] font-bold uppercase">Authenticator MFA</span>
                <p className="font-black text-nx-text">{selectedUser.mfaEnrolledAt ? 'Enrolled' : 'None'}</p>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-nx-surface border border-nx-border space-y-1 font-mono text-[11px]">
              <p className="text-nx-muted">
                User ID:{' '}
                <CopyableId
                  displayId={selectedUser.displayId}
                  uuid={selectedUser.id}
                  className="text-nx-text font-bold"
                />
              </p>
              <p className="text-nx-muted">
                Registered: <span className="text-nx-text">{new Date(selectedUser.createdAt).toLocaleString('en-IN')}</span>
              </p>
            </div>

            {/* Live Capability Controls (PRD §9.3) */}
            <div className="p-4 rounded-2xl bg-nx-surface/70 border border-nx-border space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-nx-text flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-nx-accent" />
                  <span>Capability Risk Controls (Live Engine)</span>
                </span>
                <span className="text-[10px] font-mono text-nx-muted">DENY always overrides ALLOW</span>
              </div>

              {canManageCaps ? (
                <form onSubmit={handleApplyCapability} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-nx-muted block">Capability</label>
                      <select
                        value={selectedCap}
                        onChange={(e) => setSelectedCap(e.target.value as CapabilityKey)}
                        className="w-full px-3 py-2 rounded-xl bg-nx-bg border border-nx-border text-xs font-bold text-nx-text focus:outline-none focus:ring-2 focus:ring-nx-accent"
                      >
                        {CAPABILITY_KEYS.map((cap) => (
                          <option key={cap} value={cap}>
                            {CAPABILITY_META[cap].label} ({cap})
                          </option>
                        ))}
                      </select>
                      <p className="text-[10px] text-nx-muted">
                        {CAPABILITY_META[selectedCap].scope} · {CAPABILITY_META[selectedCap].desc}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-nx-muted block">Override Effect</label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCapEffect('DENY')}
                          className={cn(
                            'py-2 px-2 rounded-xl font-black text-xs border flex items-center justify-center gap-1 cursor-pointer transition-colors',
                            capEffect === 'DENY'
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-nx-bg text-nx-muted border-nx-border hover:text-nx-text',
                          )}
                        >
                          <ShieldBan className="w-3.5 h-3.5" /> DENY
                        </button>
                        <button
                          type="button"
                          onClick={() => setCapEffect('ALLOW')}
                          className={cn(
                            'py-2 px-2 rounded-xl font-black text-xs border flex items-center justify-center gap-1 cursor-pointer transition-colors',
                            capEffect === 'ALLOW'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-nx-bg text-nx-muted border-nx-border hover:text-nx-text',
                          )}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" /> GRANT
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase text-nx-muted block">
                      Reason (Mandatory · Audit Logged) *
                    </label>
                    <textarea
                      rows={2}
                      value={capReason}
                      onChange={(e) => setCapReason(e.target.value)}
                      placeholder="e.g. Temporary withdrawal hold pending chargeback review on order #..."
                      required
                      className="w-full px-3 py-2 rounded-xl bg-nx-bg border border-nx-border text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-nx-accent"
                    />
                  </div>

                  {capError && (
                    <p role="alert" className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 font-semibold">
                      {capError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={capMutation.isPending}
                    className={cn(
                      'w-full py-2.5 rounded-xl text-white font-black text-xs shadow-sm cursor-pointer disabled:opacity-50',
                      capEffect === 'DENY' ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500',
                    )}
                  >
                    {capMutation.isPending
                      ? 'Applying Override...'
                      : `Apply ${capEffect} on ${selectedCap}`}
                  </button>
                </form>
              ) : (
                <p className="text-[11px] text-nx-muted">
                  Capability overrides are <strong className="text-nx-text">SUPER_ADMIN</strong> only (PRD §9.2) — escalate holds or unlocks.
                </p>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={closeInspector}
                className="px-5 py-2.5 rounded-xl bg-nx-surface border border-nx-border text-nx-text font-bold hover:opacity-90 cursor-pointer"
              >
                Close Inspector
              </button>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  )
}
