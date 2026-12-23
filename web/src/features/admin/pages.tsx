import { Card } from '@/components/ui/card'
import { useAuth } from '@/lib/auth'
import { Info, KeyRound, ShieldCheck, UserCheck } from 'lucide-react'
import { AdminPageHeader, AdminStatCard, AdminStatusPill } from './AdminUi'

import { AdminHome } from './AdminDashboardPage'
import { AdminDisputes } from './AdminDisputesPage'
import { AdminUsers } from './AdminUsersPage'
import { AdminMerchants } from './AdminMerchantsPage'
import { AdminOrders } from './AdminOrdersPage'
import { AdminSettlements } from './AdminSettlementsPage'
import { AdminWallets } from './AdminWalletsPage'
import { AdminAudit } from './AdminAuditPage'
import { AdminLedgerPage } from './AdminLedgerPage'
import { AdminNotices } from './AdminNotificationsPage'
import { AdminSettings } from './AdminSettingsPage'
import { AdminSupport } from './AdminSupportPage'
import { AdminGiftCards } from './AdminGiftCardsPage'

export {
  AdminHome,
  AdminDisputes,
  AdminUsers,
  AdminMerchants,
  AdminOrders,
  AdminSettlements,
  AdminWallets,
  AdminAudit,
  AdminNotices,
  AdminSettings,
  AdminSupport,
  AdminGiftCards,
}

// Detail views mapped cleanly into their respective full views
export function AdminOrderDetail() {
  return <AdminOrders />
}

export function AdminUserDetail() {
  return <AdminUsers />
}

export function AdminLedger() {
  return <AdminLedgerPage />
}

export function AdminProfile() {
  const { user } = useAuth()
  const isSuperAdmin = !!user?.roles.includes('SUPER_ADMIN')
  const hasMfa = !!user?.mfaEnrolledAt
  return (
    <div className="space-y-4 sm:space-y-5 animate-in fade-in duration-300">
      <AdminPageHeader
        icon={<UserCheck className="w-5 h-5" />}
        tone={isSuperAdmin ? 'accent' : 'sky'}
        title="Operator Profile & Session"
        subtitle="Active console identity, live RBAC clearance, and PRD §9.4 authenticator status."
        right={
          <AdminStatusPill
            status={isSuperAdmin ? 'ACTIVE' : 'IN_PROGRESS'}
            label={isSuperAdmin ? 'SUPER_ADMIN' : 'SUPPORT STAFF'}
          />
        }
      />

      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-3 gap-3">
        <AdminStatCard
          label="Operator Account"
          value={user?.email ?? '—'}
          subtext="Signed-in staff identity"
          icon={<UserCheck className="w-4 h-4" />}
          tone="default"
        />
        <AdminStatCard
          label="RBAC Role"
          value={isSuperAdmin ? 'SUPER_ADMIN' : 'SUPPORT'}
          subtext={isSuperAdmin ? 'Full platform & money operations' : 'Read-only desk (escalate money writes)'}
          icon={<ShieldCheck className="w-4 h-4" />}
          tone={isSuperAdmin ? 'accent' : 'sky'}
        />
        <AdminStatCard
          label="TOTP Authenticator (PRD §9.4)"
          value={hasMfa ? 'Enrolled' : 'Not Enrolled'}
          subtext="Required for privileged admin actions"
          icon={<KeyRound className="w-4 h-4" />}
          tone={hasMfa ? 'emerald' : 'rose'}
        />
      </div>

      <Card className="rounded-2xl border border-nx-border bg-nx-card p-3.5 sm:p-6 text-sm text-nx-text space-y-3 shadow-xs">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-nx-accent/15 border border-nx-accent/25 flex items-center justify-center text-nx-accent shrink-0">
            <KeyRound className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-nx-text">Audit &amp; Governance Obligations</h2>
            <p className="text-[11px] text-nx-muted">Enforced server-side across all staff endpoints</p>
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-nx-surface/70 border border-nx-border text-xs text-nx-muted leading-relaxed flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
          <span>
            Privileged writes require a typed reason recorded in the append-only audit log (
            <span className="font-mono font-bold text-nx-text">SUPER_ADMIN</span> only). Roles are verified
            against the database on every API call.
          </span>
        </div>
      </Card>
    </div>
  )
}

export function AdminNote({ title, body }: { title: string; body: string }) {
  const { user } = useAuth()
  const isSuperAdmin = !!user?.roles.includes('SUPER_ADMIN')
  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      <AdminPageHeader
        icon={<Info className="w-5 h-5" />}
        tone="amber"
        title={title}
        subtitle="Administrative reference notice for the current console module."
        right={
          <AdminStatusPill
            status={isSuperAdmin ? 'ACTIVE' : 'IN_PROGRESS'}
            label={isSuperAdmin ? 'RBAC: Super Admin' : 'RBAC: Support Staff'}
          />
        }
      />
      <Card className="rounded-2xl border border-nx-border bg-nx-card p-5 sm:p-6 text-sm text-nx-text shadow-xs">
        <p className="text-xs sm:text-sm text-nx-muted leading-relaxed">{body}</p>
        <div className="mt-4 pt-4 border-t border-nx-border flex flex-wrap items-center justify-between gap-2 text-xs text-nx-muted">
          <span>
            Logged Operator: <strong className="font-mono text-nx-mint">{user?.email ?? '—'}</strong>
          </span>
          <span className="text-[11px] font-mono">
            Role verified per-request
          </span>
        </div>
      </Card>
    </div>
  )
}
