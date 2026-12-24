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
  Receipt,
  ShieldCheck,
  Smartphone,
  Tv,
  Wallet,
  X,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { newIdempotencyKey } from '@/lib/idempotency'
import { OperatorBrandMark } from '@/features/recharge/OperatorBrandMark'
import { PlanBrowser } from '@/features/recharge/PlanBrowser'
import { parsePlanFacts } from '@/features/recharge/plan-facts'
import { cn } from '@/lib/utils'
import { ApiError } from '@/lib/api'
import {
  buyRecharge,
  detectOperator,
  fetchOperators,
  fetchPlans,
  fetchQuote,
  fetchRecharge,
  TERMINAL_STATUSES,
  type PlanCategory,
  type RechargeOperator,
  type RechargeOrder,
  type RechargePlan,
  type ServiceType,
} from '@/features/recharge/recharge-adapter'
import { dp2, grp2 } from './wallet-adapter'

type Step = 'form' | 'confirm' | 'receipt'

const QUOTE_DEBOUNCE_MS = 350
/**
 * Longer than the quote's. Every detection is a vendor call billed against a
 * daily quota, where a quote is our own arithmetic — so the one that costs
 * money waits until the typing has actually stopped.
 */
const DETECT_DEBOUNCE_MS = 500
const MOBILE_NUMBER = /^[6-9][0-9]{9}$/
const MIN_DTH_IDENTIFIER = 8
const WHOLE_RUPEES = /^[0-9]+$/


function numberLooksValid(value: string, service: ServiceType): boolean {
  const trimmed = value.trim()
  return service === 'MOBILE'
    ? MOBILE_NUMBER.test(trimmed)
    : trimmed.length >= MIN_DTH_IDENTIFIER && /^[0-9]+$/.test(trimmed)
}

/**
 * A plan price the amount box can hold.
 *
 * The box takes whole rupees, and every prepaid plan the vendor has ever
 * answered with is one. A priced-in-paise plan would be unrepresentable
 * rather than silently rounded — rounding a price down is how a customer
 * comes to pay for something they did not pick — so it is left out of the
 * list and the box stays open for anything the list cannot express.
 */
function wholeRupees(amountInr: string): string | null {
  const match = /^([0-9]+)(?:\.0+)?$/.exec(amountInr.trim())
  return match ? match[1] : null
}

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return settled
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
  /**
   * Whether the customer has picked an operator themselves.
   *
   * Detection pre-selects, it does not decide (round
   * `recharge-plans-and-operator-detect-2026-12-17` Q2): once this is true,
   * no later detection moves the selection, because number portability makes
   * detection occasionally wrong and the customer knows their own network.
   */
  const [operatorTouched, setOperatorTouched] = useState(false)



  const [amount, setAmount] = useState(() =>
    WHOLE_RUPEES.test(prefillAmount.trim()) ? prefillAmount.trim() : '',
  )
  const [chosenPlan, setChosenPlan] = useState<RechargePlan | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const pickerRef = useRef<HTMLDivElement | null>(null)
  const [step, setStep] = useState<Step>('form')
  const [order, setOrder] = useState<RechargeOrder | null>(null)
  const [payError, setPayError] = useState<string | null>(null)

  // No fallback to the first operator in the table: whoever happens to sit at
  // index 0 is not an answer about this number, and the screen would state it
  // as one before the customer has typed anything.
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
      }
    }
    // Nothing else pre-selects. Detection fills the operator in once the
    // number identifies it, and the customer can always pick for themselves;
    // until one of those happens the picker stays on its placeholder.
  }, [operators, operatorCode, prefillOp, service])

  useEffect(() => {
    setOperatorCode(null)
    setOperatorTouched(false)
    setPickerOpen(false)
    setChosenPlan(null)
    setStep('form')
    setNumber('')
    setAmount(WHOLE_RUPEES.test(prefillAmount.trim()) ? prefillAmount.trim() : '')
    setStep('form')
    setOrder(null)
    setPayError(null)
  }, [service, prefillAmount])

  useEffect(() => {
    if (!pickerOpen) return
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false)
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [pickerOpen])

  /**
   * Who the number belongs to.
   *
   * A failure is deliberately not surfaced as an error: 404 means the vendor
   * does not know the number and 503 means the lookup is down, and in both
   * cases the screen is simply the screen it was before plans existed — the
   * picker and the amount box, both right there. `retry: false` because a
   * retry is a second billed vendor call for the same answer.
   */
  const debouncedNumber = useDebounced(
    numberValid ? number.trim() : '',
    DETECT_DEBOUNCE_MS,
  )

  const detection = useQuery({
    queryKey: ['recharge', 'detect', service, debouncedNumber],
    queryFn: () => detectOperator(debouncedNumber, service),
    enabled: debouncedNumber !== '',
    retry: false,
    staleTime: 10 * 60 * 1000,
  })

  const detected = detection.data ?? null

  useEffect(() => {
    if (!detected?.operatorCode || operatorTouched) return
    if (!operators.some((o) => o.code === detected.operatorCode)) return
    setOperatorCode(detected.operatorCode)
  }, [detected, operatorTouched, operators])

  /**
   * The plans that operator sells in that circle.
   *
   * The circle comes from the number and the operator from the picker, so
   * overruling a detection re-asks for the right list rather than keeping the
   * detected operator's. Mobile only: the vendor's DTH plan call carries no
   * prices (round `recharge-plan-api-2026-12-24` Q3).
   *
   * Cached hard here as well as on the server, because the server's cache is
   * what stops the vendor bill and this one is what stops the round trip.
   */
  const planCircleCode = detected?.planCircleCode ?? ''
  const plansFor = service === 'MOBILE' ? operator?.code ?? '' : ''

  const plans = useQuery({
    queryKey: ['recharge', 'plans', plansFor, planCircleCode],
    queryFn: () => fetchPlans(plansFor, planCircleCode),
    enabled: plansFor !== '' && planCircleCode !== '',
    retry: false,
    staleTime: 30 * 60 * 1000,
  })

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

  if (step === 'confirm' && chosenPlan && operator) {
    return (
      <RechargeConfirm
        operator={operator}
        number={number.trim()}
        circleName={detected?.circleName ?? null}
        plan={chosenPlan}
        rupees={amount.trim()}
        usdt={quote.isSuccess ? quote.data.usdtAmount : null}
        rateInr={quote.isSuccess ? quote.data.rateInr : null}
        quoteError={quote.isError ? (quote.error as Error).message : null}
        paying={pay.isPending}
        payError={payError}
        onChangePlan={() => {
          setChosenPlan(null)
          setStep('form')
        }}
        onPay={() => {
          setPayError(null)
          pay.mutate({ key: keyForIntent() })
        }}
      />
    )
  }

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
          rotateKey()
        }}
      />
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
                  onChange={(e) =>
                    setNumber(e.target.value.replace(/[^0-9]/g, ''))
                  }
                  placeholder={service === 'MOBILE' ? '98765 43210' : 'Enter ID'}
                  className="flex-1 min-w-0 bg-transparent text-[15px] font-mono font-black text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                />
                {number && (
                  <button
                    type="button"
                    onClick={() => setNumber('')}
                    aria-label="Clear number"
                    className="w-5 h-5 rounded-full bg-slate-200 dark:bg-[#1E293B] text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

            </div>
            {number.trim() !== '' && !numberValid && (
              <p className="text-[11px] font-bold text-rose-500">
                {service === 'MOBILE'
                  ? 'Enter a valid 10-digit Indian mobile number.'
                  : `Enter a valid ${operator?.numberLabel.toLowerCase() ?? 'subscriber ID'}.`}
              </p>
            )}

            {/* What the vendor knows about this number. Silent when the
                lookup fails: the picker below is the fallback and always
                was, so a dead lookup is not an error the customer can act
                on. */}
            {detection.isFetching && (
              <p className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3 h-3 animate-pulse" />
                Checking this number&hellip;
              </p>
            )}
            {!detection.isFetching && detected && (
              <p className="text-[11px] font-bold text-indigo-600 dark:text-indigo-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {detected.operatorName}
                  {detected.circleName ? ` · ${detected.circleName}` : ''}
                  {detected.operatorCode === null && ' — pick the product below'}
                </span>
              </p>
            )}
          </div>

          {/* The DTH account itself: who the card belongs to and what is on
              it (round `recharge-plan-api-2026-12-24` Q2). Shown above the
              amount box because the standing balance is the reason a person
              came to recharge in the first place — and it is the one figure
              this screen cannot work out for itself. */}
          {service === 'DTH' && detected && (detected.subscriberName || detected.balanceInr) && (
            <div className="px-3.5 py-3 rounded-2xl bg-indigo-500/8 dark:bg-[#121933] border border-indigo-500/25 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                <Tv className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-black text-slate-900 dark:text-white truncate">
                  {detected.subscriberName ?? detected.operatorName}
                </p>
                <p className="text-[10.5px] font-semibold text-slate-500 dark:text-[#94A3B8] truncate">
                  {detected.operatorName}
                </p>
              </div>
              {detected.balanceInr && (
                <div className="text-right shrink-0">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1 justify-end">
                    <Wallet className="w-2.5 h-2.5" />
                    With operator
                  </span>
                  {/* Printed exactly as the server sent it. */}
                  <span className="text-[14px] font-black tabular-nums text-slate-900 dark:text-white">
                    &#8377;{detected.balanceInr}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 2a. Who this number belongs to, once we know.

              The picker below answers a question the customer has usually
              already answered by typing their number, so once an operator is
              settled it collapses to this one line and the picker goes away
              behind "Change". Keeping both on screen asks them to confirm a
              decision nobody asked them to make. */}
          {operator && numberValid && !pickerOpen && (
            <div
              role="group"
              aria-label="Selected operator"
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-2xl bg-indigo-500/8 dark:bg-[#121933] border border-indigo-500/20"
            >
              <OperatorBrandMark code={operator.code} name={operator.name} />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-black text-slate-900 dark:text-white truncate tabular-nums">
                  {/* The brand tile is decoration, so the operator's name is
                      carried here for anyone who cannot see it. */}
                  <span className="sr-only">{operator.name}, </span>
                  {number.trim()}
                </p>
                <p className="text-[10.5px] font-semibold text-slate-500 dark:text-[#94A3B8] truncate">
                  {detected?.circleName ?? operator.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="shrink-0 text-[11.5px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
              >
                Change
              </button>
            </div>
          )}

          {numberValid && (
          <>
          {/* 2. Operator picker. Detection fills it in — A1Topup's plan host
              does have a lookup, found 2026-12-24 — but the picker stays and
              the customer still has the last word: a ported number can
              detect wrong, and a wrong operator is a recharge delivered to
              the wrong network with no error from anyone. */}
          <div className={cn('space-y-1.5', operator && numberValid && !pickerOpen && 'hidden')}>
            <span className="text-[12px] font-bold text-slate-800 dark:text-white block">
              {operator ? 'Change operator' : 'Select operator'}
            </span>
            {/* A list rather than a grid of tiles. Three columns truncated
                "Vi (Vodafone)" to "Vi (V…" and both BSNL products to "BSNL…",
                which is precisely the ambiguity the six-code table exists to
                remove — the customer could no longer tell the pair apart. */}
            <div className="relative" ref={pickerRef}>
              <button
                type="button"
                aria-label="Select operator"
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                onClick={() => setPickerOpen((v) => !v)}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] hover:border-indigo-400/60 transition-all cursor-pointer text-left"
              >
                {operator ? (
                  <>
                    <OperatorBrandMark code={operator.code} name={operator.name} />
                    <span className="flex-1 min-w-0 text-[13px] font-black text-slate-900 dark:text-white truncate">
                      {operator.name}
                    </span>
                  </>
                ) : (
                  <span className="flex-1 text-[13px] font-bold text-slate-400">
                    Choose your operator
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    'w-4 h-4 text-slate-400 shrink-0 transition-transform',
                    pickerOpen && 'rotate-180',
                  )}
                />
              </button>

              {pickerOpen && (
                <div
                  role="listbox"
                  className="absolute z-20 mt-1.5 w-full max-h-64 overflow-y-auto rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] shadow-xl p-1 space-y-0.5"
                >
                  {operators.map((op) => (
                    <button
                      key={op.code}
                      type="button"
                      onClick={() => {
                        setOperatorCode(op.code)
                        // From here on, detection suggests and never moves it.
                        setOperatorTouched(true)
                        setPickerOpen(false)
                      }}
                      className={cn(
                        'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-bold transition-colors cursor-pointer text-left',
                        operator?.code === op.code
                          ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-black'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#162133]',
                      )}
                    >
                      <OperatorBrandMark code={op.code} name={op.name} />
                      {/* Never truncated: the full name is the only thing
                          telling the two BSNL products apart. */}
                      <span className="flex-1 min-w-0">{op.name}</span>
                      {operator?.code === op.code && (
                        <Check className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 3. Recharge amount, for DTH only.

              Mobile pays by plan: the vendor's catalogue is the list of
              amounts that actually work, and a free-text box invites a
              figure the operator will reject. DTH has no plan prices from
              the vendor at all, so the box is the only way to say how much. */}
          {service === 'DTH' && (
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
                onChange={(e) =>
                  setAmount(e.target.value.replace(/[^0-9]/g, ''))
                }
                placeholder={`Enter amount (₹${minAmountInr}+)`}
                className="flex-1 min-w-0 bg-transparent text-xl font-black tracking-tight tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400 placeholder:text-sm placeholder:font-semibold focus:outline-none"
              />
            </div>
            {/* Quick Amount Shortcuts */}
            <div className="grid grid-cols-4 gap-1.5">
              {['300', '500', '750', '1000'].map((preset) => {
                const active = amount.trim() === preset
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmount(preset)}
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

          )}

          {/* 4. The operator's own plans, for mobile only — the vendor's DTH
              plan call carries no prices at all, so DTH has the amount box
              and nothing else (round `recharge-plan-api-2026-12-24` Q3).

              A plan is **a selection aid, not a price we promise**: tapping
              one fills the amount box and the money path is unchanged, so a
              stale list cannot mis-charge anyone. The worst it can do is
              offer a retired pack, which the vendor fails and we refund. */}
          {service === 'MOBILE' && plans.isSuccess && plans.data.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-[13px] font-black text-slate-900 dark:text-white">
                  {operator ? `${operator.name} plans` : 'Plans'}
                </h2>
                <span className="text-[10.5px] font-semibold text-slate-400">
                  Tap a plan to fill the amount
                </span>
              </div>
              <PlanBrowser
                categories={plans.data}
                selectedAmount={amount}
                onPick={(rupees, plan) => {
                  setAmount(rupees)
                  setChosenPlan(plan)
                  setStep('confirm')
                }}
              />
            </div>
          )}

          </>
          )}

          {/* 5. Trust Strip with Operator Logos */}
          <div className="px-3 py-2 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200/80 dark:border-[#1E2D45] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 min-w-0">
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="truncate">100% Secure &amp; Instant Recharge</span>
            </div>
            {service === 'MOBILE' && (
              <div className="flex items-center gap-1 shrink-0">
                {['RC', 'A', 'V', 'BT'].map((code) => (
                  <OperatorBrandMark
                    key={code}
                    code={code}
                    name={code}
                    className="w-5 h-5 rounded-full shadow-2xs"
                  />
                ))}
              </div>
            )}
          </div>

          {/* 6. The commitment bar, for DTH only.

              Mobile commits on the confirm screen, after a plan is chosen.
              A Pay button on this screen as well would be a second way to
              spend that nobody asked for and nothing fills in. */}
          {service === 'DTH' && (
          <>
          {/* The commitment bar.

              Pinned, because the amount someone is about to spend should be
              on screen while they browse plans rather than only at the end of
              a scroll. It carries the real figure in both currencies: rupees
              is what the recharge is worth, USDT is what actually leaves the
              wallet. */}
          <div className="sticky bottom-0 -mx-4 -mb-4 px-4 pt-3 pb-4 bg-white/95 dark:bg-[#0B0F1A]/95 backdrop-blur border-t border-slate-200 dark:border-[#1E2D45] flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[18px] font-black tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
                &#8377;{amount.trim() === '' ? '0' : Number(amount.trim()).toLocaleString('en-IN')}
              </p>
              <p className="text-[10.5px] font-semibold text-slate-500 dark:text-[#94A3B8] truncate">
                {quote.isSuccess
                  ? `${dp2(quote.data.usdtAmount)} USDT \u00b7 1 USDT = \u20b9${quote.data.rateInr}`
                  : 'Pick a plan or enter an amount'}
              </p>
            </div>
            <button
              type="button"
              disabled={!canProceed}
              onClick={() => {
                setPayError(null)
                pay.mutate({ key: keyForIntent() })
              }}
              className={cn(
                'shrink-0 px-7 py-3 rounded-2xl font-black text-[14px] flex items-center justify-center gap-2 transition-all active:scale-[0.985]',
                canProceed
                  ? 'bg-gradient-to-r from-[#FFD23F] via-[#FFB31A] to-[#FF9500] text-[#0B0F1A] shadow-[0_6px_22px_rgba(255,179,26,0.35)] hover:brightness-105 cursor-pointer'
                  : 'bg-slate-200 dark:bg-[#1E293B] text-slate-400 cursor-not-allowed',
              )}
            >
              <span>{pay.isPending ? 'Paying\u2026' : 'Pay'}</span>
              <ArrowRight className="w-4 h-4 stroke-[2.6]" />
            </button>
          </div>
          </>
          )}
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
            {/* The wait runs to minutes. A customer who thinks the screen is
                stuck recharges a second time, so say plainly that leaving is
                safe. */}
            <p className="text-xs text-slate-500">
              You can leave this screen — it keeps going, and your recharges
              page shows the outcome.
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

/**
 * The last screen before money moves.
 *
 * Its whole job is to let someone check three things without hunting: whose
 * number this is, what they picked, and what it costs. A plan chosen two
 * scrolls up is easy to mis-tap, so it is restated here in full with a way
 * back — and the USDT figure is the server's, never recomputed.
 */
function RechargeConfirm({
  operator,
  number,
  circleName,
  plan,
  rupees,
  usdt,
  rateInr,
  quoteError,
  paying,
  payError,
  onChangePlan,
  onPay,
}: {
  operator: RechargeOperator
  number: string
  circleName: string | null
  plan: RechargePlan
  rupees: string
  usdt: string | null
  rateInr: string | null
  quoteError: string | null
  paying: boolean
  payError: string | null
  onChangePlan: () => void
  onPay: () => void
}) {
  const facts = parsePlanFacts(plan.description)

  return (
    <div className="min-h-dvh bg-slate-100 dark:bg-[#070B14] p-3">
      <div className="mx-auto w-full max-w-md rounded-3xl bg-white dark:bg-[#0B111F] border border-slate-200 dark:border-[#1A2744] overflow-hidden">
        <div className="flex items-center gap-2 p-4 border-b border-slate-200 dark:border-[#1A2744]">
          <button
            type="button"
            onClick={onChangePlan}
            aria-label="Back to plans"
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-[#162133] text-slate-600 dark:text-slate-300 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-[#1E2D45] cursor-pointer"
          >
            <ArrowRight className="w-4 h-4 rotate-180" />
          </button>
          <h1 className="text-[15px] font-black text-slate-900 dark:text-white">
            Confirm recharge
          </h1>
        </div>

        <div className="p-4 space-y-4">
          <div className="flex items-center gap-3">
            <OperatorBrandMark code={operator.code} name={operator.name} className="w-10 h-10" />
            <div className="min-w-0">
              <p className="text-[15px] font-black text-slate-900 dark:text-white tabular-nums truncate">
                {number}
              </p>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-[#94A3B8] truncate">
                {circleName ?? operator.name}
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-[#1E2D45] bg-slate-50 dark:bg-[#0E1626] p-3.5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[24px] font-black tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
                  &#8377;{rupees === '' ? '0' : Number(rupees).toLocaleString('en-IN')}
                </p>
                {plan.validity && (
                  <p className="mt-1 text-[11.5px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                    Valid for {plan.validity}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onChangePlan}
                className="shrink-0 px-3 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-[11.5px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 cursor-pointer"
              >
                Change plan
              </button>
            </div>

            {facts.length > 0 && (
              <dl className="space-y-2 pt-1 border-t border-slate-200 dark:border-[#1E2D45]">
                {facts.map((fact, i) => (
                  <div key={`${fact.label ?? 'note'}-${i}`} className="flex items-start gap-3">
                    <dt className="shrink-0 w-20 text-[11px] font-bold text-slate-500 dark:text-[#94A3B8]">
                      {fact.label ?? 'Also'}
                    </dt>
                    <dd className="flex-1 min-w-0 text-[12px] font-semibold text-slate-900 dark:text-white break-words">
                      {fact.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          {payError && (
            <p className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[11.5px] font-bold text-rose-600 dark:text-rose-400">
              {payError}
            </p>
          )}
        </div>

        <div className="sticky bottom-0 px-4 pt-3 pb-4 bg-white/95 dark:bg-[#0B111F]/95 backdrop-blur border-t border-slate-200 dark:border-[#1A2744] flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[18px] font-black tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
              &#8377;{rupees === '' ? '0' : Number(rupees).toLocaleString('en-IN')}
            </p>
            <p className="text-[10.5px] font-semibold text-slate-500 dark:text-[#94A3B8] truncate">
              {quoteError ?? (usdt ? `${dp2(usdt)} USDT · 1 USDT = ₹${rateInr}` : 'Pricing…')}
            </p>
          </div>
          <button
            type="button"
            disabled={paying || !usdt}
            onClick={onPay}
            className={cn(
              'shrink-0 px-7 py-3 rounded-2xl font-black text-[14px] flex items-center justify-center gap-2 transition-all active:scale-[0.985]',
              !paying && usdt
                ? 'bg-gradient-to-r from-[#FFD23F] via-[#FFB31A] to-[#FF9500] text-[#0B0F1A] shadow-[0_6px_22px_rgba(255,179,26,0.35)] hover:brightness-105 cursor-pointer'
                : 'bg-slate-200 dark:bg-[#1E293B] text-slate-400 cursor-not-allowed',
            )}
          >
            <span>{paying ? 'Paying…' : 'Pay'}</span>
            <ArrowRight className="w-4 h-4 stroke-[2.6]" />
          </button>
        </div>
      </div>
    </div>
  )
}
