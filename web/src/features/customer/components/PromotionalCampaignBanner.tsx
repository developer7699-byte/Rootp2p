import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  Sparkles,
  ArrowRight,
  Gift,
  Users,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface PromotionalCampaignBannerProps {
  onOpenReferral?: () => void
}

const CAMPAIGNS = [
  {
    id: 'referral',
    badge: '🔥 EXCLUSIVE BONANZA',
    title: 'Invite Friends & Earn up to 500 USDT',
    description: 'Get instant 10% commission on every USDT swap & gift voucher your friends trade.',
    cta: 'Invite Friends Now',
    link: '/customer/gift-cards',
    stats: ['⚡ Instant Credit', '👥 Unlimited', '💰 10% Rebate'],
    rewardValue: '+50',
    rewardUnit: 'USDT',
    rewardSub: 'Per Referral',
    icon: Users,
    cardBg:
      'from-[#fffaf0] via-[#fff3da] to-[#ffe6ba] dark:from-[#191626] dark:via-[#221914] dark:to-[#17121b]',
    border: 'border-amber-300/70 dark:border-amber-500/35',
    badgeBg: 'from-[#f7a83b] to-amber-500 text-slate-950',
    medallionBg: 'from-amber-400 via-[#f7a83b] to-orange-500 shadow-amber-500/35',
  },
  {
    id: 'cashback',
    badge: '🎁 SPECIAL REWARDS',
    title: '5% Instant Cashback on 100+ Brands',
    description: 'Amazon, Flipkart, Swiggy & Free Fire Diamonds delivered in under 60 seconds.',
    cta: 'Explore Vouchers',
    link: '/customer/gift-cards',
    stats: ['🎟️ 100+ Brands', '⚡ Zero Gas Fee', '🔐 Auto PIN'],
    rewardValue: '5%',
    rewardUnit: 'BACK',
    rewardSub: 'All Vouchers',
    icon: Gift,
    cardBg:
      'from-[#fff9f2] via-[#ffeedb] to-[#ffe0c2] dark:from-[#1b1525] dark:via-[#24161a] dark:to-[#15121e]',
    border: 'border-orange-300/70 dark:border-orange-500/35',
    badgeBg: 'from-orange-400 to-[#f7a83b] text-slate-950',
    medallionBg: 'from-orange-400 via-[#f7a83b] to-rose-500 shadow-orange-500/35',
  },
  {
    id: 'zero-fee',
    badge: '⚡ ZERO NETWORK FEES',
    title: 'Zero-Fee Escrow Swaps via UPI',
    description: 'Buy or sell USDT directly with verified merchants. 100% bank escrow protection.',
    cta: 'Trade USDT Now',
    link: '/customer/buy',
    stats: ['🛡️ Bank Escrow', '⚡ <45s Speed', '🏦 UPI & IMPS'],
    rewardValue: '0%',
    rewardUnit: 'FEE',
    rewardSub: 'Direct UPI',
    icon: ShieldCheck,
    cardBg:
      'from-[#fffdf4] via-[#fff5d6] to-[#ffebb3] dark:from-[#121c24] dark:via-[#1c1d14] dark:to-[#131722]',
    border: 'border-amber-300/75 dark:border-amber-500/35',
    badgeBg: 'from-[#f7a83b] to-yellow-400 text-slate-950',
    medallionBg: 'from-amber-400 via-yellow-500 to-emerald-500 shadow-amber-500/35',
  },
] as const

export function PromotionalCampaignBanner({
  onOpenReferral,
}: PromotionalCampaignBannerProps) {
  const [activeIdx, setActiveIdx] = useState(0)
  const [isPaused, setIsPaused] = useState(false)

  // Auto-rotate every 6 seconds when not hovered
  useEffect(() => {
    if (isPaused) return
    const timer = setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % CAMPAIGNS.length)
    }, 6000)
    return () => clearInterval(timer)
  }, [isPaused])

  const cur = CAMPAIGNS[activeIdx]
  const FloatingIcon = cur.icon
  const actionHandler =
    cur.id === 'referral' ? onOpenReferral : undefined

  const handlePrev = () => {
    setActiveIdx((prev) => (prev - 1 + CAMPAIGNS.length) % CAMPAIGNS.length)
  }

  const handleNext = () => {
    setActiveIdx((prev) => (prev + 1) % CAMPAIGNS.length)
  }

  return (
    <div
      className="w-full relative group"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      <div
        className={cn(
          'w-full min-h-[216px] sm:min-h-[226px] rounded-[24px] sm:rounded-[28px] p-4 sm:p-5 border transition-all duration-300 relative overflow-hidden',
          'bg-gradient-to-br shadow-[0_10px_28px_-10px_rgba(247,168,59,0.28)]',
          cur.cardBg,
          cur.border
        )}
      >
        {/* Decorative Diagonal Light Sheen & Radial Glow */}
        <div className="absolute -right-10 -top-10 w-44 h-44 rounded-full bg-[#f7a83b]/20 blur-3xl pointer-events-none" />
        <div className="absolute -left-10 -bottom-12 w-36 h-36 rounded-full bg-amber-300/20 blur-2xl pointer-events-none" />
        <div className="absolute inset-0 bg-[radial-gradient(rgba(247,168,59,0.14)_1px,transparent_1px)] [background-size:18px_18px] opacity-60 pointer-events-none" />

        <div className="relative z-10 flex flex-col justify-between gap-2.5">
          {/* 1. Clean Single-Row Top Bar: Badge + Micro Arrows */}
          <div className="flex items-center justify-between gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 text-[9.5px] min-[380px]:text-[10px] font-black tracking-wider uppercase px-2.5 py-1 rounded-full bg-gradient-to-r shadow-xs whitespace-nowrap',
                cur.badgeBg
              )}
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>{cur.badge}</span>
            </span>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handlePrev}
                className="w-6 h-6 rounded-full bg-white/85 dark:bg-slate-800/80 border border-amber-200/80 dark:border-slate-700/70 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-white hover:scale-105 transition-all cursor-pointer shadow-2xs"
                aria-label="Previous Campaign"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleNext}
                className="w-6 h-6 rounded-full bg-white/85 dark:bg-slate-800/80 border border-amber-200/80 dark:border-slate-700/70 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-white hover:scale-105 transition-all cursor-pointer shadow-2xs"
                aria-label="Next Campaign"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 2. Center Row: Bold Copy on Left + 3D Glowing Medallion on Right */}
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-1 flex-1 min-w-0">
              <h4 className="text-[15px] min-[380px]:text-base sm:text-lg font-black text-slate-950 dark:text-white tracking-tight leading-snug">
                {cur.title}
              </h4>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
                {cur.description}
              </p>
            </div>

            {/* 3D Glowing Reward Medallion */}
            <div className="shrink-0 relative">
              <div
                className={cn(
                  'w-[74px] h-[74px] min-[380px]:w-20 min-[380px]:h-20 rounded-2xl bg-gradient-to-br p-[1.5px] shadow-lg rotate-2 group-hover:rotate-0 transition-transform duration-300',
                  cur.medallionBg
                )}
              >
                <div className="w-full h-full rounded-[14.5px] bg-white/95 dark:bg-[#14192b]/95 backdrop-blur-md flex flex-col items-center justify-center p-1.5 text-center relative overflow-hidden">
                  <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-amber-300/20 to-transparent pointer-events-none" />
                  <div className="w-6 h-6 rounded-full bg-[#f7a83b] text-slate-950 flex items-center justify-center mb-1 shadow-xs">
                    <FloatingIcon className="w-3.5 h-3.5 stroke-[2.5]" />
                  </div>
                  <div className="flex items-baseline justify-center gap-0.5 leading-none">
                    <span className="text-xs min-[380px]:text-sm font-black text-slate-950 dark:text-white font-mono">
                      {cur.rewardValue}
                    </span>
                    <span className="text-[8.5px] font-black text-amber-700 dark:text-amber-300">
                      {cur.rewardUnit}
                    </span>
                  </div>
                  <span className="text-[8px] font-bold text-slate-500 dark:text-slate-400 leading-none mt-1 truncate max-w-full">
                    {cur.rewardSub}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Feature Chips (Single Clean Row on Mobile & Desktop) */}
          <div className="flex flex-wrap items-center gap-1 min-[380px]:gap-1.5">
            {cur.stats.map((s) => (
              <span
                key={s}
                className="text-[9px] min-[380px]:text-[9.5px] font-bold text-slate-700 dark:text-slate-200 bg-white/90 dark:bg-slate-800/85 px-2 min-[380px]:px-2.5 py-0.5 min-[380px]:py-1 rounded-full border border-amber-200/70 dark:border-slate-700/70 shadow-2xs whitespace-nowrap"
              >
                {s}
              </span>
            ))}
          </div>

          {/* 4. CTA Pill & Smooth Pagination Dots */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            {actionHandler ? (
              <button
                type="button"
                onClick={actionHandler}
                className="px-4 py-2 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-sm shadow-amber-500/30 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
              >
                <span>{cur.cta}</span>
                <ArrowRight className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
              </button>
            ) : (
              <Link
                to={cur.link}
                className="px-4 py-2 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-sm shadow-amber-500/30 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
              >
                <span>{cur.cta}</span>
                <ArrowRight className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
              </Link>
            )}

            {/* Smooth Pagination Dots */}
            <div className="flex items-center gap-1.5">
              {CAMPAIGNS.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveIdx(i)}
                  className={cn(
                    'h-1.5 rounded-full transition-all cursor-pointer',
                    i === activeIdx
                      ? 'w-5 bg-[#f7a83b]'
                      : 'w-1.5 bg-amber-900/20 dark:bg-slate-700 hover:bg-amber-900/40'
                  )}
                  aria-label={`Go to slide ${i + 1}`}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
