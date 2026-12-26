import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Clock,
  Search,
  Phone,
  Zap,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { ApiError } from '@/lib/api'
import { newIdempotencyKey } from '@/lib/idempotency'
import {
  buyRecharge,
  fetchBill,
  fetchBillers,
  fetchQuote,
  fetchRecharge,
  TERMINAL_STATUSES,
  type BillService,
  type RechargeOrder,
} from '@/features/recharge/recharge-adapter'
import { dp2, grp2 } from './wallet-adapter'

const COPY: Record<
  BillService,
  {
    title: string
    subtitle: string
    numberLabel: string
    placeholder: string
    quoteService: 'ELECTRICITY' | 'FASTAG' | 'POSTPAID'
  }
> = {
  electricity: {
    title: 'Electricity Bill',
    subtitle: 'Fetch the bill, then pay the due amount from USDT',
    numberLabel: 'Consumer number',
    placeholder: 'Consumer number on the bill',
    quoteService: 'ELECTRICITY',
  },
  fastag: {
    title: 'FASTag',
    subtitle: 'Fetch the tag, then top up from USDT',
    numberLabel: 'Vehicle number',
    placeholder: 'Vehicle number, like KA01AB1234',
    quoteService: 'FASTAG',
  },
  postpaid: {
    title: 'Mobile Postpaid',
    subtitle: 'Fetch the bill, then pay the due amount from USDT',
    numberLabel: 'Postpaid number',
    placeholder: 'Mobile or landline number on the bill',
    quoteService: 'POSTPAID',
  },
}

const AMOUNT = /^[0-9]+(?:\.[0-9]{1,2})?$/

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return settled
}

type Step = 'form' | 'confirm' | 'receipt'

/**
 * What a customer is told when a bill lookup fails.
 *
 * **The vendor's own words never reach this screen.** A1Plan answers
 * `Insufficient wallet balance.` when *our* prepaid wallet with them is
 * empty — an accounting job on our side, naming a supplier the customer has
 * no relationship with. The API already replaces the text and sends only a
 * code; this turns the codes worth distinguishing into sentences and lets
 * everything else fall through to the server's own wording.
 *
 * Nothing here needs a deploy to clear: the moment the wallet is funded the
 * same call succeeds and this branch stops being reached.
 */
function billErrorText(error: unknown): string {
  const code =
    error instanceof ApiError
      ? (error.body as { code?: string } | undefined)?.code
      : undefined

  if (code === 'VENDOR_WALLET_EMPTY' || code === 'LOW_BALANCE') {
    return 'Bill lookup is temporarily unavailable. Please try again a little later.'
  }
  if (code === 'DAILY_LIMIT') {
    return 'Bill lookup has hit its limit for today. Please try again tomorrow.'
  }
  return (error as Error)?.message ?? 'The bill could not be fetched right now.'
}

export function BillPage({ service }: { service: BillService }) {
  const copy = COPY[service]
  const [searchParams] = useSearchParams()
  const prefillOp = searchParams.get('op') ?? ''
  const [query, setQuery] = useState('')
  const [operatorCode, setOperatorCode] = useState<string | null>(null)
  const [consumer, setConsumer] = useState('')
  const [extra, setExtra] = useState('')
  const [extra2, setExtra2] = useState('')
  const [extra3, setExtra3] = useState('')
  const [value1, setValue1] = useState('')
  const [value2, setValue2] = useState('')
  const [fastagAmount, setFastagAmount] = useState('')
  const [step, setStep] = useState<Step>('form')
  const [order, setOrder] = useState<RechargeOrder | null>(null)
  const [payError, setPayError] = useState<string | null>(null)

  const billers = useQuery({
    queryKey: ['recharge', 'billers', service],
    queryFn: () => fetchBillers(service),
    retry: false,
    staleTime: 30 * 60 * 1000,
  })

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const rows = billers.data ?? []
    if (!q) return rows
    return rows.filter(
      (row) =>
        row.name.toLowerCase().includes(q) || row.code.toLowerCase().includes(q),
    )
  }, [billers.data, query])

  const selected = billers.data?.find((row) => row.code === operatorCode) ?? null

  /**
   * The search hint names three boards from the served list rather than three
   * this file believes in — the vendor's electricity catalogue alone runs to
   * eighty-eight boards and is not the same in every state.
   */
  const billerHint = useMemo(() => {
    const rows = billers.data ?? []
    if (rows.length === 0) return 'Search the list'
    return rows.slice(0, 3).map((row) => row.name).join(', ')
  }, [billers.data])

  /**
   * `?op=<code>` preselects a board, so a search for BESCOM lands on BESCOM
   * rather than on a list of eighty-eight boards. Matched on the code or the
   * name, as the recharge screen matches it, and only while the customer has
   * not already picked one themselves.
   */
  useEffect(() => {
    if (operatorCode || !prefillOp) return
    const rows = billers.data ?? []
    if (rows.length === 0) return
    const q = prefillOp.toLowerCase()
    const matched = rows.find(
      (row) => row.code.toLowerCase() === q || row.name.toLowerCase().includes(q),
    )
    if (matched) setOperatorCode(matched.code)
  }, [billers.data, operatorCode, prefillOp])

  const bill = useMutation({
    mutationFn: () =>
      fetchBill(
        service,
        operatorCode!,
        consumer.trim(),
        extra.trim() || undefined,
        extra2.trim() || undefined,
        extra3.trim() || undefined,
      ),
    onSuccess: (fetched) => {
      if (service === 'fastag' && fetched.dueAmountInr) {
        setFastagAmount(fetched.dueAmountInr)
      }
    },
  })

  const payAmount =
    service === 'fastag'
      ? fastagAmount.trim()
      : (bill.data?.dueAmountInr ?? '')
  const amountReady = AMOUNT.test(payAmount)
  const debouncedAmount = useDebounced(amountReady ? payAmount : '', 350)

  const quote = useQuery({
    queryKey: ['recharge', 'quote', copy.quoteService, debouncedAmount],
    queryFn: () => fetchQuote(debouncedAmount, copy.quoteService),
    enabled: bill.isSuccess && debouncedAmount !== '' && step !== 'receipt',
    retry: false,
    staleTime: 30 * 1000,
  })

  const extrasReady =
    (!selected?.value1Label || value1.trim() !== '') &&
    (!selected?.value2Label || value2.trim() !== '')

  const intent = `${operatorCode ?? ''}:${bill.data?.consumerNumber ?? ''}:${payAmount}:${value1.trim()}:${value2.trim()}`
  const keyRef = useRef(newIdempotencyKey())
  const keyIntentRef = useRef<string | null>(null)
  function keyForIntent(): string {
    if (keyIntentRef.current !== null && keyIntentRef.current !== intent) {
      keyRef.current = newIdempotencyKey()
    }
    keyIntentRef.current = intent
    return keyRef.current
  }

  const pay = useMutation({
    mutationFn: (key: string) =>
      buyRecharge(
        {
          operatorCode: operatorCode!,
          number: bill.data!.consumerNumber,
          amountInr: payAmount,
          shownUsdt: quote.data!.usdtAmount,
          value1: selected?.value1Label ? value1 : undefined,
          value2: selected?.value2Label ? value2 : undefined,
        },
        key,
      ),
    onSuccess: (placed) => {
      setOrder(placed)
      setStep('receipt')
      setPayError(null)
      keyRef.current = newIdempotencyKey()
      keyIntentRef.current = null
    },
    onError: (err: Error) => setPayError(err.message),
  })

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

  const canFetch = !!operatorCode && consumer.trim().length >= 4 && !bill.isPending
  const canReview =
    bill.isSuccess && amountReady && quote.isSuccess && extrasReady && !pay.isPending

  function resetBill() {
    bill.reset()
    setFastagAmount('')
    setPayError(null)
    setStep('form')
  }

  if (step === 'receipt' && liveOrder.data) {
    const current = liveOrder.data
    const settled = TERMINAL_STATUSES.includes(current.status)
    return (
      <div className="w-full max-w-lg mx-auto pb-24 space-y-3">
        <div className="p-4 rounded-[24px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E2B45] text-center space-y-3">
          {!settled && (
            <>
              <Clock className="w-10 h-10 mx-auto text-amber-500" />
              <h2 className="text-base font-black text-slate-900 dark:text-white">In progress</h2>
              <p className="text-xs text-slate-500">
                {dp2(current.usdtAmount)} USDT is held while the biller confirms this. You can leave — the outcome shows on your recharges page.
              </p>
            </>
          )}
          {current.status === 'COMPLETED' && (
            <>
              <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-500" />
              <h2 className="text-base font-black text-slate-900 dark:text-white">Payment successful</h2>
              {current.operatorRef && (
                <p className="text-[11px] text-slate-500 font-mono">Reference: {current.operatorRef}</p>
              )}
            </>
          )}
          {current.status === 'FAILED' && (
            <>
              <AlertTriangle className="w-10 h-10 mx-auto text-rose-500" />
              <h2 className="text-base font-black text-slate-900 dark:text-white">Payment failed</h2>
              <p className="text-xs text-slate-500">
                {dp2(current.usdtAmount)} USDT has been refunded to your available balance.
              </p>
            </>
          )}
          {current.status === 'MANUAL_REVIEW' && (
            <>
              <AlertTriangle className="w-10 h-10 mx-auto text-amber-500" />
              <h2 className="text-base font-black text-slate-900 dark:text-white">Being checked by our team</h2>
              <p className="text-xs text-slate-500">
                {dp2(current.usdtAmount)} USDT stays held until someone has reviewed this.
              </p>
            </>
          )}
          <div className="pt-3 border-t border-slate-100 dark:border-white/10 text-left space-y-2 text-[12px]">
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">Amount</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">₹{grp2(current.amountInr)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">{current.operatorName}</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white break-all text-right">{current.number}</span>
            </div>
          </div>
        </div>
        <Link
          to="/customer/utilities/recharges"
          className="block w-full min-h-12 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[13px] font-black grid place-items-center"
        >
          View payments
        </Link>
      </div>
    )
  }

  if (step === 'confirm' && selected && bill.data && quote.data) {
    return (
      <div className="w-full max-w-lg mx-auto pb-24 space-y-3">
        <div className="rounded-[24px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E2B45] p-4 space-y-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setStep('form')}
              className="text-[12px] font-bold text-indigo-600 dark:text-indigo-300"
            >
              Back
            </button>
            <h1 className="text-[16px] font-black text-slate-900 dark:text-white">Confirm payment</h1>
          </div>
          <p className="text-[13px] font-black text-slate-900 dark:text-white">{selected.name}</p>
          <p className="text-[12px] font-semibold text-slate-500">
            {copy.numberLabel}: {bill.data.consumerNumber}
          </p>
          {bill.data.customerName && (
            <p className="text-[12px] font-semibold text-slate-500">{bill.data.customerName}</p>
          )}
          <p className="text-[28px] font-black tabular-nums text-slate-900 dark:text-white">
            ₹{grp2(quote.data.amountInr)}
          </p>
          <p className="text-[13px] font-bold text-slate-700 dark:text-slate-200">
            {dp2(quote.data.usdtAmount)} USDT
          </p>
          <p className="text-[11px] font-semibold text-slate-500">
            Rate ₹{quote.data.rateInr} per USDT. The USDT figure is the one the server quoted.
          </p>
          {payError && (
            <p className="text-[12px] font-bold text-rose-600 dark:text-rose-400">{payError}</p>
          )}
          <button
            type="button"
            disabled={pay.isPending || !quote.isSuccess}
            onClick={() => pay.mutate(keyForIntent())}
            className="w-full min-h-12 rounded-2xl bg-indigo-500 text-white text-[13px] font-black disabled:bg-slate-200 disabled:text-slate-400"
          >
            {pay.isPending ? 'Paying…' : 'Pay from wallet'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="w-full max-w-lg mx-auto pb-24">
      <div className="rounded-[24px] bg-white dark:bg-[#0B0F1A] border border-slate-200 dark:border-[#1E2B45] overflow-hidden">
        <div className="px-3.5 min-[380px]:px-4 pt-3 pb-3.5 border-b border-slate-200 dark:border-[#1E2B45]">
          <div className="flex items-center gap-2.5">
            <BackButton fallback="/customer/utilities" />
            <div className="min-w-0">
              <h1 className="text-[16px] font-black text-slate-900 dark:text-white tracking-tight leading-tight">
                {copy.title}
              </h1>
              <p className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] truncate">
                {copy.subtitle}
              </p>
            </div>
          </div>
        </div>

        <div className="p-3.5 min-[380px]:p-4 space-y-3.5">
          {billers.isError && (
            <p className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[12px] font-bold text-rose-600 dark:text-rose-400">
              The biller list could not be loaded right now.
            </p>
          )}

          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-slate-800 dark:text-white flex items-center justify-between gap-2">
              <span>Find a biller</span>
              {billers.isSuccess && (
                <span className="text-[10.5px] font-semibold text-slate-400 tabular-nums">
                  {billers.data.length} live
                </span>
              )}
            </span>
            <span className="flex items-center gap-2 px-3 min-h-12 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] focus-within:border-indigo-500">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={billerHint}
                className="flex-1 min-w-0 bg-transparent text-[13px] font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
            </span>
          </label>

          <div className="max-h-52 overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#24324D] divide-y divide-slate-100 dark:divide-[#1E2D45]">
            {billers.isPending && (
              <p className="px-3 py-4 text-[12px] font-semibold text-slate-500">Loading billers…</p>
            )}
            {shown.map((row) => (
              <button
                key={row.code}
                type="button"
                onClick={() => {
                  setOperatorCode(row.code)
                  setValue1('')
                  setValue2('')
                  resetBill()
                }}
                className={`w-full min-h-11 px-3 py-2.5 flex items-center gap-2.5 text-left cursor-pointer ${
                  operatorCode === row.code
                    ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                    : 'text-slate-800 dark:text-slate-200'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-xl grid place-items-center shrink-0 ${
                    service === 'electricity'
                      ? 'bg-amber-500/12 text-amber-600 dark:text-amber-300'
                      : service === 'postpaid'
                        ? 'bg-sky-500/12 text-sky-600 dark:text-sky-300'
                        : 'bg-teal-500/12 text-teal-600 dark:text-teal-300'
                  }`}
                >
                  {service === 'electricity' ? (
                    <Zap className="w-4 h-4" />
                  ) : service === 'postpaid' ? (
                    <Phone className="w-4 h-4" />
                  ) : (
                    <Car className="w-4 h-4" />
                  )}
                </span>
                <span className="min-w-0 flex-1 text-[13px] font-bold leading-snug">{row.name}</span>
              </button>
            ))}
            {billers.isSuccess && shown.length === 0 && (
              <p className="px-3 py-4 text-[12px] font-semibold text-slate-500">No biller matches that search.</p>
            )}
          </div>

          {selected && (
            <div className="space-y-3 rounded-2xl border border-indigo-500/20 bg-indigo-500/[0.04] dark:bg-[#121933] p-3">
              <p className="text-[12.5px] font-black text-slate-900 dark:text-white leading-snug">
                {selected.name}
              </p>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-800 dark:text-white">{copy.numberLabel}</span>
                <input
                  value={consumer}
                  onChange={(e) => {
                    setConsumer(e.target.value)
                    if (bill.isSuccess || bill.isError) resetBill()
                  }}
                  placeholder={copy.placeholder}
                  className="w-full min-h-12 px-3.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] text-[15px] font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                />
              </label>

              {service === 'electricity' && (
                <>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-slate-800 dark:text-white">
                      Date of birth or district code, if the board asks
                    </span>
                    <input
                      value={extra}
                      onChange={(e) => setExtra(e.target.value)}
                      placeholder="Optional"
                      className="w-full min-h-12 px-3.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] text-[13px] font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-slate-800 dark:text-white">
                      Second extra field, if the board asks
                    </span>
                    <input
                      value={extra2}
                      onChange={(e) => setExtra2(e.target.value)}
                      placeholder="Optional"
                      className="w-full min-h-12 px-3.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] text-[13px] font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-slate-800 dark:text-white">
                      Third extra field, if the board asks
                    </span>
                    <input
                      value={extra3}
                      onChange={(e) => setExtra3(e.target.value)}
                      placeholder="Optional"
                      className="w-full min-h-12 px-3.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] text-[13px] font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                    />
                  </label>
                </>
              )}

              {selected.value1Label && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-slate-800 dark:text-white">{selected.value1Label}</span>
                  <input
                    value={value1}
                    onChange={(e) => setValue1(e.target.value)}
                    className="w-full min-h-12 px-3.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] text-[13px] font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </label>
              )}
              {selected.value2Label && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-slate-800 dark:text-white">{selected.value2Label}</span>
                  <input
                    value={value2}
                    onChange={(e) => setValue2(e.target.value)}
                    className="w-full min-h-12 px-3.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] text-[13px] font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                  />
                </label>
              )}

              <button
                type="button"
                disabled={!canFetch}
                onClick={() => bill.mutate()}
                className="w-full min-h-12 rounded-2xl bg-indigo-500 text-white text-[13px] font-black disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-[#1E293B] cursor-pointer disabled:cursor-not-allowed"
              >
                {bill.isPending ? 'Fetching…' : 'Fetch bill'}
              </button>
            </div>
          )}

          {bill.isError && (
            <p className="text-[12px] font-bold text-amber-600 dark:text-amber-300">
              {billErrorText(bill.error)}
            </p>
          )}

          {bill.isSuccess && (
            <div className="rounded-2xl border border-indigo-500/20 bg-indigo-500/8 dark:bg-[#121933] px-3.5 py-3 space-y-2">
              <p className="text-[13px] font-black text-slate-900 dark:text-white">
                {bill.data.customerName ?? selected?.name}
              </p>
              <p className="text-[12px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                {selected?.name} · {bill.data.consumerNumber}
              </p>
              {bill.data.balanceInr && (
                <p className="text-[13px] font-bold text-slate-700 dark:text-slate-200">
                  Balance ₹{bill.data.balanceInr}
                </p>
              )}
              {bill.data.dueAmountInr && (
                <p className="text-[22px] font-black tabular-nums text-slate-900 dark:text-white">
                  ₹{bill.data.dueAmountInr}
                </p>
              )}
              {bill.data.dueDate && (
                <p className="text-[12px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  Due {bill.data.dueDate}
                </p>
              )}
              {bill.data.billDate && (
                <p className="text-[12px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  Bill date {bill.data.billDate}
                </p>
              )}
              {bill.data.billNumber && (
                <p className="text-[12px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  Bill {bill.data.billNumber}
                </p>
              )}
              {bill.data.billPeriod && (
                <p className="text-[12px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                  Period {bill.data.billPeriod}
                </p>
              )}

              {service === 'fastag' && (
                <label className="block space-y-1.5 pt-1">
                  <span className="text-xs font-bold text-slate-800 dark:text-white">Amount to add</span>
                  <input
                    value={fastagAmount}
                    onChange={(e) => setFastagAmount(e.target.value)}
                    inputMode="decimal"
                    placeholder="Rupees"
                    className="w-full min-h-12 px-3.5 rounded-2xl bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] text-[15px] font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                  />
                </label>
              )}

              {service !== 'fastag' && !bill.data.dueAmountInr && (
                <p className="text-[12px] font-semibold text-amber-600 dark:text-amber-300">
                  The biller answered without a due amount, so this bill cannot be paid from here.
                </p>
              )}

              {quote.isError && (
                <p className="text-[12px] font-bold text-amber-600 dark:text-amber-300">
                  {(quote.error as Error).message}
                </p>
              )}
              {quote.isSuccess && (
                <p className="text-[13px] font-bold text-slate-800 dark:text-slate-100">
                  {dp2(quote.data.usdtAmount)} USDT
                </p>
              )}

              {!extrasReady && (
                <p className="text-[12px] font-semibold text-amber-600 dark:text-amber-300">
                  Fill the extra fields this biller asks for before paying.
                </p>
              )}

              <button
                type="button"
                disabled={!canReview}
                onClick={() => {
                  setPayError(null)
                  setStep('confirm')
                }}
                className="w-full min-h-12 rounded-2xl bg-indigo-500 text-white text-[13px] font-black disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-[#1E293B] cursor-pointer disabled:cursor-not-allowed"
              >
                Review payment
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
