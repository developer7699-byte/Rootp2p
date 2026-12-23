import { Link } from 'react-router-dom'
import { Headphones, Info } from 'lucide-react'
// import { useAdminStore, type AdminSupportTicket } from '@/lib/admin-store'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { AdminPageHeader } from './AdminUi'

export function AdminSupport() {
  /* Demo local-store support ticket queue commented out — live alerts live at /admin/notifications & disputes at /admin/disputes */
  return (
    <div className="space-y-4 sm:space-y-6">
      <AdminPageHeader
        icon={<Headphones className="w-5 h-5" />}
        tone="sky"
        title="Customer & Desk Support Queue"
        subtitle="Support escalations are handled through Dispute Arbitration and Operator Notifications."
        right={
          <Link
            to="/admin/disputes"
            className="w-full sm:w-auto text-center px-3.5 py-2 rounded-xl bg-nx-accent hover:opacity-90 text-white text-xs font-bold whitespace-nowrap"
          >
            Open Live Disputes →
          </Link>
        }
      />

      <div className="rounded-2xl border border-nx-border bg-nx-card p-6 flex items-start gap-3 text-xs text-nx-muted">
        <Info className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Simulated demo support tickets have been hidden. For active P2P escalations, open{' '}
          <Link to="/admin/disputes" className="text-nx-accent font-bold hover:underline">
            Arbitration &amp; Disputes
          </Link>
          .
        </p>
      </div>
    </div>
  )
}

