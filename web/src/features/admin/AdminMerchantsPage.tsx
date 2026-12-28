import { Link } from 'react-router-dom'
import { Store, Info, ShieldCheck } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
// import { useAdminStore, type AdminMerchant } from '@/lib/admin-store'
// import { DemoBadge } from '@/components/ui/DemoBadge'
// import { ToastNotification } from '@/components/ui/ToastNotification'
import { dp2 } from '../customer/wallet-adapter'
import { fetchOverview } from './admin-adapter'
import { AdminPageHeader, AdminStatCard } from './AdminUi'
import { MerchantDocumentReview } from './MerchantDocumentReview'

export function AdminMerchants() {
  /* Demo partner directory & rate preview commented out — only live engine bond pool & rules shown
  const { merchantId } = useParams()
  const {
    merchants,
    toggleMerchantStatus,
    updateMerchantCommission,
  } = useAdminStore()
  */

  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: fetchOverview })
  const liveBonded = overview.data?.bondedUsdt

  return (
    <div className="space-y-6">
      {/* Header */}
      <AdminPageHeader
        icon={<Store className="w-5 h-5" />}
        tone="emerald"
        title="OTC Liquidity Partner Desks"
        subtitle="Platform-wide bond collateral totals and commercial eligibility rules (PRD §6.4–6.5)."
        right={
          <Link
            to="/admin/settings"
            className="w-full sm:w-auto text-center px-3.5 py-2 rounded-xl bg-nx-accent hover:opacity-90 text-white text-xs font-bold whitespace-nowrap"
          >
            Configure Merchant Rules →
          </Link>
        }
      />

      {/* Vetting first: a desk waiting here cannot trade at all. */}
      <MerchantDocumentReview />

      {/* Live Engine Rule Notice (PRD §6.4 / §6.5) */}
      <div className="rounded-2xl border border-nx-border bg-nx-surface p-4 flex items-start gap-3 text-xs text-nx-muted">
        <Info className="w-4 h-4 text-nx-accent shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Per PRD §6.4–6.5, merchants realize their rupee spread outside the system and post USDT bond collateral.
          To tune <strong className="text-nx-text font-mono">eligibility.bufferBps</strong>,{' '}
          <strong className="text-nx-text font-mono">dispute.penaltyBps</strong>, or{' '}
          <strong className="text-nx-text font-mono">dispute.defaultsBeforePause</strong>, open{' '}
          <Link to="/admin/settings" className="text-nx-accent font-bold hover:underline">
            Platform Control & Commercial Registry
          </Link>
          .
        </p>
      </div>

      {/* Live Bond Pool Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        <AdminStatCard
          label="Live Total Bond Pool"
          tone="sky"
          loading={overview.isPending}
          icon={<ShieldCheck className="w-4 h-4" />}
          value={liveBonded ? `${dp2(liveBonded)} USDT` : '—'}
          subtext={<span className="font-mono text-[10px]">authoritative engine ledger</span>}
        />
      </div>

      {/* Demo OTC desk directory table & Edit Demo Rate modal commented out until merchant admin read API is built */}
    </div>
  )
}
