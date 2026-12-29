import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Gamepad2,
  Loader2,
  Receipt,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { Button } from '@/components/ui/button'
import { newIdempotencyKey } from '@/lib/idempotency'
import { cn } from '@/lib/utils'
import { t } from '@/lib/copy'
import {
  fetchCatalogue,
  fetchMyVouchers,
  formatOrderDateTime,
  formatVoucherExpiry,
  isGamingProduct,
  maxDiscountPercent,
  packDiscountPercent,
  PriceChangedError,
  revealVoucher,
  type Catalogue,
  type GiftCardOrder,
  type GiftCardPack,
  type GiftCardProduct,
} from '../store/store-adapter'
import { brandAsset } from '../store/brand-assets'
import { VoucherProcessingTimer } from './components/VoucherProcessingTimer'
import { QuantityStepper } from './components/QuantityStepper'
import { clampStoreQty, multiplyInr, multiplyUsdt } from '../store/quantity-price'
import { placeStoreOrders } from '../store/place-store-orders'
import { PullToRefresh } from './components/PullToRefresh'
import { dp2, grp2 } from './wallet-adapter'

type Step = 'select' | 'confirm' | 'success'
type Quote = { priceInr: string; usdt: string }

const CATALOGUE_KEY = ['store', 'catalogue'] as const
const TERMINAL_STATUSES: GiftCardOrder['status'][] = ['COMPLETED', 'FAILED', 'MANUAL_REVIEW']

function minPriceInr(packs: GiftCardPack[]): string | null {
  const available = packs.filter((p) => p.inStock)
  return available.length > 0 ? available[0].priceInr : null
}

function formatInrCompact(value: string): string {
  return value.endsWith('.00') ? value.slice(0, -3) : value
}

export function GameTopupPage() {
  const qc = useQueryClient()
  const catalogue = useQuery({
    queryKey: CATALOGUE_KEY,
    queryFn: fetchCatalogue,
    retry: false,
  })

  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null)
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [uidInput, setUidInput] = useState('')
  const [uidError, setUidError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [step, setStep] = useState<Step>('select')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [priceNotice, setPriceNotice] = useState<string | null>(null)
  const [buyError, setBuyError] = useState<string | null>(null)
  const [order, setOrder] = useState<GiftCardOrder | null>(null)
  const [placedOrders, setPlacedOrders] = useState<GiftCardOrder[]>([])
  const [batchNote, setBatchNote] = useState<string | null>(null)
  const [quantity, setQuantity] = useState(1)
  const [batchBuying, setBatchBuying] = useState(false)
  const [batchProgress, setBatchProgress] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const keysRef = useRef<string[]>([newIdempotencyKey()])
  const keyOptionRef = useRef<string | null>(null)
  function keysFor(optionId: string, qty: number): string[] {
    const count = clampStoreQty(qty)
    if (keyOptionRef.current !== null && keyOptionRef.current !== optionId) {
      keysRef.current = []
    }
    keyOptionRef.current = optionId
    while (keysRef.current.length < count) keysRef.current.push(newIdempotencyKey())
    return keysRef.current.slice(0, count)
  }
  function rotateKey() {
    keysRef.current = [newIdempotencyKey()]
    keyOptionRef.current = null
  }

  const allProducts = catalogue.data?.products ?? []
  const gamingProducts = useMemo(
    () => allProducts.filter(isGamingProduct),
    [allProducts],
  )

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = gamingProducts.filter((p) => {
      if (!q) return true
      return (
        p.name.toLowerCase().includes(q) ||
        p.keyword.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      )
    })
    return [...list].sort((a, b) => {
      const aStock = a.packs.some((pack) => pack.inStock) ? 1 : 0
      const bStock = b.packs.some((pack) => pack.inStock) ? 1 : 0
      if (bStock !== aStock) return bStock - aStock
      return (b.requiresUid ? 1 : 0) - (a.requiresUid ? 1 : 0)
    })
  }, [gamingProducts, searchQuery])

  const inStockCount = useMemo(
    () => filteredGames.filter((p) => p.packs.some((pack) => pack.inStock)).length,
    [filteredGames],
  )

  const selectedProduct =
    gamingProducts.find((p) => p.productId === selectedProductId) ?? gamingProducts[0] ?? null
  const inStockPacks: GiftCardPack[] = selectedProduct?.packs.filter((p) => p.inStock) ?? []
  const selectedPack =
    inStockPacks.find((p) => p.optionId === selectedOptionId) ?? inStockPacks[0] ?? null

  useEffect(() => {
    if (!selectedProduct) return
    const packs = selectedProduct.packs.filter((p) => p.inStock)
    if (packs.length > 0 && !packs.some((p) => p.optionId === selectedOptionId)) {
      setSelectedOptionId(packs[0].optionId)
    }
  }, [selectedProduct, selectedOptionId])

  useEffect(() => {
    if (!isModalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !batchBuying) closeModal()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isModalOpen, batchBuying])

  const orderId = order?.id ?? null
  const orderStatus = useQuery({
    queryKey: ['store', 'order-status', orderId],
    queryFn: async () => {
      const mine = await fetchMyVouchers()
      return mine.find((o) => o.id === orderId) ?? order!
    },
    enabled: isModalOpen && step === 'success' && !!orderId,
    initialData: order ?? undefined,
    refetchInterval: (q) => {
      const status = q.state.data?.status
      return status && !TERMINAL_STATUSES.includes(status) ? 2000 : false
    },
  })
  const currentOrder = orderStatus.data ?? order
  // Gate strictly on server `hasCode`, never `gamingUid` — Rooter sells
  // free-fire-diamonds as a redeem code while still asking for a UID.
  const isTopup =
    currentOrder?.status === 'COMPLETED' && !currentOrder?.hasCode
  const code = useQuery({
    queryKey: ['store', 'voucher-code', orderId],
    queryFn: () => revealVoucher(orderId!),
    enabled:
      isModalOpen &&
      step === 'success' &&
      currentOrder?.status === 'COMPLETED' &&
      !isTopup,
    retry: false,
  })

  const reachability = catalogue.data?.reachability
  const rateAvailable = selectedPack?.usdtAmount != null
  const qty = clampStoreQty(quantity)
  const payableInr = selectedPack ? multiplyInr(selectedPack.priceInr, qty) : null
  const payableUsdt = selectedPack?.usdtAmount ? multiplyUsdt(selectedPack.usdtAmount, qty) : null
  const canBuy = reachability === 'OK' && selectedPack != null && rateAvailable && !batchBuying

  function openGameModal(product: GiftCardProduct) {
    setSelectedProductId(product.productId)
    const firstPack = product.packs.find((p) => p.inStock) ?? null
    setSelectedOptionId(firstPack?.optionId ?? null)
    setUidInput(product.lastGamingUid ?? '')
    setUidError(null)
    setStep('select')
    setQuote(null)
    setPriceNotice(null)
    setBuyError(null)
    setOrder(null)
    setPlacedOrders([])
    setBatchNote(null)
    setQuantity(1)
    setCopied(false)
    setIsModalOpen(true)
  }

  /** `?brand=<keyword>` opens that game's modal once. See GiftCardsPage. */
  useEffect(() => {
    const brand = searchParams.get('brand')
    if (!brand) return
    const match = gamingProducts.find(
      (p) => p.keyword.toLowerCase() === brand.toLowerCase(),
    )
    if (!match) return
    openGameModal(match)
    const next = new URLSearchParams(searchParams)
    next.delete('brand')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, gamingProducts, setSearchParams])

  function closeModal() {
    setIsModalOpen(false)
    setUidInput('')
    setUidError(null)
    setStep('select')
    setQuote(null)
    setPriceNotice(null)
    setBuyError(null)
    setOrder(null)
    setPlacedOrders([])
    setBatchNote(null)
    setQuantity(1)
    setBatchBuying(false)
    setBatchProgress(null)
    setCopied(false)
  }

  async function quoteAfterPriceChange(
    optionId: string,
    err: PriceChangedError,
    shown: Quote,
  ): Promise<Quote> {
    if (err.newPriceInr && err.newUsdt) {
      return { priceInr: err.newPriceInr, usdt: err.newUsdt }
    }
    await qc.invalidateQueries({ queryKey: CATALOGUE_KEY })
    const fresh = qc.getQueryData<Catalogue>(CATALOGUE_KEY)
    const pack = fresh?.products.flatMap((p) => p.packs).find((p) => p.optionId === optionId)
    if (pack?.usdtAmount) {
      return { priceInr: pack.priceInr, usdt: pack.usdtAmount }
    }
    return {
      priceInr: err.newPriceInr ?? shown.priceInr,
      usdt: err.newUsdt ?? shown.usdt,
    }
  }

  async function handleBuyTap() {
    if (!selectedPack || !canBuy || !selectedPack.usdtAmount) return
    const pack = selectedPack
    const shownUsdt = pack.usdtAmount as string
    setBuyError(null)

    if (selectedProduct?.requiresUid) {
      const uid = uidInput.trim()
      if (!uid) {
        setUidError(`Enter your ${selectedProduct.uidLabel ?? 'Player ID'} first.`)
        return
      }
      setUidError(null)
      setQuote({ priceInr: pack.priceInr, usdt: shownUsdt })
      setStep('confirm')
      return
    }

    await placeShownOrders(pack.optionId, { priceInr: pack.priceInr, usdt: shownUsdt })
  }

  async function placeShownOrders(optionId: string, shown: Quote) {
    setBatchBuying(true)
    setBatchProgress(qty > 1 ? `Buying 1 of ${qty}` : null)
    try {
      const { orders, error } = await placeStoreOrders(
        {
          optionId,
          shownPriceInr: shown.priceInr,
          shownUsdt: shown.usdt,
          ...(selectedProduct?.requiresUid ? { gamingUid: uidInput.trim() } : {}),
        },
        keysFor(optionId, qty),
        (placed, total) => {
          if (total > 1) setBatchProgress(`Buying ${Math.min(placed + 1, total)} of ${total}`)
        },
      )
      if (orders.length > 0) {
        rotateKey()
        await qc.invalidateQueries({ queryKey: ['store', 'orders'] })
        setPlacedOrders(orders)
        setOrder(orders[0])
        setBatchNote(
          error
            ? `${orders.length} of ${qty} bought. ${error instanceof Error ? error.message : 'The rest were not charged.'}`
            : null,
        )
        setStep('success')
        return
      }
      if (error instanceof PriceChangedError) {
        rotateKey()
        setQuote(await quoteAfterPriceChange(optionId, error, shown))
        setPriceNotice(
          step === 'confirm'
            ? 'Price moved again. Confirm the updated rate to continue.'
            : 'Price moved while you were choosing. Review the updated rate before confirming.',
        )
        setStep('confirm')
        return
      }
      setBuyError(error instanceof Error ? error.message : 'Top-up failed. Please try again.')
    } finally {
      setBatchBuying(false)
      setBatchProgress(null)
    }
  }

  async function handleConfirmTap() {
    if (!selectedPack || !quote || !canBuy) return
    setBuyError(null)
    await placeShownOrders(selectedPack.optionId, quote)
  }

  const handleCopy = () => {
    if (!code.data) return
    navigator.clipboard?.writeText(code.data.code)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const selectedAsset = selectedProduct ? brandAsset(selectedProduct.keyword) : null

  return (
    <PullToRefresh onRefresh={() => catalogue.refetch()}>
    <div className="space-y-4 max-w-xl mx-auto w-full pb-2">
      {/* Header */}
      <div className="pb-2.5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BackButton fallback="/customer/dashboard" />
            <div className="min-w-0">
              <h1 className="text-[15px] sm:text-base font-black text-slate-900 dark:text-white whitespace-nowrap tracking-tight leading-tight">
                {t('games.title')}
              </h1>
              <p className="text-[10.5px] sm:text-[11px] text-slate-500 truncate leading-tight">
                {t('games.subtitle')}
              </p>
            </div>
          </div>

          <Link
            to="/customer/game-topup/orders"
            className="px-3 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-extrabold text-slate-950 bg-gradient-to-r from-[#ffd166] to-[#f7a83b] hover:brightness-105 flex items-center gap-1 transition-all whitespace-nowrap shadow-xs shrink-0 active:scale-95"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>{t('games.myOrders')}</span>
          </Link>
        </div>
      </div>

      {catalogue.isLoading && (
        <div className="space-y-4 animate-pulse" aria-busy="true">
          <div className="h-11 rounded-2xl bg-slate-200/70 dark:bg-slate-800/60" />
          <div className="h-28 rounded-[26px] bg-slate-200/80 dark:bg-slate-800/70" />
          <div className="grid grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((n) => (
              <div key={n} className="h-36 rounded-3xl bg-slate-200/70 dark:bg-slate-800/60" />
            ))}
          </div>
        </div>
      )}

      {catalogue.isError && (
        <p className="text-xs text-slate-500 text-center py-6">
          Could not load the game top-up catalogue right now.
        </p>
      )}

      {reachability === 'UNREACHABLE' && (
        <div className="p-3 rounded-2xl bg-rose-400/10 border border-rose-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
          <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          <p className="leading-snug">Game top-ups aren&apos;t available right now.</p>
        </div>
      )}

      {catalogue.data && reachability !== 'UNREACHABLE' && (
        <>
          {reachability === 'GRACE' && (
            <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <p className="leading-snug">
                Top-ups are paused while we reconnect to the provider.
              </p>
            </div>
          )}

          {/* Search Bar pinned at top */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('games.searchPlaceholder')}
              className="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#f7a83b]/45 shadow-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Gaming Spotlight Hero Card (Obsidian + Warm Gold theme match) */}
          <div className="rounded-[26px] bg-gradient-to-br from-[#111524] via-[#1b1812] to-[#0d121f] p-4 sm:p-5 text-white border border-[#f7a83b]/35 shadow-xl shadow-slate-950/10 relative overflow-hidden">
            <div className="absolute -top-12 -right-10 w-40 h-40 rounded-full bg-[#f7a83b]/25 blur-2xl pointer-events-none" />
            <div className="absolute -bottom-10 left-6 w-32 h-32 rounded-full bg-emerald-500/15 blur-2xl pointer-events-none" />
            <div className="relative z-10 flex items-center justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-[#f7a83b]/20 text-[#ffd166] border border-[#f7a83b]/40">
                  <Sparkles className="w-2.5 h-2.5" />
                  Play • Top-Up • Enjoy
                </span>
                <h2 className="text-[15px] sm:text-base font-black tracking-tight leading-snug">
                  {t('games.heroTitle')}
                </h2>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-semibold text-slate-200">
                  <span className="px-2 py-0.5 rounded-lg bg-white/10 border border-white/10">
                    {inStockCount} Live Games
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                    Instant Game Keys &amp; Codes
                  </span>
                </div>
              </div>
              <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-[#ffd166] via-[#f7a83b] to-[#d97706] text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/30 shrink-0 rotate-3 ring-2 ring-white/15">
                <Gamepad2 className="w-6 h-6 sm:w-7 sm:h-7 stroke-[2.2]" />
              </div>
            </div>
          </div>

          {/* All Gaming Catalogue Grid */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs px-0.5">
              <span className="font-black text-slate-900 dark:text-slate-100">
                Gaming Catalogue ({filteredGames.length})
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {inStockCount} Live
              </span>
            </div>

            {filteredGames.length === 0 ? (
              <div className="p-8 rounded-3xl bg-white dark:bg-[#111827] border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-2.5">
                <Gamepad2 className="w-6 h-6 mx-auto text-slate-400" />
                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    No matching games found
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Try clearing filters or browsing all gift vouchers.
                  </p>
                </div>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="px-3.5 py-1.5 rounded-xl bg-slate-900 dark:bg-[#ffd166] text-white dark:text-slate-950 text-[11px] font-extrabold cursor-pointer"
                  >
                    Clear Search
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {filteredGames.map((product) => {
                  const asset = brandAsset(product.keyword)
                  const minPrice = minPriceInr(product.packs)
                  const maxDiscount = maxDiscountPercent(product.packs)
                  const availablePacksCount = product.packs.filter((p) => p.inStock).length
                  const isOos = minPrice === null
                  return (
                    <button
                      key={product.productId ?? product.keyword}
                      type="button"
                      disabled={isOos}
                      onClick={() => {
                        if (!isOos) openGameModal(product)
                      }}
                      className={cn(
                        'rounded-3xl border text-left transition-all duration-200 overflow-hidden flex flex-col justify-between group',
                        isOos
                          ? 'border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-[#0d1320] opacity-75 cursor-not-allowed'
                          : 'border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-[#f7a83b]/75 shadow-xs hover:shadow-lg hover:shadow-amber-500/10 cursor-pointer hover:-translate-y-0.5 active:scale-[0.98]',
                      )}
                    >
                      <div
                        className="p-3 pb-2.5 flex items-center justify-between gap-1.5 border-b border-slate-100/90 dark:border-white/5"
                        style={{ backgroundColor: isOos ? undefined : `${asset.colour}16` }}
                      >
                        {asset.logo ? (
                          <div
                            className={cn(
                              'w-11 h-11 rounded-2xl bg-white shadow-sm ring-1 ring-black/5 flex items-center justify-center p-1.5 shrink-0 transition-transform',
                              isOos ? 'grayscale-[55%] opacity-80' : 'group-hover:scale-105',
                            )}
                          >
                            <img src={asset.logo} alt="" className="w-full h-full object-contain" />
                          </div>
                        ) : (
                          <span
                            className="w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center text-sm font-black text-white shadow-sm"
                            style={{ backgroundColor: asset.colour }}
                          >
                            {product.name.charAt(0).toUpperCase()}
                          </span>
                        )}

                        <span
                          className={cn(
                            'px-2 py-0.5 rounded-full text-[9px] font-black border flex items-center gap-1 shrink-0 shadow-2xs',
                            isOos
                              ? 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 border-slate-300/60 dark:border-slate-700'
                              : product.requiresUid
                                ? 'bg-[#f7a83b]/15 text-[#b45309] dark:text-[#ffd166] border-[#f7a83b]/30'
                                : 'bg-white/95 dark:bg-slate-900/90 text-slate-700 dark:text-[#ffd166] border-slate-200/80 dark:border-[#f7a83b]/30',
                          )}
                        >
                          {isOos ? (
                            'Sold Out'
                          ) : (
                            <>
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              {product.requiresUid
                                ? 'Direct UID'
                                : `${availablePacksCount} ${availablePacksCount === 1 ? 'Pack' : 'Packs'}`}
                            </>
                          )}
                        </span>
                      </div>

                      <div className="p-3 pt-2.5 space-y-2.5 flex-1 flex flex-col justify-between">
                        <div className="space-y-1 min-w-0">
                          <span className="text-[13px] font-black text-slate-900 dark:text-white line-clamp-2 leading-snug min-h-[34px] block">
                            {product.name}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-block text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400">
                              {minPrice ? `Starts ₹${formatInrCompact(grp2(minPrice))}` : 'Restocking soon'}
                            </span>
                            {!isOos && maxDiscount !== null && (
                              <span className="inline-flex items-center rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-black text-emerald-700 dark:text-emerald-400">
                                Up to {maxDiscount}% OFF
                              </span>
                            )}
                          </div>
                        </div>

                        {isOos ? (
                          <div className="w-full py-1.5 px-2.5 rounded-xl text-[11px] font-extrabold flex items-center justify-center bg-slate-200/75 dark:bg-slate-800/80 border border-slate-300/60 dark:border-slate-700 text-slate-500">
                            <span>Out of Stock</span>
                          </div>
                        ) : (
                          <div className="w-full py-1.5 px-2.5 rounded-xl text-[11px] font-extrabold flex items-center justify-center gap-1 transition-all bg-gradient-to-r from-[#f7a83b]/15 to-amber-500/10 dark:from-slate-800 dark:to-slate-800/90 border border-[#f7a83b]/25 text-amber-900 dark:text-[#ffd166] group-hover:from-[#ffd166] group-hover:to-[#f7a83b] group-hover:text-slate-950 group-hover:border-transparent">
                            <span>{product.requiresUid ? 'Top Up UID' : 'Get Game Key'}</span>
                            <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                          </div>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Top-Up & Code Purchase Modal */}
      {isModalOpen && selectedProduct && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget && !batchBuying) closeModal()
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selectedProduct.name}
            className="w-full sm:max-w-md bg-white dark:bg-[#111827] text-slate-900 dark:text-white rounded-t-[30px] sm:rounded-[30px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
          >
            <div
              className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0"
              style={selectedAsset ? { backgroundColor: `${selectedAsset.colour}12` } : undefined}
            >
              <div className="flex items-center gap-3 min-w-0">
                {selectedAsset?.logo ? (
                  <div className="w-11 h-11 rounded-2xl bg-white shadow-sm border border-slate-100 flex items-center justify-center p-1.5 shrink-0">
                    <img src={selectedAsset.logo} alt="" className="w-full h-full object-contain" />
                  </div>
                ) : (
                  <span
                    className="w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center text-base font-black text-white shadow-sm"
                    style={{ backgroundColor: selectedAsset?.colour ?? '#7c3aed' }}
                  >
                    {selectedProduct.name.charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                    {selectedProduct.name}
                  </h3>
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {step === 'success'
                      ? 'Order Status'
                      : step === 'confirm'
                        ? selectedProduct.requiresUid
                          ? 'Verify Player UID & Price'
                          : 'Confirm Updated Price'
                        : 'Select pack & pay in USDT'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={closeModal}
                disabled={batchBuying}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full bg-white/80 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              {step === 'success' && (placedOrders.length > 1 || batchNote) ? (
                <div className="text-center space-y-4 py-2">
                  <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <div>
                    <h4 className="text-base font-black">
                      {placedOrders.length} {placedOrders.length === 1 ? 'order' : 'orders'} placed
                    </h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Each top-up is delivered on its own. Open My Orders to watch them finish.
                    </p>
                    {batchNote ? (
                      <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mt-2">{batchNote}</p>
                    ) : null}
                  </div>
                  <Link
                    to="/customer/game-topup/orders"
                    onClick={closeModal}
                    className="w-full py-3 rounded-2xl font-black bg-gradient-to-r from-[#ffd166] to-[#f7a83b] text-slate-950 flex items-center justify-center"
                  >
                    Open My Orders
                  </Link>
                  <Button onClick={closeModal} className="w-full py-3 rounded-2xl font-black bg-emerald-600 text-white">
                    Done
                  </Button>
                </div>
              ) : step === 'success' ? (
                <div className="text-center space-y-4 py-1">
                  {currentOrder && (
                    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-bold">
                        ID: {currentOrder.displayId ?? currentOrder.id}
                      </span>
                      {currentOrder.createdAt && (
                        <span>· {formatOrderDateTime(currentOrder.createdAt)}</span>
                      )}
                    </div>
                  )}
                  {currentOrder?.status === 'FAILED' ? (
                    <>
                      <div className="w-16 h-16 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto ring-8 ring-rose-500/10">
                        <AlertTriangle className="w-8 h-8" />
                      </div>
                      <h4 className="text-base font-black">Top-up could not be completed</h4>
                      <p className="text-xs text-slate-500">Locked funds are returned automatically.</p>
                      <Button onClick={closeModal} className="w-full py-3 rounded-2xl font-black bg-emerald-600 text-white">
                        Done
                      </Button>
                    </>
                  ) : currentOrder?.status === 'MANUAL_REVIEW' ? (
                    <>
                      <div className="w-16 h-16 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto ring-8 ring-amber-500/10">
                        <AlertTriangle className="w-8 h-8" />
                      </div>
                      <h4 className="text-base font-black">Your top-up is under review</h4>
                      <p className="text-xs text-slate-500">Check My Orders shortly for an update.</p>
                      <Button onClick={closeModal} className="w-full py-3 rounded-2xl font-black bg-[#f7a83b] text-slate-950">
                        Done
                      </Button>
                    </>
                  ) : currentOrder?.status !== 'COMPLETED' ? (
                    <VoucherProcessingTimer
                      createdAt={currentOrder?.createdAt}
                      status={currentOrder?.status}
                      itemLabel="game top-up"
                      ordersPath="/customer/game-topup/orders"
                      accent="purple"
                      onRefresh={() => void orderStatus.refetch()}
                      onClose={closeModal}
                      isFetching={orderStatus.isFetching}
                    />
                  ) : isTopup ? (
                    <>
                      <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
                        <CheckCircle2 className="w-8 h-8" />
                      </div>
                      <h4 className="text-base font-black">Delivered to your game account</h4>
                      <p className="text-xs text-slate-500">
                        {currentOrder.productName} {currentOrder.packLabel} sent to UID:
                      </p>
                      <span className="text-xl font-black font-mono tracking-wide block break-all">
                        {currentOrder.gamingUid}
                      </span>
                      <Button onClick={closeModal} className="w-full py-3 rounded-2xl font-black bg-emerald-600 text-white">
                        Done
                      </Button>
                    </>
                  ) : code.data ? (
                    <>
                      <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
                        <CheckCircle2 className="w-8 h-8" />
                      </div>
                      <div>
                        <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full">
                          Key Delivered Instantly
                        </span>
                        <h4 className="text-lg font-black mt-1">
                          {currentOrder.productName} {currentOrder.packLabel}
                        </h4>
                        <p className="text-xs text-slate-500 font-mono">
                          Paid: ₹{grp2(currentOrder.priceInr)} ({dp2(currentOrder.usdtAmount)} USDT)
                        </p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-emerald-500/25 space-y-2.5 text-left">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-extrabold uppercase text-emerald-700 dark:text-emerald-400 tracking-wider">
                            Game Key / Code
                          </span>
                          <button
                            type="button"
                            onClick={handleCopy}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer flex items-center gap-1 text-[11px] font-bold"
                          >
                            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            <span>{copied ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                        <div className="bg-white dark:bg-slate-900 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                          <span className="font-mono text-sm font-black break-all block">{code.data.code}</span>
                        </div>
                        {code.data.pin && (
                          <div className="bg-white dark:bg-slate-900 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                            <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 block">
                              PIN
                            </span>
                            <span className="font-mono text-sm font-black tracking-[0.2em] break-all block">
                              {code.data.pin}
                            </span>
                          </div>
                        )}
                        {(() => {
                          const expiry = formatVoucherExpiry(
                            code.data.expiresAt ?? currentOrder.expiresAt,
                          )
                          if (!expiry) return null
                          return (
                            <div className="bg-white dark:bg-slate-900 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
                              <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400">
                                {expiry.isExpired ? 'Expired On' : 'Expiry Date'}
                              </span>
                              <span
                                className={cn(
                                  'font-mono text-xs font-bold',
                                  expiry.isExpired
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-700 dark:text-slate-200',
                                )}
                              >
                                {expiry.dateText}
                              </span>
                            </div>
                          )
                        })()}
                      </div>

                      <Button onClick={closeModal} className="w-full py-3 rounded-2xl font-black bg-emerald-600 text-white">
                        Done
                      </Button>
                    </>
                  ) : (
                    <div className="py-6 space-y-3">
                      <Loader2 className="w-8 h-8 mx-auto animate-spin text-purple-500" />
                      <p className="text-xs text-slate-500 font-semibold">Fetching your key securely…</p>
                    </div>
                  )}
                </div>
              ) : step === 'confirm' && quote ? (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-sm font-black">Confirm your top-up</h4>
                    <p className="text-xs text-slate-500">
                      {selectedProduct.name} — {selectedPack?.label}
                      {qty > 1 ? ` × ${qty}` : ''}
                    </p>
                  </div>

                  {priceNotice && (
                    <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/25 flex items-start gap-2.5 text-[11px]">
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      <p>{priceNotice}</p>
                    </div>
                  )}

                  {selectedProduct.requiresUid && (
                    <div className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/25 space-y-2 text-center">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                        {selectedProduct.uidLabel ?? 'Player ID'}
                      </span>
                      <span className="text-2xl font-black font-mono tracking-wide text-slate-900 dark:text-white block break-all">
                        {uidInput.trim()}
                      </span>
                      <p className="text-[11px] leading-snug text-rose-600 dark:text-rose-400 font-bold">
                        Check this is right. A top-up sent to the wrong ID cannot be refunded.
                      </p>
                    </div>
                  )}

                  <div className="p-4 rounded-2xl bg-[#111827] text-white border border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">
                        Total USDT to Deduct
                      </span>
                      <span className="text-lg font-black text-[#ffd166] font-mono">
                        {dp2(multiplyUsdt(quote.usdt, qty))} USDT
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                        Pack Price
                      </span>
                      <span className="text-base font-black text-white font-mono">
                        ₹{grp2(multiplyInr(quote.priceInr, qty))}
                      </span>
                    </div>
                  </div>

                  {buyError && (
                    <p className="p-3 rounded-2xl bg-rose-400/10 border border-rose-400/20 text-[11px] text-rose-500 font-bold">
                      {buyError}
                    </p>
                  )}

                  <Button
                    onClick={handleConfirmTap}
                    disabled={batchBuying}
                    className="w-full py-3.5 rounded-2xl font-black bg-gradient-to-r from-[#ffd166] via-[#f7a83b] to-[#f59e26] text-slate-950 shadow-lg text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {batchBuying ? (
                      <span>{batchProgress ?? 'Processing…'}</span>
                    ) : (
                      <>
                        <span>Confirm &amp; Pay</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {buyError && (
                    <div className="p-3 rounded-2xl bg-rose-400/10 border border-rose-400/20 text-[11px] text-rose-600 dark:text-rose-300 font-medium">
                      <p>{buyError}</p>
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Choose Pack
                      </span>
                      {inStockPacks.length > 0 && (
                        <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400">
                          {inStockPacks.length} Available
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {inStockPacks.map((pack) => {
                        const active = selectedPack?.optionId === pack.optionId
                        const discount = packDiscountPercent(pack)
                        return (
                          <button
                            key={pack.optionId}
                            type="button"
                            onClick={() => setSelectedOptionId(pack.optionId)}
                            className={cn(
                              'py-2.5 px-2.5 rounded-2xl border text-center transition-all cursor-pointer',
                              active
                                ? 'border-[#f59e26] bg-gradient-to-r from-[#ffd166] via-[#f7a83b] to-[#f59e26] text-slate-950 font-black shadow-md'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 hover:border-[#f7a83b]/50 font-bold text-xs',
                            )}
                          >
                            <span className="text-xs font-black block truncate">{pack.label}</span>
                            <span
                              className={cn(
                                'text-[10px] font-mono flex items-center justify-center gap-1 mt-0.5',
                                active ? 'text-slate-900 font-bold' : 'text-slate-500 dark:text-slate-400',
                              )}
                            >
                              <span>₹{grp2(pack.priceInr)}</span>
                              {discount !== null && (
                                <span className={cn('line-through opacity-65 text-[9px]', active ? 'text-slate-900' : 'text-slate-400')}>
                                  ₹{formatInrCompact(pack.faceValueInr)}
                                </span>
                              )}
                            </span>
                            {discount !== null && (
                              <span
                                className={cn(
                                  'mt-1 inline-flex items-center rounded-full px-1.5 py-0.5 text-[9px] font-black',
                                  active
                                    ? 'bg-slate-950/15 text-slate-950'
                                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
                                )}
                              >
                                {discount}% OFF
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {selectedProduct.requiresUid && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="game-topup-uid"
                        className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block"
                      >
                        {selectedProduct.uidLabel ?? 'Player ID'}
                      </label>
                      <input
                        id="game-topup-uid"
                        value={uidInput}
                        onChange={(e) => {
                          setUidInput(e.target.value)
                          setUidError(null)
                        }}
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder={`Enter ${selectedProduct.uidLabel ?? 'Player UID'}`}
                        className="w-full px-3.5 py-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm font-mono font-bold"
                      />
                      {uidError && <p className="text-[11px] font-bold text-rose-500">{uidError}</p>}
                    </div>
                  )}

                  <QuantityStepper value={qty} onChange={setQuantity} disabled={batchBuying} />

                  {selectedPack && (
                    <div className="p-3.5 rounded-2xl bg-[#111827] text-white border border-slate-800 flex items-center justify-between gap-2 text-xs shadow-sm">
                      <div>
                        <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">
                          Total USDT to Deduct
                        </span>
                        <span className="text-base sm:text-lg font-black text-[#ffd166] font-mono mt-0.5 block">
                          {payableUsdt ? `${dp2(payableUsdt)} USDT` : '—'}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                          Pack Price
                        </span>
                        <span className="text-sm sm:text-base font-black text-white font-mono mt-0.5 block">
                          {payableInr ? `₹${grp2(payableInr)}` : '—'}
                        </span>
                      </div>
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>Digital top-ups and issued keys cannot be refunded once delivered.</span>
                  </p>

                  <Button
                    onClick={handleBuyTap}
                    disabled={!canBuy || batchBuying}
                    className="w-full py-3.5 rounded-2xl font-black bg-gradient-to-r from-[#ffd166] via-[#f7a83b] to-[#f59e26] hover:opacity-95 text-slate-950 shadow-lg text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {batchBuying ? (
                      <span>{batchProgress ?? 'Processing…'}</span>
                    ) : (
                      <>
                        <span>
                          {selectedProduct.requiresUid
                            ? 'Continue to Verify UID'
                            : qty > 1
                              ? `Buy ${qty} ${selectedProduct.name}`
                              : `Buy ${selectedProduct.name}`}
                        </span>
                        <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                      </>
                    )}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
    </PullToRefresh>
  )
}
