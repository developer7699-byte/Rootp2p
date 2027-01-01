import { useEffect, useRef, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Copy, Check, ShieldCheck, ChevronRight } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { BackButton } from '@/components/ui/BackButton'
import { ReleaseEscrowModal, DisputeOrderModal } from './components/MerchantModals'
import { cn } from '@/lib/utils'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { newIdempotencyKey } from '@/lib/idempotency'
import { dp2, grp2 } from '@/features/customer/wallet-adapter'
import { isTerminal } from '../customer/order-actions'
import { confirmReceipt, fetchOrder, fetchOrderDispute, openDispute, submitUtr } from '../customer/orders-adapter'
import { canDisputeAsMerchant, merchantAction } from './merchant-actions'
import { uploadQrPaymentEvidence } from '@/features/pay/pay-adapter'

export function MerchantOrderDetail() {
  const { orderId = '' } = useParams()
  const id = orderId
  const qc = useQueryClient()

  const q = useQuery({
    queryKey: ['order', id],
    queryFn: () => fetchOrder(id),
    refetchInterval: (query) => (isTerminal(query.state.data?.status) ? false : 4000),
  })
  /**
   * The dispute on this order, if there is one.
   *
   * A merchant could raise a dispute and never learn what came of it: every
   * read was `admin/disputes*`, so the panel went quiet the moment the form
   * was submitted.
   */
  const disputeQ = useQuery({
    queryKey: ['order-dispute', id],
    queryFn: () => fetchOrderDispute(id),
    enabled: q.data?.status === 'DISPUTED' || q.data?.status === 'COMPLETED' || q.data?.status === 'REFUNDED',
    retry: false,
  })

  const d = q.data
  const action = d ? merchantAction(d) : 'WAIT'
  // minePaged is role-agnostic: only the merchant side may dispute.
  const mayDispute = !!d && d.role === 'MERCHANT' && canDisputeAsMerchant(d) && d.status !== 'DISPUTED'

  const [copiedUtr, setCopiedUtr] = useState(false)
  const [copiedAmount, setCopiedAmount] = useState(false)
  const [utrInput, setUtrInput] = useState('')
  const [isReleaseOpen, setIsReleaseOpen] = useState(false)
  const [isDisputeOpen, setIsDisputeOpen] = useState(false)
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  // "I need proof of payment" (Task 7) has no field this page can read ahead
  // of time — the generic order detail never carries it, by design. The one
  // signal available is the engine's own refusal the first time a reference
  // is submitted without one; once seen, the control stays disabled until a
  // screenshot is attached.
  const [needsEvidence, setNeedsEvidence] = useState(false)
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null)

  // One Idempotency-Key per confirm attempt, REUSED across retries of the same
  // order (a retried confirm is idempotent); fresh after a success.
  const keyRef = useRef<string>(newIdempotencyKey())
  const keyOrderRef = useRef<string | null>(null)
  const keyFor = (oid: string): string => {
    if (keyOrderRef.current !== null && keyOrderRef.current !== oid) keyRef.current = newIdempotencyKey()
    keyOrderRef.current = oid
    return keyRef.current
  }

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3500)
  }

  const refreshMoney = () => {
    void qc.invalidateQueries({ queryKey: ['wallet'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
    void qc.invalidateQueries({ queryKey: ['merchant-orders'] })
  }

  // Funds move on a terminal transition (release, refund, expiry): refresh balances.
  const status = d?.status
  const lastTerminal = useRef<string | null>(null)
  useEffect(() => {
    if (!isTerminal(status) || lastTerminal.current === status) return
    lastTerminal.current = status ?? null
    void qc.invalidateQueries({ queryKey: ['wallet'] })
    void qc.invalidateQueries({ queryKey: ['overview'] })
    void qc.invalidateQueries({ queryKey: ['merchant-orders'] })
  }, [status, qc])

  // This component survives a move between orders — `/merchant/orders/:orderId`
  // matches one route, so React reuses the instance, which is why `keyFor(oid)`
  // above has to reset the idempotency key. A half-typed reference must not
  // travel either: a UTR recorded against the wrong order is false evidence in
  // a dispute.
  useEffect(() => {
    setUtrInput('')
    setNeedsEvidence(false)
    setEvidenceFile(null)
  }, [id])

  const fail = (err: unknown) => setFormError(`Failed: ${err instanceof Error ? err.message : 'Request failed'}`)

  const confirmMut = useMutation({
    mutationFn: () => confirmReceipt(id, keyFor(id)),
    onMutate: () => setFormError(null),
    onSuccess: () => {
      keyRef.current = newIdempotencyKey()
      keyOrderRef.current = null
      setIsReleaseOpen(false)
      showToast(`Escrow released! Order #${id} settled.`)
      void qc.invalidateQueries({ queryKey: ['order', id] })
      refreshMoney()
    },
    onError: fail,
  })
  /**
   * The paying merchant's own leg of a SELL (PRD §6.3). No Idempotency-Key:
   * a UTR is evidence, not authority, and moves no money (PRD §6.8) — the
   * route takes none. Escrow still releases only when the customer confirms.
   */
  const utrMut = useMutation({
    mutationFn: (utr: string) => submitUtr(id, utr),
    onMutate: () => setFormError(null),
    onSuccess: () => {
      setUtrInput('')
      setNeedsEvidence(false)
      showToast(`UTR submitted on Order #${id}. Waiting for the customer to confirm receipt.`)
      void qc.invalidateQueries({ queryKey: ['order', id] })
      void qc.invalidateQueries({ queryKey: ['merchant-orders'] })
    },
    onError: (err) => {
      fail(err)
      // The engine's own wording for "this payment asked for a screenshot
      // and none has landed yet" (`SettlementService.evidenceMissing`) —
      // matched on the one phrase that refusal always carries, since no
      // field anywhere on this page's read model says so ahead of time.
      const message = err instanceof Error ? err.message : ''
      if (/screenshot/i.test(message)) setNeedsEvidence(true)
    },
  })
  const evidenceMut = useMutation({
    mutationFn: (file: File) => uploadQrPaymentEvidence(id, file),
    onMutate: () => setFormError(null),
    onSuccess: () => {
      setNeedsEvidence(false)
      setEvidenceFile(null)
      showToast('Screenshot attached. You can submit the reference now.')
    },
    onError: fail,
  })
  const disputeMut = useMutation({
    mutationFn: (reason: string) => openDispute(id, reason),
    onMutate: () => setFormError(null),
    onSuccess: () => {
      setIsDisputeOpen(false)
      showToast(`Dispute raised on Order #${id}.`)
      void qc.invalidateQueries({ queryKey: ['order', id] })
      void qc.invalidateQueries({ queryKey: ['order-dispute', id] })
      void qc.invalidateQueries({ queryKey: ['merchant-orders'] })
    },
    onError: fail,
  })

  const closeRelease = () => {
    setIsReleaseOpen(false)
    setFormError(null)
  }
  const closeDispute = () => {
    setIsDisputeOpen(false)
    setFormError(null)
  }

  if (!d) {
    return (
      <div className="space-y-4 max-w-lg mx-auto w-full pb-6">
        <BackButton fallback="/merchant/orders" />
        {q.isError ? (
          <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            Failed: {q.error.message}
          </p>
        ) : (
          <p className="text-xs text-slate-500">Loading order...</p>
        )}
      </div>
    )
  }

  const isCompleted = d.status === 'COMPLETED'
  const isUtrSubmitted = d.status === 'PAYMENT_SUBMITTED'
  const isAwaiting = d.status === 'ACCEPTED'
  const isDisputed = d.status === 'DISPUTED'

  /**
   * The escrow lifecycle, read off the order.
   *
   * The first two steps used to be `done: true` literals, so an EXPIRED
   * order that never found a desk, and an order still out for acceptance,
   * both opened with two green ticks they had not earned.
   *
   * A desk on the order is what "matched" means; escrow locks when that
   * desk accepts, and every state from ACCEPTED onward has been through it
   * — including the terminal ones, because a step already taken does not
   * untake itself when the order later refunds.
   */
  const dispute = disputeQ.data
  const isMatched = d.merchantUserId !== null
  const isLocked =
    isMatched &&
    ['ACCEPTED', 'PAYMENT_SUBMITTED', 'DISPUTED', 'COMPLETED', 'REFUNDED'].includes(
      d.status,
    )
  // The reference is the evidence the rupees were sent; a dispute does not
  // erase one that was already submitted.
  const isInrSent = d.utr !== null || isCompleted
  // Hero copy follows the one action the engine allows this desk, never bare status.
  const hero =
    action === 'CONFIRM_RECEIPT'
      ? {
          title: 'Buyer Submitted UTR · Release Ready',
          body: 'Buyer states that INR has been sent. Check your bank statement and click Release USDT.',
        }
      : action === 'TERMINAL'
      ? isCompleted
        ? { title: 'Order Completed & Settled', body: 'USDT has been released from escrow.' }
        : { title: 'Order Closed', body: 'No further action is available on this order.' }
      : isDisputed
      ? { title: 'Under Review', body: 'A dispute is open on this order.' }
      : action === 'SUBMIT_UTR'
      ? { title: 'Pay the Customer', body: 'Send the rupees to the account below, then record the bank reference.' }
      : { title: 'Order In Progress', body: 'No action needed from you right now.' }
  const payee = d.payeeInstruction
  // The shop's own QR, stored byte for byte at the customer's scan. Shown
  // rather than one rebuilt from the VPA: a rebuilt code loses the merchant
  // parameters (`mc`, `tr`, `sign`) and scans as a plain transfer, which is
  // a different payment with a different soundbox line. Null on every
  // ordinary order, and on a QR payment whose UPI ID was typed.
  const shopQr = payee?.qrPayload ?? null
  const payeeLine = payee
    ? payee.type === 'UPI'
      ? payee.upiVpa
      : `${payee.accountNumber ?? ''} / ${payee.ifsc ?? ''}`
    : null

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-6 relative">
      <ToastNotification message={toastMessage} onClose={() => setToastMessage(null)} />

      {/* Top Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/merchant/orders" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">Order #{d.orderId}</h1>
            <p className="text-[11px] text-slate-500">{d.side} · P2P Escrow</p>
          </div>
        </div>

        <span
          className={cn(
            'px-2.5 py-0.5 rounded-full text-[10px] font-black',
            isCompleted && 'bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/30',
            action === 'CONFIRM_RECEIPT' &&
              'bg-[#f7a83b]/20 text-amber-900 dark:text-[#f7a83b] border border-[#f7a83b]/45 animate-pulse',
            isAwaiting && 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
            isDisputed && 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
          )}
        >
          {d.status.replace(/_/g, ' ')}
        </span>
      </div>

      {/* Status Hero Card */}
      <div
        className={cn(
          'p-4.5 rounded-3xl shadow-md dark:shadow-xl relative overflow-hidden space-y-2 border',
          isCompleted
            ? 'bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] text-slate-950 border-[#f7a83b]/55 dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] dark:text-white dark:border-[#f7a83b]/35'
            : action === 'CONFIRM_RECEIPT'
            ? 'bg-gradient-to-br from-[#fff9eb] via-[#ffefc7] to-[#fde09b] text-slate-950 border-[#f7a83b]/65 dark:from-[#171624] dark:via-[#221c12] dark:to-[#131420] dark:text-white dark:border-[#f7a83b]/45'
            : 'bg-gradient-to-br from-slate-900 via-[#1b1926] to-slate-900 text-white border-[#f7a83b]/25',
        )}
      >
        <div
          className={cn(
            'flex items-center gap-2 text-xs font-bold',
            isCompleted || action === 'CONFIRM_RECEIPT'
              ? 'text-amber-800 dark:text-[#f7a83b]'
              : 'text-[#f7a83b]',
          )}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>{isCompleted ? 'Escrow Settled' : isDisputed ? 'Dispute Active' : 'Escrow Active'}</span>
        </div>
        <h2 className="text-lg font-black tracking-tight">{hero.title}</h2>
        <p
          className={cn(
            'text-xs leading-relaxed',
            isCompleted || action === 'CONFIRM_RECEIPT'
              ? 'text-amber-950/80 dark:text-slate-300'
              : 'text-slate-300',
          )}
        >
          {hero.body}
        </p>
      </div>

      {/* Lifecycle Progress Tracker */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-2xs space-y-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
          Trade Escrow Lifecycle
        </span>
        <div className="grid grid-cols-4 gap-1 text-center text-[10px]">
          {[
            { label: 'Matched', done: isMatched },
            { label: 'Locked', done: isLocked },
            { label: 'INR Sent', done: isInrSent },
            { label: 'Settled', done: isCompleted },
          ].map((s, i) => (
            <div key={s.label} className="space-y-1">
              <div
                className={cn(
                  'w-6 h-6 rounded-full font-bold mx-auto flex items-center justify-center text-[10px]',
                  s.done ? 'bg-[#f7a83b] text-slate-950' : 'bg-slate-200 dark:bg-slate-800 text-slate-400',
                )}
              >
                {s.done ? '✓' : i + 1}
              </div>
              <span className="font-bold text-slate-800 dark:text-slate-200 block">{s.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Trade Summary Card */}
      <div className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/80 shadow-xs space-y-3">
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <span className="text-slate-400 block text-[10px] uppercase font-bold">You Receive (INR)</span>
            <div className="flex items-center gap-1.5 pt-0.5">
              <span className="text-lg font-black text-slate-900 dark:text-white font-mono">₹{grp2(d.inrAmount)}</span>
              <button
                type="button"
                aria-label="Copy amount"
                onClick={() => {
                  navigator.clipboard?.writeText(d.inrAmount)
                  setCopiedAmount(true)
                  setTimeout(() => setCopiedAmount(false), 2000)
                }}
                className="p-1 rounded text-slate-400 hover:text-slate-600"
              >
                {copiedAmount ? <Check className="w-3.5 h-3.5 text-[#f59e26]" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="text-right">
            <span className="text-slate-400 block text-[10px] uppercase font-bold">Escrow USDT</span>
            <span className="text-lg font-black text-amber-700 dark:text-[#f7a83b] font-mono block pt-0.5">
              {dp2(d.usdtAmount)} USDT
            </span>
          </div>
        </div>

        {shopQr && (
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 flex flex-col items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">
              Scan to pay the shop
            </span>
            {/* White plate behind the code: a QR on a dark card does not scan. */}
            <div className="p-3 rounded-xl bg-white">
              <QRCodeSVG value={shopQr} size={168} role="img" aria-label="The shop’s QR code" />
            </div>
            <span className="text-[10px] text-slate-500 text-center">
              The customer scanned this code at the counter.
            </span>
          </div>
        )}

        <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 space-y-1.5 text-xs">
          {payeeLine && (
            <div className="flex justify-between text-slate-500">
              <span>Settlement Account</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">{payeeLine}</span>
            </div>
          )}
          <div className="flex justify-between text-slate-500">
            <span>Locked Rate</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">₹{grp2(d.customerRate)} / USDT</span>
          </div>
        </div>

        {/*
          What came of the dispute. The merchant could open one and then had
          no surface at all to read it back — status, outcome and any
          penalty all lived behind `admin/disputes*`.

          `penaltyAmount` is null unless it was taken from THIS desk's bond,
          so there is nothing here to render for the other party's fine.
        */}
        {dispute?.status && (
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                Dispute {dispute.displayId}
              </span>
              <span
                className={cn(
                  'text-[10px] font-black px-2 py-0.5 rounded-full shrink-0',
                  dispute.resolvedAt
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
                )}
              >
                {dispute.status.replace(/_/g, ' ')}
              </span>
            </div>

            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              {dispute.openedByMe ? 'You raised this: ' : 'Raised against this order: '}
              <span className="font-semibold">{dispute.reason}</span>
            </p>

            {dispute.resolvedAt ? (
              <div className="space-y-1 pt-1 border-t border-slate-200 dark:border-slate-700/70">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Outcome</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {dispute.outcome?.replace(/_/g, ' ') ?? '—'}
                  </span>
                </div>
                {/* Null, not 0, when nothing was taken — a zero reads as a
                    penalty that happened to be free. */}
                {dispute.penaltyAmount && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Penalty from your bond</span>
                    <span className="font-bold font-mono text-rose-600 dark:text-rose-400">
                      −{dp2(dispute.penaltyAmount)} USDT
                    </span>
                  </div>
                )}
                {dispute.resolutionReason && (
                  <p className="text-[11px] text-slate-500 leading-relaxed pt-0.5">
                    {dispute.resolutionReason}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                An admin is reviewing this. No money moves until they decide.
              </p>
            )}
          </div>
        )}

        {d.utr && (
          <div className="p-3 rounded-2xl bg-[#f7a83b]/15 border border-[#f7a83b]/35 flex items-center justify-between text-xs">
            <div>
              <span className="text-[10px] font-black uppercase text-amber-800 dark:text-[#f7a83b] tracking-wider block">
                Buyer Bank UTR Number
              </span>
              <span className="font-mono font-black text-slate-900 dark:text-white text-sm">{d.utr}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(d.utr ?? '')
                setCopiedUtr(true)
                setTimeout(() => setCopiedUtr(false), 2000)
              }}
              className="px-2.5 py-1 rounded-lg bg-[#f7a83b]/20 hover:bg-[#f7a83b]/30 text-amber-900 dark:text-[#f7a83b] font-bold text-[10px] flex items-center gap-1 cursor-pointer"
            >
              {copiedUtr ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedUtr ? 'Copied' : 'Copy UTR'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Page-level notice (modals show their own error while open) */}
      {formError && !isReleaseOpen && !isDisputeOpen && (
        <p role="alert" className="text-xs font-semibold text-rose-600 dark:text-rose-400">
          {formError}
        </p>
      )}

      {/* The one action the engine allows this desk */}
      <div className="space-y-2">
        {action === 'CONFIRM_RECEIPT' && (
          <button
            type="button"
            onClick={() => setIsReleaseOpen(true)}
            className="w-full py-3.5 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs sm:text-sm shadow-md shadow-amber-500/25 active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 stroke-[2.5]" />
            <span>Verify Bank Receipt & Release USDT</span>
          </button>
        )}

        {action === 'SUBMIT_UTR' && (
          <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 space-y-2.5">
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              You are the payer on this sell order. Send{' '}
              <strong className="font-black text-slate-900 dark:text-white">₹{grp2(d.inrAmount)}</strong> to the
              account above, then record the bank reference.
            </p>
            {needsEvidence && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 space-y-2">
                <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                  This customer asked for proof of payment. Attach a screenshot before you can submit a reference.
                </p>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Attach screenshot"
                  onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-[11px] text-slate-600 dark:text-slate-300"
                />
                <button
                  type="button"
                  disabled={!evidenceFile || evidenceMut.isPending}
                  onClick={() => evidenceFile && evidenceMut.mutate(evidenceFile)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-slate-950 font-black text-[11px] cursor-pointer"
                >
                  Attach screenshot
                </button>
              </div>
            )}
            <label htmlFor="merchant-utr" className="text-xs font-black text-slate-900 dark:text-white block">
              UTR reference
            </label>
            <div className="flex gap-2">
              <input
                id="merchant-utr"
                type="text"
                value={utrInput}
                onChange={(e) => setUtrInput(e.target.value)}
                placeholder="e.g. 429104829104"
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={!utrInput.trim() || utrMut.isPending || needsEvidence}
                onClick={() => utrMut.mutate(utrInput.trim())}
                className="px-4 py-2 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-40 text-slate-950 font-black text-xs shadow-md shadow-amber-400/20 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                Submit UTR
              </button>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              A reference is evidence, not a release — the customer confirms the rupees landed before escrow moves.
            </p>
          </div>
        )}

        {action === 'WAIT' && !isDisputed && (
          <div className="p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-700 dark:text-blue-300 text-xs font-semibold">
            {isAwaiting && d.side === 'BUY'
              ? 'Waiting for buyer to complete payment and submit bank UTR reference.'
              : 'No action needed from you right now.'}
          </div>
        )}

        {mayDispute && (
          <button
            type="button"
            onClick={() => setIsDisputeOpen(true)}
            className="w-full py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-rose-500 hover:bg-rose-500/10 font-bold text-xs transition-colors cursor-pointer"
          >
            {isUtrSubmitted ? "Didn't Receive Payment / Raise Dispute" : 'Raise Dispute'}
          </button>
        )}

        {action === 'TERMINAL' && (
          <Link
            to="/merchant/orders"
            className="w-full py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/20"
          >
            <span>Back to All Orders</span>
            <ChevronRight className="w-4 h-4" />
          </Link>
        )}
      </div>

      {/* Modals */}
      <ReleaseEscrowModal
        order={d}
        isOpen={isReleaseOpen && action === 'CONFIRM_RECEIPT'}
        onClose={closeRelease}
        onConfirm={() => confirmMut.mutate()}
        busy={confirmMut.isPending}
        error={formError}
      />
      <DisputeOrderModal
        order={d}
        isOpen={isDisputeOpen && mayDispute}
        onClose={closeDispute}
        onSubmit={(reason) => disputeMut.mutate(reason)}
        busy={disputeMut.isPending}
        error={formError}
      />
    </div>
  )
}
