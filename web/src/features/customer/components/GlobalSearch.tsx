import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueries, useQuery } from '@tanstack/react-query'
import { Search, X, Gift, Smartphone, Zap, Tv, Car, Phone, Gamepad2, Compass } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { UsdtLogo } from '@/components/brand/UsdtLogo'
import { cn } from '@/lib/utils'
import {
  fetchCatalogue,
  isGamingProduct,
  type GiftCardProduct,
} from '@/features/store/store-adapter'
import { brandAsset } from '@/features/store/brand-assets'
import {
  fetchBillers,
  fetchOperators,
  type BillService,
} from '@/features/recharge/recharge-adapter'
import { fetchPlatformRates } from '../rates-adapter'
import { grp2 } from '../wallet-adapter'

interface SearchItem {
  id: string
  title: string
  category: 'Gifts' | 'Games' | 'Bills' | 'Crypto' | 'Pages'
  meta: string
  /** Where the row goes. A brand row lands on the brand, not on its grid. */
  link: string
  logo?: string | null
  /** Overrides the category's default glyph — a DTH brand is not a bill. */
  icon?: LucideIcon
}

/**
 * The three bill services, and what to call the boards behind each.
 *
 * The boards themselves are not typed out here — `GET v1/recharge/billers`
 * serves them, all eighty-eight electricity boards included, so searching
 * BESCOM finds BESCOM.
 */
const BILL_SERVICES: Array<{
  service: BillService
  title: string
  meta: string
  billerMeta: string
  link: string
  icon: LucideIcon
}> = [
  {
    service: 'electricity',
    title: 'Electricity Bill',
    meta: 'Fetch the bill from your board, pay it from USDT',
    billerMeta: 'Electricity board',
    link: '/customer/utilities/electricity',
    icon: Zap,
  },
  {
    service: 'fastag',
    title: 'FASTag Top-up',
    meta: 'Fetch the highway tag, top it up from USDT',
    billerMeta: 'FASTag issuer',
    link: '/customer/utilities/fastag',
    icon: Car,
  },
  {
    service: 'postpaid',
    title: 'Mobile Postpaid Bill',
    meta: 'Fetch the postpaid bill, pay it from USDT',
    billerMeta: 'Postpaid operator',
    link: '/customer/utilities/postpaid',
    icon: Phone,
  },
]

/**
 * Every screen the customer app actually has, so that searching for a place
 * takes you there. The `meta` carries the words someone is likely to type for
 * it — "cash out" for withdraw, "history" for transactions — because it is
 * matched alongside the title.
 */
const DESTINATIONS: SearchItem[] = [
  { id: 'nav-wallet', title: 'Wallet', category: 'Pages', meta: 'Balance, deposits and withdrawals', link: '/customer/wallet' },
  { id: 'nav-deposit', title: 'Deposit USDT', category: 'Pages', meta: 'Add funds, top up, receive on chain', link: '/customer/wallet/deposit' },
  { id: 'nav-withdraw', title: 'Withdraw USDT', category: 'Pages', meta: 'Cash out, send to an external address', link: '/customer/wallet/withdraw' },
  { id: 'nav-send', title: 'Send USDT', category: 'Pages', meta: 'Transfer to another address', link: '/customer/wallet/send' },
  { id: 'nav-receive', title: 'Receive USDT', category: 'Pages', meta: 'Your deposit address and QR', link: '/customer/wallet/receive' },
  { id: 'nav-addresses', title: 'Withdrawal Addresses', category: 'Pages', meta: 'Allowlist, saved wallets', link: '/customer/wallet/addresses' },
  { id: 'nav-buy', title: 'Buy USDT', category: 'Pages', meta: 'P2P purchase with UPI or bank', link: '/customer/buy' },
  { id: 'nav-sell', title: 'Sell USDT', category: 'Pages', meta: 'P2P sale for rupees', link: '/customer/sell' },
  { id: 'nav-orders', title: 'My Orders', category: 'Pages', meta: 'P2P trades and escrow status', link: '/customer/orders' },
  { id: 'nav-transactions', title: 'Transactions', category: 'Pages', meta: 'Statement, ledger history', link: '/customer/transactions' },
  { id: 'nav-gift-orders', title: 'Gift Card Orders', category: 'Pages', meta: 'Voucher codes you have bought', link: '/customer/gift-cards/orders' },
  { id: 'nav-game-orders', title: 'Game Top-up Orders', category: 'Pages', meta: 'Game credits you have bought', link: '/customer/game-topup/orders' },
  { id: 'nav-recharges', title: 'Recharge History', category: 'Pages', meta: 'Past mobile, DTH and bill payments', link: '/customer/utilities/recharges' },
  { id: 'nav-utilities', title: 'Bills & Recharges', category: 'Pages', meta: 'All billers in one place', link: '/customer/utilities' },
  { id: 'nav-notifications', title: 'Notifications', category: 'Pages', meta: 'Alerts and announcements', link: '/customer/notifications' },
  { id: 'nav-support', title: 'Help & Support', category: 'Pages', meta: 'Open a ticket, contact us, FAQ', link: '/customer/support' },
  { id: 'nav-profile', title: 'Profile', category: 'Pages', meta: 'Account, referral code, preferences', link: '/customer/profile' },
  { id: 'nav-security', title: 'Security', category: 'Pages', meta: 'Two-factor, devices, payment methods', link: '/customer/security' },
]

function formatInrShort(value: string): string {
  const formatted = grp2(value)
  return formatted.endsWith('.00') ? formatted.slice(0, -3) : formatted
}

/** The cheapest denomination a customer can actually buy right now. */
function fromPrice(product: GiftCardProduct): string | null {
  const inStock = product.packs.filter((p) => p.inStock)
  if (inStock.length === 0) return null
  const cheapest = inStock.reduce((lo, p) =>
    Number(p.faceValueInr) < Number(lo.faceValueInr) ? p : lo,
  )
  return formatInrShort(cheapest.faceValueInr)
}

/** A title that starts with what was typed beats one that merely contains it. */
function score(item: SearchItem, needle: string): number {
  const title = item.title.toLowerCase()
  if (title.startsWith(needle)) return 0
  if (title.includes(needle)) return 1
  if (item.category.toLowerCase().startsWith(needle)) return 2
  return 3
}

/**
 * The header search.
 *
 * It is the bar itself, not a modal behind one: nothing is rendered until a
 * character is typed, and every row is a destination rather than a category.
 * Searching Flipkart opens the Flipkart voucher, not the voucher grid —
 * `?brand=` is consumed by the gift-card and game screens, and `?op=` by the
 * recharge screen.
 *
 * Every row is something the platform sells or a screen it has, and every
 * figure was served by an API. The list this replaced was seventeen hardcoded
 * rows advertising a 5% Amazon cashback nobody had promised, a ₹91.45 rate
 * nobody had quoted, and Bitcoin and Ethereum desks the platform does not run.
 */
export function GlobalSearch({ className }: { className?: string }) {
  const [query, setQuery] = useState('')
  const boxRef = useRef<HTMLDivElement | null>(null)
  const needle = query.trim().toLowerCase()
  const typing = needle.length > 0

  // Nothing is fetched until a character is typed. The header is mounted on
  // every customer screen, and an idle search bar should cost no requests.
  const catalogue = useQuery({
    queryKey: ['store', 'catalogue'],
    queryFn: fetchCatalogue,
    retry: false,
    staleTime: 60_000,
    enabled: typing,
  })

  const operators = useQuery({
    queryKey: ['recharge', 'operators'],
    queryFn: fetchOperators,
    retry: false,
    staleTime: 60_000,
    enabled: typing,
  })

  const rates = useQuery({
    queryKey: ['platform-rates'],
    queryFn: fetchPlatformRates,
    retry: false,
    enabled: typing,
  })

  // One query per bill service, on the same keys the bill screens use, so a
  // board found here is already cached when the screen it opens asks for it.
  const billerQueries = useQueries({
    queries: BILL_SERVICES.map((svc) => ({
      queryKey: ['recharge', 'billers', svc.service],
      queryFn: () => fetchBillers(svc.service),
      retry: false,
      staleTime: 30 * 60 * 1000,
      enabled: typing,
    })),
  })

  // A click anywhere else, or Escape, puts the bar back to rest.
  useEffect(() => {
    if (!typing) return
    const onPointerDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setQuery('')
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuery('')
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [typing])

  const products = catalogue.data?.products
  const operatorList = operators.data?.operators
  const billerLists = billerQueries.map((q) => q.data)
  const buy = rates.data?.buyInr ?? null
  const sell = rates.data?.sellInr ?? null

  const catalog: SearchItem[] = useMemo(() => {
    const rows: SearchItem[] = []

    for (const p of products ?? []) {
      const from = fromPrice(p)
      if (!from) continue
      const gaming = isGamingProduct(p)
      rows.push({
        id: `product-${p.keyword}`,
        title: p.name,
        category: gaming ? 'Games' : 'Gifts',
        meta: gaming
          ? `From ₹${from}${p.requiresUid ? ` · needs your ${p.uidLabel ?? 'player ID'}` : ''}`
          : `From ₹${from} · instant code`,
        link: `${gaming ? '/customer/game-topup' : '/customer/gift-cards'}?brand=${encodeURIComponent(p.keyword)}`,
        logo: brandAsset(p.keyword).logo,
      })
    }

    for (const op of operatorList ?? []) {
      if (op.service !== 'MOBILE' && op.service !== 'DTH') continue
      const base =
        op.service === 'MOBILE'
          ? '/customer/utilities/mobile-recharge'
          : '/customer/utilities/dth'
      rows.push({
        id: `op-${op.service}-${op.code}`,
        title: op.name,
        category: 'Bills',
        meta: op.service === 'MOBILE' ? 'Mobile prepaid recharge' : 'DTH TV recharge',
        icon: op.service === 'MOBILE' ? Smartphone : Tv,
        link: `${base}?op=${encodeURIComponent(op.code)}`,
      })
    }

    // The row prints the price the platform is quoting, or it does not exist.
    // A dead feed with no admin-typed band leaves both sides null.
    if (buy || sell) {
      rows.push({
        id: 'usdt',
        title: 'Buy / Sell USDT',
        category: 'Crypto',
        meta: [buy ? `Buy ₹${grp2(buy)}` : null, sell ? `Sell ₹${grp2(sell)}` : null]
          .filter(Boolean)
          .join(' · '),
        link: '/customer/buy',
      })
    }

    BILL_SERVICES.forEach((svc, i) => {
      for (const biller of billerLists[i] ?? []) {
        rows.push({
          id: `biller-${svc.service}-${biller.code}`,
          title: biller.name,
          category: 'Bills',
          meta: svc.billerMeta,
          link: `${svc.link}?op=${encodeURIComponent(biller.code)}`,
          icon: svc.icon,
        })
      }
      rows.push({
        id: `svc-${svc.service}`,
        title: svc.title,
        category: 'Bills',
        meta: svc.meta,
        link: svc.link,
        icon: svc.icon,
      })
    })

    return [...rows, ...DESTINATIONS]
    // billerLists is a fresh array each render; its contents are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, operatorList, buy, sell, ...billerLists])

  const matches = useMemo(() => {
    if (!typing) return []
    return catalog
      .filter(
        (item) =>
          item.title.toLowerCase().includes(needle) ||
          item.category.toLowerCase().includes(needle) ||
          item.meta.toLowerCase().includes(needle),
      )
      .sort((a, b) => score(a, needle) - score(b, needle))
  }, [catalog, needle, typing])

  const shown = matches.slice(0, 8)
  const loading =
    typing &&
    (catalogue.isLoading || operators.isLoading || billerQueries.some((q) => q.isLoading))

  return (
    <div ref={boxRef} className={cn('relative', className)}>
      <div
        className={cn(
          'w-full flex items-center gap-1.5 min-[380px]:gap-2 px-2.5 min-[380px]:px-3.5 py-1.5 sm:py-2 rounded-full transition-all duration-200 shadow-xs',
          'bg-slate-100/90 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60',
          'focus-within:border-[#f7a83b]/60 focus-within:bg-white dark:focus-within:bg-slate-800',
        )}
      >
        <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 shrink-0" />
        <input
          type="search"
          role="searchbox"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search vouchers, recharges, pages…"
          aria-label="Search the app"
          className="flex-1 min-w-0 bg-transparent border-0 p-0 text-[11.5px] min-[380px]:text-xs sm:text-sm font-medium tracking-tight text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {typing && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear the search"
            className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Nothing exists below the bar until something has been typed. */}
      {typing && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[60vh] overflow-y-auto">
          {loading ? (
            <p className="p-5 text-center text-[11px] text-slate-400">Searching…</p>
          ) : shown.length === 0 ? (
            <p className="p-5 text-center text-[11px] text-slate-400">
              Nothing on the platform matches “{query.trim()}”.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {shown.map((item) => (
                <Link
                  key={item.id}
                  to={item.link}
                  onClick={() => setQuery('')}
                  className="flex items-center justify-between gap-2 p-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors group"
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                      {item.logo ? (
                        <img src={item.logo} alt="" className="w-6 h-6 object-contain" />
                      ) : (
                        <RowIcon item={item} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-[#d97706] dark:group-hover:text-[#ffd166] transition-colors block truncate">
                        {item.title}
                      </span>
                      <span className="text-[10px] text-slate-400 block truncate">
                        {item.meta}
                      </span>
                    </div>
                  </div>
                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                    {item.category}
                  </span>
                </Link>
              ))}

              {matches.length > shown.length && (
                <p className="p-2.5 text-center text-[10px] text-slate-400">
                  {matches.length - shown.length} more match. Keep typing to narrow it.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function RowIcon({ item }: { item: SearchItem }) {
  if (item.icon) return <item.icon className="w-4 h-4 text-emerald-500" />
  if (item.category === 'Gifts') return <Gift className="w-4 h-4 text-amber-500" />
  if (item.category === 'Games') return <Gamepad2 className="w-4 h-4 text-rose-500" />
  if (item.category === 'Crypto') return <UsdtLogo className="w-5 h-5" />
  return <Compass className="w-4 h-4 text-slate-400" />
}
