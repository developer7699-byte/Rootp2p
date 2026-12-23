import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  Gift,
  Plus,
  Search,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ArrowRight,
  // Zap, // Demo Dispatch Simulator hidden
  // Store, // Demo Merchant Forwarded hidden
  Sliders,
  Copy,
  Check,
  Eye,
  Trash2,
  X,
  ExternalLink,
  ShieldCheck,
  Layers,
  // Sparkles, // Demo Dispatch Simulator hidden
  Server,
  Lock,
  BellRing,
  RefreshCw,
  Percent,
  PackageSearch,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
/* Demo store imports commented out — only live Phase 2 vault, engine, alerts & held orders active
import {
  useAdminStore,
  type GiftCardOrderRouteLog,
} from '@/lib/admin-store'
*/
import { ToastNotification } from '@/components/ui/ToastNotification'
// import { DemoBadge } from '@/components/ui/DemoBadge'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { AdminModal } from './AdminModal'
import { AdminPageHeader } from './AdminUi'
import {
  ackEngineAlert,
  checkEngineAccount,
  engineErrorText,
  fetchEngineAccounts,
  fetchEngineAlerts,
  fetchEngineHealth,
  fetchEngineStock,
  fetchHeldStoreOrders,
  fetchMargin,
  fetchVault,
  fetchVaultBrands,
  loadVaultBatch,
  revealVaultCard,
  setBrandThreshold,
  voidVaultCard,
  type VaultBrand,
  type VaultCard,
  type VaultCardStatus,
  importEngineAccountCookie,
  MARGIN_MAX,
  MARGIN_MIN,
  pauseEngine,
  resolveHeldOrder,
  resumeEngine,
  setMargin,
  setProductActive,
  syncCatalogue,
  type EngineStockEntry,
  type EngineStockReport,
} from './admin-adapter'
import { AdminLoadError } from './AdminLoadError'
import { dp2, grp2 } from '../customer/wallet-adapter'

/**
 * The engine's stock report puts an inactive product in **two** groups: the
 * `paused_products` check is a plain `if`, and the status check that follows
 * is a separate `if`/`elif`/`else` (`catalog_sync.py:634`). So a paused
 * product arrives both under `paused_products` and under its stock status.
 *
 * Rendered as handed to us that product gets two rows, two identical enable
 * buttons and two margin inputs sharing one DOM id. These two helpers keep
 * each product in exactly one place: the status groups show only what is
 * actually sellable, and "Paused by the engine" owns the rest.
 */
function sellable(rows: EngineStockEntry[]): EngineStockEntry[] {
  return rows.filter((r) => r.is_active)
}

/** Every product the report mentions, once, in a stable order. */
function everyProduct(stock: EngineStockReport): EngineStockEntry[] {
  const seen = new Set<string>()
  return [
    ...stock.in_stock,
    ...stock.partial,
    ...stock.out_of_stock,
    ...stock.paused_products,
  ].filter((r) => !seen.has(r.keyword) && seen.add(r.keyword))
}

export function AdminGiftCards() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const isSuperAdmin = !!user?.roles.includes('SUPER_ADMIN')

  /* Demo mock router/simulator store commented out
  const {
    giftCardApiRouter,
    giftCardRouteLogs,
    toggleApiStockAvailability,
    fulfillGiftCardOrder,
    merchantFulfillGiftCard,
    forwardedGiftCardsCount,
  } = useAdminStore()
  */

  // The live sections on this screen. The vault, the merchant-forwarded tier
  // and the dispatch simulator stay client-side mock
  // (docs/decisions/2026-11-28-keep-out-of-prd-ui-on-mock.md) until slice 3.
  const queryClient = useQueryClient()
  const heldQuery = useQuery({ queryKey: ['admin', 'store', 'held'], queryFn: fetchHeldStoreOrders })
  const heldOrders = heldQuery.data ?? []

  const engineQuery = useQuery({
    queryKey: ['admin', 'store', 'engine', 'health'],
    queryFn: fetchEngineHealth,
    // The engine is a separate process; its mode, its healthy account count
    // and its sync freshness all move without anything on this page doing
    // something. Half a minute is often enough to be current and rare enough
    // not to drive a browser pool.
    refetchInterval: 30_000,
  })
  const engine = engineQuery.data

  const accountsQuery = useQuery({
    queryKey: ['admin', 'store', 'engine', 'accounts'],
    queryFn: fetchEngineAccounts,
    // An account dies without anything on this page doing something: a Rooter
    // session expires, or the circuit breaker trips mid-order. Same cadence as
    // the health tile above, for the same reason.
    refetchInterval: 30_000,
  })
  const engineAccounts = accountsQuery.data?.accounts ?? []

  /**
   * The pasted Rooter sign-in, per account.
   *
   * Held in component state and nowhere else — never localStorage, never a
   * query cache — and cleared the moment the import succeeds. A live
   * credential should outlive the keystroke that sent it by as little as
   * possible.
   */
  const [accountTokens, setAccountTokens] = useState<Record<number, string>>({})
  const [accountReason, setAccountReason] = useState('')
  const [accountError, setAccountError] = useState<string | null>(null)
  const [importingAccountId, setImportingAccountId] = useState<number | null>(null)

  const cookieMutation = useMutation({
    mutationFn: (vars: { accountId: number; cookieOrToken: string }) =>
      importEngineAccountCookie({
        accountId: vars.accountId,
        cookieOrToken: vars.cookieOrToken,
        reason: accountReason.trim(),
      }),
    onSuccess: async (_data, vars) => {
      setAccountTokens((prev) => ({ ...prev, [vars.accountId]: '' }))
      setAccountReason('')
      setImportingAccountId(null)
      showToast(
        `Account #${vars.accountId} signed in. Its failure count and cooldown are cleared.`,
      )
      // Both the per-account rows and the "X of Y healthy" tile move on an
      // import, and they come from two different queries.
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
    },
    onError: (err: unknown) => {
      setImportingAccountId(null)
      setAccountError(engineErrorText(err))
    },
  })

  /** The live reading, held per account until the row re-renders with it. */
  const [checkingAccountId, setCheckingAccountId] = useState<number | null>(null)

  const checkMutation = useMutation({
    mutationFn: (accountId: number) => checkEngineAccount(accountId),
    onSuccess: async (result) => {
      setCheckingAccountId(null)
      showToast(
        result.healthy
          ? `Account #${result.account_id} holds ₹${grp2(dp2(String(result.balance)))} on Rooter right now.`
          : `Account #${result.account_id} could not be read: ${result.reason}`,
      )
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
    },
    onError: (err: unknown) => {
      setCheckingAccountId(null)
      setAccountError(engineErrorText(err))
    },
  })

  /** A reason first, same as every other engine mutation on this panel: our
   *  API writes the audit row before it forwards anything. The token itself
   *  never reaches that row — only that an import happened, and by whom. */
  function importAccountCookie(accountId: number): void {
    setAccountError(null)
    const token = (accountTokens[accountId] ?? '').trim()
    if (!accountReason.trim()) {
      setAccountError('Signing an account in needs a reason — it goes on the audit trail.')
      return
    }
    if (!token) {
      setAccountError('Paste the user_auth token or the exported cookie JSON first.')
      return
    }
    setImportingAccountId(accountId)
    cookieMutation.mutate({ accountId, cookieOrToken: token })
  }

  /** Typed before a pause, and carried into the audit row our API writes. */
  const [pauseReason, setPauseReason] = useState('')
  const [pauseError, setPauseError] = useState<string | null>(null)
  const [pendingPause, setPendingPause] = useState(false)

  const pauseMutation = useMutation({
    mutationFn: (reason: string) => pauseEngine(reason),
    onSuccess: async () => {
      setPendingPause(false)
      setPauseReason('')
      showToast('Fulfilment paused. Queued orders keep their funds locked.')
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
    },
    onError: (err: unknown) => setPauseError(engineErrorText(err)),
  })

  /* ---------------------------------------------------------------------
     Resolving one held order. The form is per-row: `resolvingId` is the
     order whose form is open, and null means none is.
     --------------------------------------------------------------------- */
  const [resolvingId, setResolvingId] = useState<string | null>(null)
  const [resolveStatus, setResolveStatus] = useState<'COMPLETED' | 'FAILED'>('FAILED')
  const [resolveCode, setResolveCode] = useState('')
  const [resolvePin, setResolvePin] = useState('')
  const [resolveReason, setResolveReason] = useState('')
  const [resolveError, setResolveError] = useState<string | null>(null)

  function closeResolveForm() {
    setResolvingId(null)
    setResolveStatus('FAILED')
    setResolveCode('')
    setResolvePin('')
    setResolveReason('')
    setResolveError(null)
  }

  const resolveMutation = useMutation({
    mutationFn: (vars: { orderId: string }) =>
      resolveHeldOrder(vars.orderId, {
        status: resolveStatus,
        code: resolveStatus === 'COMPLETED' ? resolveCode.trim() : undefined,
        pin:
          resolveStatus === 'COMPLETED' && resolvePin.trim()
            ? resolvePin.trim()
            : undefined,
        reason: resolveReason.trim(),
      }),
    onSuccess: async () => {
      closeResolveForm()
      showToast(
        'Sent to the engine. The customer\u2019s balance changes when its callback arrives.',
      )
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'held'] })
    },
    onError: (err: unknown) => setResolveError(engineErrorText(err)),
  })

  function submitResolution(orderId: string) {
    if (!resolveReason.trim()) {
      setResolveError('A resolution needs a reason — it goes on the audit trail.')
      return
    }
    if (resolveStatus === 'COMPLETED' && !resolveCode.trim()) {
      // Otherwise the customer gets a COMPLETED order with nothing sealed
      // against it, and the reveal route answers 409 forever.
      setResolveError('Resolving as delivered needs the card code you delivered.')
      return
    }
    setResolveError(null)
    resolveMutation.mutate({ orderId })
  }

  const resumeMutation = useMutation({
    mutationFn: (reason: string) => resumeEngine(reason),
    onSuccess: async () => {
      setPauseReason('')
      showToast('Fulfilment resumed. The engine is working through its queue.')
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
    },
    onError: (err: unknown) => setPauseError(engineErrorText(err)),
  })

  /* ---------------------------------------------------------------------
     The engine's operational half (round `rooter-selfhost-r1`, Q4): its
     alerts, its catalogue and its margin. Account credentials are not here
     on purpose — cookie import gets its own slice (Q5).
     --------------------------------------------------------------------- */
  const alertsQuery = useQuery({
    queryKey: ['admin', 'store', 'engine', 'alerts'],
    queryFn: fetchEngineAlerts,
  })
  const alerts = alertsQuery.data ?? []

  const stockQuery = useQuery({
    queryKey: ['admin', 'store', 'engine', 'stock'],
    queryFn: fetchEngineStock,
  })
  const stock = stockQuery.data

  const marginQuery = useQuery({
    queryKey: ['admin', 'store', 'engine', 'margin'],
    queryFn: fetchMargin,
  })

  /** Typed before acknowledging an alert; goes on the audit row. */
  const [ackReason, setAckReason] = useState('')
  const [alertError, setAlertError] = useState<string | null>(null)

  const ackMutation = useMutation({
    mutationFn: (alertId: number) => ackEngineAlert(alertId, ackReason.trim()),
    onSuccess: async () => {
      setAckReason('')
      showToast('Alert acknowledged.')
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
    },
    onError: (err: unknown) => setAlertError(engineErrorText(err)),
  })

  /** One reason serves every catalogue change on this panel — a sync, or a
   *  product being enabled or disabled. */
  const [catalogueReason, setCatalogueReason] = useState('')
  const [catalogueError, setCatalogueError] = useState<string | null>(null)
  const [pendingFullSync, setPendingFullSync] = useState(false)

  const syncMutation = useMutation({
    /** `undefined` is the whole catalogue. */
    mutationFn: (keyword: string | undefined) =>
      syncCatalogue(keyword, catalogueReason.trim()),
    onSuccess: async (res, keyword) => {
      setPendingFullSync(false)
      const body =
        res && typeof res === 'object' ? (res as Record<string, unknown>) : null
      if (body && body.ok === false) {
        const msg =
          (typeof body.error === 'string' && body.error) ||
          (typeof body.message === 'string' && body.message) ||
          'Sync failed on the engine.'
        setCatalogueError(msg)
        showToast(msg)
        await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
        return
      }
      setCatalogueReason('')
      setCatalogueError(null)
      // Deliberately says nothing about what the sync found: the response is
      // a report of a run that has already finished, and freshness is the
      // health tile's answer. Re-reading the engine is what updates it.
      showToast(
        keyword
          ? `Synced ${keyword}. Catalogue freshness is shown above.`
          : 'Sync requested. Catalogue freshness is shown above.',
      )
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
    },
    onError: (err: unknown) => {
      setPendingFullSync(false)
      const msg = engineErrorText(err)
      setCatalogueError(msg)
      showToast(msg)
    },
  })

  const productMutation = useMutation({
    mutationFn: (vars: { keyword: string; isActive: boolean }) =>
      setProductActive(vars.keyword, vars.isActive, catalogueReason.trim()),
    onSuccess: async () => {
      setCatalogueReason('')
      showToast('Product updated. Any auto-pause on it is cleared.')
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
    },
    onError: (err: unknown) => setCatalogueError(engineErrorText(err)),
  })

  /** The margin is the engine's, global and per product (Q2). Held as text so
   *  a half-typed figure is not coerced to 0 while the admin is typing, and
   *  `null` until the admin touches it so the field can show what the engine
   *  holds. An empty string is a *cleared* field, which is why it is not the
   *  initial value: falling back to the fetched figure whenever the box is
   *  empty would make clearing it impossible, and the next character typed
   *  would land after a number the admin thought they had deleted. */
  const [globalMargin, setGlobalMargin] = useState<string | null>(null)
  const [productMargins, setProductMargins] = useState<Record<string, string>>({})
  const [marginReason, setMarginReason] = useState('')
  const [marginError, setMarginError] = useState<string | null>(null)

  const marginMutation = useMutation({
    mutationFn: (vars: { marginPercent: number; productKeyword?: string }) =>
      setMargin(vars, marginReason.trim()),
    onSuccess: async () => {
      showToast('Margin saved on the engine.')
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'engine'] })
    },
    onError: (err: unknown) => setMarginError(engineErrorText(err)),
  })

  /**
   * Shared by the global field and every per-product override.
   *
   * The bound is the engine's own (0 to 50), checked here so a mistyped
   * figure costs no round trip and the message names the bound rather than
   * relaying another service's wording.
   */
  function submitMargin(raw: string, productKeyword?: string): void {
    setMarginError(null)
    if (!marginReason.trim()) {
      setMarginError('A margin change needs a reason — it goes on the audit trail.')
      return
    }
    const value = Number(raw)
    if (!raw.trim() || Number.isNaN(value)) {
      setMarginError('Type a margin percentage.')
      return
    }
    if (value < MARGIN_MIN || value > MARGIN_MAX) {
      setMarginError(
        `A margin must be between ${MARGIN_MIN} and ${MARGIN_MAX} percent — that is the engine's own bound.`,
      )
      return
    }
    marginMutation.mutate({ marginPercent: value, productKeyword })
  }

  /** Every catalogue mutation needs the reason first, for the same reason. */
  function withCatalogueReason(run: () => void): void {
    setCatalogueError(null)
    if (!catalogueReason.trim()) {
      const msg = 'A catalogue change needs a reason — it goes on the audit trail.'
      setCatalogueError(msg)
      showToast(msg)
      const input = document.getElementById('catalogue-reason')
      input?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
      input?.focus?.()
      return
    }
    run()
  }

  const tabFromPath = (path: string): 'INVENTORY' | 'ROUTER' | 'LOGS' | 'HELD' => {
    if (path.endsWith('/router')) return 'ROUTER'
    if (path.endsWith('/orders')) return 'HELD'
    return 'INVENTORY'
  }

  const [activeTab, setActiveTab] = useState<'INVENTORY' | 'ROUTER' | 'LOGS' | 'HELD'>(
    () => tabFromPath(pathname),
  )
  useEffect(() => {
    setActiveTab(tabFromPath(pathname))
  }, [pathname])

  const [searchQuery, setSearchQuery] = useState('')
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  /* ---------------------------------------------------------------------
     The vault (store slice 3). Every filter is applied by the API — the
     browser holds one page of rows and no figure of its own.
     --------------------------------------------------------------------- */
  const [brandFilter, setBrandFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'' | VaultCardStatus>('')
  const [page, setPage] = useState(0)
  /** The search box, after it stops moving — one read per phrase, not per key. */
  const [appliedQuery, setAppliedQuery] = useState('')

  const [batchOpen, setBatchOpen] = useState(false)
  const [batch, setBatch] = useState({
    brandSlug: '',
    brandName: '',
    brandCategory: '',
    faceValueInr: '',
    costInr: '',
    priceInr: '',
    expiresAt: '',
    codes: '',
  })

  const [revealTarget, setRevealTarget] = useState<VaultCard | null>(null)
  const [revealReason, setRevealReason] = useState('')
  /** The opened code, held only while its window is open — never cached, and
   *  never written anywhere a later render could read it back. */
  const [revealedSecret, setRevealedSecret] = useState<{ code: string; pin: string | null } | null>(
    null,
  )

  const [voidTarget, setVoidTarget] = useState<VaultCard | null>(null)
  const [voidReason, setVoidReason] = useState('')

  const [thresholdOpen, setThresholdOpen] = useState(false)
  const [thresholdSlug, setThresholdSlug] = useState('')
  const [thresholdValue, setThresholdValue] = useState('')
  const [thresholdReason, setThresholdReason] = useState('')
  const [vaultError, setVaultError] = useState<string | null>(null)

  /* Demo forwarded & simulator state commented out
  // Fulfill Forwarded Order Modal
  const [selectedForwardedOrder, setSelectedForwardedOrder] = useState<GiftCardOrderRouteLog | null>(null)
  const [manualCode, setManualCode] = useState('')
  const [manualPin, setManualPin] = useState('')

  // Simulator State
  const [simBrand, setSimBrand] = useState('Amazon Pay')
  const [simDenom, setSimDenom] = useState(1000)
  const [simResult, setSimResult] = useState<any>(null)
  const [isSimulating, setIsSimulating] = useState(false)
  */

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard?.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  /* --- the vault's live reads ------------------------------------------ */

  const VAULT_PAGE = 50

  const brandsQuery = useQuery({
    queryKey: ['admin', 'store', 'vault', 'brands'],
    queryFn: fetchVaultBrands,
  })
  const vaultBrands: VaultBrand[] = brandsQuery.data ?? []

  // The search box reaches the API, because a voucher the browser never
  // received cannot be found in the browser. Settled first, so a phrase costs
  // one read rather than one per keystroke.
  useEffect(() => {
    const id = setTimeout(() => {
      setAppliedQuery(searchQuery.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(id)
  }, [searchQuery])

  const vaultQuery = useQuery({
    queryKey: ['admin', 'store', 'vault', brandFilter, statusFilter, appliedQuery, page],
    queryFn: () =>
      fetchVault({
        brandSlug: brandFilter || undefined,
        status: statusFilter || undefined,
        q: appliedQuery || undefined,
        limit: VAULT_PAGE,
        offset: page * VAULT_PAGE,
      }),
  })

  const vaultCards = vaultQuery.data?.cards ?? []
  const vaultSummary = vaultQuery.data?.summary
  const vaultTotals = vaultQuery.data?.totals
  /** Rule 18: the money columns exist only because the server sent them. */
  const showsMoney = vaultCards.some((c) => c.costInr !== undefined)
  const lastPage = vaultSummary ? Math.max(0, Math.ceil(vaultSummary.count / VAULT_PAGE) - 1) : 0

  async function refreshVault(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'vault'] })
  }

  const batchMutation = useMutation({
    mutationFn: () =>
      loadVaultBatch({
        brandSlug: batch.brandSlug.trim(),
        brandName: batch.brandName,
        brandCategory: batch.brandCategory,
        faceValueInr: batch.faceValueInr.trim(),
        costInr: batch.costInr.trim(),
        priceInr: batch.priceInr,
        expiresAt: batch.expiresAt,
        codes: batch.codes,
      }),
    onSuccess: async () => {
      setVaultError(null)
      await refreshVault()
    },
    onError: (err: unknown) => setVaultError(engineErrorText(err)),
  })

  const revealMutation = useMutation({
    mutationFn: (vars: { id: string; reason: string }) => revealVaultCard(vars.id, vars.reason),
    onSuccess: async (secret) => {
      setRevealedSecret(secret)
      setVaultError(null)
      // `exposedAt` is now set on the row; the marker comes from the server,
      // never from a flag this screen remembers.
      await refreshVault()
    },
    onError: (err: unknown) => setVaultError(engineErrorText(err)),
  })

  const voidMutation = useMutation({
    mutationFn: (vars: { id: string; reason: string }) => voidVaultCard(vars.id, vars.reason),
    onSuccess: async () => {
      closeVoid()
      showToast('Card voided. The row stays, flagged VOIDED with your reason (rule 19).')
      await refreshVault()
    },
    onError: (err: unknown) => setVaultError(engineErrorText(err)),
  })

  const thresholdMutation = useMutation({
    mutationFn: () =>
      setBrandThreshold(thresholdSlug, Number(thresholdValue), thresholdReason.trim()),
    onSuccess: async (brand) => {
      setThresholdReason('')
      showToast(`${brand.name} warns at or below ${brand.lowStockThreshold} sellable card(s).`)
      await queryClient.invalidateQueries({ queryKey: ['admin', 'store', 'vault', 'brands'] })
    },
    onError: (err: unknown) => setVaultError(engineErrorText(err)),
  })

  function openBatch(): void {
    setVaultError(null)
    batchMutation.reset()
    setBatch({
      brandSlug: brandFilter,
      brandName: '',
      brandCategory: '',
      faceValueInr: '',
      costInr: '',
      priceInr: '',
      expiresAt: '',
      codes: '',
    })
    setBatchOpen(true)
  }

  function openReveal(c: VaultCard): void {
    setVaultError(null)
    setRevealTarget(c)
    setRevealReason('')
    setRevealedSecret(null)
  }

  /** Closing drops the opened code. Re-reading it is another reveal, another
   *  reason and another audit row — which is the point of rule 16. */
  function closeReveal(): void {
    setRevealTarget(null)
    setRevealReason('')
    setRevealedSecret(null)
  }

  function openVoid(c: VaultCard): void {
    setVaultError(null)
    setVoidTarget(c)
    setVoidReason('')
  }

  function closeVoid(): void {
    setVoidTarget(null)
    setVoidReason('')
  }

  function openThreshold(): void {
    setVaultError(null)
    const first = vaultBrands.find((b) => b.slug === (brandFilter || vaultBrands[0]?.slug))
    setThresholdSlug(first?.slug ?? '')
    setThresholdValue(String(first?.lowStockThreshold ?? 0))
    setThresholdReason('')
    setThresholdOpen(true)
  }

  const thresholdBrand = vaultBrands.find((b) => b.slug === thresholdSlug)


  /* Demo manual fulfill & simulator handlers commented out
  const handleManualFulfill = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedForwardedOrder || !manualCode.trim()) return
    merchantFulfillGiftCard(
      selectedForwardedOrder.id,
      manualCode.trim(),
      manualPin.trim() || '—',
      'Orbit Desk LLP'
    )
    showToast(`Order ${selectedForwardedOrder.id} successfully fulfilled and dispatched!`)
    setSelectedForwardedOrder(null)
    setManualCode('')
    setManualPin('')
  }

  const runSimulation = () => {
    setIsSimulating(true)
    setSimResult(null)
    setTimeout(() => {
      const res = fulfillGiftCardOrder(simBrand, Number(simDenom), '@test_customer')
      setSimResult(res)
      setIsSimulating(false)
      showToast(res.message)
    }, 600)
  }

  const forwardedOrders = giftCardRouteLogs.filter((l) => l.status === 'FORWARDED_TO_MERCHANT')
  */

  return (
    <div className="space-y-4 sm:space-y-6">
      {toastMessage && (
        <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />
      )}

      <AdminPageHeader
        icon={<Gift className="w-5 h-5" />}
        tone="emerald"
        title="Gift Cards & Two-Tier Fulfilment"
        subtitle="Tier 1: the in-house vault, then Tier 2: the fulfilment engine. If neither has the card, it cannot be bought."
        badge={
          <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-500 border border-emerald-500/20">
            Auto-Routing Active
          </span>
        }
        right={
          isSuperAdmin ? (
            <button
              type="button"
              onClick={() => {
                setActiveTab('INVENTORY')
                openBatch()
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-11 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500 transition-colors"
            >
              <Plus className="h-4 w-4" />
              Load Stock into Vault
            </button>
          ) : undefined
        }
      />

      {/* Two-tier fulfilment flow banner */}
      <div className="rounded-2xl border border-nx-border bg-nx-surface p-3.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-400" />
              <h3 className="font-semibold text-nx-text text-sm">Two-Tier Fulfilment Pipeline</h3>
            </div>
            <p className="text-xs text-nx-muted leading-relaxed">
              When an order arrives the in-house vault is checked first. If the card is
              not held, the fulfilment engine buys it from the provider. If neither has
              it, the order cannot be filled.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono shrink-0 overflow-x-auto pb-1">
            <div className="flex items-center gap-1.5 rounded-xl bg-nx-base px-3 py-2 border border-nx-border whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
              <span className="text-nx-text font-bold">1. In-House Vault</span>
              <span className="text-nx-muted">
                ({vaultSummary ? `${vaultSummary.count} in stock` : 'reading…'})
              </span>
            </div>
            <ArrowRight className="h-3.5 w-3.5 text-nx-muted shrink-0" />
            <div className="flex items-center gap-1.5 rounded-xl bg-nx-surface px-3 py-2 border border-nx-border whitespace-nowrap">
              <span
                className={cn(
                  'w-2 h-2 rounded-full',
                  engineQuery.isError
                    ? 'bg-rose-500'
                    : engine?.purchases_paused
                      ? 'bg-amber-500'
                      : 'bg-emerald-500',
                )}
              />
              <span className="text-nx-text font-bold">2. Fulfilment Engine</span>
              <span
                className={
                  engineQuery.isError
                    ? 'text-rose-600 dark:text-rose-400'
                    : engine?.purchases_paused
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }
              >
                (
                {engineQuery.isError
                  ? 'Offline'
                  : !engine
                    ? 'Checking…'
                    : engine.purchases_paused
                      ? 'Paused'
                      : engine.mode}
                )
              </span>
            </div>
            {/* Demo tier 3 (Merchant Desk) hidden
            <ArrowRight className="h-3.5 w-3.5 text-nx-muted shrink-0" />
            <div className="flex items-center gap-1.5 rounded-xl bg-nx-base px-3 py-2 border border-nx-border">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span className="text-nx-text font-bold">Demo: Merchant Desk</span>
              <span className="text-amber-400">({forwardedOrders.length} pending)</span>
            </div>
            */}
          </div>
        </div>
      </div>

      {/* Live KPI Cards (Demo preview/simulator cards hidden) */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-3 sm:gap-4">
        <div
          data-testid="vault-stock-tile"
          className="rounded-2xl border border-nx-border bg-nx-card p-3.5 sm:p-5 shadow-xs min-w-0 hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
              In-House Vault Stock
            </p>
            <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-black text-emerald-500 border border-emerald-500/20">
              LIVE
            </span>
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-emerald-500">
            {vaultQuery.isPending ? '—' : `${vaultSummary?.count ?? 0} Cards`}
          </p>
          <p className="mt-1 text-xs text-nx-muted font-mono truncate">
            Face Value: ₹{vaultSummary ? grp2(dp2(vaultSummary.faceValueInr)) : '0.00'}
          </p>
        </div>

        <div className="rounded-2xl border border-nx-border bg-nx-card p-3.5 sm:p-5 shadow-xs min-w-0 hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
              Fulfilment Engine
            </p>
            <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-black text-emerald-500 border border-emerald-500/20">
              LIVE
            </span>
          </div>
          <p
            className={cn(
              'mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums',
              engineQuery.isError
                ? 'text-rose-500'
                : engine?.purchases_paused
                  ? 'text-amber-500'
                  : 'text-sky-500',
            )}
          >
            {engineQuery.isError
              ? 'Offline'
              : engine
                ? `${engine.accounts_healthy}/${engine.accounts_total} Healthy`
                : '—'}
          </p>
          <p className="mt-1 text-xs text-nx-muted font-mono truncate">
            {engine ? `Mode: ${engine.mode} · Alerts: ${engine.unacknowledged_alerts}` : 'Reading engine telemetry…'}
          </p>
        </div>

        <div className="rounded-2xl border border-nx-border bg-nx-card p-3.5 sm:p-5 shadow-xs min-w-0 hover:border-nx-accent/40 hover:-translate-y-0.5 hover:shadow-md transition-all duration-200">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
              Held Manual Review
            </p>
            <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-black text-emerald-500 border border-emerald-500/20">
              LIVE
            </span>
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-black font-mono tabular-nums text-amber-500">
            {heldQuery.isPending ? '—' : `${heldOrders.length} Held`}
          </p>
          <p className="mt-1 text-xs text-nx-muted truncate">
            Awaiting manual settlement callback
          </p>
        </div>
      </div>

      {/* Navigation Tabs (Demo FORWARDED & SIMULATOR tabs hidden) */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar p-1 rounded-2xl bg-nx-surface border border-nx-border">
        {[
          { key: 'INVENTORY', label: 'In-House Vault (Tier 1)', count: vaultSummary?.count },
          { key: 'ROUTER', label: 'Fulfilment Engine' },
          // { key: 'FORWARDED', label: 'Merchant Forwarded (demo)', count: forwardedOrders.length },
          // { key: 'SIMULATOR', label: '🧪 Dispatch Simulator' },
          { key: 'LOGS', label: 'Engine Alerts', count: engine?.unacknowledged_alerts },
          { key: 'HELD', label: 'Held for Manual Review', count: heldOrders.length },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key as 'INVENTORY' | 'ROUTER' | 'LOGS' | 'HELD')}
            className={cn(
              'flex items-center gap-2 min-h-10 rounded-xl px-3 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors',
              activeTab === tab.key
                ? 'bg-emerald-600 text-white'
                : 'text-nx-muted hover:text-nx-text'
            )}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count > 0 && (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-black',
                  activeTab === tab.key
                    ? 'bg-white/20 text-white'
                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* =========================================================================
          TAB 1: IN-HOUSE INVENTORY VAULT (TIER 1)
          ========================================================================= */}
      {activeTab === 'INVENTORY' && (
        <div className="space-y-4">
          {/* Filters, search and the two operator actions. Every filter is a
              query parameter: the browser holds one page and filters nothing
              itself. The code column is unsearchable by design — a sealed
              code is not in the browser to search. */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="vault-brand"
                  className="block text-[10px] font-bold uppercase tracking-wider text-nx-muted"
                >
                  Brand
                </label>
                <select
                  id="vault-brand"
                  aria-label="Brand"
                  value={brandFilter}
                  onChange={(e) => {
                    setBrandFilter(e.target.value)
                    setPage(0)
                  }}
                  className="min-h-11 rounded-xl border border-nx-border bg-nx-surface px-3 py-2 text-xs font-semibold text-nx-text focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">All brands</option>
                  {vaultBrands.map((b) => (
                    <option key={b.slug} value={b.slug}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="vault-status"
                  className="block text-[10px] font-bold uppercase tracking-wider text-nx-muted"
                >
                  Status
                </label>
                <select
                  id="vault-status"
                  aria-label="Status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as '' | VaultCardStatus)
                    setPage(0)
                  }}
                  className="min-h-11 rounded-xl border border-nx-border bg-nx-surface px-3 py-2 text-xs font-semibold text-nx-text focus:border-emerald-500 focus:outline-none"
                >
                  {/* Default hides voided stock — it does not show everything.
                      Seeing what was pulled is a thing you ask for. */}
                  <option value="">Everything but voided</option>
                  <option value="AVAILABLE">Available</option>
                  <option value="SOLD">Sold</option>
                  <option value="VOIDED">Voided</option>
                  <option value="EXPIRED">Expired</option>
                </select>
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-nx-muted" />
                <input
                  type="text"
                  aria-label="Search brand"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search brand..."
                  className="w-full min-h-11 rounded-xl border border-nx-border bg-nx-surface pl-9 pr-4 py-2 text-xs text-nx-text placeholder:text-nx-muted focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {isSuperAdmin && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={openThreshold}
                  className="flex items-center gap-1.5 rounded-xl border border-nx-border bg-nx-surface px-3 py-2 text-xs font-bold text-nx-text hover:border-emerald-500 cursor-pointer"
                >
                  <BellRing className="h-3.5 w-3.5" />
                  Low stock warning
                </button>
                <button
                  type="button"
                  onClick={openBatch}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-500 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Load stock
                </button>
              </div>
            )}
          </div>

          {!isSuperAdmin && (
            <p className="rounded-xl border border-nx-border bg-nx-surface px-3 py-2 text-[11px] text-nx-muted">
              Read-only: loading, voiding and revealing stock are SUPER_ADMIN actions.
              What we paid and what we sell for are not shown at your role.
            </p>
          )}

          {vaultError && (
            <p className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-2.5 text-xs font-semibold text-rose-500">
              {vaultError}
            </p>
          )}

          {vaultQuery.isError ? (
            <AdminLoadError error={vaultQuery.error} />
          ) : (
            <>
              {/* The totals strip renders only when the server sent totals —
                  absent at SUPPORT, and absent is a complete screen, not a
                  broken one. Every figure is printed as handed over. */}
              {vaultTotals && (
                <div
                  data-testid="vault-totals"
                  className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-3 rounded-2xl border border-nx-border bg-nx-surface p-3.5 sm:p-4"
                >
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
                      Paid to distributors
                    </p>
                    <p className="mt-1 font-mono text-sm font-bold text-nx-text">
                      ₹{grp2(dp2(vaultTotals.costInr))}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
                      Sells for
                    </p>
                    <p className="mt-1 font-mono text-sm font-bold text-nx-text">
                      ₹{grp2(dp2(vaultTotals.priceInr))}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
                      Margin
                    </p>
                    <p className="mt-1 font-mono text-sm font-bold text-emerald-400">
                      ₹{grp2(dp2(vaultTotals.marginInr))}
                    </p>
                  </div>
                </div>
              )}

              <div className="md:hidden rounded-2xl border border-nx-border bg-nx-surface overflow-hidden">
                {vaultQuery.isLoading && (
                  <p className="px-4 py-6 text-center text-xs text-nx-muted">Reading the vault…</p>
                )}
                {!vaultQuery.isLoading && vaultCards.length === 0 && (
                  <p className="px-4 py-6 text-center text-xs text-nx-muted">
                    No card matches this filter.
                  </p>
                )}
                <div className="divide-y divide-nx-border">
                  {vaultCards.map((c) => (
                    <article key={c.id} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-mono text-[11px] text-nx-muted">{c.displayId}</p>
                          <p className="font-bold text-sm text-nx-text truncate">{c.brandName}</p>
                          <p className="font-mono font-bold text-emerald-500">₹{grp2(dp2(c.faceValueInr))}</p>
                        </div>
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-0.5 text-[10px] font-bold border shrink-0',
                            c.status === 'AVAILABLE'
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                              : c.status === 'SOLD'
                                ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                : 'bg-slate-500/10 text-slate-400 border-slate-500/20',
                          )}
                        >
                          {c.status}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                        <span className="font-bold text-nx-text">{c.codeMasked}</span>
                        {c.hasPin && <span className="text-[10px] text-nx-muted">+ PIN</span>}
                        {c.exposedAt && (
                          <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-black text-amber-500">
                            EXPOSED
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-nx-muted">
                        Expiry {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString('en-IN') : 'none'} · Loaded{' '}
                        {new Date(c.createdAt).toLocaleDateString('en-IN')}
                      </p>
                      {c.soldOrderDisplayId && (
                        <p className="font-mono text-[10px] text-nx-muted">{c.soldOrderDisplayId}</p>
                      )}
                      {showsMoney && (
                        <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                          <div>
                            <p className="text-nx-muted">Paid</p>
                            <p className="font-bold text-nx-text">₹{grp2(dp2(c.costInr ?? '0'))}</p>
                          </div>
                          <div>
                            <p className="text-nx-muted">Sells for</p>
                            <p className="font-bold text-nx-text">₹{grp2(dp2(c.priceInr ?? '0'))}</p>
                          </div>
                          <div>
                            <p className="text-nx-muted">Margin</p>
                            <p className="font-bold text-emerald-500">₹{grp2(dp2(c.marginInr ?? '0'))}</p>
                          </div>
                        </div>
                      )}
                      {isSuperAdmin && (
                        <div className="flex items-center justify-end gap-2 pt-1">
                          {c.status === 'SOLD' ? (
                            <span className="text-[10px] italic text-nx-muted">Sold — belongs to its order</span>
                          ) : (
                            <>
                              <button
                                type="button"
                                aria-label="Reveal this code"
                                title="Privileged reveal (writes an audit row, flags EXPOSED)"
                                onClick={() => openReveal(c)}
                                className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-xl border border-nx-border text-nx-muted hover:bg-amber-500/10 hover:text-amber-500 cursor-pointer"
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                              {c.status !== 'VOIDED' && (
                                <button
                                  type="button"
                                  aria-label="Void this card"
                                  title="Void (the row stays, with your reason)"
                                  onClick={() => openVoid(c)}
                                  className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-xl border border-nx-border text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </div>

              <div className="hidden md:block rounded-2xl border border-nx-border bg-nx-surface overflow-hidden">
                <div className="overflow-x-auto">
                  <table aria-label="Vault stock" className="w-full text-left text-xs">
                    <thead className="bg-nx-base text-nx-muted uppercase text-[10px] tracking-wider border-b border-nx-border">
                      <tr>
                        <th className="px-5 py-3.5 font-bold">Card</th>
                        <th className="px-5 py-3.5 font-bold">Brand &amp; Face Value</th>
                        <th className="px-5 py-3.5 font-bold">Voucher Code</th>
                        <th className="px-5 py-3.5 font-bold">Expiry</th>
                        <th className="px-5 py-3.5 font-bold">Status</th>
                        {showsMoney && (
                          <>
                            <th className="px-5 py-3.5 font-bold">Paid</th>
                            <th className="px-5 py-3.5 font-bold">Sells for</th>
                            <th className="px-5 py-3.5 font-bold">Margin</th>
                          </>
                        )}
                        <th className="px-5 py-3.5 font-bold">Loaded</th>
                        {isSuperAdmin && <th className="px-5 py-3.5 text-right font-bold">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-nx-border">
                      {vaultCards.map((c) => (
                        <tr key={c.id} className="hover:bg-nx-border/20 transition-colors">
                          <td className="px-5 py-3.5 font-mono text-nx-muted">{c.displayId}</td>
                          <td className="px-5 py-3.5">
                            <span className="block font-bold text-nx-text">{c.brandName}</span>
                            <span className="font-mono font-bold text-emerald-400">
                              ₹{grp2(dp2(c.faceValueInr))}
                            </span>
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-2 font-mono">
                              <span className="font-bold text-nx-text">{c.codeMasked}</span>
                              {c.hasPin && (
                                <span className="text-[10px] text-nx-muted">+ PIN</span>
                              )}
                              {/* Set by the server the moment anybody opened
                                  this code, and never cleared: stock whose
                                  balance we can no longer vouch for. */}
                              {c.exposedAt && (
                                <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-black text-amber-500">
                                  EXPOSED
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-5 py-3.5 text-nx-muted">
                            {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString('en-IN') : 'No expiry'}
                          </td>
                          <td className="px-5 py-3.5">
                            <span
                              className={cn(
                                'rounded-full px-2.5 py-0.5 text-[10px] font-bold border',
                                c.status === 'AVAILABLE'
                                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                  : c.status === 'SOLD'
                                    ? 'bg-sky-500/10 text-sky-400 border-sky-500/20'
                                    : 'bg-slate-500/10 text-slate-400 border-slate-500/20',
                              )}
                            >
                              {c.status}
                            </span>
                            {c.soldOrderDisplayId && (
                              <span className="mt-1 block font-mono text-[10px] text-nx-muted">
                                {c.soldOrderDisplayId}
                              </span>
                            )}
                          </td>
                          {showsMoney && (
                            <>
                              <td className="px-5 py-3.5 font-mono text-nx-muted">
                                ₹{grp2(dp2(c.costInr ?? '0'))}
                              </td>
                              <td className="px-5 py-3.5 font-mono text-nx-text">
                                ₹{grp2(dp2(c.priceInr ?? '0'))}
                              </td>
                              <td className="px-5 py-3.5 font-mono font-bold text-emerald-400">
                                ₹{grp2(dp2(c.marginInr ?? '0'))}
                              </td>
                            </>
                          )}
                          <td className="px-5 py-3.5 text-nx-muted">
                            {new Date(c.createdAt).toLocaleDateString('en-IN')}
                          </td>
                          {isSuperAdmin && (
                            <td className="px-5 py-3.5">
                              <div className="flex items-center justify-end gap-1">
                                {/* A sold card is a customer's purchase: its
                                    code is theirs to read, and nothing here
                                    may touch the row (rule 16, rule 19). A
                                    dead code goes down the replacement route
                                    in the runbook instead. */}
                                {c.status === 'SOLD' ? (
                                  <span className="text-[10px] italic text-nx-muted">
                                    Sold — belongs to its order
                                  </span>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      aria-label="Reveal this code"
                                      title="Privileged reveal (writes an audit row, flags EXPOSED)"
                                      onClick={() => openReveal(c)}
                                      className="rounded-lg p-1 text-nx-muted hover:bg-amber-500/10 hover:text-amber-500 cursor-pointer"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                    </button>
                                    {c.status !== 'VOIDED' && (
                                      <button
                                        type="button"
                                        aria-label="Void this card"
                                        title="Void (the row stays, with your reason)"
                                        onClick={() => openVoid(c)}
                                        className="rounded-lg p-1 text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 cursor-pointer"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {vaultQuery.isLoading && (
                  <p className="px-5 py-6 text-center text-xs text-nx-muted">Reading the vault…</p>
                )}
                {!vaultQuery.isLoading && vaultCards.length === 0 && (
                  <p className="px-5 py-6 text-center text-xs text-nx-muted">
                    No card matches this filter.
                  </p>
                )}
              </div>

              {vaultSummary && vaultSummary.count > VAULT_PAGE && (
                <div className="flex items-center justify-between text-xs text-nx-muted">
                  <span>
                    Showing {page * VAULT_PAGE + 1}–{page * VAULT_PAGE + vaultCards.length} of{' '}
                    {vaultSummary.count}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={page === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className="rounded-xl border border-nx-border px-3 py-1.5 font-bold text-nx-text disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= lastPage}
                      onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
                      className="rounded-xl border border-nx-border px-3 py-1.5 font-bold text-nx-text disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 2: THE FULFILMENT ENGINE — live, since the engine came in-house
          ========================================================================= */}
      {activeTab === 'ROUTER' && (
        <div className="space-y-4">
          {engineQuery.isError ? (
            /* A dead engine must never render as a healthy one with nothing in
               it: "0 of 0 accounts healthy" and "unreachable" are two different
               incidents with two different answers. */
            <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="font-semibold text-rose-300 text-sm">
                  The fulfilment engine could not be reached
                </h3>
                <p className="text-xs text-nx-muted mt-0.5">
                  Orders already placed still settle on the one-minute polling
                  sweep, so nothing is lost &mdash; but no new card can be bought
                  until the engine answers. See docs/RUNBOOK.md &sect;3.
                </p>
              </div>
            </div>
          ) : !engine ? (
            <div className="rounded-2xl border border-nx-border bg-nx-surface p-12 text-center text-nx-muted">
              <Server className="mx-auto h-8 w-8 mb-2 opacity-80" />
              <p className="text-sm">Reading the engine&rsquo;s state&hellip;</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-2xl border border-nx-border bg-nx-surface p-3.5 sm:p-5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
                    Mode
                  </span>
                  <span
                    className={cn(
                      'mt-1.5 block text-lg font-bold',
                      engine.mode === 'LIVE' ? 'text-emerald-400' : 'text-amber-400',
                    )}
                  >
                    {engine.mode}
                  </span>
                  <span className="text-xs text-nx-muted">
                    {engine.mode === 'LIVE'
                      ? 'Buying real cards from the provider.'
                      : 'Buying nothing. Orders settle, no card is purchased.'}
                  </span>
                </div>

                <div className="rounded-2xl border border-nx-border bg-nx-surface p-3.5 sm:p-5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
                    Provider accounts
                  </span>
                  <span
                    className={cn(
                      'mt-1.5 block text-lg font-bold',
                      engine.accounts_healthy === 0 ? 'text-rose-400' : 'text-nx-text',
                    )}
                  >
                    {engine.accounts_healthy} of {engine.accounts_total} healthy
                  </span>
                  <span className="text-xs text-nx-muted">
                    {engine.accounts_healthy === 0
                      ? 'No account can buy. Every order will hold.'
                      : 'Orders are allocated across the healthy accounts.'}
                  </span>
                </div>

                <div className="rounded-2xl border border-nx-border bg-nx-surface p-3.5 sm:p-5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
                    Catalogue
                  </span>
                  <span
                    className={cn(
                      'mt-1.5 block text-lg font-bold',
                      engine.catalog_sync_stale ? 'text-amber-400' : 'text-emerald-400',
                    )}
                  >
                    {engine.catalog_sync_stale ? 'Catalogue is stale' : 'Catalogue is fresh'}
                  </span>
                  <span className="text-xs text-nx-muted">
                    {engine.last_sync_at
                      ? `Last synced ${new Date(engine.last_sync_at).toLocaleString('en-IN')}`
                      : 'Never synced.'}
                  </span>
                </div>

                <div className="rounded-2xl border border-nx-border bg-nx-surface p-3.5 sm:p-5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">
                    Fulfilment
                  </span>
                  <span
                    className={cn(
                      'mt-1.5 block text-lg font-bold',
                      engine.purchases_paused ? 'text-rose-400' : 'text-emerald-400',
                    )}
                  >
                    {engine.purchases_paused ? 'Paused' : 'Running'}
                  </span>
                  <span className="text-xs text-nx-muted">
                    {engine.purchases_paused
                      ? engine.pause_reason || 'No reason was recorded.'
                      : `Engine v${engine.version}`}
                  </span>
                </div>
              </div>

              {/* ---------------------------------------------------------
                  Rooter accounts. Signing one in used to mean a terminal and
                  the engine's admin secret in somebody's shell history; the
                  secret now stays on our server and the panel does it.

                  An import is also the only repair for an account the circuit
                  breaker shut off: the engine re-verifies the session live and
                  clears the failure count and cooldown. Nothing else ever
                  re-checks a session marked unhealthy, which is why an
                  unchanged token is still worth re-importing.
                  --------------------------------------------------------- */}
              <div className="rounded-2xl border border-nx-border bg-nx-surface p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-nx-text">
                    Rooter accounts
                  </h2>
                  <p className="text-xs text-nx-muted mt-0.5">
                    Paste a <code className="text-nx-text">user_auth</code> token or
                    an exported cookie JSON to sign an account back in. The engine
                    opens a real browser against Rooter to check it, so this takes
                    a few seconds to a minute.
                  </p>
                  {/* The engine's check reports "Session Active" for a string
                      that is plainly not a token, so a green result here is not
                      proof. Saying so is the honest thing: an admin who trusts
                      it leaves a dead account marked healthy, and the orders
                      allocated to it fail one by one. */}
                  <p className="text-xs text-amber-400/90 mt-1.5">
                    A success here means the engine accepted the paste, not that
                    Rooter accepted it. Confirm with a small test purchase before
                    relying on the account.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="engine-account-reason"
                    className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
                  >
                    Reason
                  </label>
                  <input
                    id="engine-account-reason"
                    type="text"
                    value={accountReason}
                    onChange={(e) => {
                      setAccountReason(e.target.value)
                      setAccountError(null)
                    }}
                    placeholder="Why this account is being signed in"
                    className="w-full rounded-xl border border-nx-border bg-nx-base px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                {accountError && (
                  <p className="text-xs font-semibold text-rose-400">{accountError}</p>
                )}

                {accountsQuery.isError ? (
                  <p className="text-xs text-nx-muted">
                    {engineErrorText(accountsQuery.error)}
                  </p>
                ) : engineAccounts.length === 0 ? (
                  <p className="text-xs text-nx-muted">
                    Reading the engine&rsquo;s accounts&hellip;
                  </p>
                ) : (
                  <div className="space-y-3">
                    {engineAccounts.map((acc) => {
                      const busy =
                        importingAccountId === acc.id && cookieMutation.isPending
                      const checking =
                        checkingAccountId === acc.id && checkMutation.isPending
                      return (
                        <div
                          key={acc.id}
                          className="rounded-xl border border-nx-border bg-nx-base p-4 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-3 flex-wrap">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={cn(
                                  'h-2 w-2 rounded-full shrink-0',
                                  acc.is_healthy ? 'bg-emerald-400' : 'bg-rose-400',
                                )}
                              />
                              <div>
                                <p className="text-sm font-semibold text-nx-text">
                                  Account #{acc.id}
                                  {acc.is_busy && (
                                    <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-amber-400">
                                      on an order
                                    </span>
                                  )}
                                  {acc.is_in_cooldown && (
                                    <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-amber-400">
                                      cooling down
                                    </span>
                                  )}
                                  {!acc.is_active && (
                                    <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-nx-muted">
                                      disabled
                                    </span>
                                  )}
                                </p>
                                <p className="text-xs text-nx-muted">
                                  {acc.health_note || 'No note recorded.'}
                                </p>
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="text-xs text-nx-muted">
                                {acc.has_session_file
                                  ? 'Session on disk'
                                  : 'No session — never signed in'}
                              </p>
                              {/* Two different things, labelled as such. The
                                  stored figure drifts as orders spend against
                                  it and starts life as a number somebody typed;
                                  only a check reads the real wallet. An admin
                                  deciding whether a demo can go ahead needs to
                                  know which of the two they are looking at. */}
                              <p className="text-sm font-semibold text-nx-text">
                                &#8377;{grp2(dp2(String(acc.balance)))}
                              </p>
                              <p className="text-[11px] text-nx-muted">
                                {acc.last_health_check_at
                                  ? `read from Rooter ${new Date(acc.last_health_check_at).toLocaleString()}`
                                  : 'never read from Rooter — typed, not measured'}
                              </p>
                              {acc.available_balance !== acc.balance && (
                                <p className="text-[11px] text-amber-400/90">
                                  &#8377;{grp2(dp2(String(acc.available_balance)))} free
                                  &mdash; the rest is reserved by an order in flight
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex gap-2 flex-wrap sm:flex-nowrap">
                            <input
                              type="password"
                              autoComplete="off"
                              value={accountTokens[acc.id] ?? ''}
                              onChange={(e) => {
                                setAccountTokens((prev) => ({
                                  ...prev,
                                  [acc.id]: e.target.value,
                                }))
                                setAccountError(null)
                              }}
                              placeholder="Paste user_auth token or cookie JSON"
                              aria-label={`Rooter sign-in for account ${acc.id}`}
                              className="min-w-0 flex-1 rounded-xl border border-nx-border bg-nx-surface px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => importAccountCookie(acc.id)}
                              disabled={busy || checking}
                              className="shrink-0 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black transition hover:bg-emerald-400 disabled:opacity-50"
                            >
                              {busy ? 'Checking…' : 'Sign in'}
                            </button>
                            {/* Only offered where it can work: with no session
                                on disk the engine has nothing to open Rooter
                                with, and the check returns "Session file
                                missing" without ever reaching the browser. */}
                            <button
                              type="button"
                              onClick={() => {
                                setAccountError(null)
                                setCheckingAccountId(acc.id)
                                checkMutation.mutate(acc.id)
                              }}
                              disabled={busy || checking || !acc.has_session_file}
                              title={
                                acc.has_session_file
                                  ? 'Opens Rooter in the engine’s browser and reads the real wallet'
                                  : 'Sign this account in first — there is no session to read'
                              }
                              className="shrink-0 rounded-xl border border-nx-border px-4 py-2 text-sm font-semibold text-nx-text transition hover:border-emerald-500 disabled:opacity-40"
                            >
                              {checking ? 'Reading…' : 'Check balance'}
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* ---------------------------------------------------------
                  Pause and resume. Both carry a typed reason, which our API
                  writes to the audit row before it forwards anything.
                  --------------------------------------------------------- */}
              <div className="rounded-2xl border border-nx-border bg-nx-surface p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-nx-text">
                    Stop and start fulfilment
                  </h2>
                  <p className="text-xs text-nx-muted mt-0.5">
                    Pausing stops the engine taking new orders. It cancels
                    nothing: a queued order keeps the customer&rsquo;s USDT locked
                    until fulfilment resumes.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="engine-pause-reason"
                    className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
                  >
                    Reason
                  </label>
                  <input
                    id="engine-pause-reason"
                    type="text"
                    value={pauseReason}
                    onChange={(e) => {
                      setPauseReason(e.target.value)
                      setPauseError(null)
                    }}
                    placeholder="Why fulfilment is being stopped or started"
                    className="w-full rounded-xl border border-nx-border bg-nx-base px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                {pauseError && (
                  <p className="text-xs font-semibold text-rose-400">{pauseError}</p>
                )}

                {pendingPause ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <Lock className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
                      <p className="text-xs text-amber-200">
                        While fulfilment is paused every order placed is queued,
                        and each queued order keeps its customer&rsquo;s USDT
                        <strong> locked</strong> &mdash; not refunded &mdash; until you
                        resume. Nobody is charged twice and nobody is refunded;
                        the money waits.
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={pauseMutation.isPending}
                        onClick={() => pauseMutation.mutate(pauseReason.trim())}
                        className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                      >
                        {pauseMutation.isPending ? 'Pausing…' : 'Confirm pause'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingPause(false)}
                        className="rounded-xl border border-nx-border bg-nx-base px-4 py-2 text-xs font-bold text-nx-muted"
                      >
                        Keep running
                      </button>
                    </div>
                  </div>
                ) : engine.purchases_paused ? (
                  <button
                    type="button"
                    disabled={resumeMutation.isPending}
                    onClick={() => {
                      if (!pauseReason.trim()) {
                        setPauseError(
                          'Resuming fulfilment needs a reason — it goes on the audit trail.',
                        )
                        return
                      }
                      resumeMutation.mutate(pauseReason.trim())
                    }}
                    className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                  >
                    {resumeMutation.isPending ? 'Resuming…' : 'Resume fulfilment'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (!pauseReason.trim()) {
                        setPauseError(
                          'Pausing fulfilment needs a reason — it goes on the audit trail.',
                        )
                        return
                      }
                      setPendingPause(true)
                    }}
                    className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white"
                  >
                    Pause fulfilment
                  </button>
                )}
              </div>

              {/* ---------------------------------------------------------
                  The catalogue: a sync, the stock report, and per-product
                  enable. One reason covers every change here.
                  --------------------------------------------------------- */}
              <div className="rounded-2xl border border-nx-border bg-nx-surface p-6 space-y-4">
                <div className="flex items-start gap-2">
                  <PackageSearch className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-base font-semibold text-nx-text">Catalogue</h2>
                    <p className="text-xs text-nx-muted mt-0.5">
                      A sync re-reads the provider&rsquo;s live prices and stock.
                      Progress is not in the answer &mdash; it is the catalogue
                      tile above, which moves when the run finishes.
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="catalogue-reason"
                    className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
                  >
                    Reason for this catalogue change
                  </label>
                  <input
                    id="catalogue-reason"
                    type="text"
                    value={catalogueReason}
                    onChange={(e) => {
                      setCatalogueReason(e.target.value)
                      setCatalogueError(null)
                    }}
                    placeholder="Why the catalogue is being re-read or a product changed"
                    className="w-full rounded-xl border border-nx-border bg-nx-base px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                {catalogueError && (
                  <p className="text-xs font-semibold text-rose-400">{catalogueError}</p>
                )}

                {pendingFullSync ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <Clock className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
                      <p className="text-xs text-amber-200">
                        A full sync drives the engine&rsquo;s browser across every
                        product page and takes <strong>minutes</strong>, during
                        which one product cannot be synced on its own. Nothing is
                        bought and no order is affected.
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={syncMutation.isPending}
                        onClick={() => syncMutation.mutate(undefined)}
                        className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                      >
                        {syncMutation.isPending ? 'Syncing…' : 'Confirm full sync'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingFullSync(false)}
                        className="rounded-xl border border-nx-border bg-nx-base px-4 py-2 text-xs font-bold text-nx-muted"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => withCatalogueReason(() => setPendingFullSync(true))}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-nx-border bg-nx-base px-4 py-2 text-xs font-bold text-nx-text"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Sync every product
                  </button>
                )}

                {/* The stock report, grouped. A product appears under exactly
                    one group, and the packs that are gone are named. */}
                {stockQuery.isError ? (
                  <p className="text-xs text-nx-muted">
                    The stock report could not be read from the engine.
                  </p>
                ) : !stock ? (
                  <p className="text-xs text-nx-muted">Reading the stock report&hellip;</p>
                ) : (
                  <div className="space-y-4 pt-1">
                    {(
                      [
                        { key: 'in', title: 'In stock', rows: sellable(stock.in_stock), tone: 'text-emerald-400' },
                        { key: 'partial', title: 'Some packs missing', rows: sellable(stock.partial), tone: 'text-amber-400' },
                        { key: 'out', title: 'Out of stock', rows: sellable(stock.out_of_stock), tone: 'text-rose-400' },
                        { key: 'paused', title: 'Paused by the engine', rows: stock.paused_products, tone: 'text-rose-400' },
                      ] as { key: string; title: string; rows: EngineStockEntry[]; tone: string }[]
                    ).map((group) => (
                      <div key={group.key} className="rounded-xl border border-nx-border bg-nx-base p-4">
                        <h3 className={cn('text-xs font-bold uppercase tracking-wider', group.tone)}>
                          {group.title} ({group.rows.length})
                        </h3>
                        {group.rows.length === 0 ? (
                          <p className="text-xs text-nx-muted mt-2">Nothing here.</p>
                        ) : (
                          <div className="mt-2 divide-y divide-nx-border">
                            {group.rows.map((row) => (
                              <div
                                key={row.keyword}
                                className="py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-nx-text">{row.name}</p>
                                  <p className="text-xs text-nx-muted font-mono">{row.keyword}</p>
                                  <p className="text-xs text-nx-muted mt-0.5">
                                    {row.in_stock_count} of{' '}
                                    {row.in_stock_count + row.oos_count} packs in stock
                                    {row.oos_packs.length > 0 && (
                                      <> &mdash; gone: {row.oos_packs.join(', ')}</>
                                    )}
                                  </p>
                                  {row.auto_paused_reason && (
                                    <p className="text-xs text-rose-300 mt-0.5">
                                      {row.auto_paused_reason}
                                    </p>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    disabled={syncMutation.isPending}
                                    onClick={() =>
                                      withCatalogueReason(() => syncMutation.mutate(row.keyword))
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-xl border border-nx-border bg-nx-surface px-3 py-1.5 text-xs font-bold text-nx-text disabled:opacity-60"
                                  >
                                    {syncMutation.isPending && syncMutation.variables === row.keyword ? (
                                      <>
                                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                        Syncing…
                                      </>
                                    ) : (
                                      'Sync this product'
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={productMutation.isPending}
                                    onClick={() =>
                                      withCatalogueReason(() =>
                                        productMutation.mutate({
                                          keyword: row.keyword,
                                          isActive: !row.is_active,
                                        }),
                                      )
                                    }
                                    className={cn(
                                      'rounded-xl px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60',
                                      row.is_active ? 'bg-rose-600' : 'bg-emerald-600',
                                    )}
                                  >
                                    {row.is_active ? 'Disable' : 'Enable'} {row.keyword}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        {group.key === 'paused' && (
                          <p className="text-xs text-nx-muted mt-2">
                            The engine pauses a product itself after repeated UI
                            drift. Enabling it again is what clears that
                            auto-pause &mdash; there is no separate control.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ---------------------------------------------------------
                  The margin. The engine owns it, global and per product
                  (round `rooter-selfhost-r1`, Q2); our own
                  `giftcard.markupBps` is zero so the two cannot compound.
                  --------------------------------------------------------- */}
              <div className="rounded-2xl border border-nx-border bg-nx-surface p-6 space-y-4">
                <div className="flex items-start gap-2">
                  <Percent className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-base font-semibold text-nx-text">Margin</h2>
                    <p className="text-xs text-nx-muted mt-0.5">
                      The engine adds this to the provider&rsquo;s cost to get the
                      price a customer pays. It is the only gift card margin
                      there is &mdash; nothing on our side adds a second one.
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="margin-reason"
                    className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
                  >
                    Reason for this margin change
                  </label>
                  <input
                    id="margin-reason"
                    type="text"
                    value={marginReason}
                    onChange={(e) => {
                      setMarginReason(e.target.value)
                      setMarginError(null)
                    }}
                    placeholder="Why the margin is changing"
                    className="w-full rounded-xl border border-nx-border bg-nx-base px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                {marginError && (
                  <p className="text-xs font-semibold text-rose-400">{marginError}</p>
                )}

                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="space-y-1.5 flex-1">
                    <label
                      htmlFor="margin-global"
                      className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
                    >
                      Global margin (%)
                    </label>
                    <input
                      id="margin-global"
                      type="number"
                      step="0.01"
                      min={MARGIN_MIN}
                      max={MARGIN_MAX}
                      value={
                        globalMargin ??
                        (marginQuery.data
                          ? String(marginQuery.data.global_margin_percent)
                          : '')
                      }
                      onChange={(e) => {
                        setGlobalMargin(e.target.value)
                        setMarginError(null)
                      }}
                      className="w-full rounded-xl border border-nx-border bg-nx-base px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={marginMutation.isPending}
                    onClick={() =>
                      submitMargin(
                        globalMargin ??
                          String(marginQuery.data?.global_margin_percent ?? ''),
                      )
                    }
                    className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                  >
                    Save global margin
                  </button>
                </div>

                {/* Per-product overrides: the control the engine has that our
                    settings table does not. */}
                {stock && (
                  <div className="space-y-2 pt-1">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-nx-muted">
                      Per-product override
                    </h3>
                    {everyProduct(stock).map((row) => (
                      <div key={row.keyword} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                        <div className="space-y-1.5 flex-1">
                          <label
                            htmlFor={`margin-${row.keyword}`}
                            className="text-xs font-semibold text-nx-muted"
                          >
                            Override for {row.keyword} (%)
                          </label>
                          <input
                            id={`margin-${row.keyword}`}
                            type="number"
                            step="0.01"
                            min={MARGIN_MIN}
                            max={MARGIN_MAX}
                            value={productMargins[row.keyword] ?? ''}
                            placeholder="Uses the global margin"
                            onChange={(e) => {
                              setProductMargins((prev) => ({
                                ...prev,
                                [row.keyword]: e.target.value,
                              }))
                              setMarginError(null)
                            }}
                            className="w-full rounded-xl border border-nx-border bg-nx-base px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={marginMutation.isPending}
                          onClick={() =>
                            submitMargin(productMargins[row.keyword] ?? '', row.keyword)
                          }
                          className="rounded-xl border border-nx-border bg-nx-base px-4 py-2 text-xs font-bold text-nx-text disabled:opacity-60"
                        >
                          Save {row.keyword} override
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 3 (FORWARDED) & TAB 4 (SIMULATOR) DEMO SECTIONS COMMENTED OUT
          ========================================================================= */}

      {/* =========================================================================
          TAB 5: ENGINE ALERTS — the engine's own unacknowledged alerts. This
          replaced a mock "route trace log" whose rows were invented tiers.
          ========================================================================= */}
      {activeTab === 'LOGS' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-nx-border bg-nx-surface p-6 space-y-4">
            <div className="flex items-start gap-2">
              <BellRing className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-semibold text-nx-text">Engine alerts</h2>
                <p className="text-xs text-nx-muted mt-0.5">
                  What the engine wants a human to know: a failed sync, an
                  account whose session expired, a product it paused itself.
                  Newest first. Acknowledging one records who saw it &mdash; it
                  does not fix what caused it.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="alert-ack-reason"
                className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
              >
                Reason for acknowledging
              </label>
              <input
                id="alert-ack-reason"
                type="text"
                value={ackReason}
                onChange={(e) => {
                  setAckReason(e.target.value)
                  setAlertError(null)
                }}
                placeholder="What was done about it"
                className="w-full rounded-xl border border-nx-border bg-nx-base px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {alertError && (
              <p className="text-xs font-semibold text-rose-400">{alertError}</p>
            )}
          </div>

          <div className="rounded-2xl border border-nx-border bg-nx-surface overflow-hidden">
            {alertsQuery.isError ? (
              <div className="p-12 text-center text-nx-muted">
                <AlertTriangle className="mx-auto h-8 w-8 text-rose-400 mb-2 opacity-80" />
                <p className="text-sm font-semibold text-nx-text">
                  The engine&rsquo;s alerts could not be read
                </p>
                <p className="text-xs text-nx-muted mt-0.5">
                  An unreachable engine is itself the incident. See
                  docs/RUNBOOK.md &sect;3.
                </p>
              </div>
            ) : alerts.length === 0 ? (
              <div className="p-12 text-center text-nx-muted">
                <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400 mb-2 opacity-80" />
                <p className="text-sm font-semibold text-nx-text">Nothing unacknowledged</p>
                <p className="text-xs text-nx-muted mt-0.5">
                  The engine has raised no alert that still needs a human.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-nx-border">
                {alerts.map((row) => (
                  <li
                    key={row.id}
                    className="p-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border',
                            row.severity === 'CRITICAL'
                              ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                              : 'bg-amber-500/10 text-amber-400 border-amber-500/20',
                          )}
                        >
                          {row.severity}
                        </span>
                        <p className="text-sm font-semibold text-nx-text">{row.title}</p>
                      </div>
                      <p className="text-xs text-nx-muted mt-1 break-words">{row.message}</p>
                      <p className="text-xs text-nx-muted mt-1 font-mono">
                        {row.alert_type}
                        {row.product_keyword && <> &middot; {row.product_keyword}</>}
                        {row.created_at && (
                          <> &middot; {new Date(row.created_at).toLocaleString('en-IN')}</>
                        )}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={ackMutation.isPending}
                      onClick={() => {
                        setAlertError(null)
                        if (!ackReason.trim()) {
                          setAlertError(
                            'Acknowledging an alert needs a reason — it goes on the audit trail.',
                          )
                          return
                        }
                        ackMutation.mutate(row.id)
                      }}
                      className="rounded-xl border border-nx-border bg-nx-base px-4 py-2 text-xs font-bold text-nx-text shrink-0 disabled:opacity-60"
                    >
                      Acknowledge
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 6: HELD FOR MANUAL REVIEW — the one live section on this screen
          ========================================================================= */}
      {activeTab === 'HELD' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-sky-500/30 bg-sky-500/10 p-4 flex items-start gap-3">
            <Lock className="h-5 w-5 text-sky-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-sky-300 text-sm">
                The customer&rsquo;s funds are locked, not refunded
              </h3>
              <p className="text-xs text-nx-muted mt-0.5">
                A MANUAL_REVIEW keeps the USDT locked rather than auto-refunding
                it, because the engine may still deliver the card. Resolving one
                below tells the engine what happened; the balance itself changes
                a moment later, when the engine&rsquo;s signed callback arrives and
                our ledger posts the completion or the refund &mdash; not by this
                button.
              </p>
            </div>
          </div>

          {heldQuery.isError ? (
            <AdminLoadError error={heldQuery.error} />
          ) : (
            <div className="rounded-2xl border border-nx-border bg-nx-surface overflow-hidden">
              {heldOrders.length === 0 ? (
                <div className="p-12 text-center text-nx-muted">
                  <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400 mb-2 opacity-80" />
                  <p className="text-sm font-semibold text-nx-text">Nothing held for manual review</p>
                </div>
              ) : (
                <>
                  <div className="md:hidden divide-y divide-nx-border">
                    {heldOrders.map((row) => (
                      <article key={row.id} className="p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-mono text-[11px] text-nx-muted">{row.id}</p>
                            <p className="font-bold text-sm text-nx-text">{row.productName}</p>
                            <p className="text-xs text-nx-muted">{row.packLabel}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              closeResolveForm()
                              setResolvingId(row.id)
                            }}
                            className="min-h-10 shrink-0 rounded-xl border border-nx-border bg-nx-base px-3 py-1.5 text-xs font-bold text-nx-text hover:border-emerald-500"
                          >
                            Resolve
                          </button>
                        </div>
                        <p className="font-mono text-xs text-nx-text">{row.userId}</p>
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-nx-text">{dp2(row.usdtAmount)} USDT</span>
                          <span className="text-nx-muted">₹{grp2(row.priceInr)}</span>
                        </div>
                        <p className="text-[11px] text-nx-muted">{new Date(row.createdAt).toLocaleString('en-IN')}</p>
                      </article>
                    ))}
                  </div>

                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-nx-base text-nx-muted uppercase text-[10px] tracking-wider border-b border-nx-border">
                        <tr>
                          <th className="px-5 py-3.5 font-bold">Order</th>
                          <th className="px-5 py-3.5 font-bold">Customer</th>
                          <th className="px-5 py-3.5 font-bold">Pack</th>
                          <th className="px-5 py-3.5 font-bold">Amount Held</th>
                          <th className="px-5 py-3.5 font-bold">Held Since</th>
                          <th className="px-5 py-3.5 font-bold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-nx-border">
                        {heldOrders.map((row) => (
                          <tr key={row.id} className="hover:bg-nx-border/20 transition-colors">
                            <td className="px-5 py-3.5 font-mono font-bold text-nx-text">{row.id}</td>
                            <td className="px-5 py-3.5 font-mono text-nx-text">{row.userId}</td>
                            <td className="px-5 py-3.5">
                              <span className="font-bold text-nx-text block">{row.productName}</span>
                              <span className="text-nx-muted">{row.packLabel}</span>
                            </td>
                            <td className="px-5 py-3.5">
                              <span className="font-bold text-nx-text block">{dp2(row.usdtAmount)} USDT</span>
                              <span className="text-nx-muted">₹{grp2(row.priceInr)}</span>
                            </td>
                            <td className="px-5 py-3.5 text-nx-muted">{new Date(row.createdAt).toLocaleString('en-IN')}</td>
                            <td className="px-5 py-3.5">
                              <button
                                type="button"
                                onClick={() => {
                                  closeResolveForm()
                                  setResolvingId(row.id)
                                }}
                                className="rounded-xl border border-nx-border bg-nx-base px-3 py-1.5 text-xs font-bold text-nx-text hover:border-emerald-500"
                              >
                                Resolve
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {(() => {
                    const row = heldOrders.find((item) => item.id === resolvingId)
                    if (!row) return null
                    return (
                      <div className="border-t border-nx-border bg-nx-base p-3.5 sm:p-5">
                        <div className="space-y-4">
                          <div>
                            <h4 className="text-sm font-bold text-nx-text">
                              Resolve {row.productName} {row.packLabel}
                            </h4>
                            <p className="text-xs text-nx-muted mt-0.5">
                              This tells the engine what happened to the
                              order. The customer&rsquo;s balance changes when
                              the engine&rsquo;s callback arrives &mdash; not by
                              this button.
                            </p>
                          </div>

                          <fieldset className="space-y-2">
                            <legend className="text-xs font-semibold text-nx-muted uppercase tracking-wider">
                              Outcome
                            </legend>
                            <label className="flex items-start gap-2 text-xs text-nx-text">
                              <input
                                type="radio"
                                name={`resolve-status-${row.id}`}
                                value="FAILED"
                                aria-label="Failed — refund the customer"
                                checked={resolveStatus === 'FAILED'}
                                onChange={() => {
                                  setResolveStatus('FAILED')
                                  setResolveError(null)
                                }}
                                className="mt-0.5"
                              />
                              <span>
                                <strong>Failed</strong> &mdash; the card was
                                never delivered. The engine&rsquo;s callback
                                refunds the customer.
                              </span>
                            </label>
                            <label className="flex items-start gap-2 text-xs text-nx-text">
                              <input
                                type="radio"
                                name={`resolve-status-${row.id}`}
                                value="COMPLETED"
                                aria-label="Delivered — the card was issued"
                                checked={resolveStatus === 'COMPLETED'}
                                onChange={() => {
                                  setResolveStatus('COMPLETED')
                                  setResolveError(null)
                                }}
                                className="mt-0.5"
                              />
                              <span>
                                <strong>Delivered</strong> &mdash; you have the
                                card. Enter it below; the customer sees it
                                once the callback settles the order.
                              </span>
                            </label>
                          </fieldset>

                          {resolveStatus === 'COMPLETED' && (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div className="space-y-1.5">
                                <label
                                  htmlFor={`resolve-code-${row.id}`}
                                  className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
                                >
                                  Code
                                </label>
                                <input
                                  id={`resolve-code-${row.id}`}
                                  type="text"
                                  value={resolveCode}
                                  onChange={(e) => {
                                    setResolveCode(e.target.value)
                                    setResolveError(null)
                                  }}
                                  className="w-full min-h-11 rounded-xl border border-nx-border bg-nx-surface px-3.5 py-2 text-sm font-mono text-nx-text focus:border-emerald-500 focus:outline-none"
                                />
                              </div>
                              <div className="space-y-1.5">
                                <label
                                  htmlFor={`resolve-pin-${row.id}`}
                                  className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
                                >
                                  PIN (if the card has one)
                                </label>
                                <input
                                  id={`resolve-pin-${row.id}`}
                                  type="text"
                                  value={resolvePin}
                                  onChange={(e) => setResolvePin(e.target.value)}
                                  className="w-full min-h-11 rounded-xl border border-nx-border bg-nx-surface px-3.5 py-2 text-sm font-mono text-nx-text focus:border-emerald-500 focus:outline-none"
                                />
                              </div>
                            </div>
                          )}

                          <div className="space-y-1.5">
                            <label
                              htmlFor={`resolve-reason-${row.id}`}
                              className="text-xs font-semibold text-nx-muted uppercase tracking-wider"
                            >
                              Reason
                            </label>
                            <input
                              id={`resolve-reason-${row.id}`}
                              type="text"
                              value={resolveReason}
                              onChange={(e) => {
                                setResolveReason(e.target.value)
                                setResolveError(null)
                              }}
                              placeholder="What happened, for the audit trail"
                              className="w-full min-h-11 rounded-xl border border-nx-border bg-nx-surface px-3.5 py-2 text-sm text-nx-text focus:border-emerald-500 focus:outline-none"
                            />
                          </div>

                          {resolveError && (
                            <p className="text-xs font-semibold text-rose-400">
                              {resolveError}
                            </p>
                          )}

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={resolveMutation.isPending}
                              onClick={() => submitResolution(row.id)}
                              className="min-h-11 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                            >
                              {resolveMutation.isPending
                                ? 'Sending…'
                                : 'Confirm resolution'}
                            </button>
                            <button
                              type="button"
                              onClick={closeResolveForm}
                              className="min-h-11 rounded-xl border border-nx-border bg-nx-surface px-4 py-2 text-xs font-bold text-nx-muted"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  })()}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          LOAD STOCK — one paste, one batch, one report
          ========================================================================= */}
      <AdminModal
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        title="Load voucher stock"
        subtitle="One code per line — code, or code,pin"
        icon={<Layers className="w-5 h-5 text-emerald-500" />}
        iconClassName="bg-emerald-500/10 text-emerald-500 border border-emerald-500/25"
        maxWidth="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            batchMutation.mutate()
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="batch-slug" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
                Brand slug
              </label>
              <input
                id="batch-slug"
                required
                value={batch.brandSlug}
                onChange={(e) => setBatch({ ...batch, brandSlug: e.target.value })}
                placeholder="amazon"
                className="w-full rounded-xl border border-nx-border bg-nx-surface px-3 py-2 font-mono text-xs text-nx-text focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="batch-face" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
                Face value (INR)
              </label>
              <input
                id="batch-face"
                required
                inputMode="decimal"
                value={batch.faceValueInr}
                onChange={(e) => setBatch({ ...batch, faceValueInr: e.target.value })}
                placeholder="500.00"
                className="w-full rounded-xl border border-nx-border bg-nx-surface px-3 py-2 font-mono text-xs text-nx-text focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="batch-cost" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
                What we paid (INR)
              </label>
              <input
                id="batch-cost"
                required
                inputMode="decimal"
                value={batch.costInr}
                onChange={(e) => setBatch({ ...batch, costInr: e.target.value })}
                placeholder="450.00"
                className="w-full rounded-xl border border-nx-border bg-nx-surface px-3 py-2 font-mono text-xs text-nx-text focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="batch-price" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
                Sell price (INR, optional)
              </label>
              <input
                id="batch-price"
                inputMode="decimal"
                value={batch.priceInr}
                onChange={(e) => setBatch({ ...batch, priceInr: e.target.value })}
                placeholder="defaults to the provider's price"
                className="w-full rounded-xl border border-nx-border bg-nx-surface px-3 py-2 font-mono text-xs text-nx-text focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="batch-expiry" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
                Expires on (optional)
              </label>
              <input
                id="batch-expiry"
                type="date"
                value={batch.expiresAt}
                onChange={(e) => setBatch({ ...batch, expiresAt: e.target.value })}
                className="w-full rounded-xl border border-nx-border bg-nx-surface px-3 py-2 text-xs text-nx-text focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="batch-name" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
                Brand name (new brands only)
              </label>
              <input
                id="batch-name"
                value={batch.brandName}
                onChange={(e) => setBatch({ ...batch, brandName: e.target.value })}
                placeholder="ignored for a brand we already carry"
                className="w-full rounded-xl border border-nx-border bg-nx-surface px-3 py-2 text-xs text-nx-text focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="batch-codes" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
              Codes
            </label>
            <textarea
              id="batch-codes"
              required
              rows={6}
              value={batch.codes}
              onChange={(e) => setBatch({ ...batch, codes: e.target.value })}
              placeholder={'AMZN-1111\nAMZN-2222,8829'}
              className="w-full rounded-xl border border-nx-border bg-nx-surface p-3 font-mono text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <p className="text-[11px] text-nx-muted">
              A duplicate is refused line by line; the rest of the batch still loads.
            </p>
          </div>

          {/* The report is the point: an operator's next action is to fix the
              lines that were refused, which they cannot do without being told
              which ones they were. */}
          {batchMutation.data && (
            <div
              data-testid="vault-batch-report"
              className="space-y-2 rounded-xl border border-nx-border bg-nx-base p-3 text-xs"
            >
              <p className="font-bold text-nx-text">
                Loaded {batchMutation.data.loaded} card(s) at ₹{grp2(dp2(batchMutation.data.priceInr))} each.
              </p>
              {batchMutation.data.rejected.length === 0 ? (
                <p className="text-emerald-400">Every line was accepted.</p>
              ) : (
                <ul className="space-y-1">
                  {batchMutation.data.rejected.map((r) => (
                    <li key={r.line} className="font-mono text-rose-400">
                      Line {r.line}: {r.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
            <button
              type="button"
              onClick={() => setBatchOpen(false)}
              className="flex-1 rounded-xl border border-nx-border bg-nx-surface py-2.5 text-xs font-bold text-nx-text cursor-pointer"
            >
              Done
            </button>
            <button
              type="submit"
              disabled={batchMutation.isPending}
              className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-xs font-black text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
            >
              {batchMutation.isPending ? 'Loading…' : 'Load batch'}
            </button>
          </div>
        </form>
      </AdminModal>

      {/* =========================================================================
          VOID A CARD (rule 19) — a soft delete with a reason, never a removal
          ========================================================================= */}
      <AdminModal
        open={!!voidTarget}
        onClose={closeVoid}
        title="Void this card"
        subtitle={voidTarget ? `${voidTarget.brandName} · ₹${grp2(dp2(voidTarget.faceValueInr))}` : undefined}
        icon={<Trash2 className="w-5 h-5 text-rose-500" />}
        iconClassName="bg-rose-500/10 text-rose-500 border border-rose-500/25"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (voidTarget) voidMutation.mutate({ id: voidTarget.id, reason: voidReason.trim() })
          }}
          className="space-y-4"
        >
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-nx-text">
            The row is kept and flagged <strong>VOIDED</strong> with your reason — it is never
            removed. A card that has already sold cannot be voided at all.
          </div>

          <div className="space-y-1.5">
            <label htmlFor="void-reason" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
              Reason (mandatory)
            </label>
            <textarea
              id="void-reason"
              rows={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="e.g. distributor confirmed this batch was double-sold"
              className="w-full rounded-xl border border-nx-border bg-nx-surface p-3 text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
            <button
              type="button"
              onClick={closeVoid}
              className="flex-1 rounded-xl border border-nx-border bg-nx-surface py-2.5 text-xs font-bold text-nx-text cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!voidReason.trim() || voidMutation.isPending}
              className="flex-1 rounded-xl bg-rose-600 py-2.5 text-xs font-black text-white hover:bg-rose-500 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
            >
              Void card
            </button>
          </div>
        </form>
      </AdminModal>

      {/* =========================================================================
          THE LOW-STOCK WARNING, per brand
          ========================================================================= */}
      <AdminModal
        open={thresholdOpen}
        onClose={() => setThresholdOpen(false)}
        title="Low stock warning"
        subtitle="Warns every SUPER_ADMIN once, then stays quiet until stock recovers"
        icon={<BellRing className="w-5 h-5 text-sky-500" />}
        iconClassName="bg-sky-500/10 text-sky-500 border border-sky-500/25"
      >
        <form
          data-testid="vault-threshold"
          onSubmit={(e) => {
            e.preventDefault()
            thresholdMutation.mutate()
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <label htmlFor="threshold-brand" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
              Brand
            </label>
            <select
              id="threshold-brand"
              value={thresholdSlug}
              onChange={(e) => {
                const next = vaultBrands.find((b) => b.slug === e.target.value)
                setThresholdSlug(e.target.value)
                setThresholdValue(String(next?.lowStockThreshold ?? 0))
              }}
              className="w-full rounded-xl border border-nx-border bg-nx-surface px-3 py-2 text-xs font-semibold text-nx-text focus:outline-none"
            >
              {vaultBrands.map((b) => (
                <option key={b.slug} value={b.slug}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          {/* What the threshold is measured against — the server's own count
              of what a customer could buy right now, so this number and the
              warning can never disagree. */}
          {thresholdBrand && (
            <p className="rounded-xl border border-nx-border bg-nx-base p-3 text-xs text-nx-muted">
              <strong className="text-nx-text">{thresholdBrand.sellable}</strong> sellable card(s)
              in stock right now, against a threshold of{' '}
              <strong className="text-nx-text">{thresholdBrand.lowStockThreshold}</strong>.
            </p>
          )}

          <div className="space-y-1.5">
            <label htmlFor="threshold-value" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
              Threshold
            </label>
            <input
              id="threshold-value"
              type="number"
              min={0}
              value={thresholdValue}
              onChange={(e) => setThresholdValue(e.target.value)}
              className="w-full rounded-xl border border-nx-border bg-nx-surface px-3 py-2 font-mono text-xs text-nx-text focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="threshold-reason" className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted">
              Reason (mandatory)
            </label>
            <textarea
              id="threshold-reason"
              rows={2}
              value={thresholdReason}
              onChange={(e) => setThresholdReason(e.target.value)}
              placeholder="e.g. this brand moves faster than the default assumed"
              className="w-full rounded-xl border border-nx-border bg-nx-surface p-3 text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
            <button
              type="button"
              onClick={() => setThresholdOpen(false)}
              className="flex-1 rounded-xl border border-nx-border bg-nx-surface py-2.5 text-xs font-bold text-nx-text cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!thresholdReason.trim() || !thresholdSlug || thresholdMutation.isPending}
              className="flex-1 rounded-xl bg-sky-600 py-2.5 text-xs font-black text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
            >
              Save threshold
            </button>
          </div>
        </form>
      </AdminModal>

      {/* Demo Manual Fulfill Forwarded Order Modal commented out */}
      {/* PRIVILEGED REVEAL CODE MODAL (Rule 16) */}
      <AdminModal
        open={!!revealTarget}
        onClose={closeReveal}
        title="Privileged code reveal"
        subtitle={
          revealTarget
            ? `${revealTarget.brandName} · ₹${grp2(dp2(revealTarget.faceValueInr))} · ${revealTarget.codeMasked}`
            : undefined
        }
        icon={<Eye className="w-5 h-5 text-amber-500" />}
        iconClassName="bg-amber-500/10 text-amber-500 border border-amber-500/25"
        maxWidth="md"
      >
        {revealedSecret ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-nx-text">
              This card is now flagged <strong>EXPOSED</strong>, permanently. Its balance is no
              longer something we can assert — void it if it should not be sold.
            </div>
            <div className="space-y-2 rounded-xl border border-nx-border bg-nx-base p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">Code</p>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold text-nx-text">
                  {revealedSecret.code}
                </span>
                <button
                  type="button"
                  aria-label="Copy the code"
                  onClick={() => copyToClipboard(revealedSecret.code, 'vault-reveal')}
                  className="rounded-lg p-1 text-nx-muted hover:text-nx-text cursor-pointer"
                >
                  {copiedKey === 'vault-reveal' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              {revealedSecret.pin && (
                <>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-nx-muted">PIN</p>
                  <span className="font-mono text-sm font-bold text-nx-text">
                    {revealedSecret.pin}
                  </span>
                </>
              )}
            </div>
            {/* Closing drops it. Reading it again is another reveal, another
                reason and another audit row. */}
            <p className="text-[11px] text-nx-muted">
              Closing this window forgets the code. Reading it again writes another audit row.
            </p>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (revealTarget) {
                revealMutation.mutate({ id: revealTarget.id, reason: revealReason.trim() })
              }
            }}
            className="space-y-4"
          >
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-nx-text">
              Opening an unsold bearer code writes an audit row naming you and your reason, and
              flags the card <strong>EXPOSED</strong> for good. It does not stop the card selling.
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="reveal-reason"
                className="block text-[11px] font-bold uppercase tracking-wider text-nx-muted"
              >
                Reason (mandatory)
              </label>
              <textarea
                id="reveal-reason"
                rows={3}
                value={revealReason}
                onChange={(e) => setRevealReason(e.target.value)}
                placeholder="e.g. customer ticket #4821, verifying the code we sent"
                className="w-full rounded-xl border border-nx-border bg-nx-surface p-3 text-xs text-nx-text placeholder:text-nx-muted focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
              <button
                type="button"
                onClick={closeReveal}
                className="flex-1 rounded-xl border border-nx-border bg-nx-surface py-2.5 text-xs font-bold text-nx-text cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!revealReason.trim() || revealMutation.isPending}
                className="flex-1 rounded-xl bg-amber-600 py-2.5 text-xs font-black text-white hover:bg-amber-500 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                Reveal code
              </button>
            </div>
          </form>
        )}
      </AdminModal>
    </div>
  )
}

