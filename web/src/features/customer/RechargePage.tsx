import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Flame,
  Globe,
  Loader2,
  MessageSquare,
  Phone,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
  Zap,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { newIdempotencyKey } from '@/lib/idempotency'
import { cn } from '@/lib/utils'
import { ApiError } from '@/lib/api'
import {
  buyRecharge,
  fetchOperators,
  fetchPostpaidBill,
  fetchQuote,
  fetchRecharge,
  fetchRechargePlans,
  lookupMobileNumber,
  TERMINAL_STATUSES,
  type ConnectionType,
  type OperatorLookupResult,
  type RechargeOperator,
  type RechargeOrder,
  type RechargePlanItem,
  type ServiceType,
} from '@/features/recharge/recharge-adapter'
import { dp2, grp2 } from './wallet-adapter'

type Step = 'form' | 'confirm' | 'receipt'

const QUOTE_DEBOUNCE_MS = 350
const MOBILE_NUMBER = /^[6-9][0-9]{9}$/
const MIN_DTH_IDENTIFIER = 8
const WHOLE_RUPEES = /^[0-9]+$/

const PLAN_CATEGORIES = [
  'Recommended',
  'Unlimited',
  'Data Plans',
  'Validity',
  'Talktime',
  'International Roaming',
  'Special Offers',
] as const

function numberLooksValid(value: string, service: ServiceType): boolean {
  const trimmed = value.trim()
  return service === 'MOBILE'
    ? MOBILE_NUMBER.test(trimmed)
    : trimmed.length >= MIN_DTH_IDENTIFIER && /^[0-9]+$/.test(trimmed)
}

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return settled
}

function operatorBadge(name: string): { short: string; bg: string; text: string } {
  const n = name.toLowerCase()
  if (n.includes('jio')) return { short: 'Jio', bg: '#E40000', text: '#FFFFFF' }
  if (n.includes('airtel')) return { short: 'airtel', bg: '#E40000', text: '#FFFFFF' }
  if (n.includes('vi') || n.includes('vodafone') || n.includes('idea')) {
    return { short: 'VI', bg: '#EE2737', text: '#FFD400' }
  }
  if (n.includes('bsnl')) return { short: 'BSNL', bg: '#0066B3', text: '#FFFFFF' }
  if (n.includes('tata')) return { short: 'TP', bg: '#1D4ED8', text: '#FFFFFF' }
  if (n.includes('dish')) return { short: 'DT', bg: '#EA580C', text: '#FFFFFF' }
  if (n.includes('sun')) return { short: 'SD', bg: '#D97706', text: '#FFFFFF' }
  if (n.includes('d2h') || n.includes('videocon')) return { short: 'd2h', bg: '#7C3AED', text: '#FFFFFF' }
  return { short: name.slice(0, 3).toUpperCase(), bg: '#334155', text: '#FFFFFF' }
}

const TITLE: Record<ServiceType, string> = {
  MOBILE: 'Mobile Recharge',
  DTH: 'DTH Recharge',
}

export function RechargePage({ service }: { service: ServiceType }) {
  const [searchParams] = useSearchParams()
  const prefillOp = searchParams.get('op') ?? ''
  const prefillAmount = searchParams.get('amount') ?? ''

  const tables = useQuery({
    queryKey: ['recharge', 'operators'],
    queryFn: fetchOperators,
    retry: false,
    staleTime: 5 * 60 * 1000,
  })

  const operators = useMemo(
    () => (tables.data?.operators ?? []).filter((o) => o.service === service),
    [tables.data, service],
  )
  const minAmountInr = tables.data?.minAmountInr ?? '10'

  const [number, setNumber] = useState('')
  const [operatorCode, setOperatorCode] = useState<string | null>(null)
  const [showOperatorPicker, setShowOperatorPicker] = useState(false)
  const [detected, setDetected] = useState<OperatorLookupResult | null>(null)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [lookupBusy, setLookupBusy] = useState(false)

  const [connectionType, setConnectionType] = useState<ConnectionType>('PREPAID')
  const [showTypeMenu, setShowTypeMenu] = useState(false)
  const typeMenuRef = useRef<HTMLDivElement | null>(null)
  const [selectedPlan, setSelectedPlan] = useState<RechargePlanItem | null>(null)

  useEffect(() => {
    if (!showTypeMenu) return
    const onOutside = (e: MouseEvent) => {
      if (typeMenuRef.current && !typeMenuRef.current.contains(e.target as Node)) {
        setShowTypeMenu(false)
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [showTypeMenu])
  const [activeCategory, setActiveCategory] = useState<string>('Recommended')
  const [showAllPlans, setShowAllPlans] = useState(false)

  const [amount, setAmount] = useState(() =>
    WHOLE_RUPEES.test(prefillAmount.trim()) ? prefillAmount.trim() : '',
  )
  const [step, setStep] = useState<Step>('form')
  const [order, setOrder] = useState<RechargeOrder | null>(null)
  const [payError, setPayError] = useState<string | null>(null)

  const operator: RechargeOperator | null =
    operators.find((o) => o.code === operatorCode) ?? null

  const numberValid = numberLooksValid(number, service)

  useEffect(() => {
    if (operatorCode || operators.length === 0) return
    if (prefillOp) {
      const q = prefillOp.toLowerCase()
      const matched = operators.find(
        (o) => o.code.toLowerCase() === q || o.name.toLowerCase().includes(q),
      )
      if (matched) {
        setOperatorCode(matched.code)
        return
      }
    }
    // Never pre-select Jio (or any operator) on Mobile before a number is entered.
    if (service === 'DTH') {
      setOperatorCode(operators[0].code)
    }
  }, [operators, operatorCode, prefillOp, service])

  useEffect(() => {
    setOperatorCode(null)
    setShowOperatorPicker(false)
    setDetected(null)
    setLookupError(null)
    setConnectionType('PREPAID')
    setSelectedPlan(null)
    setActiveCategory('Recommended')
    setShowAllPlans(false)
    setNumber('')
    setAmount(WHOLE_RUPEES.test(prefillAmount.trim()) ? prefillAmount.trim() : '')
    setStep('form')
    setOrder(null)
    setPayError(null)
  }, [service, prefillAmount])

  // Real MNP-safe lookup via backend (never guesses from number prefixes).
  async function runLookup(targetNumber: string) {
    if (service !== 'MOBILE' || !MOBILE_NUMBER.test(targetNumber)) return
    setLookupBusy(true)
    setLookupError(null)
    try {
      const res = await lookupMobileNumber(targetNumber)
      setDetected(res)
      setOperatorCode(res.operatorCode)
      setConnectionType(res.connectionType)
      setShowOperatorPicker(false)
      setSelectedPlan(null)
    } catch (err) {
      setDetected(null)
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not detect operator right now. Please select it manually.'
      setLookupError(msg)
    } finally {
      setLookupBusy(false)
    }
  }

  // Trigger lookup automatically once a valid 10-digit number is entered.
  useEffect(() => {
    const clean = number.trim()
    if (service !== 'MOBILE' || !MOBILE_NUMBER.test(clean)) {
      setDetected(null)
      setLookupError(null)
      return
    }
    const id = window.setTimeout(() => {
      void runLookup(clean)
    }, 450)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [number, service])

  // Postpaid bill fetch — ONLY when the lookup API explicitly confirms POSTPAID.
  const billQuery = useQuery({
    queryKey: ['recharge', 'bill', number.trim(), operator?.code],
    queryFn: () => fetchPostpaidBill(number.trim(), operator!.code),
    enabled:
      service === 'MOBILE' &&
      detected?.connectionType === 'POSTPAID' &&
      numberValid &&
      !!operator?.code,
    retry: false,
  })

  // Live operator recharge plans — fetched dynamically from backend provider.
  const plansQuery = useQuery({
    queryKey: [
      'recharge',
      'plans',
      operator?.code,
      detected?.circleCode ?? null,
      connectionType,
    ],
    queryFn: () =>
      fetchRechargePlans({
        operatorCode: operator!.code,
        circleCode: detected?.circleCode ?? null,
        connectionType,
      }),
    enabled: service === 'MOBILE' && !!operator?.code && connectionType === 'PREPAID',
    retry: false,
    staleTime: 5 * 60 * 1000,
  })

  const allPlans = plansQuery.data?.plans ?? []
  const availableCategories = useMemo(() => {
    const fromApi = Array.from(new Set(allPlans.map((p) => p.category).filter(Boolean)))
    if (fromApi.length === 0) return []
    const ordered = PLAN_CATEGORIES.filter((c) => fromApi.includes(c))
    const extras = fromApi.filter((c) => !PLAN_CATEGORIES.includes(c as (typeof PLAN_CATEGORIES)[number]))
    return [...ordered, ...extras]
  }, [allPlans])

  useEffect(() => {
    if (availableCategories.length > 0 && !availableCategories.includes(activeCategory)) {
      setActiveCategory(availableCategories[0])
    }
  }, [availableCategories, activeCategory])

  const filteredPlans = useMemo(() => {
    if (allPlans.length === 0) return []
    const list =
      activeCategory && availableCategories.includes(activeCategory)
        ? allPlans.filter((p) => p.category === activeCategory)
        : allPlans
    return showAllPlans ? list : list.slice(0, 4)
  }, [allPlans, activeCategory, availableCategories, showAllPlans])

  const amountIsWhole = WHOLE_RUPEES.test(amount.trim())
  const clearsFloor =
    amountIsWhole && BigInt(amount.trim() || '0') >= BigInt(minAmountInr)
  const debouncedAmount = useDebounced(clearsFloor ? amount.trim() : '', QUOTE_DEBOUNCE_MS)

  const quote = useQuery({
    queryKey: ['recharge', 'quote', debouncedAmount],
    queryFn: () => fetchQuote(debouncedAmount),
    enabled: debouncedAmount !== '',
    retry: false,
    staleTime: 30 * 1000,
  })

  const intent = `${operator?.code ?? ''}:${number.trim()}:${amount.trim()}`
  const keyRef = useRef<string>(newIdempotencyKey())
  const keyIntentRef = useRef<string | null>(null)
  function keyForIntent(): string {
    if (keyIntentRef.current !== null && keyIntentRef.current !== intent) {
      keyRef.current = newIdempotencyKey()
    }
    keyIntentRef.current = intent
    return keyRef.current
  }
  function rotateKey() {
    keyRef.current = newIdempotencyKey()
    keyIntentRef.current = null
  }

  const pay = useMutation({
    mutationFn: (v: { key: string }) =>
      buyRecharge(
        {
          operatorCode: operator!.code,
          number: number.trim(),
          amountInr: amount.trim(),
          shownUsdt: quote.data!.usdtAmount,
        },
        v.key,
      ),
    onSuccess: (placed) => {
      setOrder(placed)
      setStep('receipt')
      setPayError(null)
      rotateKey()
    },
    onError: (err: Error) => setPayError(err.message),
  })

  const canProceed =
    !!operator && numberValid && clearsFloor && quote.isSuccess && !pay.isPending

  const liveOrder = useQuery({
    queryKey: ['recharge', 'order', order?.id],
    queryFn: () => fetchRecharge(order!.id),
    enabled: step === 'receipt' && !!order,
    initialData: order ?? undefined,
    retry: false,
    refetchInterval: (q) => {
      if (q.state.status === 'error') return false
      const status = q.state.data?.status
      return status && !TERMINAL_STATUSES.includes(status) ? 3000 : false
    },
  })

  if (step === 'receipt' && order) {
    return (
      <RechargeReceipt
        order={liveOrder.data ?? order}
        readError={liveOrder.error}
        onAnother={() => {
          setStep('form')
          setOrder(null)
          setNumber('')
          setAmount('')
          setSelectedPlan(null)
          setDetected(null)
          rotateKey()
        }}
      />
    )
  }

  const opBadge = operator ? operatorBadge(operator.name) : null

  if (step === 'confirm' && operator && quote.isSuccess) {
    return (
      <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
        <div className="rounded-[26px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E293B] shadow-xl overflow-hidden">
          <div className="px-4 py-3.5 bg-slate-50 dark:bg-[#0F1523] border-b border-slate-200 dark:border-[#1E293B] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-black text-slate-900 dark:text-white truncate">
                  Confirm Recharge
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                  Review details before paying with USDT
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStep('form')}
              disabled={pay.isPending}
              className="w-8 h-8 rounded-full bg-slate-200/70 dark:bg-[#1E293B] text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
              aria-label="Back"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 space-y-4">
            <div className="rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200 dark:border-[#1E2D45] p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Mobile Number</span>
                <span className="font-mono font-black text-slate-900 dark:text-white">
                  {service === 'MOBILE' ? `+91 ${number.trim()}` : number.trim()}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Operator</span>
                <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  {opBadge && (
                    <span
                      className="px-1.5 py-0.5 rounded-full text-[9px] font-black"
                      style={{ backgroundColor: opBadge.bg, color: opBadge.text }}
                    >
                      {opBadge.short}
                    </span>
                  )}
                  {operator.name}
                </span>
              </div>
              {service === 'MOBILE' && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Connection Type</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-[#4ADE80]">
                    {connectionType}
                  </span>
                </div>
              )}
              {selectedPlan?.validity && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Validity</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {selectedPlan.validity}
                  </span>
                </div>
              )}
              <div className="pt-2 border-t border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Recharge Amount</span>
                <span className="font-mono font-black text-slate-900 dark:text-white">
                  ₹{grp2(amount.trim())}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Indicative Rate</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  1 USDT = ₹{quote.data.rateInr}
                </span>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
                <span className="font-black text-slate-900 dark:text-white">Total Payable</span>
                <span className="text-base font-black font-mono text-amber-700 dark:text-[#FFD233]">
                  {dp2(quote.data.usdtAmount)} USDT
                </span>
              </div>
            </div>

            {payError && (
              <p className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-bold text-rose-600 dark:text-rose-400">
                {payError}
              </p>
            )}

            <button
              type="button"
              disabled={pay.isPending}
              onClick={() => pay.mutate({ key: keyForIntent() })}
              className="w-full py-3.5 rounded-2xl font-black text-sm bg-gradient-to-r from-[#FFD23F] via-[#FFB31A] to-[#FF9500] text-[#0B0F1A] shadow-[0_6px_22px_rgba(255,179,26,0.35)] hover:brightness-105 active:scale-[0.985] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {pay.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Processing Recharge…</span>
                </>
              ) : (
                <>
                  <span>Pay {dp2(quote.data.usdtAmount)} USDT</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </>
              )}
            </button>

            <button
              type="button"
              disabled={pay.isPending}
              onClick={() => setStep('form')}
              className="w-full py-2.5 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Back to Edit
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3.5 max-w-lg mx-auto w-full pb-6">
      <div className="relative rounded-[28px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E2B45] shadow-[0_14px_40px_-14px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_50px_-14px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.06)] overflow-hidden">
        {/* Ambient radial accents */}
        <div className="pointer-events-none absolute -top-16 -right-12 w-44 h-44 rounded-full bg-indigo-500/15 dark:bg-indigo-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-20 -left-12 w-44 h-44 rounded-full bg-amber-400/10 dark:bg-amber-400/12 blur-3xl" />

        {/* Header (rich gradient surface matching reference) */}
        <div className="relative z-10 px-4 py-3.5 bg-gradient-to-r from-indigo-50/70 via-white to-slate-50 dark:from-[#121933] dark:via-[#0F1525] dark:to-[#0F1525] border-b border-slate-200/80 dark:border-[#1E2B45] flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#6366F1] via-[#5B52F0] to-[#4338CA] text-white shadow-[0_6px_16px_rgba(99,102,241,0.38)] ring-2 ring-white/15 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[16px] font-black text-slate-900 dark:text-white tracking-tight leading-tight truncate">
                {TITLE[service]}
              </h1>
              <p className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] truncate">
                {service === 'MOBILE'
                  ? 'Fast prepaid recharge & bill pay via USDT'
                  : 'Instant DTH recharge paid with USDT'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              to="/customer/utilities/recharges"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-[10.5px] font-extrabold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 transition-colors"
            >
              <Receipt className="w-3 h-3" />
              <span>History</span>
            </Link>
            <BackButton fallback="/customer/utilities" />
          </div>
        </div>

        <div className="relative z-10 p-4 space-y-4">
          {tables.isError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs font-bold">
              The operator list could not be loaded right now.
            </div>
          )}

          {/* 1. Enter Mobile Number + Fetch button (reference style) */}
          <div className="space-y-1.5">
            <label
              htmlFor="recharge-number"
              className="text-xs font-bold text-slate-800 dark:text-white block"
            >
              {service === 'MOBILE'
                ? 'Enter Mobile Number'
                : operator?.numberLabel ?? 'Subscriber ID'}
            </label>
            <div className="flex items-center gap-2">
              <div
                className={cn(
                  'flex-1 min-w-0 flex items-center gap-2 px-3 py-2.5 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border transition-all',
                  number.trim() !== '' && !numberValid
                    ? 'border-rose-400 dark:border-rose-500 ring-2 ring-rose-500/15'
                    : 'border-slate-200 dark:border-[#24324D] focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20',
                )}
              >
                <Smartphone className="w-4 h-4 text-slate-400 shrink-0" />
                {service === 'MOBILE' && (
                  <span className="text-xs font-black text-slate-500 dark:text-slate-400 shrink-0 pr-1.5 border-r border-slate-200 dark:border-slate-700">
                    +91
                  </span>
                )}
                <input
                  id="recharge-number"
                  type="text"
                  inputMode="numeric"
                  maxLength={service === 'MOBILE' ? 10 : 18}
                  value={number}
                  onChange={(e) => {
                    setNumber(e.target.value.replace(/[^0-9]/g, ''))
                    setSelectedPlan(null)
                  }}
                  placeholder={service === 'MOBILE' ? '98765 43210' : 'Enter ID'}
                  className="flex-1 min-w-0 bg-transparent text-[15px] font-mono font-black text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                />
                {number && (
                  <button
                    type="button"
                    onClick={() => {
                      setNumber('')
                      setDetected(null)
                      setLookupError(null)
                      setSelectedPlan(null)
                    }}
                    aria-label="Clear number"
                    className="w-5 h-5 rounded-full bg-slate-200 dark:bg-[#1E293B] text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {service === 'MOBILE' && (
                <button
                  type="button"
                  disabled={!numberValid || lookupBusy}
                  onClick={() => void runLookup(number.trim())}
                  className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-[#6366F1] to-[#4F46E5] hover:brightness-110 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-[0_4px_16px_rgba(99,102,241,0.35)] shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-all"
                >
                  {lookupBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>Fetch</span>
                </button>
              )}
            </div>
            {number.trim() !== '' && !numberValid && (
              <p className="text-[11px] font-bold text-rose-500">
                {service === 'MOBILE'
                  ? 'Enter a valid 10-digit Indian mobile number.'
                  : `Enter a valid ${operator?.numberLabel.toLowerCase() ?? 'subscriber ID'}.`}
              </p>
            )}
          </div>

          {/* 2. Operator Detection / Postpaid Bill Card */}
          {service === 'MOBILE' && lookupBusy && (
            <div className="p-3.5 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 flex items-center gap-2.5 text-xs font-bold text-indigo-700 dark:text-indigo-300">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Detecting operator &amp; connection type…</span>
            </div>
          )}

          {service === 'MOBILE' && !lookupBusy && detected && opBadge && (
            <div className="rounded-2xl border border-emerald-500/45 bg-gradient-to-r from-emerald-500/10 via-emerald-500/5 to-transparent p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-[#4ADE80]">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Operator Detected</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-10 h-10 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 shadow-sm"
                    style={{ backgroundColor: opBadge.bg, color: opBadge.text }}
                  >
                    {opBadge.short}
                  </span>
                  <div className="min-w-0">
                    <span className="text-sm font-black text-slate-900 dark:text-white block truncate">
                      {detected.operatorName}
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black bg-emerald-500/15 text-emerald-700 dark:text-[#4ADE80]">
                        {detected.connectionType}
                      </span>
                      {detected.circleName && (
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {detected.circleName}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowOperatorPicker((v) => !v)}
                  className="text-[10.5px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
                >
                  Change
                </button>
              </div>
            </div>
          )}

          {/* Postpaid Bill Section — only shown when API confirms POSTPAID */}
          {service === 'MOBILE' && detected?.connectionType === 'POSTPAID' && (
            <div>
              {billQuery.isLoading ? (
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200 dark:border-[#1E2D45] flex items-center gap-2 text-xs text-slate-500 dark:text-slate-300">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Fetching latest postpaid bill…</span>
                </div>
              ) : billQuery.isError ? (
                <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span className="truncate">Bill fetch failed.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void billQuery.refetch()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[10.5px] font-bold shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry
                  </button>
                </div>
              ) : billQuery.data?.status === 'NO_BILL_DUE' ? (
                <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 flex items-center gap-2.5 text-xs">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-[#4ADE80] shrink-0" />
                  <div>
                    <span className="font-black text-emerald-700 dark:text-[#4ADE80] block">
                      No Bill Due
                    </span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      Enjoy uninterrupted service!
                    </span>
                  </div>
                </div>
              ) : billQuery.data?.status === 'DUE' ? (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="text-[10.5px] font-bold uppercase text-amber-700 dark:text-[#FFD233] block">
                      Outstanding Bill
                    </span>
                    <span className="text-lg font-black font-mono text-slate-900 dark:text-white block">
                      ₹{billQuery.data.amountInr ?? '—'}
                    </span>
                    {billQuery.data.dueDate && (
                      <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                        Due Date: {billQuery.data.dueDate}
                      </span>
                    )}
                  </div>
                  {billQuery.data.amountInr && (
                    <button
                      type="button"
                      onClick={() => setAmount(billQuery.data!.amountInr!.split('.')[0])}
                      className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#FFD23F] to-[#FF9500] text-[#0B0F1A] text-[11px] font-black shrink-0 cursor-pointer"
                    >
                      Pay Bill
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Honest Fallback Notice when Lookup API is not configured yet */}
          {service === 'MOBILE' && !lookupBusy && lookupError && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="leading-snug">{lookupError}</span>
            </div>
          )}

          {/* Compact Operator + Connection Type (Prepaid/Postpaid dropdown) Row */}
          {(!detected || showOperatorPicker) && (
            <div className="space-y-2">
              <div className={cn('grid gap-2', service === 'MOBILE' ? 'grid-cols-[1.3fr_1fr]' : 'grid-cols-1')}>
                {/* Operator Picker Trigger */}
                <button
                  type="button"
                  onClick={() => {
                    setShowTypeMenu(false)
                    setShowOperatorPicker((v) => !v)
                  }}
                  className={cn(
                    'p-2.5 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border flex items-center justify-between gap-2 text-left cursor-pointer transition-all min-w-0',
                    showOperatorPicker
                      ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                      : 'border-slate-200 dark:border-[#1E2D45] hover:border-indigo-400/60',
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {operator && opBadge ? (
                      <span
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[8.5px] font-black shrink-0"
                        style={{ backgroundColor: opBadge.bg, color: opBadge.text }}
                      >
                        {opBadge.short}
                      </span>
                    ) : (
                      <span className="w-8 h-8 rounded-full bg-slate-200/80 dark:bg-[#1E293B] text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
                        <Smartphone className="w-3.5 h-3.5" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block leading-tight">
                        Operator
                      </span>
                      <span
                        className={cn(
                          'text-xs font-extrabold block truncate leading-tight mt-0.5',
                          operator ? 'text-slate-900 dark:text-white' : 'text-slate-400 dark:text-slate-500',
                        )}
                      >
                        {operator ? operator.name : 'Select operator'}
                      </span>
                    </div>
                  </div>
                  <ChevronDown
                    className={cn(
                      'w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform',
                      showOperatorPicker && 'rotate-180',
                    )}
                  />
                </button>

                {/* Custom Styled Prepaid / Postpaid Dropdown */}
                {service === 'MOBILE' && (
                  <div ref={typeMenuRef} className="relative min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setShowOperatorPicker(false)
                        setShowTypeMenu((v) => !v)
                      }}
                      aria-haspopup="listbox"
                      aria-expanded={showTypeMenu}
                      className={cn(
                        'w-full h-full p-2.5 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border flex items-center justify-between gap-2 text-left cursor-pointer transition-all min-w-0',
                        showTypeMenu
                          ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                          : 'border-slate-200 dark:border-[#1E2D45] hover:border-indigo-400/60',
                      )}
                    >
                      <div className="min-w-0">
                        <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block leading-tight">
                          Type
                        </span>
                        <span className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5 mt-0.5 truncate">
                          <span
                            className={cn(
                              'w-1.5 h-1.5 rounded-full shrink-0',
                              connectionType === 'PREPAID' ? 'bg-emerald-400' : 'bg-amber-400',
                            )}
                          />
                          {connectionType === 'PREPAID' ? 'Prepaid' : 'Postpaid'}
                        </span>
                      </div>
                      <ChevronDown
                        className={cn(
                          'w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150',
                          showTypeMenu && 'rotate-180 text-indigo-400',
                        )}
                      />
                    </button>

                    {showTypeMenu && (
                      <div
                        role="listbox"
                        className="absolute right-0 left-0 mt-1.5 z-30 p-1.5 rounded-2xl bg-white dark:bg-[#11192E] border border-slate-200 dark:border-[#24324D] shadow-xl dark:shadow-[0_14px_32px_rgba(0,0,0,0.55)] space-y-1 animate-in fade-in zoom-in-95 duration-150"
                      >
                        {(
                          [
                            { id: 'PREPAID', label: 'Prepaid', sub: 'Recharge plans', dot: 'bg-emerald-400' },
                            { id: 'POSTPAID', label: 'Postpaid', sub: 'Bill payment', dot: 'bg-amber-400' },
                          ] as const
                        ).map((opt) => {
                          const active = connectionType === opt.id
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="option"
                              aria-selected={active}
                              onClick={() => {
                                setConnectionType(opt.id)
                                setSelectedPlan(null)
                                setShowTypeMenu(false)
                              }}
                              className={cn(
                                'w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-left transition-colors cursor-pointer',
                                active
                                  ? 'bg-indigo-500/15 text-indigo-700 dark:text-white'
                                  : 'hover:bg-slate-100 dark:hover:bg-[#1A2540] text-slate-700 dark:text-slate-300',
                              )}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={cn('w-2 h-2 rounded-full shrink-0', opt.dot)} />
                                <div className="min-w-0 leading-tight">
                                  <span className="text-xs font-extrabold block truncate">
                                    {opt.label}
                                  </span>
                                  <span className="text-[9.5px] text-slate-500 dark:text-slate-400 block truncate">
                                    {opt.sub}
                                  </span>
                                </div>
                              </div>
                              {active && (
                                <Check className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0 stroke-[3]" />
                              )}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {showOperatorPicker && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 animate-in fade-in duration-150">
                  {operators.map((op) => {
                    const b = operatorBadge(op.name)
                    const active = operator?.code === op.code
                    return (
                      <button
                        key={op.code}
                        type="button"
                        onClick={() => {
                          setOperatorCode(op.code)
                          setShowOperatorPicker(false)
                          setSelectedPlan(null)
                        }}
                        className={cn(
                          'flex items-center gap-2 py-2 px-2.5 rounded-xl border text-xs font-bold cursor-pointer transition-all text-left min-w-0',
                          active
                            ? 'border-indigo-500 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-[#1E2D45] text-slate-600 dark:text-slate-300 hover:border-indigo-400/60',
                        )}
                      >
                        <span
                          className="w-6 h-6 rounded-full flex items-center justify-center text-[8px] font-black shrink-0"
                          style={{ backgroundColor: b.bg, color: b.text }}
                        >
                          {b.short}
                        </span>
                        <span className="truncate">{op.name}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* 3. Live Recharge Plans Section (reference style) */}
          {service === 'MOBILE' && connectionType === 'PREPAID' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-black text-slate-900 dark:text-white">
                  Select Recharge Plan
                </h2>
                {allPlans.length > 4 && (
                  <button
                    type="button"
                    onClick={() => setShowAllPlans((v) => !v)}
                    className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>{showAllPlans ? 'Show Less' : 'View All Plans'}</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>

              {plansQuery.isLoading ? (
                <div className="space-y-2">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-18 rounded-2xl bg-slate-100 dark:bg-[#0E1626] animate-pulse border border-slate-200/70 dark:border-[#1E2D45]"
                    />
                  ))}
                </div>
              ) : allPlans.length > 0 ? (
                <>
                  {/* Category Pills */}
                  {availableCategories.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                      {availableCategories.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setActiveCategory(cat)}
                          className={cn(
                            'px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 border transition-all cursor-pointer',
                            activeCategory === cat
                              ? 'bg-gradient-to-r from-[#6366F1] to-[#4F46E5] text-white border-transparent shadow-sm'
                              : 'bg-slate-50 dark:bg-[#0E1626] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#1E2D45] hover:border-indigo-400/60',
                          )}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Plan Cards */}
                  <div className="space-y-2">
                    {filteredPlans.map((plan) => {
                      const isSelected = selectedPlan?.id === plan.id
                      return (
                        <div
                          key={plan.id}
                          onClick={() => {
                            setSelectedPlan(plan)
                            setAmount(plan.amountInr.split('.')[0])
                          }}
                          className={cn(
                            'relative p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-2.5',
                            isSelected
                              ? 'border-indigo-500 bg-indigo-500/10 shadow-[0_0_18px_rgba(99,102,241,0.18)]'
                              : 'border-slate-200 dark:border-[#1E2D45] bg-slate-50/70 dark:bg-[#0E1626] hover:border-indigo-400/50',
                          )}
                        >
                          {plan.popular && (
                            <span className="absolute -top-2 right-3 inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-gradient-to-r from-[#6366F1] to-[#8B5CF6] text-white text-[9px] font-black shadow-xs">
                              <Flame className="w-2.5 h-2.5" />
                              Most Popular
                            </span>
                          )}

                          <div className="flex items-center gap-3 min-w-0">
                            <div className="shrink-0 pr-3 border-r border-slate-200 dark:border-white/10">
                              <span className="text-lg font-black text-slate-900 dark:text-white font-mono block leading-tight">
                                ₹{plan.amountInr}
                              </span>
                              {plan.validity && (
                                <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 whitespace-nowrap">
                                  Validity: {plan.validity}
                                </span>
                              )}
                            </div>

                            <div className="min-w-0 space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-300">
                              {(plan.dailyData || plan.data) && (
                                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white truncate">
                                  <Globe className="w-3 h-3 text-indigo-400 shrink-0" />
                                  <span className="truncate">{plan.dailyData || plan.data}</span>
                                </div>
                              )}
                              {plan.calls && (
                                <div className="flex items-center gap-1.5 truncate">
                                  <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate">{plan.calls}</span>
                                </div>
                              )}
                              {plan.sms && (
                                <div className="flex items-center gap-1.5 truncate">
                                  <MessageSquare className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate">{plan.sms}</span>
                                </div>
                              )}
                              {plan.description && (
                                <p className="text-[9.5px] text-slate-400 line-clamp-1 pt-0.5">
                                  {plan.description}
                                </p>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setSelectedPlan(plan)
                              setAmount(plan.amountInr.split('.')[0])
                            }}
                            className={cn(
                              'px-3 py-2 rounded-xl text-[10.5px] font-extrabold shrink-0 whitespace-nowrap transition-all cursor-pointer',
                              isSelected
                                ? 'bg-gradient-to-r from-[#6366F1] to-[#4F46E5] text-white shadow-sm'
                                : 'border border-slate-300 dark:border-[#334155] text-slate-700 dark:text-slate-200 hover:border-indigo-400',
                            )}
                          >
                            {isSelected ? 'Selected' : 'Select →'}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </>
              ) : (
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-indigo-500/[0.06] via-slate-50 to-white dark:from-indigo-500/10 dark:via-[#0E1626] dark:to-[#0E1626] border border-indigo-500/20 dark:border-[#24324D] flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                    <Zap className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11.5px] font-bold text-slate-900 dark:text-white leading-tight">
                      Live plans unavailable right now
                    </p>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                      Enter your exact recharge amount below to pay instantly with USDT.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 4. Recharge Amount Input + Sleek Quote Strip */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="recharge-amount"
                className="text-[10.5px] text-slate-500 dark:text-[#94A3B8] font-extrabold uppercase tracking-wider"
              >
                Recharge Amount (₹)
              </label>
              <span className="text-[10px] font-semibold text-slate-400">
                Min ₹{minAmountInr}
              </span>
            </div>
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 transition-all">
              <span className="text-lg font-black text-indigo-500/80 dark:text-[#FFD233]">₹</span>
              <input
                id="recharge-amount"
                type="text"
                inputMode="numeric"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value.replace(/[^0-9]/g, ''))
                  setSelectedPlan(null)
                }}
                placeholder={`Enter amount (₹${minAmountInr}+)`}
                className="flex-1 min-w-0 bg-transparent text-xl font-black tracking-tight tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400 placeholder:text-sm placeholder:font-semibold focus:outline-none"
              />
              {quote.isSuccess && (
                <div className="text-right shrink-0 px-2.5 py-1 rounded-xl bg-amber-500/12 dark:bg-[#2C2415] border border-amber-500/30 dark:border-[#FBBF24]/40">
                  <span className="text-[11px] font-black text-amber-700 dark:text-[#FFD233] tabular-nums block leading-tight whitespace-nowrap">
                    ≈ {dp2(quote.data.usdtAmount)} USDT
                  </span>
                  <span className="text-[8.5px] font-semibold text-slate-500 dark:text-slate-300 tabular-nums block leading-tight whitespace-nowrap">
                    1 USDT = ₹{quote.data.rateInr}
                  </span>
                </div>
              )}
            </div>
            {/* Quick Amount Shortcuts */}
            <div className="grid grid-cols-4 gap-1.5">
              {(service === 'MOBILE' ? ['199', '299', '349', '599'] : ['300', '500', '750', '1000']).map((preset) => {
                const active = amount.trim() === preset
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setAmount(preset)
                      setSelectedPlan(null)
                    }}
                    className={cn(
                      'py-1.5 rounded-xl text-[11px] font-extrabold tabular-nums border transition-all cursor-pointer active:scale-95',
                      active
                        ? 'border-indigo-500 bg-gradient-to-r from-[#6366F1] to-[#4F46E5] text-white shadow-sm'
                        : 'border-slate-200 dark:border-[#1E2D45] bg-slate-50 dark:bg-[#0E1626] text-slate-700 dark:text-slate-300 hover:border-indigo-400/60',
                    )}
                  >
                    ₹{preset}
                  </button>
                )
              })}
            </div>
            {amount.trim() !== '' && !amountIsWhole && (
              <p className="text-[11px] font-bold text-rose-500">
                Enter a whole rupee amount.
              </p>
            )}
            {amountIsWhole && !clearsFloor && (
              <p className="text-[11px] font-bold text-rose-500">
                Minimum recharge is ₹{minAmountInr}.
              </p>
            )}
            {quote.isError && clearsFloor && (
              <p className="text-[11px] font-bold text-amber-500">
                Pricing is unavailable right now. Your balance is unaffected.
              </p>
            )}
          </div>

          {/* 5. Trust Strip with Operator Logos */}
          <div className="px-3 py-2 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200/80 dark:border-[#1E2D45] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 min-w-0">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="truncate">100% Secure &amp; Instant Recharge</span>
            </div>
            {service === 'MOBILE' && (
              <div className="flex items-center gap-1 shrink-0">
                {[
                  { label: 'Jio', bg: '#E40000', fg: '#fff' },
                  { label: 'A', bg: '#E40000', fg: '#fff' },
                  { label: 'Vi', bg: '#EE2737', fg: '#FFD400' },
                  { label: 'B', bg: '#0066B3', fg: '#fff' },
                ].map((op) => (
                  <span
                    key={op.label}
                    className="w-5 h-5 rounded-full flex items-center justify-center text-[7px] font-black shadow-2xs"
                    style={{ backgroundColor: op.bg, color: op.fg }}
                  >
                    {op.label}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 6. Primary Golden CTA */}
          <button
            type="button"
            disabled={!canProceed}
            onClick={() => {
              setPayError(null)
              setStep('confirm')
            }}
            className={cn(
              'w-full py-3.5 rounded-2xl font-black text-[14px] flex items-center justify-center gap-2 transition-all active:scale-[0.985]',
              canProceed
                ? 'bg-gradient-to-r from-[#FFD23F] via-[#FFB31A] to-[#FF9500] text-[#0B0F1A] shadow-[0_6px_22px_rgba(255,179,26,0.35)] hover:brightness-105 cursor-pointer'
                : 'bg-slate-200 dark:bg-[#1E293B] text-slate-400 cursor-not-allowed',
            )}
          >
            <span>Proceed to Pay</span>
            <ArrowRight className="w-4 h-4 stroke-[2.6]" />
          </button>
        </div>
      </div>
    </div>
  )
}

function RechargeReceipt({
  order,
  readError,
  onAnother,
}: {
  order: RechargeOrder
  readError: unknown
  onAnother: () => void
}) {
  if (readError) {
    const missing = readError instanceof ApiError && readError.status === 404
    return (
      <div className="max-w-lg mx-auto w-full p-5 rounded-[28px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E293B] text-center space-y-3">
        <AlertTriangle className="w-10 h-10 mx-auto text-amber-500" />
        <h2 className="text-base font-black text-slate-900 dark:text-white">
          {missing ? 'That recharge does not exist' : 'This recharge could not be loaded'}
        </h2>
        <p className="text-xs text-slate-500">
          {missing
            ? 'Check your recharge history for the order you are looking for.'
            : 'Your recharge is unaffected and any held funds stay held — only this screen failed to read it.'}
        </p>
        <Link
          to="/customer/utilities/recharges"
          className="block w-full py-2.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold"
        >
          View my recharges
        </Link>
      </div>
    )
  }

  const settled = TERMINAL_STATUSES.includes(order.status)
  const succeeded = order.status === 'COMPLETED'
  const failed = order.status === 'FAILED'

  return (
    <div className="max-w-lg mx-auto w-full space-y-4 pb-4">
      <div className="p-5 rounded-[28px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E293B] text-center space-y-3 shadow-xl">
        {!settled && (
          <>
            <div className="w-14 h-14 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-500 mx-auto flex items-center justify-center">
              <Clock className="w-7 h-7" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">In progress</h2>
            <p className="text-xs text-slate-500">
              {dp2(order.usdtAmount)} USDT is held while the operator confirms this. It usually takes a few minutes.
            </p>
          </>
        )}

        {succeeded && (
          <>
            <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Recharge successful
            </h2>
            {order.operatorRef && (
              <p className="text-[11px] text-slate-500 font-mono">
                Operator reference: {order.operatorRef}
              </p>
            )}
          </>
        )}

        {failed && (
          <>
            <div className="w-14 h-14 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-500 mx-auto flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Recharge failed
            </h2>
            <p className="text-xs text-slate-500">
              {dp2(order.usdtAmount)} USDT has been refunded to your available balance.
            </p>
            {order.errorCode && (
              <p className="text-[11px] text-slate-400 font-mono">{order.errorCode}</p>
            )}
          </>
        )}

        {order.status === 'MANUAL_REVIEW' && (
          <>
            <div className="w-14 h-14 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-500 mx-auto flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Being checked by our team
            </h2>
            <p className="text-xs text-slate-500">
              {dp2(order.usdtAmount)} USDT stays held until someone has reviewed this.
            </p>
          </>
        )}

        <div className="pt-3 border-t border-slate-100 dark:border-white/10 text-left space-y-1 text-[11px]">
          <div className="flex justify-between">
            <span className="text-slate-400">Amount</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">₹{grp2(order.amountInr)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">{order.operatorName}</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">{order.number}</span>
          </div>
        </div>
      </div>

      <Link
        to="/customer/utilities/recharges"
        className="block w-full py-2.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold text-center"
      >
        View my recharges
      </Link>

      <button
        type="button"
        onClick={onAnother}
        className="w-full py-2.5 rounded-xl border border-slate-200 dark:border-[#1E2D45] text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
      >
        Make another recharge
      </button>
    </div>
  )
}
