import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Crown,
  Gamepad2,
  Gift,
  Landmark,
  ShieldCheck,
  Smartphone,
  Tv,
  Car,
  Zap,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { UsdtLogo } from '@/components/brand/UsdtLogo'

export type PromoBannerType = 'gaming' | 'bills' | 'gifts' | 'p2p'

interface PromoBannerCardProps {
  onOpenAction?: (type: PromoBannerType) => void
}

interface MiniCardItem {
  id: string
  title: string
  sub: string
  bg: string
  border: string
  accent: string
  tilt: string
}

interface BannerSlide {
  id: PromoBannerType
  imageUrl?: string
  tagline: string
  topPills: string[]
  headline: string
  accentLine: string
  subline: string
  cta: string
  link: string
  themeGlow: string
  accentText: string
  ctaGradient: string
  bottomChips: string[]
  cards: MiniCardItem[]
}

const BANNER_SLIDES: BannerSlide[] = [
  {
    id: 'gaming',
    imageUrl: '/banners/game-topup.jpg',
    tagline: 'Play • Top-Up • Enjoy',
    topPills: ['⚡ Instant', '🛡️ 100% Safe'],
    headline: 'GAME TOP-UP',
    accentLine: 'Made Easy!',
    subline: 'Top Up Your Favourite Games on RootP2P',
    cta: 'Top Up Now',
    link: '/customer/game-topup',
    themeGlow:
      'from-[#09051f] via-[#1b0e48] to-[#0a0826] border-purple-500/45 shadow-[0_14px_34px_-8px_rgba(124,58,237,0.5)]',
    accentText: 'from-fuchsia-300 via-pink-200 to-amber-200',
    ctaGradient: 'from-violet-600 via-fuchsia-600 to-purple-600 shadow-fuchsia-500/40',
    bottomChips: ['🚀 Fast', '🏷️ Best Price'],
    cards: [
      {
        id: 'psn',
        title: 'PlayStation',
        sub: 'PSN Wallet',
        bg: 'from-blue-600/95 via-blue-700/90 to-indigo-950/95',
        border: 'border-blue-400/60',
        accent: 'text-blue-200',
        tilt: '-rotate-6 translate-y-1',
      },
      {
        id: 'steam',
        title: 'STEAM',
        sub: 'PC Keys',
        bg: 'from-slate-700/95 via-sky-900/85 to-slate-950/95',
        border: 'border-cyan-400/55',
        accent: 'text-cyan-200',
        tilt: '-rotate-2 -translate-y-0.5',
      },
      {
        id: 'xbox',
        title: 'XBOX',
        sub: 'Game Pass',
        bg: 'from-emerald-500/90 via-emerald-700/90 to-emerald-950/95',
        border: 'border-emerald-400/60',
        accent: 'text-emerald-200',
        tilt: 'rotate-2 -translate-y-0.5',
      },
      {
        id: 'roblox',
        title: 'ROBLOX',
        sub: 'Robux PIN',
        bg: 'from-zinc-800/95 via-neutral-900/95 to-black/95',
        border: 'border-rose-400/55',
        accent: 'text-rose-200',
        tilt: 'rotate-6 translate-y-1',
      },
    ],
  },
  {
    id: 'bills',
    tagline: 'Pay • Recharge • Save',
    topPills: ['⚡ Instant BBPS', 'Live billers'],
    headline: 'UTILITY BILLS',
    accentLine: 'Made Easy!',
    subline: 'Mobile, Electricity, DTH and FASTag via USDT',
    cta: 'Pay Bills Now',
    link: '/customer/utilities',
    themeGlow:
      'from-[#071628] via-[#0e284d] to-[#081226] border-amber-400/45 shadow-[0_14px_34px_-8px_rgba(247,168,59,0.38)]',
    accentText: 'from-amber-200 via-yellow-300 to-orange-300',
    ctaGradient: 'from-[#f7a83b] via-amber-500 to-orange-500 shadow-amber-500/35 !text-slate-950',
    bottomChips: ['📱 All Networks', '⚡ 24/7 Auto'],
    cards: [
      {
        id: 'mobile',
        title: 'Mobile 5G',
        sub: 'Jio • Airtel',
        bg: 'from-amber-500/90 via-orange-600/85 to-orange-950/95',
        border: 'border-amber-300/60',
        accent: 'text-amber-200',
        tilt: '-rotate-6 translate-y-1',
      },
      {
        id: 'power',
        title: 'Power',
        sub: 'BBPS Bills',
        bg: 'from-yellow-500/85 via-amber-600/85 to-amber-950/95',
        border: 'border-yellow-300/60',
        accent: 'text-yellow-100',
        tilt: '-rotate-2 -translate-y-0.5',
      },
      {
        id: 'dth',
        title: 'DTH TV',
        sub: 'HD Packs',
        bg: 'from-sky-500/90 via-blue-700/85 to-blue-950/95',
        border: 'border-sky-300/60',
        accent: 'text-sky-200',
        tilt: 'rotate-2 -translate-y-0.5',
      },
      {
        id: 'fastag',
        title: 'FASTag',
        sub: 'Toll recharge',
        bg: 'from-indigo-500/90 via-violet-700/85 to-indigo-950/95',
        border: 'border-indigo-300/60',
        accent: 'text-indigo-200',
        tilt: 'rotate-6 translate-y-1',
      },
    ],
  },
  {
    id: 'gifts',
    tagline: 'Shop • Gift • Save',
    topPills: ['Live catalogue', 'Sealed PIN'],
    headline: 'GIFT CARDS',
    accentLine: 'Instant PIN!',
    subline: 'Amazon, Flipkart, Swiggy & More in Seconds',
    cta: 'Explore Cards',
    link: '/customer/gift-cards',
    themeGlow:
      'from-[#1a0928] via-[#32114b] to-[#120822] border-pink-400/40 shadow-[0_14px_34px_-8px_rgba(236,72,153,0.4)]',
    accentText: 'from-amber-200 via-pink-200 to-rose-300',
    ctaGradient: 'from-amber-400 via-orange-500 to-rose-500 shadow-orange-500/35',
    bottomChips: ['🔐 Sealed PIN', 'Live stock'],
    cards: [
      {
        id: 'amazon',
        title: 'Amazon',
        sub: 'Gift card',
        bg: 'from-amber-500/90 via-amber-700/90 to-stone-950/95',
        border: 'border-amber-300/60',
        accent: 'text-amber-200',
        tilt: '-rotate-6 translate-y-1',
      },
      {
        id: 'flipkart',
        title: 'Flipkart',
        sub: 'Gift card',
        bg: 'from-blue-500/90 via-blue-700/90 to-indigo-950/95',
        border: 'border-blue-300/60',
        accent: 'text-blue-200',
        tilt: '-rotate-2 -translate-y-0.5',
      },
      {
        id: 'swiggy',
        title: 'Swiggy',
        sub: 'Gift card',
        bg: 'from-orange-500/90 via-red-600/85 to-red-950/95',
        border: 'border-orange-300/60',
        accent: 'text-orange-200',
        tilt: 'rotate-2 -translate-y-0.5',
      },
      {
        id: 'gplay',
        title: 'G-Play',
        sub: 'Instant PIN',
        bg: 'from-emerald-500/90 via-teal-700/90 to-teal-950/95',
        border: 'border-emerald-300/60',
        accent: 'text-emerald-200',
        tilt: 'rotate-6 translate-y-1',
      },
    ],
  },
  {
    id: 'p2p',
    tagline: 'Buy • Sell • Settle',
    topPills: ['Live quote', '🛡️ Escrow'],
    headline: 'P2P SWAPS',
    accentLine: 'Buy or sell USDT',
    subline: 'Merchant match • UPI and bank rails',
    cta: 'Trade USDT',
    link: '/customer/buy',
    themeGlow:
      'from-[#051c1b] via-[#0b3135] to-[#081326] border-emerald-400/45 shadow-[0_14px_34px_-8px_rgba(16,185,129,0.4)]',
    accentText: 'from-emerald-200 via-teal-200 to-amber-200',
    ctaGradient: 'from-emerald-500 via-teal-500 to-cyan-600 shadow-emerald-500/35',
    bottomChips: ['🏦 UPI / IMPS', '🛡️ Escrow'],
    cards: [
      {
        id: 'usdt',
        title: 'USDT',
        sub: 'BEP20 Pool',
        bg: 'from-emerald-500/90 via-emerald-700/90 to-emerald-950/95',
        border: 'border-emerald-300/60',
        accent: 'text-emerald-200',
        tilt: '-rotate-6 translate-y-1',
      },
      {
        id: 'upi',
        title: 'UPI Pay',
        sub: 'Instant Rail',
        bg: 'from-violet-500/90 via-indigo-700/90 to-indigo-950/95',
        border: 'border-violet-300/60',
        accent: 'text-violet-200',
        tilt: '-rotate-2 -translate-y-0.5',
      },
      {
        id: 'escrow',
        title: 'Escrow',
        sub: '100% Safe',
        bg: 'from-cyan-500/90 via-cyan-700/90 to-slate-950/95',
        border: 'border-cyan-300/60',
        accent: 'text-cyan-200',
        tilt: 'rotate-2 -translate-y-0.5',
      },
      {
        id: 'inr',
        title: 'INR Bank',
        sub: 'IMPS / RTGS',
        bg: 'from-amber-500/90 via-amber-700/90 to-amber-950/95',
        border: 'border-amber-300/60',
        accent: 'text-amber-200',
        tilt: 'rotate-6 translate-y-1',
      },
    ],
  },
]

const BRAND_LOGO_MAP: Record<string, string> = {
  psn: '/brands/playstation.svg',
  steam: '/brands/steam-wallet.svg',
  xbox: '/brands/xbox.svg',
  roblox: '/brands/roblox.svg',
  flipkart: '/brands/flipkart.svg',
  swiggy: '/brands/swiggy.svg',
  gplay: '/brands/google-play.svg',
  myntra: '/brands/myntra.svg',
  zomato: '/brands/zomato.svg',
}

function MiniCardBadge({ id }: { id: string }) {
  const brandLogo = BRAND_LOGO_MAP[id]
  if (brandLogo) {
    return (
      <div className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-lg bg-white shadow-xs p-0.5 mx-auto mb-1 flex items-center justify-center">
        <img src={brandLogo} alt="" className="w-full h-full object-contain" />
      </div>
    )
  }

  switch (id) {
    case 'amazon':
      return (
        <div className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-lg bg-white shadow-xs p-0.5 mx-auto mb-1 flex items-center justify-center">
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none">
            <path
              d="M15.2 13.7c-.2.2-.5.2-.7 0-.9-.7-1.1-1.1-1.6-1.8-1.5 1.6-2.6 2-4.6 2-2.3 0-4.2-1.4-4.2-4.3 0-2.2 1.2-3.8 3-4.5 1.5-.7 3.7-.8 5.3-1V8c0-.7.1-1.6-.4-2.2-.4-.6-1.1-.8-1.7-.8-1.2 0-2.3.6-2.6 1.9-.1.3-.3.5-.6.5l-2.3-.3c-.2-.1-.5-.3-.4-.6C5 4.2 7.2 3.2 9.4 3.2c1.2 0 2.7.3 3.7 1.2 1.2 1.1 1.1 2.6 1.1 4.2v3.8c0 1.1.5 1.6.9 2.3.2.2.2.5 0 .7l-.9.3zm-2.8-4.7c0-1.2 0-2.2-.6-3.1-.5-.7-1.2-1-2-1-1.1 0-1.8.8-1.8 2 0 1.5 1.1 1.9 2.2 1.9.8 0 1.6-.1 2.2-.3v.5z"
              fill="#111827"
            />
            <path
              d="M4.2 16.5c2.5 1.8 6 2.8 9.2 2.8 2.6 0 5.3-.8 7.3-2.1.4-.2.7.2.4.5-2.1 1.9-5.2 3-8.3 3-3.5 0-7-1.3-9.2-3.5-.3-.3 0-.9.6-.7z"
              fill="#FF9900"
            />
            <path
              d="M19.8 16.1c-.4-.5-2.5-.2-3.4-.1-.3 0-.3-.2-.1-.4 1.7-1.2 4.4-.8 4.7-.5.3.4-.1 3.1-1.6 4.4-.2.2-.5.1-.4-.2.4-.9 1.1-2.8.8-3.2z"
              fill="#FF9900"
            />
          </svg>
        </div>
      )
    case 'usdt':
      return (
        <div className="mx-auto mb-1 flex justify-center">
          <UsdtLogo className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-full ring-1 ring-white/40 shadow-xs" />
        </div>
      )
    case 'upi':
      return (
        <span className="inline-flex items-center justify-center px-1.5 h-5 min-[380px]:h-6 rounded-lg bg-white text-[8.5px] font-black tracking-tight text-indigo-900 mx-auto mb-1 shadow-xs">
          UPI
        </span>
      )
    case 'escrow':
      return (
        <div className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-lg bg-white/15 mx-auto mb-1 flex items-center justify-center">
          <ShieldCheck className="w-3.5 h-3.5 text-cyan-200" />
        </div>
      )
    case 'inr':
      return (
        <div className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-lg bg-white/15 mx-auto mb-1 flex items-center justify-center">
          <Landmark className="w-3.5 h-3.5 text-amber-200" />
        </div>
      )
    case 'mobile':
      return (
        <div className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-lg bg-white/15 mx-auto mb-1 flex items-center justify-center">
          <Smartphone className="w-3.5 h-3.5 text-amber-100" />
        </div>
      )
    case 'power':
      return (
        <div className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-lg bg-white/15 mx-auto mb-1 flex items-center justify-center">
          <Zap className="w-3.5 h-3.5 text-yellow-100" />
        </div>
      )
    case 'dth':
      return (
        <div className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-lg bg-white/15 mx-auto mb-1 flex items-center justify-center">
          <Tv className="w-3.5 h-3.5 text-sky-100" />
        </div>
      )
    case 'fastag':
      return (
        <div className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 rounded-lg bg-white/15 mx-auto mb-1 flex items-center justify-center">
          <Car className="w-3.5 h-3.5 text-indigo-100" />
        </div>
      )
    default:
      return (
        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-white/15 text-[9px] font-black text-white mx-auto mb-1">
          ★
        </span>
      )
  }
}

function SlideArtworkIcon({ id }: { id: PromoBannerType }) {
  switch (id) {
    case 'gaming':
      return <Gamepad2 className="w-3.5 h-3.5 text-fuchsia-300 shrink-0" />
    case 'bills':
      return <Zap className="w-3.5 h-3.5 text-amber-300 shrink-0" />
    case 'gifts':
      return <Gift className="w-3.5 h-3.5 text-pink-300 shrink-0" />
    case 'p2p':
      return <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
  }
}

export function PromoBannerCard({ onOpenAction }: PromoBannerCardProps) {
  const [currentIdx, setCurrentIdx] = useState(0)
  const [isPaused, setIsPaused] = useState(false)
  const [customImgFailed, setCustomImgFailed] = useState<Record<string, boolean>>({})

  // Auto-rotate every 5.5s when not paused
  useEffect(() => {
    if (isPaused) return
    const timer = setInterval(() => {
      setCurrentIdx((prev) => (prev + 1) % BANNER_SLIDES.length)
    }, 5500)
    return () => clearInterval(timer)
  }, [isPaused])

  const current = BANNER_SLIDES[currentIdx]
  const showStaticImage = Boolean(current.imageUrl && !customImgFailed[current.id])

  const handlePrev = () => {
    setCurrentIdx((prev) => (prev - 1 + BANNER_SLIDES.length) % BANNER_SLIDES.length)
  }

  const handleNext = () => {
    setCurrentIdx((prev) => (prev + 1) % BANNER_SLIDES.length)
  }

  const ctaButton = (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2.5 min-[380px]:px-3.5 py-1.5 rounded-full bg-gradient-to-r text-white font-black text-[10px] min-[380px]:text-[11.5px] shadow-md transition-all group-hover/cta:scale-105 active:scale-95 whitespace-nowrap',
        current.ctaGradient
      )}
    >
      <span>{current.cta}</span>
      <ArrowRight className="w-3 h-3 stroke-[2.6]" />
    </span>
  )

  return (
    <div
      className="w-full relative group"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      <div
        className={cn(
          'w-full rounded-[24px] sm:rounded-[28px] border relative overflow-hidden transition-all duration-300',
          'bg-gradient-to-br text-white',
          current.themeGlow
        )}
      >
        {showStaticImage ? (
          /* Exact Uploaded Graphic Banner for Slide 1 (clickable CTA + clean overlay controls) */
          <div className="relative w-full h-[196px] min-[380px]:h-[212px] sm:h-[222px]">
            <img
              src={current.imageUrl}
              alt={`${current.headline} - ${current.accentLine}`}
              onError={() =>
                setCustomImgFailed((prev) => ({ ...prev, [current.id]: true }))
              }
              className="w-full h-full object-cover object-center select-none"
            />
            {/* Click overlay so tapping banner triggers action */}
            {onOpenAction ? (
              <button
                type="button"
                onClick={() => onOpenAction(current.id)}
                className="absolute inset-0 z-10 cursor-pointer focus:outline-none"
                aria-label={current.cta}
              />
            ) : (
              <Link
                to={current.link}
                className="absolute inset-0 z-10"
                aria-label={current.cta}
              />
            )}
          </div>
        ) : (
          /* Custom High-Impact 3D Graphic Layer Matching Uploaded Game Top-Up Aesthetic */
          <div className="relative min-h-[218px] min-[380px]:min-h-[224px] sm:min-h-[228px] p-3.5 min-[380px]:p-4 sm:p-5 flex flex-col justify-between gap-2 overflow-hidden">
            {/* Ambient Neon Radial Lights & Electric Energy Streaks */}
            <div className="absolute -top-12 -left-10 w-44 h-44 rounded-full bg-purple-500/30 blur-3xl pointer-events-none" />
            <div className="absolute -bottom-12 -right-10 w-48 h-48 rounded-full bg-fuchsia-500/20 blur-3xl pointer-events-none" />
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-56 h-20 bg-indigo-500/20 blur-2xl rotate-[-6deg] pointer-events-none" />
            <div className="absolute inset-0 opacity-15 bg-[radial-gradient(#ffffff_1px,transparent_1px)] [background-size:16px_16px] pointer-events-none" />

            {/* Real Tether (USDT) Coin Stack (bottom-left inside frame cleanly) */}
            <div className="hidden min-[390px]:flex items-center absolute bottom-2 left-2.5 opacity-95 pointer-events-none">
              <UsdtLogo className="w-5 h-5 rounded-full shadow-md ring-1 ring-white/40 relative z-10" />
              <UsdtLogo className="w-4 h-4 rounded-full -ml-2 mt-1 opacity-80 shadow-sm ring-1 ring-white/25" />
            </div>

            {/* 1. Top Branding + Trust Pills */}
            <div className="relative z-10 flex items-center justify-between gap-1.5 flex-wrap">
              <div className="flex items-center gap-1.5 min-w-0">
                <img
                  src="/rootp2p-icon.jpg?v=2"
                  alt="RootP2P"
                  className="w-6 h-6 rounded-lg object-cover shadow-sm border border-orange-300/50 shrink-0"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-black tracking-tight text-white leading-none">
                      Root<span className="text-orange-400">P2P</span>
                    </span>
                    <SlideArtworkIcon id={current.id} />
                  </div>
                  <span className="text-[8.5px] text-slate-300/90 font-medium block leading-tight truncate">
                    {current.tagline}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {current.topPills.map((pill) => (
                  <span
                    key={pill}
                    className="text-[8.5px] min-[380px]:text-[9px] font-bold px-2 py-0.5 rounded-full bg-white/10 border border-white/20 backdrop-blur-md text-slate-100 whitespace-nowrap"
                  >
                    {pill}
                  </span>
                ))}
              </div>
            </div>

            {/* 2. Center Tilted Brand Cards + Bold 3D Headline */}
            <div className="relative z-10 space-y-2 py-0.5">
              {/* 4 Tilted Visual Feature Cards with Gloss Sheen & Icons */}
              <div className="grid grid-cols-4 gap-1 min-[380px]:gap-2">
                {current.cards.map((card) => (
                  <div
                    key={card.title}
                    className={cn(
                      'relative overflow-hidden rounded-xl bg-gradient-to-b border px-1 py-1.5 min-[380px]:py-2 text-center shadow-lg transition-transform duration-300 group-hover:scale-[1.03]',
                      card.bg,
                      card.border,
                      card.tilt
                    )}
                  >
                    <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/15 to-transparent pointer-events-none" />
                    <MiniCardBadge id={card.id} />
                    <span className="block text-[9px] min-[390px]:text-[10px] font-black tracking-tight text-white truncate">
                      {card.title}
                    </span>
                    <span className={cn('block text-[7.5px] min-[390px]:text-[8px] font-semibold truncate mt-0.5', card.accent)}>
                      {card.sub}
                    </span>
                  </div>
                ))}
              </div>

              {/* Center Bold Metallic Headline */}
              <div className="text-center pt-1 px-1">
                <h4 className="text-[14.5px] min-[380px]:text-[16.5px] sm:text-xl font-black tracking-tight leading-snug text-white drop-shadow-[0_3px_12px_rgba(0,0,0,0.75)]">
                  {current.headline}{' '}
                  <span
                    className={cn(
                      'inline-block pr-1.5 bg-gradient-to-r bg-clip-text text-transparent font-black italic',
                      current.accentText
                    )}
                  >
                    {current.accentLine}
                  </span>
                </h4>
                <p className="text-[9px] min-[380px]:text-[10px] text-slate-300/90 font-medium mt-1 leading-snug line-clamp-1 px-1">
                  — {current.subline} —
                </p>
              </div>
            </div>

            {/* 3. Bottom Chips + Glossy CTA Button (Always Single Clean Row) */}
            <div className="relative z-10 flex items-center justify-between gap-1.5 pt-1 min-[390px]:pl-6">
              <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                {current.bottomChips.map((chip, idx) => (
                  <span
                    key={chip}
                    className={cn(
                      'text-[7.5px] min-[380px]:text-[8.5px] font-bold px-1.5 min-[380px]:px-2 py-0.5 rounded-lg bg-white/10 border border-white/15 text-slate-100 whitespace-nowrap truncate',
                      idx > 0 ? 'hidden min-[350px]:inline-flex shrink' : 'shrink-0'
                    )}
                  >
                    {chip}
                  </span>
                ))}
              </div>

              {onOpenAction ? (
                <button
                  type="button"
                  onClick={() => onOpenAction(current.id)}
                  className="group/cta shrink-0 cursor-pointer focus:outline-none"
                >
                  {ctaButton}
                </button>
              ) : (
                <Link to={current.link} className="group/cta shrink-0">
                  {ctaButton}
                </Link>
              )}
            </div>
          </div>
        )}

        {/* Micro Left/Right Slide Arrows */}
        <button
          type="button"
          onClick={handlePrev}
          aria-label="Previous banner"
          className="absolute left-1.5 top-1/2 -translate-y-1/2 z-20 w-6 h-6 rounded-full bg-black/45 hover:bg-black/70 border border-white/20 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleNext}
          aria-label="Next banner"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 z-20 w-6 h-6 rounded-full bg-black/45 hover:bg-black/70 border border-white/20 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Crisp Centered Dots Indicator Below Banner */}
      <div className="flex items-center justify-center gap-1.5 pt-2">
        {BANNER_SLIDES.map((s, idx) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setCurrentIdx(idx)}
            className={cn(
              'h-1.5 rounded-full transition-all cursor-pointer',
              idx === currentIdx
                ? 'w-5 bg-[#f7a83b]'
                : 'w-1.5 bg-slate-300 dark:bg-slate-700 hover:bg-slate-400'
            )}
            aria-label={`Go to ${s.headline}`}
          />
        ))}
      </div>
    </div>
  )
}
