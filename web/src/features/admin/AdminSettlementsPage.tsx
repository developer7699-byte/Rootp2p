import { Link } from 'react-router-dom'
import { Building2, Info } from 'lucide-react'
// import { useAdminStore, type AdminSettlement } from '@/lib/admin-store'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { AdminPageHeader } from './AdminUi'

export function AdminSettlements() {
  /* Demo local-store fiat settlement queue commented out — live withdrawals review lives at /admin/withdrawals */
  return (
    <div className="space-y-4 sm:space-y-6">
      <AdminPageHeader
        icon={<Building2 className="w-5 h-5" />}
        tone="blue"
        title="Merchant Bank Payouts & Fiat Settlement Queue"
        subtitle="Manual BEP-20 withdrawal approvals run through the live Withdrawal Review queue."
        right={
          <Link
            to="/admin/withdrawals"
            className="w-full sm:w-auto text-center px-3.5 py-2 rounded-xl bg-nx-accent hover:opacity-90 text-white text-xs font-bold whitespace-nowrap"
          >
            Open Live Withdrawals →
          </Link>
        }
      />

      <div className="rounded-2xl border border-nx-border bg-nx-card p-6 flex items-start gap-3 text-xs text-nx-muted">
        <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Fiat bank settlements are settled directly off-chain between users and merchants (PRD §6.4). For live on-chain payout approvals, use{' '}
          <Link to="/admin/withdrawals" className="text-nx-accent font-bold hover:underline">
            Withdrawal Review
          </Link>
          .
        </p>
      </div>
    </div>
  )
}
