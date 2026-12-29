import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Copy,
  Check,
  CheckCircle2,
  ShieldCheck,
  AlertTriangle,
  Loader2,
  ArrowRight,
  Receipt,
  Search,
  Flame,
  Zap,
  Gift,
  ShoppingCart,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BackButton } from '@/components/ui/BackButton'
import { newIdempotencyKey } from '@/lib/idempotency'
import { cn } from '@/lib/utils'
import { t } from '@/lib/copy'
import {
  fetchCatalogue,
  fetchCustomQuote,
  fetchMyVouchers,
  formatOrderDateTime,
  formatVoucherExpiry,
  revealVoucher,
  isGamingProduct,
  maxDiscountPercent,
  packDiscountPercent,
  PriceChangedError,
  type Catalogue,
  type GiftCardProduct,
  type GiftCardPack,
  type GiftCardOrder,
} from '../store/store-adapter'
import { brandAsset } from '../store/brand-assets'
import { VoucherProcessingTimer } from './components/VoucherProcessingTimer'
import { QuantityStepper } from './components/QuantityStepper'
import { clampStoreQty, multiplyInr, multiplyUsdt } from '../store/quantity-price'
import { placeStoreOrders } from '../store/place-store-orders'
import { PullToRefresh } from './components/PullToRefresh'
import { dp2, grp2 } from './wallet-adapter'

type Step = 'select' | 'confirm' | 'success'

/** The figures a quote carries forward to the next buy attempt — always the
 *  server's own strings, either the catalogue's or whatever the refreshed
 *  catalogue reports after a PRICE_CHANGED. */
type Quote = { priceInr: string; usdt: string }

const CATALOGUE_KEY = ['store', 'catalogue'] as const

const TERMINAL_STATUSES: GiftCardOrder['status'][] = ['COMPLETED', 'FAILED', 'MANUAL_REVIEW']

function groupByCategory(products: GiftCardProduct[]): Array<{ category: string; products: GiftCardProduct[] }> {
  const order: string[] = []
  const byCategory = new Map<string, GiftCardProduct[]>()
  for (const product of products) {
    if (!byCategory.has(product.category)) {
      byCategory.set(product.category, [])
      order.push(product.category)
    }
    byCategory.get(product.category)!.push(product)
  }
  return order.map((category) => ({ category, products: byCategory.get(category)! }))
}

function minPriceInr(packs: GiftCardPack[]): string | null {
  const available = packs.filter((p) => p.inStock)
  if (available.length === 0) return null
  return available[0].priceInr
}

function formatInrCompact(value: string): string {
  return value.endsWith('.00') ? value.slice(0, -3) : value
}

// Pure string/BigInt money helpers (PRD §5.1: no Number()/parseFloat on money).
function inrToPaise(s: string): bigint {
  const neg = s.startsWith('-')
  const [w = '0', f = ''] = (neg ? s.slice(1) : s).split('.')
  const frac = (f + '00').slice(0, 2)
  const val = BigInt((w || '0').replace(/\D/g, '') || '0') * 100n + BigInt(frac.replace(/\D/g, '') || '0')
  return neg ? -val : val
}

function paiseToInr(p: bigint): string {
  const neg = p < 0n
  const abs = neg ? -p : p
  const whole = abs / 100n
  const frac = (abs % 100n).toString().padStart(2, '0')
  return `${neg ? '-' : ''}${whole}.${frac}`
}

function discountBreakdown(
  faceValueInr: string | null,
  priceInr: string | null,
): { hasDiscount: boolean; discountInr: string; percentText: string } {
  if (!faceValueInr || !priceInr) {
    return { hasDiscount: false, discountInr: '0.00', percentText: '' }
  }
  const face = inrToPaise(faceValueInr)
  const pay = inrToPaise(priceInr)
  const diff = face - pay
  if (face <= 0n || diff <= 0n) {
    return { hasDiscount: false, discountInr: '0.00', percentText: '' }
  }
  const tenths = (diff * 1000n) / face
  const pctWhole = tenths / 10n
  const pctFrac = tenths % 10n
  const percentText = pctFrac === 0n ? `${pctWhole}%` : `${pctWhole}.${pctFrac}%`
  return {
    hasDiscount: true,
    discountInr: paiseToInr(diff),
    percentText,
  }
}

const DAILY_RECOMMEND_BADGES = [
  'Top Pick',
  'Super Fast',
  'Instant Code',
  'Trending',
] as const

function dailyRecommendedProducts(products: GiftCardProduct[], count = 4): GiftCardProduct[] {
  if (products.length <= count) return []
  const now = new Date()
  const localDay = Math.floor(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000,
  )
  const start = (localDay * count) % products.length
  return Array.from({ length: count }, (_, i) => products[(start + i) % products.length])
}

/**
 * The live gift card catalogue at `/customer/gift-cards` — tapping any brand
 * opens an interactive purchase popup (denomination selection, USDT quote via
 * `dp2`, confirmation, and instant voucher code + PIN reveal).
 */
const copyTextToClipboard = async (text: string): Promise<boolean> => {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to execCommand fallback (e.g. insecure HTTP or restricted iframe).
    }
  }
  if (typeof document === 'undefined') return false
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '0'
  textarea.style.opacity = '0'
  textarea.style.fontSize = '16px'
  textarea.style.pointerEvents = 'none'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()
  textarea.setSelectionRange(0, text.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
  }
}

export function GiftCardsPage() {
  const qc = useQueryClient()
  const catalogue = useQuery({
    queryKey: CATALOGUE_KEY,
    queryFn: fetchCatalogue,
    retry: false,
  })

  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null)
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null)
  const [isCustomSelected, setIsCustomSelected] = useState(false)
  const [customAmountInput, setCustomAmountInput] = useState('')
  const [debouncedCustomAmount, setDebouncedCustomAmount] = useState('')
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL')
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
  const [copiedField, setCopiedField] = useState<'code' | 'pin' | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  // Idempotency key lifecycle: held per intent, rotated when pack changes or
  // purchase succeeds / rejects on PRICE_CHANGED.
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

  const products = useMemo(
    () => (catalogue.data?.products ?? []).filter((p) => !isGamingProduct(p)),
    [catalogue.data?.products],
  )
  const recommendedIds = catalogue.data?.recommendedProductIds
  const recommendedProducts = useMemo(() => {
    if (recommendedIds !== undefined) {
      const byId = new Map(products.map((p) => [p.productId, p]))
      return recommendedIds
        .map((id) => byId.get(id))
        .filter((p): p is GiftCardProduct => p !== undefined)
    }
    return dailyRecommendedProducts(products, 4)
  }, [products, recommendedIds])
  const groups = useMemo(() => groupByCategory(products), [products])
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const matches = products.filter((p) => {
      if (selectedCategory !== 'ALL' && p.category !== selectedCategory) return false
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.keyword.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        )
      }
      return true
    })
    return [...matches].sort((a, b) => {
      const aInStock = a.packs.some((pack) => pack.inStock) ? 1 : 0
      const bInStock = b.packs.some((pack) => pack.inStock) ? 1 : 0
      return bInStock - aInStock
    })
  }, [products, selectedCategory, searchQuery])
  const inStockBrandCount = useMemo(
    () => filteredProducts.filter((p) => p.packs.some((pack) => pack.inStock)).length,
    [filteredProducts],
  )

  const selectedProduct =
    products.find((p) => p.productId === selectedProductId) ?? products[0] ?? null
  const inStockPacks: GiftCardPack[] = selectedProduct?.packs.filter((p) => p.inStock) ?? []
  const selectedPack =
    inStockPacks.find((p) => p.optionId === selectedOptionId) ?? inStockPacks[0] ?? null
  const supportsCustom = Boolean(selectedProduct?.allowCustom)
  const minCustomNum = selectedProduct?.minCustomInr
    ? Math.ceil(Number(selectedProduct.minCustomInr))
    : 10
  const maxCustomNum = selectedProduct?.maxCustomInr
    ? Math.floor(Number(selectedProduct.maxCustomInr))
    : 10000
  const customTrimmed = customAmountInput.trim()
  const customInt = /^\d+$/.test(customTrimmed) ? Number(customTrimmed) : NaN
  const customValidationError =
    !isCustomSelected || customTrimmed === ''
      ? null
      : !Number.isFinite(customInt)
        ? 'Enter a whole rupee amount.'
        : customInt < minCustomNum
          ? `Minimum amount is ₹${minCustomNum.toLocaleString('en-IN')}.`
          : customInt > maxCustomNum
            ? `Maximum amount is ₹${maxCustomNum.toLocaleString('en-IN')}.`
            : null
  const customAmountValid =
    isCustomSelected && customTrimmed !== '' && customValidationError === null

  useEffect(() => {
    if (!customAmountValid) {
      setDebouncedCustomAmount('')
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedCustomAmount(customTrimmed)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [customAmountValid, customTrimmed])

  const customQuote = useQuery({
    queryKey: ['store', 'custom-quote', selectedProduct?.keyword, debouncedCustomAmount],
    queryFn: () => fetchCustomQuote(selectedProduct!.keyword, debouncedCustomAmount),
    enabled:
      isModalOpen &&
      step === 'select' &&
      supportsCustom &&
      isCustomSelected &&
      debouncedCustomAmount !== '' &&
      debouncedCustomAmount === customTrimmed,
    retry: false,
  })
  const activeCustomQuote =
    customAmountValid && customQuote.data?.faceValueInr === `${customTrimmed}.00`
      ? customQuote.data
      : null
  const customQuoting =
    customAmountValid &&
    (debouncedCustomAmount !== customTrimmed || customQuote.isFetching)

  useEffect(() => {
    if (!selectedProduct) return
    const packs = selectedProduct.packs.filter((p) => p.inStock)
    if (!isCustomSelected && packs.length > 0 && !packs.some((p) => p.optionId === selectedOptionId)) {
      setSelectedOptionId(packs[0].optionId)
    }
  }, [selectedProduct, selectedOptionId, isCustomSelected])

  useEffect(() => {
    if (!isModalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !batchBuying) {
        closeModal()
      }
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

  /** A top-up has no code: the delivery was the credit to the player's own
   *  game account, and the reveal route answers 409 for one. Asking anyway
   *  would show "the code could not be loaded" after a purchase that worked.
   *
   *  Read off `hasCode` — whether the server actually sealed one — and never
   *  off `gamingUid`. Rooter sells `free-fire-diamonds` as a Google Play
   *  redeem code and collects a player UID anyway, so treating a UID as proof
   *  of a top-up hid the code the customer had just paid for and sent them to
   *  check a game nothing had been delivered to.
   *
   *  A COMPLETED order with no sealed code is the genuine top-up. Before
   *  COMPLETED nothing is sealed yet, so this stays false and the screen keeps
   *  showing its progress state. */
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
  const activeOptionId = isCustomSelected
    ? (activeCustomQuote?.optionId ?? null)
    : (selectedPack?.optionId ?? null)
  const activePriceInr = isCustomSelected
    ? (activeCustomQuote?.priceInr ?? null)
    : (selectedPack?.priceInr ?? null)
  const activeFaceValueInr = isCustomSelected
    ? (customTrimmed !== '' && Number.isFinite(customInt) && !customValidationError
        ? `${customTrimmed}.00`
        : null)
    : (selectedPack?.faceValueInr ?? null)
  const activeUsdt = isCustomSelected
    ? (activeCustomQuote?.usdtAmount ?? null)
    : (selectedPack?.usdtAmount ?? null)
  const activeLabel = isCustomSelected
    ? (activeCustomQuote?.label ?? (customTrimmed ? `Custom ₹${customTrimmed}` : 'Custom'))
    : (selectedPack?.label ?? null)
  const qty = clampStoreQty(quantity)
  const payableInr = activePriceInr ? multiplyInr(activePriceInr, qty) : null
  const payableUsdt = activeUsdt ? multiplyUsdt(activeUsdt, qty) : null
  const payableFaceInr = activeFaceValueInr ? multiplyInr(activeFaceValueInr, qty) : null
  const payableDiscount = discountBreakdown(payableFaceInr, payableInr)
  const rateAvailable = activeUsdt != null
  const canBuy =
    reachability === 'OK' &&
    activeOptionId != null &&
    activePriceInr != null &&
    rateAvailable &&
    !customQuoting &&
    !batchBuying

  function openProductModal(product: GiftCardProduct) {
    setSelectedProductId(product.productId)
    const firstPack = product.packs.find((p) => p.inStock) ?? null
    setSelectedOptionId(firstPack?.optionId ?? null)
    setIsCustomSelected(firstPack === null && Boolean(product.allowCustom))
    setCustomAmountInput('')
    setDebouncedCustomAmount('')
    setStep('select')
    setQuote(null)
    setPriceNotice(null)
    setBuyError(null)
    setOrder(null)
    setPlacedOrders([])
    setBatchNote(null)
    setQuantity(1)
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
    setCopiedField(null)
    setIsModalOpen(true)
  }

  /**
   * `?brand=<keyword>` opens that brand's modal, once.
   *
   * The global search in the header sends a customer straight to the voucher
   * they typed rather than to this grid, so the param is consumed as soon as
   * the catalogue holds a match and then dropped from the URL — a second
   * search for the same brand is a fresh navigation that opens it again.
   */
  useEffect(() => {
    const brand = searchParams.get('brand')
    if (!brand) return
    const match = products.find(
      (p) => p.keyword.toLowerCase() === brand.toLowerCase(),
    )
    if (!match) return
    openProductModal(match)
    const next = new URLSearchParams(searchParams)
    next.delete('brand')
    setSearchParams(next, { replace: true })
    // openProductModal only sets state, so it is stable enough to leave out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, products, setSearchParams])

  function closeModal() {
    setIsModalOpen(false)
    setIsCustomSelected(false)
    setCustomAmountInput('')
    setDebouncedCustomAmount('')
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
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
    setCopiedField(null)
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
    // The re-render after a vault denomination sold out between render and
    // tap: the merged catalogue now prices this option from the provider,
    // and the option id is what survives that change.
    const pack = fresh?.products.flatMap((p) => p.packs).find((p) => p.optionId === optionId)
    if (pack?.usdtAmount) {
      return { priceInr: pack.priceInr, usdt: pack.usdtAmount }
    }
    return {
      priceInr: err.newPriceInr ?? shown.priceInr,
      usdt: err.newUsdt ?? shown.usdt,
    }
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
        setQuote(
          await quoteAfterPriceChange(optionId, error, shown),
        )
        setPriceNotice(error.message)
        setStep('confirm')
        return
      }
      setBuyError(error instanceof Error ? error.message : 'That purchase could not be completed.')
      setStep('select')
    } finally {
      setBatchBuying(false)
      setBatchProgress(null)
    }
  }

  async function handleBuyTap() {
    if (!activeOptionId || !activePriceInr || !activeUsdt || !canBuy) return
    setBuyError(null)
    await placeShownOrders(activeOptionId, {
      priceInr: activePriceInr,
      usdt: activeUsdt,
    })
  }

  async function handleConfirmTap() {
    if (!activeOptionId || !quote) return
    await placeShownOrders(activeOptionId, quote)
  }

  async function handleCopy(value: string, field: 'code' | 'pin') {
    const ok = await copyTextToClipboard(value)
    if (!ok) return
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
    }
    setCopiedField(field)
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedField(null)
      copyTimerRef.current = null
    }, 2000)
  }

  const selectedAsset = selectedProduct ? brandAsset(selectedProduct.keyword) : null

  return (
    <PullToRefresh onRefresh={() => catalogue.refetch()}>
    <div className="space-y-4 max-w-xl mx-auto w-full pb-2">
      {/* Header */}
      <div className="pb-2.5 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <BackButton fallback="/customer/dashboard" />
            <div className="min-w-0">
              <h1 className="text-base font-black text-slate-900 dark:text-white whitespace-nowrap tracking-tight">
                {t('gifts.title')}
              </h1>
              <p className="text-[11px] text-slate-500">{t('gifts.subtitle')}</p>
            </div>
          </div>

          <Link
            to="/customer/gift-cards/orders"
            className="px-3.5 py-1.5 rounded-full text-xs font-extrabold text-slate-950 bg-gradient-to-r from-[#ffd166] to-[#f7a83b] hover:brightness-105 flex items-center gap-1.5 transition-all whitespace-nowrap shadow-xs shrink-0 active:scale-95"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>{t('gifts.myVouchers')}</span>
          </Link>
        </div>
      </div>

      <div className="space-y-4">
        {catalogue.isLoading && (
          <div className="space-y-4 animate-pulse" aria-busy="true">
            <div className="h-28 rounded-[26px] bg-slate-200/80 dark:bg-slate-800/70" />
            <div className="h-11 rounded-2xl bg-slate-200/70 dark:bg-slate-800/60" />
            <div className="grid grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-36 rounded-3xl bg-slate-200/70 dark:bg-slate-800/60"
                />
              ))}
            </div>
          </div>
        )}

        {catalogue.isError && (
          <p className="text-xs text-slate-500 text-center py-6">
            Could not load the gift card catalogue right now.
          </p>
        )}

        {reachability === 'UNREACHABLE' && (
          <div className="p-3 rounded-2xl bg-rose-400/10 border border-rose-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <p className="leading-snug">Gift cards aren't available to buy right now.</p>
          </div>
        )}

        {catalogue.data && reachability !== 'UNREACHABLE' && (
          <>
            {reachability === 'GRACE' && (
              <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <p className="leading-snug">
                  Buying is paused while we reconnect to the gift card provider.
                </p>
              </div>
            )}

            {/* Search Bar (pinned at top below header) */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('gifts.searchPlaceholder')}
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

            {/* Spotlight Hero Banner */}
            <div className="rounded-[26px] bg-gradient-to-br from-[#111524] via-[#1b1812] to-[#0d121f] p-4 sm:p-5 text-white border border-[#f7a83b]/35 shadow-xl shadow-slate-950/10 relative overflow-hidden">
              <div className="absolute -top-12 -right-10 w-40 h-40 rounded-full bg-[#f7a83b]/25 blur-2xl pointer-events-none" />
              <div className="absolute -bottom-10 left-6 w-32 h-32 rounded-full bg-emerald-500/15 blur-2xl pointer-events-none" />
              <div className="relative z-10 flex items-center justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-[#f7a83b]/20 text-[#ffd166] border border-[#f7a83b]/40">
                    <Zap className="w-2.5 h-2.5" />
                    {t('gifts.heroBadge')}
                  </span>
                  <h2 className="text-[15px] sm:text-base font-black tracking-tight leading-snug">
                    {t('gifts.heroTitle')}
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-semibold text-slate-200">
                    <span className="px-2 py-0.5 rounded-lg bg-white/10 border border-white/10">
                      {inStockBrandCount} Live Brands
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                      Sealed Code &amp; PIN
                    </span>
                  </div>
                </div>
                <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-[#ffd166] via-[#f7a83b] to-[#d97706] text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/30 shrink-0 rotate-3 ring-2 ring-white/15">
                  <Gift className="w-6 h-6 sm:w-7 sm:h-7 stroke-[2.2]" />
                </div>
              </div>
            </div>

            {/* Daily Rotating Top 4 Recommended Vouchers */}
            {recommendedProducts.length > 0 &&
              selectedCategory === 'ALL' &&
              !searchQuery.trim() && (
                <div className="space-y-2.5" data-testid="daily-recommended-vouchers">
                  <div className="flex items-center justify-between px-0.5">
                    <div className="flex items-center gap-1.5">
                      <Flame className="w-4 h-4 text-[#f7a83b] fill-[#f7a83b]/30" />
                      <h2 className="text-[13px] font-black text-slate-900 dark:text-white tracking-tight">
                        Top Recommended Vouchers
                      </h2>
                    </div>
                    <span className="text-[10px] font-bold text-slate-400">
                      Daily Picks · Refreshes 12 AM
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    {recommendedProducts.map((p, idx) => {
                      const asset = brandAsset(p.keyword)
                      const minPrice = minPriceInr(p.packs)
                      const maxDiscount = maxDiscountPercent(p.packs)
                      const isOos = minPrice === null
                      const badgeLabel = DAILY_RECOMMEND_BADGES[idx % DAILY_RECOMMEND_BADGES.length]
                      return (
                        <button
                          key={`rec-${p.productId}`}
                          type="button"
                          disabled={isOos}
                          onClick={() => {
                            if (!isOos) openProductModal(p)
                          }}
                          className={cn(
                            'group relative flex flex-col justify-between p-3 rounded-[22px] border text-left transition-all duration-200',
                            isOos
                              ? 'border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 opacity-75 cursor-not-allowed'
                              : 'border-[#f7a83b]/30 bg-gradient-to-br from-[#f7a83b]/[0.08] via-white to-white dark:from-[#f7a83b]/12 dark:via-[#111827] dark:to-[#111827] hover:border-[#f7a83b]/70 shadow-xs hover:shadow-md hover:shadow-amber-500/10 cursor-pointer hover:-translate-y-0.5 active:scale-[0.98]',
                          )}
                        >
                          <div className="flex items-start justify-between gap-2 w-full">
                            {asset.logo ? (
                              <div
                                className={cn(
                                  'w-9 h-9 rounded-xl bg-white p-1.5 border border-slate-100 shadow-xs shrink-0 flex items-center justify-center transition-transform',
                                  isOos ? 'grayscale-[40%]' : 'group-hover:scale-105',
                                )}
                              >
                                <img
                                  src={asset.logo}
                                  alt=""
                                  className="w-full h-full object-contain"
                                />
                              </div>
                            ) : (
                              <span
                                className="w-9 h-9 rounded-xl text-white text-xs font-extrabold grid place-items-center shrink-0 shadow-xs"
                                style={{ backgroundColor: asset.colour }}
                              >
                                {p.name.slice(0, 1).toUpperCase()}
                              </span>
                            )}
                            <span
                              className={cn(
                                'inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[9px] font-extrabold border whitespace-nowrap',
                                isOos
                                  ? 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-slate-700'
                                  : 'bg-[#f7a83b]/15 text-[#b45309] dark:text-[#ffd166] border-[#f7a83b]/25',
                              )}
                            >
                              {isOos ? 'Unavailable' : badgeLabel}
                            </span>
                          </div>

                          <p className="mt-2.5 text-[12px] font-extrabold text-slate-900 dark:text-white leading-tight line-clamp-2 min-h-[30px]">
                            {p.name}
                          </p>
                          {!isOos && maxDiscount !== null && (
                            <span className="mt-1 inline-flex w-fit items-center rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-black text-emerald-700 dark:text-emerald-400">
                              Up to {maxDiscount}% OFF
                            </span>
                          )}

                          <div className="mt-2 pt-2 border-t border-[#f7a83b]/15 flex items-center justify-between gap-1 w-full">
                            {minPrice ? (
                              <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400">
                                Min ₹{formatInrCompact(minPrice)}
                              </span>
                            ) : (
                              <span className="text-[10px] font-semibold text-slate-400">
                                Restocking
                              </span>
                            )}
                            {isOos ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-800 text-[10px] font-extrabold text-slate-500 dark:text-slate-400">
                                Out of Stock
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#f7a83b]/15 text-[10px] font-black text-[#b45309] dark:text-[#ffd166] group-hover:bg-[#f7a83b] group-hover:text-slate-950 transition-colors">
                                Get
                                <ArrowRight className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

            {/* Category Filter Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedCategory('ALL')}
                className={cn(
                  'px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 transition-all cursor-pointer border',
                  selectedCategory === 'ALL'
                    ? 'bg-gradient-to-r from-slate-900 to-slate-800 dark:from-[#ffd166] dark:to-[#f7a83b] text-white dark:text-slate-950 border-transparent shadow-sm'
                    : 'bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-[#f7a83b]/40',
                )}
              >
                All
              </button>
              {groups.map((group) => (
                <button
                  key={group.category}
                  type="button"
                  onClick={() => setSelectedCategory(group.category)}
                  className={cn(
                    'px-3.5 py-1.5 rounded-full text-xs font-extrabold whitespace-nowrap shrink-0 transition-all cursor-pointer border',
                    selectedCategory === group.category
                      ? 'bg-gradient-to-r from-slate-900 to-slate-800 dark:from-[#ffd166] dark:to-[#f7a83b] text-white dark:text-slate-950 border-transparent shadow-sm'
                      : 'bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-[#f7a83b]/40',
                  )}
                >
                  <span>{group.category}</span>
                </button>
              ))}
            </div>

            {/* Available Brands Grid */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs px-0.5">
                <span className="font-black text-slate-900 dark:text-slate-100">
                  Available Brands ({filteredProducts.length})
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  {inStockBrandCount} Live
                </span>
              </div>

              {filteredProducts.length === 0 ? (
                <div className="p-8 rounded-3xl bg-white dark:bg-[#111827] border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-2.5">
                  <Search className="w-6 h-6 mx-auto text-slate-400" />
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      No matching gift card brands found
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Try clearing the filter or searching another brand.
                    </p>
                  </div>
                  {(searchQuery || selectedCategory !== 'ALL') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('')
                        setSelectedCategory('ALL')
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-900 dark:bg-[#ffd166] text-white dark:text-slate-950 text-[11px] font-extrabold cursor-pointer hover:opacity-90 transition-opacity"
                    >
                      Reset Filters
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {filteredProducts.map((product) => {
                    const asset = brandAsset(product.keyword)
                    const minPrice = minPriceInr(product.packs)
                    const maxDiscount = maxDiscountPercent(product.packs)
                    const availablePacksCount = product.packs.filter((p) => p.inStock).length
                    const isOos = minPrice === null
                    return (
                      <button
                        key={product.productId}
                        type="button"
                        disabled={isOos}
                        onClick={() => {
                          if (!isOos) openProductModal(product)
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
                              className={cn(
                                'w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center text-sm font-black text-white shadow-sm transition-transform',
                                !isOos && 'group-hover:scale-105',
                              )}
                              style={{ backgroundColor: asset.colour }}
                            >
                              {product.name.charAt(0).toUpperCase()}
                            </span>
                          )}
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-[9px] font-black border flex items-center gap-1 shrink-0 shadow-2xs',
                              isOos
                                ? 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-300/60 dark:border-slate-700'
                                : 'bg-white/95 dark:bg-slate-900/90 text-slate-700 dark:text-[#ffd166] border-slate-200/80 dark:border-[#f7a83b]/30',
                            )}
                          >
                            {isOos ? (
                              'Sold Out'
                            ) : (
                              <>
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                {availablePacksCount} {availablePacksCount === 1 ? 'Pack' : 'Packs'}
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
                                {minPrice ? `Starts ₹${formatInrCompact(minPrice)}` : 'Restocking soon'}
                              </span>
                              {!isOos && maxDiscount !== null && (
                                <span className="inline-flex items-center rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-black text-emerald-700 dark:text-emerald-400">
                                  Up to {maxDiscount}% OFF
                                </span>
                              )}
                            </div>
                          </div>

                          {isOos ? (
                            <div className="w-full py-1.5 px-2.5 rounded-xl text-[11px] font-extrabold flex items-center justify-center bg-slate-200/75 dark:bg-slate-800/80 border border-slate-300/60 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                              <span>Out of Stock</span>
                            </div>
                          ) : (
                            <div className="w-full py-1.5 px-2.5 rounded-xl text-[11px] font-extrabold flex items-center justify-center gap-1 transition-all bg-gradient-to-r from-[#f7a83b]/15 to-amber-500/10 dark:from-slate-800 dark:to-slate-800/90 border border-[#f7a83b]/25 text-amber-900 dark:text-[#ffd166] group-hover:from-[#ffd166] group-hover:to-[#f7a83b] group-hover:text-slate-950 group-hover:border-transparent">
                              <span>Get Voucher</span>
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
      </div>

      {/* Purchase & Voucher Code Popup Modal */}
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
            className="w-full sm:max-w-[440px] bg-white dark:bg-[#0B0F1A] text-slate-900 dark:text-white rounded-t-[30px] sm:rounded-[28px] border border-slate-200 dark:border-[#1E293B] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
          >
            {/* Modal Header — compact zero-scroll */}
            <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-[#0F1523] border-b border-slate-200/80 dark:border-[#1E293B] flex items-center justify-between gap-2.5 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {selectedAsset?.logo ? (
                  <div className="w-9 h-9 rounded-xl bg-white shadow-sm ring-1 ring-black/5 flex items-center justify-center p-1 shrink-0">
                    <img src={selectedAsset.logo} alt="" className="w-full h-full object-contain" />
                  </div>
                ) : (
                  <span
                    className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center text-sm font-black text-white shadow-sm"
                    style={{ backgroundColor: selectedAsset?.colour ?? '#f7a83b' }}
                  >
                    {selectedProduct.name.charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <h3 className="text-[14.5px] font-black text-slate-900 dark:text-white leading-tight truncate">
                    {selectedProduct.name}
                  </h3>
                  <p className="text-[10.5px] font-medium text-slate-500 dark:text-[#94A3B8] leading-tight truncate">
                    {step === 'success'
                      ? 'Instant Voucher Delivery'
                      : step === 'confirm'
                        ? 'Confirm Updated Price'
                        : 'Select voucher amount & pay in USDT'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={closeModal}
                disabled={batchBuying}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full bg-slate-200/70 dark:bg-[#1E293B] text-slate-600 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-white border border-slate-300/60 dark:border-[#334155]/60 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 transition-colors"
              >
                <X className="w-4 h-4 stroke-[2.2]" />
              </button>
            </div>

            {/* Modal Body — flex column so Summary & Buy button stay ALWAYS visible */}
            <div className="p-3 sm:p-3.5 flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden">
              {step === 'success' && (placedOrders.length > 1 || batchNote) ? (
                <div className="text-center space-y-4 py-2">
                  <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <div>
                    <h4 className="text-base font-black text-slate-900 dark:text-white">
                      {placedOrders.length} {placedOrders.length === 1 ? 'voucher' : 'vouchers'} ordered
                    </h4>
                    <p className="text-xs text-slate-500 mt-1">
                      Each card is issued on its own. Open My Vouchers to watch them arrive and reveal the codes.
                    </p>
                    {batchNote ? (
                      <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mt-2">{batchNote}</p>
                    ) : null}
                  </div>
                  <Link
                    to="/customer/gift-cards/orders"
                    onClick={closeModal}
                    className="w-full py-3 rounded-2xl font-black bg-gradient-to-r from-[#ffd166] to-[#f7a83b] text-slate-950 flex items-center justify-center"
                  >
                    Open My Vouchers
                  </Link>
                  <Button
                    onClick={closeModal}
                    className="w-full py-3 rounded-2xl font-black bg-emerald-600 hover:bg-emerald-500 text-white"
                  >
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
                      <h4 className="text-base font-black text-slate-900 dark:text-white">
                        That purchase could not be completed
                      </h4>
                      <p className="text-xs text-slate-500">
                        Nothing is owed — any locked funds are returned automatically.
                      </p>
                      <Button
                        onClick={closeModal}
                        className="w-full py-3 rounded-2xl font-black bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        Done
                      </Button>
                    </>
                  ) : currentOrder?.status === 'MANUAL_REVIEW' ? (
                    <>
                      <div className="w-16 h-16 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto ring-8 ring-amber-500/10">
                        <AlertTriangle className="w-8 h-8" />
                      </div>
                      <h4 className="text-base font-black text-slate-900 dark:text-white">
                        Your purchase is under review
                      </h4>
                      <p className="text-xs text-slate-500">Check My Vouchers shortly for an update.</p>
                      <Button
                        onClick={closeModal}
                        className="w-full py-3 rounded-2xl font-black bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950"
                      >
                        Done
                      </Button>
                    </>
                  ) : currentOrder?.status !== 'COMPLETED' ? (
                    <VoucherProcessingTimer
                      createdAt={currentOrder?.createdAt}
                      status={currentOrder?.status}
                      itemLabel="gift card"
                      ordersPath="/customer/gift-cards/orders"
                      accent="amber"
                      onRefresh={() => void orderStatus.refetch()}
                      onClose={closeModal}
                      isFetching={orderStatus.isFetching}
                    />
                  ) : isTopup ? (
                    <>
                      <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
                        <CheckCircle2 className="w-8 h-8" />
                      </div>
                      <h4 className="text-base font-black text-slate-900 dark:text-white">
                        Delivered to your account
                      </h4>
                      <p className="text-xs text-slate-500">
                        {currentOrder.productName} {currentOrder.packLabel} was sent
                        {currentOrder.gamingUid ? ' straight to' : ' to your game account'}
                      </p>
                      {currentOrder.gamingUid && (
                        <span className="text-xl font-black font-mono tracking-wide text-slate-900 dark:text-white block break-all">
                          {currentOrder.gamingUid}
                        </span>
                      )}
                      <p className="text-[11px] text-slate-500">
                        There is no code for a top-up — check the game to see it land.
                      </p>
                      <Button
                        onClick={closeModal}
                        className="w-full py-3 rounded-2xl font-black bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        Done
                      </Button>
                    </>
                  ) : code.isError ? (
                    <>
                      <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
                        <CheckCircle2 className="w-8 h-8" />
                      </div>
                      <p className="text-xs text-slate-500">
                        Your gift card is ready, but the code could not be loaded just now.
                      </p>
                      <Button
                        onClick={closeModal}
                        className="w-full py-3 rounded-2xl font-black bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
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
                          Voucher Generated Instantly
                        </span>
                        <h4 className="text-lg font-black text-slate-900 dark:text-white mt-1">
                          {currentOrder.productName} {currentOrder.packLabel}
                        </h4>
                        <p className="text-xs text-slate-500 font-mono">
                          Paid: ₹{grp2(currentOrder.priceInr)} ({dp2(currentOrder.usdtAmount)} USDT)
                        </p>
                      </div>

                      {/* This product asked for a player ID and still delivers a
                          code — Free Fire Diamonds is sold as a Google Play
                          redeem code. Saying so is the difference between a
                          customer redeeming it and a customer waiting for
                          diamonds that are never coming. */}
                      {currentOrder.gamingUid && (
                        <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-left">
                          <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-relaxed">
                            <span className="font-bold">Redeem this yourself.</span> This pack is
                            delivered as a code, not as a direct credit — nothing was sent to{' '}
                            <span className="font-mono font-bold">{currentOrder.gamingUid}</span>.
                            Redeem the code below, then buy in-game.
                          </p>
                        </div>
                      )}

                      <div className="p-4 rounded-2xl bg-gradient-to-br from-emerald-50/70 via-slate-50 to-slate-50 dark:from-emerald-950/20 dark:via-slate-800/70 dark:to-slate-800/70 border border-emerald-500/25 space-y-2.5 text-left">
                        <span className="text-[10px] font-extrabold uppercase text-emerald-700 dark:text-emerald-400 tracking-wider block">
                          Your Digital Voucher
                        </span>

                        <div className="bg-white dark:bg-slate-900 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 block">
                              Voucher Code
                            </span>
                            <span className="font-mono text-sm font-black text-slate-900 dark:text-white tracking-wider break-all block">
                              {code.data.code}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopy(code.data.code, 'code')}
                            aria-label="Copy voucher code"
                            title={copiedField === 'code' ? 'Copied' : 'Copy voucher code'}
                            className="p-1.5 rounded-lg bg-transparent text-slate-400 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 transition-colors cursor-pointer shrink-0 flex items-center justify-center"
                          >
                            {copiedField === 'code' ? (
                              <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                        </div>

                        {code.data.pin && (
                          <div className="bg-white dark:bg-slate-900 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400 block">
                                PIN
                              </span>
                              <span className="font-mono text-sm font-black text-slate-900 dark:text-white tracking-[0.2em] break-all block">
                                {code.data.pin}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopy(code.data.pin!, 'pin')}
                              aria-label="Copy PIN"
                              title={copiedField === 'pin' ? 'Copied' : 'Copy PIN'}
                              className="p-1.5 rounded-lg bg-transparent text-slate-400 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 transition-colors cursor-pointer shrink-0 flex items-center justify-center"
                            >
                              {copiedField === 'pin' ? (
                                <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </button>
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

                        <p className="text-[10px] text-slate-500 pt-0.5">
                          Redeem on {currentOrder.productName}&apos;s app or website at checkout.
                        </p>
                      </div>

                      <Button
                        onClick={closeModal}
                        className="w-full py-3 rounded-2xl font-black bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        Done &amp; Save Voucher
                      </Button>
                    </>
                  ) : (
                    <div className="py-6 space-y-3">
                      <Loader2 className="w-8 h-8 mx-auto animate-spin text-amber-500" />
                      <p className="text-xs text-slate-500 font-semibold">Fetching your code securely…</p>
                    </div>
                  )}
                </div>
              ) : step === 'confirm' && quote ? (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-sm font-black text-slate-900 dark:text-white">
                      Confirm your purchase
                    </h4>
                    <p className="text-xs text-slate-500">
                      {selectedProduct.name} — {activeLabel}
                      {qty > 1 ? ` × ${qty}` : ''}
                    </p>
                  </div>

                  {priceNotice && (
                    <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/25 flex items-start gap-2.5 text-[11px] text-slate-700 dark:text-slate-300">
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      <p className="leading-snug">{priceNotice}</p>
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
                        Voucher Value
                      </span>
                      <span className="text-base font-black text-white font-mono">
                        ₹{grp2(multiplyInr(quote.priceInr, qty))}
                      </span>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>Once revealed, a gift card code cannot be returned or refunded.</span>
                  </p>

                  <Button
                    onClick={handleConfirmTap}
                    disabled={batchBuying}
                    className="w-full py-3.5 rounded-2xl font-black bg-gradient-to-r from-[#ffd166] via-[#f7a83b] to-[#f59e26] hover:opacity-95 text-slate-950 shadow-lg shadow-amber-500/25 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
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
                <div className="flex-1 min-h-0 flex flex-col gap-2">
                  {/* Scrollable top zone (notices + denomination grid + custom input) */}
                  <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
                  {reachability === 'OK' && selectedPack && !rateAvailable && (
                    <div className="p-2 rounded-xl bg-amber-400/10 border border-amber-400/20 flex items-start gap-2 text-[10.5px] text-slate-600 dark:text-slate-300">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      <p className="leading-snug">
                        Live pricing is temporarily unavailable, so buying is paused for now.
                      </p>
                    </div>
                  )}

                  {buyError && (
                    <div className="p-2 rounded-xl bg-rose-400/10 border border-rose-400/20 text-[10.5px] text-rose-600 dark:text-rose-300 font-medium">
                      <p className="leading-snug">{buyError}</p>
                    </div>
                  )}

                  {/* Available Denomination Chips — exact 2-col compact match */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-slate-500 dark:text-[#94A3B8]">
                        Choose Denomination
                      </span>
                      {inStockPacks.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-amber-600 dark:text-[#FFD233]">
                          <Zap className="w-3 h-3 fill-current" />
                          Available
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {inStockPacks.map((pack) => {
                        const active = !isCustomSelected && selectedPack?.optionId === pack.optionId
                        const disc = discountBreakdown(pack.faceValueInr, pack.priceInr)
                        const faceCompact = formatInrCompact(pack.faceValueInr)
                        return (
                          <button
                            key={pack.optionId}
                            type="button"
                            onClick={() => {
                              setIsCustomSelected(false)
                              setSelectedOptionId(pack.optionId)
                            }}
                            className={cn(
                              'relative py-1.5 px-1.5 rounded-xl border text-center transition-all cursor-pointer active:scale-[0.98]',
                              active
                                ? 'border-[#FFD666] bg-gradient-to-b from-[#FFCE44] via-[#FFB321] to-[#FF9B12] text-[#0B0F1A] shadow-[0_3px_12px_rgba(255,179,33,0.25)]'
                                : 'border-slate-200 dark:border-[#1E2D45] bg-slate-50 dark:bg-[#0E1626] text-slate-900 dark:text-white hover:border-[#f7a83b]/60 dark:hover:border-[#334155]',
                            )}
                          >
                            {active && (
                              <span className="absolute top-1.5 right-1.5 w-3.5 h-3.5 rounded-full bg-[#1E2330] text-[#FFCE44] flex items-center justify-center shadow-xs">
                                <Check className="w-2 h-2 stroke-[3.5]" />
                              </span>
                            )}
                            <span
                              className={cn(
                                'text-[14px] font-black block truncate leading-tight tracking-tight',
                                active ? 'text-[#0B0F1A]' : 'text-slate-900 dark:text-white',
                              )}
                            >
                              {pack.label}
                            </span>
                            <span
                              className={cn(
                                'text-[9.5px] font-mono flex items-center justify-center gap-1 leading-tight mt-0.5',
                                active ? 'text-[#0B0F1A] font-extrabold' : 'text-slate-700 dark:text-[#E2E8F0] font-semibold',
                              )}
                            >
                              <span>₹{grp2(pack.priceInr)}</span>
                              {disc.hasDiscount && (
                                <span
                                  className={cn(
                                    'line-through text-[9px] font-medium',
                                    active ? 'text-[#0B0F1A]/55' : 'text-slate-400 dark:text-[#64748B]',
                                  )}
                                >
                                  ₹{faceCompact}
                                </span>
                              )}
                            </span>
                            {disc.hasDiscount && (
                              <span
                                className={cn(
                                  'mt-0.5 inline-flex items-center rounded-full px-1.5 py-[1px] text-[8px] font-black tracking-wide leading-tight',
                                  active
                                    ? 'bg-[#1E2330]/20 text-[#0B0F1A]'
                                    : 'bg-emerald-500/15 dark:bg-[#145338] text-emerald-700 dark:text-[#4ADE80]',
                                )}
                              >
                                {disc.percentText} OFF
                              </span>
                            )}
                          </button>
                        )
                      })}
                      {supportsCustom && (
                        <button
                          key="__custom__"
                          type="button"
                          onClick={() => {
                            setIsCustomSelected(true)
                            setBuyError(null)
                          }}
                          className={cn(
                            'relative py-1.5 px-1.5 rounded-xl border text-center transition-all cursor-pointer active:scale-[0.98] flex flex-col items-center justify-center',
                            isCustomSelected
                              ? 'border-[#FFD666] bg-gradient-to-b from-[#FFCE44] via-[#FFB321] to-[#FF9B12] text-[#0B0F1A] shadow-[0_3px_12px_rgba(255,179,33,0.25)]'
                              : 'border-dashed border-amber-400/50 dark:border-[#f7a83b]/40 bg-amber-500/[0.06] dark:bg-[#0E1626] text-slate-800 dark:text-slate-100 hover:border-[#f7a83b]',
                          )}
                        >
                          {isCustomSelected && (
                            <span className="absolute top-1.5 right-1.5 w-3.5 h-3.5 rounded-full bg-[#1E2330] text-[#FFCE44] flex items-center justify-center shadow-xs">
                              <Check className="w-2 h-2 stroke-[3.5]" />
                            </span>
                          )}
                          <span className="text-[13px] font-black block leading-tight">Custom</span>
                          <span
                            className={cn(
                              'text-[9px] font-mono block mt-0.5 truncate max-w-full',
                              isCustomSelected
                                ? 'text-[#0B0F1A] font-bold'
                                : 'text-amber-700 dark:text-[#FFD233]',
                            )}
                          >
                            ₹{minCustomNum.toLocaleString('en-IN')}–₹{maxCustomNum.toLocaleString('en-IN')}
                          </span>
                        </button>
                      )}
                      {inStockPacks.length === 0 && !supportsCustom && (
                        <p className="text-[11px] text-slate-500 col-span-full py-2">
                          No packs are currently in stock for this brand.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Custom Amount Input (shown when the Custom chip is selected) */}
                  {supportsCustom && isCustomSelected && (
                    <div className="space-y-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="custom-voucher-amount"
                          className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                        >
                          Custom Amount (INR)
                        </label>
                        <span className="text-[10px] font-mono font-bold text-amber-700 dark:text-[#ffd166]">
                          Min ₹{minCustomNum.toLocaleString('en-IN')} • Max ₹{maxCustomNum.toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400">
                          ₹
                        </span>
                        <input
                          id="custom-voucher-amount"
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          autoFocus
                          value={customAmountInput}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D/g, '')
                            setCustomAmountInput(digits)
                            setBuyError(null)
                          }}
                          placeholder={`Enter ₹${minCustomNum.toLocaleString('en-IN')} – ₹${maxCustomNum.toLocaleString('en-IN')}`}
                          className="w-full pl-8 pr-10 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-mono font-black text-slate-900 dark:text-white placeholder:text-slate-400 placeholder:font-sans placeholder:font-medium focus:outline-none focus:ring-2 focus:ring-[#f7a83b]/45 focus:border-[#f7a83b]"
                        />
                        {customQuoting && (
                          <Loader2 className="w-4 h-4 animate-spin text-[#f7a83b] absolute right-3.5 top-1/2 -translate-y-1/2" />
                        )}
                      </div>
                      {customValidationError ? (
                        <p className="text-[11px] font-bold text-rose-500">{customValidationError}</p>
                      ) : customQuote.isError ? (
                        <p className="text-[11px] font-bold text-rose-500">
                          {customQuote.error instanceof Error
                            ? customQuote.error.message
                            : 'Could not quote this amount.'}
                        </p>
                      ) : (
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          Whole rupee amounts between ₹{minCustomNum.toLocaleString('en-IN')} and ₹{maxCustomNum.toLocaleString('en-IN')}.
                        </p>
                      )}
                    </div>
                  )}

                  </div>

                  <QuantityStepper
                    value={qty}
                    onChange={setQuantity}
                    disabled={batchBuying}
                  />

                  {/* Pinned Bottom Zone: Summary Card + Disclaimer + Buy Button (ALWAYS visible without scrolling!) */}
                  <div className="shrink-0 space-y-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/60">
                  {/* Prominent Discount & Payment Breakdown Summary Card — compact zero-scroll */}
                  {/* Prominent Horizontal 3-Column Summary Card — premium fintech polish */}
                  {(selectedPack || isCustomSelected) && (
                    <div className="relative rounded-2xl border border-[#f7a83b]/70 dark:border-[#FBBF24]/75 bg-gradient-to-br from-[#FFFDF5] via-[#FEF3C7]/40 to-white dark:from-[#162038] dark:via-[#0F172A] dark:to-[#131A2E] text-slate-900 dark:text-white p-2.5 sm:p-3 shadow-[0_8px_24px_-12px_rgba(245,158,11,0.35)] dark:shadow-[0_0_26px_rgba(234,179,8,0.16),inset_0_1px_0_rgba(255,255,255,0.08)] overflow-hidden">
                      {/* Specular top highlight & soft ambient glow */}
                      <div className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-[#FDE047]/70 to-transparent" />
                      <div className="pointer-events-none absolute -left-6 top-1/2 -translate-y-1/2 w-24 h-24 rounded-full bg-blue-500/20 dark:bg-blue-500/25 blur-2xl" />
                      <div className="pointer-events-none absolute -right-8 -bottom-8 w-28 h-28 rounded-full bg-amber-400/15 dark:bg-amber-400/20 blur-2xl" />

                      <div className="relative z-10 flex items-center gap-2 min-[400px]:gap-2.5 sm:gap-3 min-w-0">
                        {/* Left: Big 3D Blue Gift Box + Gold Ribbon */}
                        <div className="relative shrink-0">
                          <svg
                            viewBox="0 0 120 120"
                            className="w-10 h-10 min-[400px]:w-12 min-[400px]:h-12 sm:w-14 sm:h-14 shrink-0 drop-shadow-[0_8px_16px_rgba(37,99,235,0.48)] transition-transform duration-300 hover:scale-105"
                            aria-hidden="true"
                          >
                            <defs>
                              <linearGradient id="gbFront" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stopColor="#3B82F6" />
                                <stop offset="100%" stopColor="#1D4ED8" />
                              </linearGradient>
                              <linearGradient id="gbSide" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stopColor="#1E40AF" />
                                <stop offset="100%" stopColor="#172554" />
                              </linearGradient>
                              <linearGradient id="gbTop" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stopColor="#60A5FA" />
                                <stop offset="100%" stopColor="#2563EB" />
                              </linearGradient>
                              <linearGradient id="gbGold" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stopColor="#FEF08A" />
                                <stop offset="45%" stopColor="#FBBF24" />
                                <stop offset="100%" stopColor="#D97706" />
                              </linearGradient>
                              <linearGradient id="gbGoldDark" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#F59E0B" />
                                <stop offset="100%" stopColor="#B45309" />
                              </linearGradient>
                            </defs>
                            <path d="M16 32 L18.5 38 L24.5 40.5 L18.5 43 L16 49 L13.5 43 L7.5 40.5 L13.5 38 Z" fill="#FDE047" />
                            <path d="M31 18 L32.5 22 L36.5 23.5 L32.5 25 L31 29 L29.5 25 L25.5 23.5 L29.5 22 Z" fill="#FACC15" />
                            <path d="M104 42 L106 47 L111 49 L106 51 L104 56 L102 51 L97 49 L102 47 Z" fill="#FDE047" />
                            <ellipse cx="60" cy="103" rx="34" ry="6" fill="#000000" opacity="0.28" />
                            <polygon points="24,52 60,68 60,100 24,84" fill="url(#gbFront)" />
                            <polygon points="60,68 96,52 96,84 60,100" fill="url(#gbSide)" />
                            <polygon points="38,58.2 47,62.2 47,94.2 38,90.2" fill="url(#gbGold)" />
                            <polygon points="73,62.2 82,58.2 82,90.2 73,94.2" fill="url(#gbGoldDark)" />
                            <polygon points="24,52 60,68 96,52 96,57 60,73 24,57" fill="#0F172A" opacity="0.25" />
                            <polygon points="20,40 60,24 100,40 60,57" fill="url(#gbTop)" />
                            <polygon points="20,40 60,57 60,67 20,50" fill="url(#gbFront)" />
                            <polygon points="60,57 100,40 100,50 60,67" fill="url(#gbSide)" />
                            <polygon points="36,33.6 46,29.6 84,46.6 74,50.8" fill="url(#gbGold)" />
                            <polygon points="36,46.8 74,29.6 84,33.6 46,50.8" fill="url(#gbGold)" />
                            <polygon points="36,46.8 46,50.8 46,60.8 36,56.8" fill="url(#gbGold)" />
                            <polygon points="74,50.8 84,46.8 84,56.8 74,60.8" fill="url(#gbGoldDark)" />
                            <path d="M58 37 C44 16, 22 22, 26 37 C29 45, 45 43, 58 37 Z" fill="url(#gbGold)" />
                            <path d="M62 37 C76 16, 98 22, 94 37 C91 45, 75 43, 62 37 Z" fill="url(#gbGold)" />
                            <rect x="52" y="29" width="16" height="14" rx="5" fill="url(#gbGold)" stroke="#FEF08A" strokeWidth="1" />
                          </svg>
                        </div>

                        {/* Middle: You'll Get full face value (length-aware sizing for ₹10 to ₹1,00,000+) */}
                        <div className="shrink-0 pr-2 sm:pr-2.5 border-r border-amber-500/25 dark:border-white/15">
                          <span className="text-[8.5px] min-[400px]:text-[9.5px] font-bold uppercase tracking-wider text-amber-800/80 dark:text-[#FDE68A]/90 block leading-tight whitespace-nowrap">
                            You&apos;ll Get
                          </span>
                          <span
                            className={cn(
                              'font-black text-slate-900 dark:text-white leading-[1.08] tracking-tight block mt-0.5 tabular-nums whitespace-nowrap',
                              (activeFaceValueInr ? formatInrCompact(activeFaceValueInr).length : 0) >= 5
                                ? 'text-[15px] sm:text-[18px]'
                                : (activeFaceValueInr ? formatInrCompact(activeFaceValueInr).length : 0) >= 4
                                  ? 'text-[17px] sm:text-[20px]'
                                  : 'text-[20px] sm:text-[23px]',
                            )}
                          >
                            {payableFaceInr
                              ? `₹${formatInrCompact(payableFaceInr)}`
                              : '—'}
                          </span>
                          <span className="text-[8px] min-[400px]:text-[8.5px] font-semibold text-slate-500 dark:text-slate-300/90 block leading-tight mt-0.5 whitespace-nowrap">
                            Full Value
                          </span>
                        </div>

                        {/* Right: Exact Payment Breakdown (zero overflow for ANY amount) */}
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-center justify-between gap-1 text-[9px] min-[400px]:text-[10px]">
                            <span className="text-slate-600 dark:text-slate-300 font-medium truncate">Voucher Value</span>
                            <span className="font-bold text-slate-900 dark:text-white tabular-nums shrink-0 whitespace-nowrap">
                              {payableFaceInr ? `₹${grp2(payableFaceInr)}` : '—'}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-1 text-[9px] min-[400px]:text-[10px]">
                            <span className="text-emerald-700 dark:text-[#4ADE80] font-bold truncate">
                              Discount{payableDiscount.hasDiscount ? ` (${payableDiscount.percentText})` : ''}
                            </span>
                            <span className="font-extrabold text-emerald-700 dark:text-[#4ADE80] tabular-nums shrink-0 whitespace-nowrap">
                              {payableDiscount.hasDiscount
                                ? `-₹${grp2(payableDiscount.discountInr)}`
                                : '₹0.00'}
                            </span>
                          </div>

                          <div className="mt-1 px-2 py-1.5 rounded-xl bg-amber-500/15 dark:bg-gradient-to-r dark:from-[#2C2415] dark:to-[#3E2F12] border border-amber-500/40 dark:border-[#FBBF24]/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] flex items-center justify-between gap-1 min-w-0 overflow-hidden">
                            <span className="text-[9.5px] min-[400px]:text-[10.5px] font-black text-slate-900 dark:text-white shrink-0 whitespace-nowrap">
                              You Pay
                            </span>
                            <div className="text-right leading-none min-w-0">
                              <span
                                className={cn(
                                  'font-black text-amber-700 dark:text-[#FFD233] tracking-tight tabular-nums block whitespace-nowrap',
                                  (activePriceInr ? grp2(activePriceInr).length : 0) >= 9
                                    ? 'text-[11.5px] sm:text-[14px]'
                                    : (activePriceInr ? grp2(activePriceInr).length : 0) >= 7
                                      ? 'text-[13px] sm:text-[15.5px]'
                                      : 'text-[15px] sm:text-[17px]',
                                )}
                              >
                                {customQuoting
                                  ? '…'
                                  : payableInr
                                    ? `₹${grp2(payableInr)}`
                                    : '—'}
                              </span>
                              {!customQuoting && payableUsdt && (
                                <span className="text-[7.5px] min-[400px]:text-[8px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums block mt-0.5 whitespace-nowrap">
                                  ≈ {dp2(payableUsdt)} USDT
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 leading-tight">
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">Once revealed, codes cannot be returned or refunded.</span>
                  </p>

                  <Button
                    onClick={handleBuyTap}
                    disabled={!canBuy || batchBuying}
                    className="w-full py-3.5 rounded-2xl font-black bg-gradient-to-r from-[#FFD23F] via-[#FFB31A] to-[#FF9500] hover:brightness-105 text-[#0B0F1A] shadow-[0_6px_22px_rgba(255,179,26,0.38)] hover:shadow-[0_8px_28px_rgba(255,179,26,0.5)] active:scale-[0.985] transition-all text-[13.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {batchBuying ? (
                      <span>{batchProgress ?? 'Processing…'}</span>
                    ) : (
                      <>
                        <ShoppingCart className="w-4.5 h-4.5 stroke-[2.3]" />
                        <span>
                          {qty > 1
                            ? `Buy ${qty} ${selectedProduct.name}`
                            : isCustomSelected && activeLabel
                              ? `Buy ${activeLabel}`
                              : `Buy ${selectedProduct.name}`}
                        </span>
                        <ArrowRight className="w-4.5 h-4.5 stroke-[2.6]" />
                      </>
                    )}
                  </Button>
                  </div>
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
