import { useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  QrCode,
  Zap,
  TrendingUp,
  Wallet,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  Sparkles,
  Smartphone,
  CreditCard,
  Percent,
} from 'lucide-react'
import { fetchOverview } from './wallet-adapter'
import { Skeleton } from '@/components/ui/skeleton'

// Reusable components matching Reference Screenshots (p2pdex.io & FundFusion Landing Page)
import { TotalAssetsCard } from './components/TotalAssetsCard'
import { QuickActionGrid } from './components/QuickActionGrid'
import { PromoBannerCard } from './components/PromoBannerCard'
import { QuickUtilitiesSection } from './components/QuickUtilitiesSection'
import { PromotionalCampaignBanner } from './components/PromotionalCampaignBanner'
import { FullServicesMenu } from './components/FullServicesMenu'

// Interactive Feature Modals
import { DepositModal } from './components/DepositModal'
import { CardlessCashModal } from './components/CardlessCashModal'
import {
  AboutModal,
  BecomeMerchantModal,
  PayoutApiModal,
  BulkPayoutModal,
} from './components/InfoModals'
import { GiftCardApiModal } from './components/GiftCardApiModal'

// Trim an 18-dp money string to 2 dp for display, by string slicing only —
// never Number()/parseFloat on money (PRD §5.1).
function dp2(s: string): string {
  const [whole, frac = ''] = s.split('.')
  return `${whole}.${(frac + '00').slice(0, 2)}`
}

type Overview = {
  simulated: boolean
  usdtInrRate: string
  wallet: { availableUsdt: string; lockedUsdt: string; totalUsdt: string; inrEstimate: string }
  totals: { transactions: number }
  recent: { id: string; type: string; status: string; amount: string; asset: string; createdAt: string }[]
}

export function CustomerDashboard() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get('tab') || 'home'
  const navigate = useNavigate()

  // Modal States
  const [isDepositOpen, setIsDepositOpen] = useState(false)
  const [isCashOpen, setIsCashOpen] = useState(false)
  const [isCardsOpen, setIsCardsOpen] = useState(false)
  const [isAboutOpen, setIsAboutOpen] = useState(false)
  const [isMerchantOpen, setIsMerchantOpen] = useState(false)
  const [isPayoutApiOpen, setIsPayoutApiOpen] = useState(false)
  const [isGiftCardApiOpen, setIsGiftCardApiOpen] = useState(false)
  const [isBulkPayoutOpen, setIsBulkPayoutOpen] = useState(false)

  // Balance updates
  const q = useQuery({
    queryKey: ['overview'],
    queryFn: () => fetchOverview(),
    retry: false,
  })

  if (q.isLoading) {
    return (
      <div className="space-y-4 max-w-5xl mx-auto w-full p-2">
        <Skeleton className="h-40 rounded-[28px]" />
        <div className="grid grid-cols-4 gap-3">
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
          <Skeleton className="h-20 rounded-2xl" />
        </div>
        <Skeleton className="h-28 rounded-[28px]" />
        <Skeleton className="h-36 rounded-[28px]" />
      </div>
    )
  }

  if (q.isError || !q.data) {
    return (
      <div className="max-w-5xl mx-auto w-full p-6 text-center space-y-3">
        <p className="text-rose-500 font-bold">Could not load your wallet right now.</p>
        <button
          onClick={() => void q.refetch()}
          className="text-indigo-600 dark:text-indigo-400 font-semibold text-sm"
        >
          Retry
        </button>
      </div>
    )
  }

  const d = q.data
  const usdtInrRate = d?.usdtInrRate || ''
  // Display only: the ledger total (a string) trimmed to 2 dp. No client math,
  // no JS number holding money (PRD §5.1).
  const totalUsdt = dp2(d?.wallet?.totalUsdt ?? '0')
  const inrEstimate = d?.wallet?.inrEstimate || ''

  const openBillsDestination = (cat?: string) => {
    if (cat === 'recharge') {
      navigate('/customer/utilities/mobile-recharge')
      return
    }
    if (cat === 'dth') {
      navigate('/customer/utilities/dth')
      return
    }
    if (cat === 'gaming') {
      navigate('/customer/game-topup')
      return
    }
    if (cat === 'electricity') {
      navigate('/customer/utilities/electricity')
      return
    }
    if (cat === 'fastag') {
      navigate('/customer/utilities/fastag')
      return
    }
    navigate(cat ? `/customer/utilities?service=${encodeURIComponent(cat)}` : '/customer/utilities')
  }

  // Handle Quick Action Grid clicks
  const handleQuickAction = (actionId: string) => {
    switch (actionId) {
      case 'gaming':
        navigate('/customer/game-topup')
        break
      case 'gifts':
        navigate('/customer/gift-cards')
        break
      case 'bills':
        navigate('/customer/utilities')
        break
      case 'community':
        navigate('/customer/referrals')
        break
      default:
        break
    }
  }

  // Handle Banner action clicks
  const handleBannerAction = (type: 'gaming' | 'bills' | 'gifts' | 'p2p') => {
    if (type === 'gaming') {
      navigate('/customer/game-topup')
    } else if (type === 'gifts') {
      navigate('/customer/gift-cards')
    } else if (type === 'bills') {
      navigate('/customer/utilities')
    } else {
      navigate('/customer/buy')
    }
  }

  return (
    <div className="space-y-3.5 sm:space-y-4 max-w-5xl mx-auto w-full pb-1 overflow-x-clip min-w-0 transition-all">
      {/* View Switcher based on query param: ?tab=menu or Home */}
      {activeTab === 'menu' ? (
        /* ================= 1. FULL SERVICES MENU (SCREENSHOTS 1 & 2) ================= */
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white">All Services</h2>
              <p className="text-xs text-slate-400">Complete catalog of platform utilities & tools</p>
            </div>
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className="px-3 py-1.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 cursor-pointer"
            >
              Back to Home
            </button>
          </div>

          <FullServicesMenu
            onOpenDeposit={() => setIsDepositOpen(true)}
            onOpenBills={(cat) => openBillsDestination(cat)}
            onOpenGifts={() => navigate('/customer/gift-cards')}
            onOpenVirtualCard={() => setIsCardsOpen(true)}
            onOpenCardlessCash={() => setIsCashOpen(true)}
            onOpenReferral={() => navigate('/customer/referrals')}
            onOpenAbout={() => setIsAboutOpen(true)}
            onOpenMerchant={() => setIsMerchantOpen(true)}
            onOpenPayoutApi={() => setIsPayoutApiOpen(true)}
            onOpenGiftCardApi={() => setIsGiftCardApiOpen(true)}
            onOpenBulkPayout={() => setIsBulkPayoutOpen(true)}
          />
        </div>
      ) : (
        /* ================= 3. HOME DASHBOARD (SCREENSHOT 3 EXACT LAYOUT) ================= */
        <div className="space-y-3.5 sm:space-y-4 animate-in fade-in duration-200">
          {/* 1. Total Balance Card (Deposit → at top right, Buy ↓ & Sell Crypto ↑ below) */}
          <TotalAssetsCard
            totalUsdt={totalUsdt}
            inrEstimate={inrEstimate}
            usdtInrRate={usdtInrRate}
            onOpenDeposit={() => setIsDepositOpen(true)}
            onOpenBuy={() => navigate('/customer/buy')}
            onOpenSell={() => navigate('/customer/sell')}
          />

          {/* 2. Quick Action Grid (2 rows x 4 buttons: Wallet, Buy, Gifts, Bills, Offers, Cards, Community, More) */}
          <QuickActionGrid
            onOpenMore={() => setSearchParams({ tab: 'menu' })}
            onAction={handleQuickAction}
          />

          {/* 3. Promotional Banner (Replacing Telegram bot with Mobile Recharge, Bill Payments & Gift Cards) */}
          <PromoBannerCard onOpenAction={handleBannerAction} />

          {/* 4. Instant Bill Pay & Recharge (Mobile, DTH, Electricity) + Top Gift Cards */}
          <QuickUtilitiesSection
            onOpenBills={(cat) => openBillsDestination(cat)}
            onOpenGifts={() => navigate('/customer/gift-cards')}
          />

          {/* 5. Promotional Campaign Banner (Replacing P2P Rates Section) */}
          <PromotionalCampaignBanner
            onOpenReferral={() => navigate('/customer/referrals')}
          />

          {/* 6. Instant UPI & QR Scanner Floating Banner */}
          <div className="rounded-[24px] bg-gradient-to-r from-amber-400/10 via-yellow-400/10 to-orange-400/10 border border-amber-400/25 p-3 min-[380px]:p-3.5 sm:p-4 flex items-center justify-between gap-2.5 min-[380px]:gap-3 shadow-xs">
            <div className="flex items-center gap-2.5 min-[380px]:gap-3 min-w-0 flex-1">
              <div className="w-9 h-9 min-[380px]:w-10 min-[380px]:h-10 rounded-2xl bg-[#f7a83b] text-slate-950 flex items-center justify-center shadow-md shadow-amber-400/20 shrink-0">
                <QrCode className="w-4.5 h-4.5 min-[380px]:w-5 min-[380px]:h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white block leading-snug truncate">
                  Instant UPI & QR Settlements
                </span>
                <span className="text-[10.5px] min-[380px]:text-[11px] text-slate-500 dark:text-slate-400 block leading-tight mt-0.5 line-clamp-2">
                  Scan a merchant QR and pay with USDT
                </span>
              </div>
            </div>
            <Link
              to="/customer/pay/scan"
              className="shrink-0 px-3.5 min-[380px]:px-4 py-2 rounded-full text-[11px] min-[380px]:text-xs font-black bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 transition-all shadow-xs active:scale-95 cursor-pointer whitespace-nowrap"
            >
              Scan QR
            </Link>
          </div>
        </div>
      )}

      {/* ================= INTERACTIVE MODALS ================= */}
      <DepositModal
        isOpen={isDepositOpen}
        onClose={() => setIsDepositOpen(false)}
        onDepositSuccess={() => void q.refetch()}
      />

      <CardlessCashModal
        isOpen={isCashOpen}
        onClose={() => setIsCashOpen(false)}
      />

      <AboutModal
        isOpen={isAboutOpen}
        onClose={() => setIsAboutOpen(false)}
      />

      <BecomeMerchantModal
        isOpen={isMerchantOpen}
        onClose={() => setIsMerchantOpen(false)}
      />

      <PayoutApiModal
        isOpen={isPayoutApiOpen}
        onClose={() => setIsPayoutApiOpen(false)}
      />

      {isGiftCardApiOpen && (
        <GiftCardApiModal
          isOpen
          onClose={() => setIsGiftCardApiOpen(false)}
        />
      )}

      <BulkPayoutModal
        isOpen={isBulkPayoutOpen}
        onClose={() => setIsBulkPayoutOpen(false)}
      />
    </div>
  )
}
