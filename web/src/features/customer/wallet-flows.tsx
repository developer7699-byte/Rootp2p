import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useContext, useEffect, useRef, useState } from 'react'
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom'
import {
  fetchWallet,
  fetchActivity,
  fetchAddress,
  fetchAllowlist,
  addAllowlistAddress,
  requestWithdrawal,
  networkLabel,
  dp2,
  grp2,
  type ActivityRow,
} from './wallet-adapter'
import { createQuote, confirmOrder, type QuoteSnapshot } from './orders-adapter'
import {
  addPaymentMethod,
  fetchPaymentMethods,
  methodDetails,
  validateUpi,
  type AddPaymentMethodInput,
  type PaymentMethod,
} from './payment-methods-adapter'
import { newIdempotencyKey } from '@/lib/idempotency'
import {
  useUsdtWithdrawal,
  isCooling,
  withdrawalStatusLabel,
} from './use-usdt-withdrawal'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { QRCodeSVG } from 'qrcode.react'
import {
  ArrowLeft,
  Copy,
  Check,
  QrCode,
  ShieldCheck,
  CheckCircle2,
  Wallet,
  ExternalLink,
  Plus,
  Trash2,
  ArrowUpRight,
  ArrowDownLeft,
  Send,
  Download,
  Loader2,
} from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { PullToRefresh } from './components/PullToRefresh'
import { UsdtLogo } from '@/components/brand/UsdtLogo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import {
  AuthContext,
  effectiveSecurityMethod,
  hasSecurityFactor,
} from '@/lib/auth'
import { cn, inr, usdt } from '@/lib/utils'
import { SwipeActionButton } from '@/components/ui/SwipeActionButton'
import { BottomSheet } from '@/components/ui/BottomSheet'
import { SecuritySetupModal } from './components/SecuritySetupModal'

export type WalletSnap = {
  simulated: boolean
  label: string
  usdtInrRate: string
  wallet: { availableUsdt: string; lockedUsdt: string; bondedUsdt: string; totalUsdt: string; inrEstimate: string }
  assets: { symbol: string; available: string; locked: string; total: string; displayOnly?: boolean }[]
  addresses: { id: string; network: string; address: string; isDefault: boolean }[]
  /**
   * The adapter's own row type, not a second copy of it. This was an inline
   * structural duplicate that had drifted — it omitted `amountInr`, so the
   * transactions list read a field TypeScript believed did not exist and the
   * only reason it compiled was a typecheck that was not running.
   */
  activity: ActivityRow[]
}

const STICKY_SLIDER_FOOTER =
  'sticky bottom-0 mt-auto z-20 -mx-3.5 sm:-mx-4 px-3.5 sm:px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] bg-white/95 dark:bg-[#0b1020]/95 backdrop-blur-md border-t border-slate-100/80 dark:border-slate-800/80 space-y-2.5'

function useWallet() {
  return useQuery({
    queryKey: ['wallet'],
    queryFn: () => fetchWallet(),
    retry: false,
  })
}

export { WalletHome } from './WalletHomePage'

const netLabel = networkLabel

export function DepositFlow() {
  const addr = useQuery({
    queryKey: ['address'],
    queryFn: () => fetchAddress(),
    retry: false,
  })
  // Deposits are passive: the watcher credits the ledger straight to Available
  // at network finality (the engine posts no PENDING phase). Poll so a credit
  // surfaces without a manual refresh.
  const wallet = useQuery({
    queryKey: ['wallet'],
    queryFn: () => fetchWallet(),
    refetchInterval: 12000,
  })
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    if (!addr.data || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(addr.data.address)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Copy failed (permissions / insecure context) — the address stays
      // visible to select manually; don't claim success.
    }
  }

  const available = wallet.data ? dp2(wallet.data.wallet.availableUsdt) : '—'

  return (
    <div className="max-w-lg mx-auto space-y-4 pb-4 w-full overflow-x-hidden min-w-0">
      <div className="flex items-center gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/wallet" />
        <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
          Deposit USDT
        </h1>
      </div>

      {addr.isLoading ? (
        <Skeleton className="h-64 rounded-[28px]" />
      ) : addr.isError || !addr.data ? (
        <div className="rounded-[28px] bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800 p-6 text-center space-y-2 shadow-sm">
          <p className="text-sm font-bold text-rose-500">
            Deposits are temporarily unavailable.
          </p>
          <button
            onClick={() => void addr.refetch()}
            className="text-indigo-600 dark:text-indigo-400 font-semibold text-sm"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="rounded-[28px] bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800 p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
            <span className="text-xs font-black uppercase text-slate-400">
              Your USDT deposit address
            </span>
            <span className="text-[10px] font-extrabold text-amber-600 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 rounded-full border border-amber-200/80">
              USDT · {netLabel(addr.data.network)}
            </span>
          </div>

          <div className="flex justify-center">
            <div className="rounded-xl bg-white p-3 border border-slate-200">
              <QRCodeSVG value={addr.data.address} size={160} level="M" />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[10px] font-black uppercase text-slate-400">Address</span>
            <div className="flex items-center gap-2">
              <div className="flex-1 p-3 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 break-all font-mono text-xs font-bold text-slate-900 dark:text-white">
                {addr.data.address}
              </div>
              <button
                onClick={copy}
                aria-label="Copy address"
                className="shrink-0 rounded-lg p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {copied ? (
                  <Check className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
            Send only <strong>USDT on {netLabel(addr.data.network)}</strong> to this address. It credits
            automatically after network finality.
          </p>

          <div className="pt-1 text-xs border-t border-slate-100 dark:border-slate-800">
            <div className="pt-2 flex items-center justify-between">
              <span className="text-[10px] text-slate-400 uppercase">Available balance</span>
              <span className="font-mono font-bold text-emerald-500">{available} USDT</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Outbound({ kind }: { kind: 'SEND' | 'WITHDRAW' }) {
  const qc = useQueryClient()
  const wallet = useWallet()
  const [toAddress, setToAddress] = useState('')
  const [amount, setAmount] = useState('')
  const [network, _setNetwork] = useState('BNB')
  const [receipt, setReceipt] = useState<Record<string, string> | null>(null)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const path = kind === 'SEND' ? '/wallet/send' : '/wallet/withdrawals'
  const isSend = kind === 'SEND'
  const availableUsdt = wallet.data ? dp2(wallet.data.wallet.availableUsdt) : '—'
  const isAmountValid = /^\d*\.?\d*$/.test(amount) && /[1-9]/.test(amount)
  const isFormReady = toAddress.trim().length > 0 && isAmountValid

  const submitTransfer = async () => {
    if (!isFormReady || isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const row = await api<Record<string, string>>(path, {
        method: 'POST',
        body: JSON.stringify({
          asset: 'USDT',
          network,
          toAddress: toAddress.trim(),
          amount: amount.replace(/\.$/, ''),
        }),
      })
      setReceipt(row)
      void qc.invalidateQueries({ queryKey: ['wallet'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer request failed')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void submitTransfer()
  }

  const handlePasteAddress = async () => {
    if (!navigator.clipboard?.readText) return
    try {
      const clip = await navigator.clipboard.readText()
      if (clip) setToAddress(clip.trim())
    } catch {
      // Clipboard permission denied — manual paste works cleanly
    }
  }

  const quickAmounts = ['25', '50', '100']

  return (
    <div className="flex-1 min-h-full flex flex-col gap-3.5 max-w-lg mx-auto w-full min-w-0">
      {/* Top Header */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <BackButton fallback="/customer/wallet" />
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate">
              {isSend ? 'Send USDT' : 'Withdraw USDT'}
            </h1>
            <p className="text-[11px] text-slate-500 truncate">Fast BEP-20 crypto transfer</p>
          </div>
        </div>

        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/35 shrink-0 flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#f7a83b] animate-pulse" />
          <span>BEP-20</span>
        </span>
      </div>

      {!receipt ? (
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col gap-3.5 min-h-0">
          {/* Network Selection Pills (temporarily hidden)
          <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Transfer Network
            </span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'TRX', name: 'TRC20 (Tron)', fee: '1.00 USDT' },
                { id: 'BNB', name: 'BEP20 (BSC)', fee: '0.29 USDT' },
                { id: 'ETH', name: 'ERC20 (ETH)', fee: '3.50 USDT' },
              ].map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => _setNetwork(n.id)}
                  className={cn(
                    'py-2 px-2 rounded-xl text-center border transition-all cursor-pointer',
                    network === n.id
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 font-black'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  )}
                >
                  <span className="text-xs block font-bold">{n.id}</span>
                  <span className="text-[9px] block text-slate-400 mt-0.5">{n.fee}</span>
                </button>
              ))}
            </div>
          </div>
          */}

          {/* Recipient Address */}
          <div className="p-4 rounded-3xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800/90 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                Destination Address
              </span>
              <span className="text-[10px] font-bold text-amber-800 dark:text-[#f7a83b]">
                BNB Smart Chain
              </span>
            </div>
            <div className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-slate-50/90 dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 focus-within:border-[#f7a83b] focus-within:ring-2 focus-within:ring-[#f7a83b]/20 transition-all">
              <input
                type="text"
                value={toAddress}
                onChange={(e) => setToAddress(e.target.value)}
                placeholder="Paste BEP20 recipient address"
                required
                className="w-full min-w-0 py-1 bg-transparent text-xs font-mono font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handlePasteAddress()}
                className="px-2.5 py-1 rounded-xl bg-[#f7a83b]/15 hover:bg-[#f7a83b]/25 text-amber-800 dark:text-[#f7a83b] text-[10px] font-black shrink-0 cursor-pointer transition-colors"
              >
                Paste
              </button>
            </div>
          </div>

          {/* Amount Card */}
          <div className="p-[1.5px] rounded-[28px] bg-gradient-to-br from-[#f7a83b]/65 via-amber-200/75 to-[#f7a83b]/45 dark:from-[#f7a83b]/45 dark:via-amber-500/20 dark:to-[#f7a83b]/35 shadow-sm">
            <div className="p-4 rounded-[26px] bg-white dark:bg-[#111827] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                  {isSend ? 'Send Amount' : 'Withdrawal Amount'}
                </span>
                <span className="text-[10px] font-mono font-bold text-amber-800 dark:text-[#f7a83b] bg-[#f7a83b]/15 px-2 py-0.5 rounded-full">
                  Avail: {availableUsdt === '—' ? '—' : `${availableUsdt} USDT`}
                </span>
              </div>

              <div className="flex items-center gap-2.5 p-3 rounded-2xl bg-slate-50/90 dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 focus-within:border-[#f7a83b] focus-within:ring-2 focus-within:ring-[#f7a83b]/20 transition-all">
                <UsdtLogo className="w-8 h-8 shadow-xs" />
                <input
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => {
                    if (/^\d*\.?\d*$/.test(e.target.value)) setAmount(e.target.value)
                  }}
                  placeholder="0.00"
                  required
                  className="w-full min-w-0 text-2xl font-black font-mono bg-transparent focus:outline-none text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600"
                />
                <span className="text-[11px] font-black text-amber-900 dark:text-[#f7a83b] bg-[#f7a83b]/15 border border-[#f7a83b]/30 px-2.5 py-1 rounded-xl shrink-0">
                  USDT
                </span>
              </div>

              {/* Minimal Quick Select Chips */}
              <div className="grid grid-cols-3 gap-2">
                {quickAmounts.map((val) => {
                  const selected = amount === val
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setAmount(val)}
                      className={cn(
                        'py-2 rounded-xl text-[11px] font-extrabold border transition-all cursor-pointer active:scale-95',
                        selected
                          ? 'bg-[#f7a83b] text-slate-950 border-[#f7a83b] shadow-2xs'
                          : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700/80 hover:border-[#f7a83b]/60'
                      )}
                    >
                      {val} USDT
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-500 font-bold bg-rose-500/10 border border-rose-500/20 px-3 py-2 rounded-xl">
              {error}
            </p>
          )}

          {/* Bottom Summary + Bybit Slide to Send */}
          <div className={STICKY_SLIDER_FOOTER}>
            <div className="p-3 rounded-2xl bg-[#fffaf0] dark:bg-[#171624] border border-[#f7a83b]/30 flex items-center justify-between text-[11px]">
              <span className="text-slate-600 dark:text-slate-300 font-semibold">
                BEP-20 Network · Escrow Ledger
              </span>
              <span className="font-mono font-black text-amber-800 dark:text-[#f7a83b]">
                {isAmountValid ? `${amount} USDT` : '—'}
              </span>
            </div>

            <SwipeActionButton
              label={isSend ? 'Slide to Confirm & Send' : 'Slide to Confirm Withdraw'}
              disabledLabel="Enter address & amount"
              loadingLabel="Signing Transfer..."
              disabled={!isFormReady}
              loading={isSubmitting}
              onComplete={() => void submitTransfer()}
            />
          </div>
        </form>
      ) : (
        <div className="p-5 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3 shadow-2xs animate-in zoom-in-95">
          <div className="w-14 h-14 rounded-full bg-[#f7a83b]/20 text-amber-800 dark:text-[#f7a83b] mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">
            Transfer Broadcasted!
          </h2>
          {receipt.receipt && (
            <p className="text-xs text-slate-400 font-mono">Receipt: {receipt.receipt}</p>
          )}
          <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl text-left text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Amount Sent</span>
              <span className="font-bold font-mono text-slate-900 dark:text-white">{amount || '—'} USDT</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Network</span>
              <span className="font-bold text-amber-700 dark:text-[#f7a83b]">BEP-20 (BSC)</span>
            </div>
          </div>
          <Link
            to="/customer/wallet"
            className="w-full py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 text-xs font-black block shadow-sm"
          >
            Back to Wallet
          </Link>
        </div>
      )}
    </div>
  )
}

export function WithdrawFlow() {
  const navigate = useNavigate()
  const auth = useContext(AuthContext)
  const activeMethod = effectiveSecurityMethod(auth?.user) ?? 'TOTP'
  const needsSetup = Boolean(auth?.user && !hasSecurityFactor(auth.user))
  const [forceSetupModal, setForceSetupModal] = useState(false)
  const [otpSending, setOtpSending] = useState(false)
  const [otpSentMsg, setOtpSentMsg] = useState('')
  const [otpError, setOtpError] = useState('')

  const addr = useQuery({ queryKey: ['address'], queryFn: () => fetchAddress(), retry: false })
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => fetchWallet(), retry: false })
  const [adding, setAdding] = useState(false)

  const handleSendActionOtp = async () => {
    if (!auth?.requestActionOtp) return
    setOtpSending(true)
    setOtpError('')
    setOtpSentMsg('')
    try {
      await auth.requestActionOtp()
      setOtpSentMsg('6-digit OTP sent to your email.')
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Could not send OTP.')
    } finally {
      setOtpSending(false)
    }
  }

  const codePlaceholder =
    activeMethod === 'EMAIL_OTP'
      ? '6-digit email OTP'
      : activeMethod === 'PASSCODE'
        ? '6-digit passcode'
        : '6-digit authenticator code'

  const codeInputType = activeMethod === 'PASSCODE' ? 'password' : 'text'

  // The allowlist, the idempotency key's lifecycle and both mutations live in
  // the hook, shared with the merchant's modal. Only this page's markup is
  // its own.
  const {
    list,
    entries,
    anyCooling,
    selected,
    setSelected,
    address,
    setAddress,
    code,
    setCode,
    label,
    setLabel,
    amount,
    amountError,
    setAmount,
    wCode,
    setWCode,
    add,
    canSave,
    withdraw,
    canWithdraw,
    submitWithdraw,
    receipt,
  } = useUsdtWithdrawal(undefined, wallet.data?.wallet.availableUsdt)

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/customer/wallet" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              Withdraw USDT
            </h1>
            <p className="text-[11px] text-slate-500">Choose a saved withdrawal address</p>
          </div>
        </div>
        <span className="text-[10px] font-extrabold text-amber-600 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 rounded-full border border-amber-200/80">
          USDT · {netLabel(addr.data?.network)}
        </span>
      </div>

      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
          Withdrawal addresses
        </span>
        {list.isLoading ? (
          <Skeleton className="h-16 rounded-xl" />
        ) : list.isError ? (
          <div className="text-center space-y-1">
            <p className="text-xs font-bold text-rose-500">Could not load your addresses.</p>
            <button
              type="button"
              onClick={() => void list.refetch()}
              className="text-indigo-600 dark:text-indigo-400 font-semibold text-xs"
            >
              Retry
            </button>
          </div>
        ) : entries.length === 0 ? (
          <p className="text-xs text-slate-500">
            No saved addresses yet. Add one to withdraw to it.
          </p>
        ) : (
          <div className="space-y-2" role="radiogroup" aria-label="Withdrawal address">
            {entries.map((e) => {
              const cooling = isCooling(e.usableFrom)
              return (
                <label
                  key={e.id}
                  className={cn(
                    'flex items-start gap-2.5 p-3 rounded-xl border text-left',
                    cooling
                      ? 'border-slate-200 dark:border-slate-800 opacity-60 cursor-not-allowed'
                      : selected === e.id
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 cursor-pointer'
                        : 'border-slate-200 dark:border-slate-800 cursor-pointer',
                  )}
                >
                  <input
                    type="radio"
                    name="withdraw-destination"
                    className="mt-1"
                    disabled={cooling}
                    checked={selected === e.id}
                    onChange={() => setSelected(e.id)}
                  />
                  <span className="min-w-0 space-y-0.5">
                    {e.label && (
                      <span className="block text-xs font-black text-slate-900 dark:text-white">
                        {e.label}
                      </span>
                    )}
                    <span className="block break-all font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      {e.address}
                    </span>
                    {cooling && (
                      <span className="block text-[10px] font-bold text-amber-600">
                        Usable from {new Date(e.usableFrom).toLocaleString()}
                      </span>
                    )}
                  </span>
                </label>
              )
            })}
          </div>
        )}
        {anyCooling && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            A newly added address waits out a cooldown before it can be used.
          </p>
        )}
      </div>

      {receipt && (
        <div
          role="status"
          className="p-5 rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3 shadow-2xs"
        >
          <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-500 mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">
            {withdrawalStatusLabel(receipt.status)}
          </h2>
          <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl text-left text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Amount</span>
              <span className="font-bold text-slate-900 dark:text-white">{dp2(receipt.amount)} USDT</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Fee</span>
              <span className="font-bold text-slate-900 dark:text-white">{dp2(receipt.fee)} USDT</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-400">To</span>
              <span className="font-mono font-bold break-all text-right text-slate-900 dark:text-white">
                {receipt.address}
              </span>
            </div>
          </div>
          <Link
            to="/customer/wallet"
            className="w-full py-2.5 rounded-xl bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold block"
          >
            Back to Wallet
          </Link>
        </div>
      )}

      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2.5 shadow-2xs">
        <form
          onSubmit={(ev) => {
            ev.preventDefault()
            if (needsSetup) {
              setForceSetupModal(true)
              return
            }
            submitWithdraw()
          }}
          className="space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              Withdrawal Amount
            </span>
            {wallet.data && (
              <span className="text-[10px] font-mono font-bold text-emerald-600">
                Available: {dp2(wallet.data.wallet.availableUsdt)} USDT
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(ev) => {
                if (/^\d*\.?\d*$/.test(ev.target.value)) setAmount(ev.target.value)
              }}
              placeholder="0.00"
              aria-label="Withdrawal amount"
              className="w-full text-2xl font-black font-mono bg-transparent focus:outline-none text-slate-900 dark:text-white"
            />
            <span className="text-xs font-black text-slate-400 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-lg">
              USDT
            </span>
          </div>
          {amountError && (
            <p role="alert" className="text-[11px] font-bold text-rose-500">
              {amountError}
            </p>
          )}
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                type={codeInputType}
                inputMode="numeric"
                maxLength={6}
                value={wCode}
                onChange={(ev) => setWCode(ev.target.value.replace(/\D/g, ''))}
                placeholder={codePlaceholder}
                aria-label="Code to authorize withdrawal"
                autoComplete="one-time-code"
                className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold tracking-widest focus:outline-none"
              />
              {activeMethod === 'EMAIL_OTP' && (
                <button
                  type="button"
                  disabled={otpSending}
                  onClick={() => void handleSendActionOtp()}
                  className="shrink-0 px-3 py-2.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-50 text-slate-950 font-black text-[11px] cursor-pointer"
                >
                  {otpSending ? 'Sending…' : otpSentMsg ? 'Resend' : 'Send OTP'}
                </button>
              )}
            </div>
            {otpSentMsg && activeMethod === 'EMAIL_OTP' && (
              <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                {otpSentMsg}
              </p>
            )}
            {otpError && activeMethod === 'EMAIL_OTP' && (
              <p role="alert" className="text-[11px] font-semibold text-rose-500">
                {otpError}
              </p>
            )}
          </div>
          {withdraw.isError && (
            <p className="text-xs text-rose-500 font-bold">{(withdraw.error as Error).message}</p>
          )}
          <button
            type="submit"
            disabled={!canWithdraw}
            className="w-full py-3 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs disabled:opacity-50 cursor-pointer"
          >
            {withdraw.isPending ? 'Submitting…' : 'Withdraw'}
          </button>
        </form>
      </div>

      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2.5 shadow-2xs">
        {!adding ? (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="w-full text-center text-xs font-extrabold text-emerald-600 hover:underline cursor-pointer"
          >
            + Add address
          </button>
        ) : (
          <form
            onSubmit={(ev) => {
              ev.preventDefault()
              if (needsSetup) {
                setForceSetupModal(true)
                return
              }
              if (canSave) add.mutate()
            }}
            className="space-y-2.5"
          >
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Add a withdrawal address
            </span>
            <input
              type="text"
              value={address}
              onChange={(ev) => setAddress(ev.target.value)}
              placeholder="0x… BSC address"
              aria-label="Address"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold focus:outline-none"
            />
            <input
              type="text"
              value={label}
              onChange={(ev) => setLabel(ev.target.value)}
              placeholder="Label (optional)"
              aria-label="Label"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-bold focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <input
                type={codeInputType}
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(ev) => setCode(ev.target.value.replace(/\D/g, ''))}
                placeholder={codePlaceholder}
                aria-label="Authenticator code"
                autoComplete="one-time-code"
                className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono font-bold tracking-widest focus:outline-none"
              />
              {activeMethod === 'EMAIL_OTP' && (
                <button
                  type="button"
                  disabled={otpSending}
                  onClick={() => void handleSendActionOtp()}
                  className="shrink-0 px-3 py-2.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-50 text-slate-950 font-black text-[11px] cursor-pointer"
                >
                  {otpSending ? 'Sending…' : otpSentMsg ? 'Resend' : 'Send OTP'}
                </button>
              )}
            </div>
            {add.isError && (
              <p className="text-xs text-rose-500 font-bold">{(add.error as Error).message}</p>
            )}
            {add.isSuccess && (
              <p className="text-xs text-amber-700 dark:text-amber-400 font-bold">
                {isCooling(add.data.usableFrom)
                  ? `Address saved. It is pending a cooldown and becomes usable from ${new Date(add.data.usableFrom).toLocaleString()}.`
                  : 'Address saved.'}
              </p>
            )}
            <button
              type="submit"
              disabled={!canSave}
              className="w-full py-3 rounded-2xl bg-[#0a2316] text-white hover:bg-emerald-950 font-black text-xs disabled:opacity-50 cursor-pointer"
            >
              {add.isPending ? 'Saving…' : 'Save address'}
            </button>
          </form>
        )}
      </div>

      {auth?.user && (
        <SecuritySetupModal
          open={needsSetup || forceSetupModal}
          mode="setup"
          actionLabel="withdraw USDT"
          onClose={() => navigate('/customer/wallet')}
          onComplete={() => setForceSetupModal(false)}
        />
      )}
    </div>
  )
}

export function ReceiveFlow() {
  const addr = useQuery({ queryKey: ['address'], queryFn: () => fetchAddress(), retry: false })
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!addr.data || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(addr.data.address)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Copy failed — the address stays visible to select manually.
    }
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/wallet" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Receive USDT
          </h1>
          <p className="text-[11px] text-slate-500">Your {netLabel(addr.data?.network)} deposit address</p>
        </div>
      </div>

      {addr.isLoading ? (
        <Skeleton className="h-72 rounded-[28px]" />
      ) : addr.isError || !addr.data ? (
        <div className="rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-6 text-center space-y-2 shadow-sm">
          <p className="text-sm font-bold text-rose-500">Address unavailable right now.</p>
          <button
            onClick={() => void addr.refetch()}
            className="text-indigo-600 dark:text-indigo-400 font-semibold text-sm"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-6 text-center space-y-4 shadow-xl">
          <div className="w-48 h-48 mx-auto p-3 bg-white rounded-2xl shadow-inner border border-slate-200/80 flex items-center justify-center">
            <QRCodeSVG value={addr.data.address} size={176} level="M" />
          </div>
          <div className="space-y-1">
            <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">
              USDT · {netLabel(addr.data.network)}
            </span>
            <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 break-all font-mono text-xs font-bold text-slate-900 dark:text-white">
              {addr.data.address}
            </div>
          </div>
          <button
            type="button"
            onClick={copy}
            className="w-full py-3 rounded-xl bg-[#0a2316] text-white hover:bg-emerald-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Address Copied!' : 'Copy Address'}</span>
          </button>
        </div>
      )}

      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300">
        Send only USDT on {netLabel(addr.data?.network)}. Other tokens or networks result in permanent loss.
      </div>
    </div>
  )
}

export function AddressesFlow() {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const allowlist = useQuery({
    queryKey: ['allowlist'],
    queryFn: () => fetchAllowlist(),
    retry: false,
  })
  const addresses = allowlist.data ?? []

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/wallet" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Withdrawal Addresses
          </h1>
          <p className="text-[11px] text-slate-500">Addresses saved for withdrawals</p>
        </div>
      </div>

      {allowlist.isLoading ? (
        <p className="text-xs text-slate-500">Loading addresses…</p>
      ) : allowlist.isError ? (
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-2">
          <p className="text-xs font-semibold text-rose-500">Could not load your withdrawal addresses.</p>
          <button
            type="button"
            onClick={() => void allowlist.refetch()}
            className="text-xs font-bold text-emerald-600"
          >
            Retry
          </button>
        </div>
      ) : addresses.length === 0 ? (
        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 text-center space-y-3">
          <p className="text-xs text-slate-500">No withdrawal addresses saved yet.</p>
          <Link
            to="/customer/wallet/withdraw"
            className="inline-block px-4 py-2 rounded-xl bg-[#0a2316] text-white font-bold text-xs"
          >
            Add on Withdraw
          </Link>
        </div>
      ) : (
        <div className="space-y-2.5">
          {addresses.map((a) => (
            <div
              key={a.id}
              className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-2 shadow-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                  {a.label || 'Saved address'}
                </span>
                <span className="text-[10px] font-bold text-slate-500 shrink-0">
                  {isCooling(a.usableFrom) ? 'Cooling down' : 'Ready'}
                </span>
              </div>

              <div className="p-2.5 bg-slate-50 dark:bg-slate-900 rounded-xl font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all flex items-center justify-between">
                <span>{a.address}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(a.address)
                    setCopiedId(a.id)
                    setTimeout(() => setCopiedId(null), 2000)
                  }}
                  className="ml-2 text-xs font-bold text-emerald-600 hover:underline shrink-0 cursor-pointer"
                >
                  {copiedId === a.id ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** BUY and SELL are live on the v1 p2p engine (SELL unparked 2026-12-03, with
 *  client sign-off to add the amount/quote/confirm controls mirroring BUY). */
export function QuoteFlow({ side }: { side: 'BUY' | 'SELL' }) {
  return <QuoteScreen side={side} />
}

function QuoteScreen({ side }: { side: 'BUY' | 'SELL' | 'CONVERT' }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const auth = useContext(AuthContext)
  const needsSellSetup = Boolean(
    side === 'SELL' && auth?.user && !hasSecurityFactor(auth.user),
  )
  const [forceSellSetupModal, setForceSellSetupModal] = useState(false)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)
  const [isOpeningDrawer, setIsOpeningDrawer] = useState(false)
  const openTimerRef = useRef<number | null>(null)
  const [drawerView, setDrawerView] = useState<'summary' | 'add_method'>('summary')
  const [amount, setAmount] = useState('')
  const [hasPaymentMethod, setHasPaymentMethod] = useState(false)
  const [isManagePayments, setIsManagePayments] = useState(false)
  const [showAddModal, setShowAddModal] = useState(false)
  const [addedMethods, setAddedMethods] = useState<{ id: string; type: 'BANK' | 'UPI'; title: string; meta: string }[]>([])

  // Live BUY/SELL quote (v1 engine). CONVERT stays a client-side demo mock.
  const [quote, setQuote] = useState<QuoteSnapshot | null>(null)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const quoteSeq = useRef(0)
  // Bumped to force a fresh quote (and key) without editing the amount.
  const [requote, setRequote] = useState(0)
  // One Idempotency-Key per quote: regenerated whenever a new quote lands,
  // stable across a retry of the same confirm.
  const keyRef = useRef<string>(newIdempotencyKey())

  // SELL only: the customer's live payout methods (which account receives the
  // rupees). The selected id is passed as the order's payeeInstruction.
  const payeeMethods = useQuery({
    queryKey: ['payment-methods'],
    queryFn: fetchPaymentMethods,
    enabled: side === 'SELL',
  })
  const [selectedMethodId, setSelectedMethodId] = useState<string | null>(null)
  const sellMethods: PaymentMethod[] = side === 'SELL' ? (payeeMethods.data ?? []) : []
  const selectedMethod = sellMethods.find((m) => m.id === selectedMethodId) ?? null

  // Keep a valid default payout method selected on SELL once accounts load.
  useEffect(() => {
    if (side !== 'SELL') return
    if (sellMethods.length === 0) {
      if (selectedMethodId !== null) setSelectedMethodId(null)
      return
    }
    if (!selectedMethodId || !sellMethods.some((m) => m.id === selectedMethodId)) {
      const preferred = sellMethods.find((m) => m.isDefault) ?? sellMethods[0]
      setSelectedMethodId(preferred.id)
    }
  }, [side, sellMethods, selectedMethodId])

  // Inline SELL add-payout-method state inside the order drawer.
  const [newMethodType, setNewMethodType] = useState<'BANK' | 'UPI'>('BANK')
  const [newMethodLabel, setNewMethodLabel] = useState('')
  const [newMethodHolder, setNewMethodHolder] = useState('')
  const [newMethodAccount, setNewMethodAccount] = useState('')
  const [newMethodIfsc, setNewMethodIfsc] = useState('')
  const [newMethodUpi, setNewMethodUpi] = useState('')
  const [addMethodError, setAddMethodError] = useState<string | null>(null)
  const [addMethodNote, setAddMethodNote] = useState<string | null>(null)
  const [isValidatingUpi, setIsValidatingUpi] = useState(false)

  const addSellMethod = useMutation({
    mutationFn: (input: AddPaymentMethodInput) => addPaymentMethod(input),
    onSuccess: (created) => {
      qc.setQueryData<PaymentMethod[]>(['payment-methods'], (old) => {
        const list = old ?? []
        return list.some((m) => m.id === created.id) ? list : [...list, created]
      })
      void qc.invalidateQueries({ queryKey: ['payment-methods'] })
      setSelectedMethodId(created.id)
      setNewMethodLabel('')
      setNewMethodHolder('')
      setNewMethodAccount('')
      setNewMethodIfsc('')
      setNewMethodUpi('')
      setAddMethodError(null)
      setAddMethodNote(null)
      setDrawerView('summary')
    },
    onError: (e: unknown) => {
      setAddMethodError(e instanceof Error ? e.message : 'Could not save payout method.')
    },
  })

  const handleSaveSellMethod = async () => {
    setAddMethodError(null)
    setAddMethodNote(null)
    const label = newMethodLabel.trim()
    const holderName = newMethodHolder.trim()
    if (!label || !holderName) {
      setAddMethodError('Enter a label and the account holder name.')
      return
    }
    if (newMethodType === 'BANK') {
      const accountNumber = newMethodAccount.trim()
      const ifscCode = newMethodIfsc.trim().toUpperCase()
      if (!accountNumber || !ifscCode) {
        setAddMethodError('Enter the account number and IFSC code.')
        return
      }
      addSellMethod.mutate({
        type: 'BANK',
        label,
        holderName,
        accountNumber,
        ifsc: ifscCode,
      })
      return
    }
    const vpa = newMethodUpi.trim()
    if (!vpa) {
      setAddMethodError('Enter your UPI ID.')
      return
    }
    setIsValidatingUpi(true)
    try {
      const res = await validateUpi(vpa)
      if (!res.valid && !res.unavailable) {
        setAddMethodError('That UPI ID looks invalid.')
        return
      }
      if (res.unavailable) {
        setAddMethodNote("Couldn't verify the name right now — saving anyway.")
      } else if (res.holderName) {
        setAddMethodNote(`Verified: ${res.holderName}`)
      }
      addSellMethod.mutate({
        type: 'UPI',
        label,
        holderName,
        upiVpa: vpa,
      })
    } catch (e) {
      setAddMethodError(e instanceof Error ? e.message : 'Could not validate the UPI ID.')
    } finally {
      setIsValidatingUpi(false)
    }
  }

  useEffect(() => {
    return () => {
      if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current)
    }
  }, [])

  const openOrderDrawer = () => {
    if (!isValidAmount || isOpeningDrawer) return
    confirm.reset()
    setAddMethodError(null)
    setAddMethodNote(null)
    setDrawerView('summary')
    setIsOpeningDrawer(true)
    if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current)
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null
      setIsOpeningDrawer(false)
      setIsDrawerOpen(true)
    }, 1000)
  }

  const closeOrderDrawer = () => {
    if (isBroadcasting) return
    confirm.reset()
    setAddMethodError(null)
    setAddMethodNote(null)
    setDrawerView('summary')
    setIsDrawerOpen(false)
  }

  const isValidAmount = /^\d*\.?\d*$/.test(amount) && /[1-9]/.test(amount)

  useEffect(() => {
    if (side === 'CONVERT') return
    const seq = ++quoteSeq.current
    setQuote(null)
    setQuoteError(null)
    if (!isValidAmount) return
    const t = setTimeout(() => {
      // "100." is accepted by the input gate; the engine only sees "100".
      createQuote({ side, usdtAmount: amount.replace(/\.$/, '') })
        .then((q) => {
          if (seq !== quoteSeq.current) return
          keyRef.current = newIdempotencyKey()
          setQuote(q)
        })
        .catch((e: unknown) => {
          if (seq !== quoteSeq.current) return
          setQuoteError(e instanceof Error ? e.message : 'Could not get a quote')
        })
    }, 250)
    return () => clearTimeout(t)
  }, [side, amount, isValidAmount, requote])

  const confirm = useMutation({
    mutationFn: (q: QuoteSnapshot) =>
      confirmOrder(
        { quoteId: q.id, paymentMethodId: side === 'SELL' ? (selectedMethodId ?? undefined) : undefined },
        keyRef.current,
      ),
    onSuccess: (order) => {
      void qc.invalidateQueries({ queryKey: ['wallet'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
      navigate(`/customer/orders/${order.id}`)
    },
    onError: (e: unknown) => {
      // An expired quote can never confirm: fetch a fresh one (new key) so a
      // second press recovers without editing the amount.
      if (e instanceof Error && /expired/i.test(e.message)) setRequote((n) => n + 1)
    },
  })
  const isBroadcasting = confirm.isPending || confirm.isSuccess
  const surfaceError = (confirm.error as Error | null)?.message ?? null

  // Bank / UPI form state inside modal
  const [selectedMethodType, setSelectedMethodType] = useState<'BANK' | 'UPI' | null>(null)
  const [bankAccNumber, setBankAccNumber] = useState('')
  const [ifsc, setIfsc] = useState('')
  const [upiId, setUpiId] = useState('')

  const presets = ['10 USDT', '50 USDT', '100 USDT', '500 USDT', '1000 USDT']

  const handleAddPaymentMethod = () => {
    if (selectedMethodType === 'BANK' && bankAccNumber && ifsc) {
      setAddedMethods((prev) => [
        ...prev,
        { id: `bank-${Date.now()}`, type: 'BANK', title: `Bank A/C ending in ${bankAccNumber.slice(-4)}`, meta: `IFSC: ${ifsc}` },
      ])
      setHasPaymentMethod(true)
      setSelectedMethodType(null)
      setShowAddModal(false)
    } else if (selectedMethodType === 'UPI' && upiId) {
      setAddedMethods((prev) => [
        ...prev,
        { id: `upi-${Date.now()}`, type: 'UPI', title: `UPI: ${upiId}`, meta: 'Instant VPA transfer' },
      ])
      setHasPaymentMethod(true)
      setSelectedMethodType(null)
      setShowAddModal(false)
    }
  }

  const handleConfirmBuy = () => {
    if (needsSellSetup) {
      setForceSellSetupModal(true)
      return
    }
    if (!quote || confirm.isPending) return
    confirm.mutate(quote)
  }

  // Header Title
  const pageTitle = side === 'BUY' ? 'Buy USDT' : isManagePayments ? 'Manage Payments' : side === 'SELL' ? 'Sell USDT' : 'Convert'

  return (
    <div className="max-w-lg mx-auto w-full flex-1 min-h-full flex flex-col gap-3.5 overflow-x-clip min-w-0">
      {/* Top Header Bar with Back Arrow */}
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {isManagePayments ? (
            <BackButton onClick={() => setIsManagePayments(false)} />
          ) : (
            <BackButton fallback="/customer/dashboard" />
          )}
          <div className="min-w-0">
            <h1 className="text-base font-black text-slate-900 dark:text-white tracking-tight truncate flex items-center gap-1.5">
              <span>{pageTitle}</span>
              {side === 'CONVERT' && <DemoBadge />}
            </h1>
            <p className="text-[10px] font-bold text-slate-400">
              {side === 'CONVERT' ? 'Instant Swap Preview (Simulated)' : 'P2P Escrow Verified'}
            </p>
          </div>
        </div>

        {/* Live Market Rate Badge */}
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/35 shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#f7a83b] animate-pulse" />
          <span>1 USDT = ₹{side === 'CONVERT' ? '91.50' : (quote ? grp2(quote.customerRate) : '—')}</span>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* BUY / SELL USDT FLOW (Single Screen + Bottom Confirm Drawer)  */}
      {/* ------------------------------------------------------------- */}
      {(side === 'BUY' || side === 'SELL') && (
        <div className="flex-1 flex flex-col gap-3.5 min-h-0">
          {/* Warm Honey-Gold Framed Card Container */}
          <div className="p-[1.5px] rounded-[28px] bg-gradient-to-br from-[#f7a83b]/70 via-amber-200/80 to-[#f7a83b]/50 dark:from-[#f7a83b]/45 dark:via-amber-500/20 dark:to-[#f7a83b]/35 shadow-md shadow-amber-500/10 animate-in fade-in zoom-in-95 duration-200">
            <div className="rounded-[26px] bg-white dark:bg-[#121829] p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900 dark:text-white">
                  {side === 'SELL' ? 'Amount to sell' : 'Amount to buy'}
                </span>
                <span className="text-[10px] font-extrabold text-amber-800 dark:text-[#f7a83b] bg-[#f7a83b]/15 px-2.5 py-0.5 rounded-full border border-[#f7a83b]/30">
                  1 - 10000 USDT
                </span>
              </div>

              {/* Amount Input Box */}
              <div className="flex flex-col gap-2 bg-slate-50/90 dark:bg-slate-900/70 rounded-2xl p-3.5 border border-slate-200/70 dark:border-slate-800 focus-within:border-[#f7a83b] focus-within:ring-2 focus-within:ring-[#f7a83b]/25 transition-all shadow-inner group">
                <div className="flex items-center gap-2.5 sm:gap-3">
                  <UsdtLogo className="w-8 h-8 shadow-xs group-hover:scale-105 transition-transform" />

                  <input
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => {
                      if (/^\d*\.?\d*$/.test(e.target.value)) setAmount(e.target.value)
                    }}
                    placeholder="0.00"
                    className="w-full min-w-0 bg-transparent text-2xl sm:text-[26px] font-black font-mono text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600 focus:outline-none tracking-tight"
                  />
                  <span className="text-[11px] font-black text-amber-900 dark:text-[#f7a83b] shrink-0 bg-[#f7a83b]/15 border border-[#f7a83b]/30 px-2.5 py-1 rounded-xl">
                    USDT
                  </span>
                </div>

                {/* Live INR Calculated Value / Prompt Row */}
                <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 dark:border-slate-800 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  <span>{side === 'SELL' ? 'You receive ≈' : 'You pay ≈'}</span>
                  {quoteError ? (
                    <span className="text-rose-500 font-semibold text-right truncate max-w-[65%]">
                      {quoteError}
                    </span>
                  ) : isValidAmount && quote ? (
                    <span className="font-mono font-black text-amber-700 dark:text-[#f7a83b] text-xs flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#f7a83b] animate-pulse" />
                      <span>₹{grp2(quote.inrAmount)} INR</span>
                    </span>
                  ) : isValidAmount ? (
                    <span className="font-mono text-slate-400">Fetching live rate…</span>
                  ) : (
                    <span className="font-mono text-slate-400">₹0.00 INR</span>
                  )}
                </div>
              </div>

              {/* Balanced Responsive Preset Pills (3 top + 2 bottom, full width) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase text-slate-400 tracking-wider">Quick Select</span>
                  {amount && (
                    <button
                      type="button"
                      onClick={() => setAmount('')}
                      className="text-[10px] font-bold text-slate-400 hover:text-amber-700 dark:hover:text-[#f7a83b] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-6 gap-2">
                  {presets.map((p, idx) => {
                    const val = p.split(' ')[0]
                    const isSelected = amount === val
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setAmount(val)}
                        className={cn(
                          'py-2 px-1.5 rounded-xl text-[11px] min-[380px]:text-xs font-extrabold border transition-all cursor-pointer active:scale-95 text-center whitespace-nowrap',
                          idx < 3 ? 'col-span-2' : 'col-span-3',
                          isSelected
                            ? 'bg-[#f7a83b] text-slate-950 border-[#f7a83b] shadow-sm shadow-amber-400/25'
                            : 'bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700/80 hover:border-[#f7a83b]/60'
                        )}
                      >
                        {p}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Trust Badges */}
          <div className="grid grid-cols-3 gap-2 text-[10px] font-extrabold text-slate-600 dark:text-slate-300 text-center">
            <div className="p-2.5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800 flex items-center justify-center gap-1 hover:border-[#f7a83b]/45 transition-colors">
              <span>⚡</span> <span className="truncate">Instant Escrow</span>
            </div>
            <div className="p-2.5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800 flex items-center justify-center gap-1 hover:border-[#f7a83b]/45 transition-colors">
              <span>🛡️</span> <span className="truncate">0% Freeze</span>
            </div>
            <div className="p-2.5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800 flex items-center justify-center gap-1 hover:border-[#f7a83b]/45 transition-colors">
              <span>🔒</span> <span className="truncate">Safe P2P</span>
            </div>
          </div>

          {/* Escrow Guarantee Note + Single Bottom Primary Button */}
          <div className={STICKY_SLIDER_FOOTER}>
            <div className="p-3 rounded-2xl bg-[#fffaf0] dark:bg-[#171624] border border-[#f7a83b]/30 flex items-center justify-between text-[11px]">
              <span className="text-slate-600 dark:text-slate-300 font-semibold">
                {side === 'SELL' ? 'Direct INR Payout via Verified Desk' : '0% Platform Fee · Direct UPI'}
              </span>
              <span className="font-black text-amber-800 dark:text-[#f7a83b] shrink-0">
                Escrow Backed
              </span>
            </div>

            <button
              type="button"
              disabled={!isValidAmount || isOpeningDrawer}
              onClick={openOrderDrawer}
              // The loading state is a bare spinner, so without this the button
              // announces no name at all while the quote is being prepared.
              aria-busy={isOpeningDrawer}
              aria-label={isOpeningDrawer ? 'Preparing order…' : undefined}
              className={cn(
                'w-full h-[52px] rounded-2xl text-sm font-black tracking-tight transition-all flex items-center justify-center gap-2',
                isValidAmount
                  ? 'bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 shadow-md shadow-amber-500/25 cursor-pointer active:scale-[0.99] disabled:opacity-90 disabled:cursor-wait'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 border border-slate-200/80 dark:border-slate-700/80 cursor-not-allowed'
              )}
            >
              {isOpeningDrawer ? (
                <>
                  <Loader2 className="w-6 h-6 animate-spin" />
                </>
              ) : isValidAmount ? (
                'Review Order'
              ) : (
                'Enter amount to continue'
              )}
            </button>
          </div>

          {/* Order Confirmation & Payment Method Bottom Drawer */}
          <BottomSheet
            open={isDrawerOpen}
            onClose={closeOrderDrawer}
            dismissible={!isBroadcasting}
            showCloseButton={false}
            title={
              drawerView === 'add_method'
                ? 'Add Payout Method'
                : side === 'SELL'
                ? 'Confirm Sell'
                : 'Confirm Buy'
            }
            subtitle={
              drawerView === 'add_method'
                ? 'Save a bank account or UPI ID to receive INR.'
                : side === 'SELL'
                ? 'Select payout account & slide to confirm.'
                : 'Review amount & slide to confirm.'
            }
            headerRight={
              drawerView === 'summary' ? (
                <div className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#f7a83b] animate-pulse" />
                  <span>1 USDT = ₹{quote ? grp2(quote.customerRate) : '—'}</span>
                </div>
              ) : undefined
            }
            footer={
              drawerView === 'summary' ? (
                <SwipeActionButton
                  label={side === 'SELL' ? 'Slide to Confirm Sell' : 'Slide to Confirm Buy'}
                  disabledLabel={
                    quoteError
                      ? 'Quote unavailable'
                      : !quote
                      ? 'Fetching live quote...'
                      : side === 'SELL' && !selectedMethodId
                      ? 'Select payout account first'
                      : 'Review order'
                  }
                  loadingLabel="Broadcasting to Merchants..."
                  disabled={!quote || (side === 'SELL' && !selectedMethodId)}
                  loading={isBroadcasting}
                  onComplete={handleConfirmBuy}
                />
              ) : (
                <button
                  type="button"
                  disabled={isValidatingUpi || addSellMethod.isPending}
                  onClick={() => void handleSaveSellMethod()}
                  className="w-full h-[50px] rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 text-xs sm:text-sm font-black shadow-md shadow-amber-500/20 disabled:opacity-50 cursor-pointer active:scale-[0.99] transition-all"
                >
                  {isValidatingUpi
                    ? 'Verifying UPI ID...'
                    : addSellMethod.isPending
                    ? 'Saving account...'
                    : 'Save & Select Account'}
                </button>
              )
            }
          >
            {drawerView === 'summary' ? (
              <>
                {/* Compact Order Summary */}
                <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800 p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold">
                      {side === 'SELL' ? 'Selling' : 'Buying'}
                    </span>
                    <span className="font-black text-slate-900 dark:text-white font-mono">
                      {quote ? grp2(quote.usdtAmount) : amount} USDT
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold">Rate</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {quote ? `₹${grp2(quote.customerRate)} / USDT` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800">
                    <span className="text-slate-600 dark:text-slate-300 font-extrabold">
                      {side === 'SELL' ? 'You receive' : 'Total INR'}
                    </span>
                    <span className="font-black text-amber-700 dark:text-[#f7a83b] text-sm font-mono">
                      {quote ? `₹${grp2(quote.inrAmount)}` : '—'}
                    </span>
                  </div>
                </div>

                {/* Payment Method Section */}
                {side === 'SELL' ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Payout Account
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setAddMethodError(null)
                          setAddMethodNote(null)
                          setDrawerView('add_method')
                        }}
                        className="text-[11px] font-black text-amber-700 dark:text-[#f7a83b] hover:underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add new</span>
                      </button>
                    </div>

                    {sellMethods.length === 0 ? (
                      <div className="rounded-2xl bg-[#fffaf0] dark:bg-amber-950/30 border border-[#f7a83b]/40 p-3.5 space-y-2.5">
                        <div className="space-y-0.5">
                          <p className="text-xs font-extrabold text-amber-800 dark:text-[#f7a83b]">
                            {payeeMethods.isLoading
                              ? 'Loading your payout accounts…'
                              : "You don't have a payout account yet."}
                          </p>
                          <p className="text-[11px] font-medium text-amber-700/90 dark:text-amber-300/80">
                            Add a bank account or UPI ID here to keep your order ready.
                          </p>
                        </div>

                        {!payeeMethods.isLoading && (
                          <button
                            type="button"
                            onClick={() => {
                              setAddMethodError(null)
                              setAddMethodNote(null)
                              setDrawerView('add_method')
                            }}
                            className="w-full rounded-xl border-2 border-dashed border-[#f7a83b] bg-[#f7a83b]/10 text-amber-800 dark:text-[#f7a83b] font-extrabold py-2.5 text-xs flex items-center justify-center gap-1 cursor-pointer hover:bg-[#f7a83b]/20 transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add a payout account</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {sellMethods.map((m) => {
                          const isSelected = selectedMethodId === m.id
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setSelectedMethodId(m.id)}
                              className={cn(
                                'w-full text-left p-3 rounded-2xl border flex items-center justify-between gap-2 transition-all cursor-pointer',
                                isSelected
                                  ? 'border-[#f7a83b] bg-[#f7a83b]/10 ring-2 ring-[#f7a83b]/25'
                                  : 'border-slate-200 dark:border-slate-800 hover:border-[#f7a83b]/50'
                              )}
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                                  {m.label}
                                </p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate">
                                  {methodDetails(m)}
                                </p>
                              </div>
                              <span
                                className={cn(
                                  'text-[10px] font-black px-2.5 py-0.5 rounded-full shrink-0',
                                  isSelected
                                    ? 'text-slate-950 bg-[#f7a83b]'
                                    : 'text-slate-400 bg-slate-100 dark:bg-slate-800'
                                )}
                              >
                                {isSelected ? 'Selected' : 'Select'}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  /* BUY: honest read-only channel summary (no fake picker in v1) */
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0f1626] p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                        Payment Channel
                      </p>
                      <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                        Instant UPI (Google Pay / PhonePe)
                      </p>
                    </div>
                    <span className="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-[#f7a83b]/15 text-amber-800 dark:text-[#f7a83b] border border-[#f7a83b]/30 shrink-0">
                      After Match
                    </span>
                  </div>
                )}

                {/* Inline Error Slot (quote expiry / API errors without leaving drawer) */}
                {(surfaceError || quoteError) && (
                  <div
                    role="alert"
                    className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-xs font-bold text-rose-600 dark:text-rose-400"
                  >
                    {surfaceError ?? quoteError}
                  </div>
                )}

                {/* Compact Escrow Broadcast Notice */}
                <div className="p-3 rounded-2xl bg-gradient-to-r from-[#fff9eb] to-[#ffefc7]/60 dark:from-amber-950/20 dark:to-orange-950/20 border border-[#f7a83b]/35 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-black text-amber-900 dark:text-[#f7a83b]">
                    <span className="w-2 h-2 rounded-full bg-[#f7a83b] animate-ping" />
                    <span>Multi-Merchant Order Broadcast</span>
                  </div>
                  <p className="text-[11px] text-amber-950/80 dark:text-amber-200/80 leading-relaxed">
                    Confirming broadcasts this {side === 'SELL' ? 'sell' : 'buy'} order to online merchant desks. <strong>The first desk to accept locks escrow.</strong>
                  </p>
                </div>
              </>
            ) : (
              /* INLINE ADD PAYOUT METHOD VIEW (SELL only — keeps order amount & quote intact) */
              <div className="space-y-3.5">
                <button
                  type="button"
                  onClick={() => {
                    setAddMethodError(null)
                    setAddMethodNote(null)
                    setDrawerView('summary')
                  }}
                  className="text-xs font-bold text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Order</span>
                </button>

                {/* Method Type Segmented Toggle */}
                <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80">
                  {(['BANK', 'UPI'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setNewMethodType(t)
                        setAddMethodError(null)
                        setAddMethodNote(null)
                      }}
                      className={cn(
                        'py-2 rounded-xl text-xs font-black transition-all cursor-pointer',
                        newMethodType === t
                          ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-white shadow-xs ring-1 ring-[#f7a83b]/40'
                          : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      )}
                    >
                      {t === 'BANK' ? 'Bank Transfer' : 'UPI ID'}
                    </button>
                  ))}
                </div>

                <div className="space-y-2.5">
                  <Input
                    placeholder="Label (e.g. HDFC Main)"
                    value={newMethodLabel}
                    onChange={(e) => setNewMethodLabel(e.target.value)}
                    className="rounded-2xl"
                  />
                  <Input
                    placeholder="Account holder name"
                    value={newMethodHolder}
                    onChange={(e) => setNewMethodHolder(e.target.value)}
                    className="rounded-2xl"
                  />
                  {newMethodType === 'BANK' ? (
                    <>
                      <Input
                        placeholder="Account number"
                        value={newMethodAccount}
                        onChange={(e) => setNewMethodAccount(e.target.value)}
                        className="rounded-2xl font-mono"
                      />
                      <Input
                        placeholder="IFSC code (e.g. HDFC0001234)"
                        value={newMethodIfsc}
                        onChange={(e) => setNewMethodIfsc(e.target.value.toUpperCase())}
                        className="rounded-2xl font-mono uppercase"
                      />
                    </>
                  ) : (
                    <Input
                      placeholder="UPI ID (e.g. name@okhdfcbank)"
                      value={newMethodUpi}
                      onChange={(e) => setNewMethodUpi(e.target.value)}
                      className="rounded-2xl font-mono"
                    />
                  )}
                </div>

                {addMethodNote && (
                  <p className="text-[11px] font-bold text-amber-800 dark:text-[#f7a83b] bg-[#fffaf0] dark:bg-amber-950/30 border border-[#f7a83b]/35 px-3 py-2 rounded-xl">
                    {addMethodNote}
                  </p>
                )}

                {addMethodError && (
                  <p
                    role="alert"
                    className="text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/25 px-3 py-2 rounded-xl"
                  >
                    {addMethodError}
                  </p>
                )}
              </div>
            )}
          </BottomSheet>

          {/* Real-time Order Broadcast Overlay (only while order request is in flight / redirecting) */}
          {isBroadcasting && (
            <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200">
              <div className="w-full max-w-sm bg-white dark:bg-[#111827] rounded-[28px] border border-amber-200 dark:border-amber-900/60 p-6 text-center space-y-4 shadow-2xl relative overflow-hidden">
                <div className="absolute -top-12 -left-12 w-32 h-32 bg-amber-500/10 rounded-full blur-2xl pointer-events-none" />
                <div className="absolute -bottom-12 -right-12 w-32 h-32 bg-orange-500/10 rounded-full blur-2xl pointer-events-none" />

                <div className="relative mx-auto w-16 h-16 flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full bg-amber-400/30 animate-ping" />
                  <div className="w-16 h-16 rounded-full bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 flex items-center justify-center text-amber-600 dark:text-amber-400 text-2xl font-black">
                    📡
                  </div>
                </div>

                <div className="space-y-1">
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    Broadcasting to Merchants...
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Placing your order...
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-xs space-y-1 text-left">
                  <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                    <span>Waiting for first desk to accept & lock escrow...</span>
                  </div>
                </div>

                <p className="text-[10px] text-slate-400">
                  Redirecting to live order desk screen...
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* CONVERT FLOW — client-side demo mock (SELL is now the live flow above) */}
      {/* ------------------------------------------------------------- */}
      {side === 'CONVERT' && (
        <div className="space-y-4 my-2">
          {!hasPaymentMethod && addedMethods.length === 0 ? (
            !isManagePayments ? (
              /* SCREEN 1: SELL USDT INITIAL STATE (Matching Reference Image 1) */
              <div className="rounded-[32px] bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800/80 p-6 sm:p-7 text-center space-y-5 shadow-[0_15px_35px_-10px_rgba(0,0,0,0.05)] dark:shadow-[0_15px_35px_-10px_rgba(0,0,0,0.4)] relative overflow-hidden group animate-in fade-in zoom-in-95 duration-300 my-4">
                {/* Ambient Subtle Glow Backdrop */}
                <div className="absolute -top-16 -right-16 w-32 h-32 bg-blue-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-blue-500/20 transition-all duration-500" />
                <div className="absolute -bottom-16 -left-16 w-32 h-32 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-emerald-500/20 transition-all duration-500" />

                {/* Animated Floating Bank Building Icon */}
                <div className="relative mx-auto w-16 h-16 flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full bg-slate-100 dark:bg-slate-800/80 animate-ping opacity-25" />
                  <div className="w-16 h-16 rounded-full bg-gradient-to-b from-slate-50 to-slate-100 dark:from-slate-800 dark:to-slate-900 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-center text-slate-500 dark:text-slate-400 shadow-sm relative group-hover:scale-110 transition-transform duration-300">
                    <svg className="w-8 h-8 text-slate-600 dark:text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h4m-4 0V10m0 0V5m0 5h4" />
                    </svg>
                  </div>
                </div>

                <div className="space-y-1.5 max-w-xs mx-auto">
                  <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">No payment methods found</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
                    You need to add a bank account or UPI ID to receive INR when you sell USDT.
                  </p>
                </div>

                {/* Glowing Pill Action Button (Transitions to Manage Payments & opens bottom sheet) */}
                <button
                  onClick={() => {
                    setIsManagePayments(true)
                    setShowAddModal(true)
                  }}
                  className="rounded-full px-7 py-3.5 text-xs font-black bg-gradient-to-r from-[#3b59f8] to-[#2d46e5] hover:from-[#2d46e5] hover:to-[#2237bf] text-white shadow-xl shadow-blue-500/30 inline-flex items-center justify-center gap-2 cursor-pointer transition-all duration-300 hover:scale-105 active:scale-95 group/btn"
                >
                  <span className="text-sm font-extrabold group-hover/btn:rotate-90 transition-transform duration-300">+</span>
                  <span>Add Payment Method</span>
                </button>
              </div>
            ) : (
              /* SCREEN 2: MANAGE PAYMENTS VIEW (Matching Reference Image 2) */
              <div className="space-y-5 my-2 animate-in fade-in zoom-in-95 duration-200">
                {/* Light dashed card matching Image 2 */}
                <div className="rounded-[28px] border border-dashed border-slate-200 dark:border-slate-800/80 p-6 text-center space-y-4 bg-slate-50/40 dark:bg-[#121829]/40 shadow-xs">
                  <div className="w-14 h-14 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400 shadow-xs">
                    <svg className="w-6 h-6 text-slate-400 dark:text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h4m-4 0V10m0 0V5m0 5h4" />
                    </svg>
                  </div>
                  <div className="space-y-1 max-w-xs mx-auto">
                    <h3 className="text-sm font-black text-slate-900 dark:text-white">No payment methods</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      Add a bank account or UPI ID to receive payments.
                    </p>
                  </div>
                </div>

                {/* Dashed Add New Method Button matching Image 2 */}
                <button
                  onClick={() => setShowAddModal(true)}
                  className="w-full rounded-2xl border-2 border-dashed border-blue-400/80 bg-blue-50/50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 font-extrabold py-3.5 text-xs flex items-center justify-center gap-1.5 cursor-pointer hover:bg-blue-100/50 transition-colors shadow-xs"
                >
                  <span>+ Add New Method</span>
                </button>
              </div>
            )
          ) : (
            /* VERIFIED PAYMENT METHODS LIST */
            <div className="space-y-3 animate-in fade-in duration-200">
              <div className="rounded-2xl bg-white dark:bg-[#121829] border border-slate-100 dark:border-slate-800 p-4 space-y-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black uppercase text-slate-400 tracking-wider">Your Receiving Methods</h3>
                  <span className="text-[10px] font-extrabold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200/80">
                    {addedMethods.length} Connected
                  </span>
                </div>

                {addedMethods.map((m) => (
                  <div key={m.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between hover:border-blue-300 dark:hover:border-blue-800 transition-colors">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                        {m.type === 'BANK' ? (
                          <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h4m-4 0V10m0 0V5m0 5h4" />
                          </svg>
                        ) : (
                          <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                          </svg>
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-black text-slate-900 dark:text-white">{m.title}</p>
                        <p className="text-[10px] text-slate-500 font-medium">{m.meta}</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-extrabold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200">
                      Active
                    </span>
                  </div>
                ))}

                <button
                  onClick={() => setShowAddModal(true)}
                  className="w-full rounded-xl border-2 border-dashed border-blue-400/80 bg-blue-50/50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 font-extrabold py-3 text-xs flex items-center justify-center gap-1.5 cursor-pointer hover:bg-blue-100/50 transition-colors"
                >
                  <span>+ Add New Method</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* ADD PAYMENT METHOD BOTTOM SHEET MODAL (Flush Phone-Scoped) */}
      {/* ------------------------------------------------------------- */}
      {showAddModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowAddModal(false)
            }
          }}
          className="fixed sm:absolute inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-md transition-all duration-300"
        >
          <div className="w-full h-auto rounded-t-[32px] bg-white dark:bg-[#101626] p-5 pb-8 space-y-4 shadow-2xl animate-in slide-in-from-bottom duration-300 border-t border-slate-100 dark:border-slate-800/80 shrink-0">
            {/* Modal Drag Notch */}
            <div className="w-12 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto" />

            {!selectedMethodType ? (
              /* SELECTION METHOD LIST (Image 5) */
              <>
                <div className="text-center space-y-1 pt-1">
                  <h3 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">Add Payment Method</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Select a method to receive your funds securely.
                  </p>
                </div>

                <div className="space-y-3 pt-2">
                  {/* Bank Transfer Option */}
                  <button
                    onClick={() => setSelectedMethodType('BANK')}
                    className="w-full rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4 flex items-center justify-between text-left hover:border-blue-500/80 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 hover:shadow-lg hover:shadow-blue-500/10 transition-all duration-200 cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-2xl bg-blue-500/10 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 border border-blue-500/20 group-hover:scale-105 transition-transform">
                        <svg className="w-5.5 h-5.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5m0 0h4m-4 0V10m0 0V5m0 5h4" />
                        </svg>
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900 dark:text-white group-hover:text-blue-600 transition-colors">Bank Transfer</h4>
                        <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400">Fastest and most reliable</p>
                      </div>
                    </div>
                    <svg className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-1 transition-all" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  </button>

                  {/* UPI ID Option */}
                  <button
                    onClick={() => setSelectedMethodType('UPI')}
                    className="w-full rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 p-4 flex items-center justify-between text-left hover:border-amber-500/80 hover:bg-amber-50/50 dark:hover:bg-amber-950/30 hover:shadow-lg hover:shadow-amber-500/10 transition-all duration-200 cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-2xl bg-amber-500/10 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/20 group-hover:scale-105 transition-transform">
                        <svg className="w-5.5 h-5.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                        </svg>
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900 dark:text-white group-hover:text-amber-600 transition-colors">UPI ID</h4>
                        <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400">Instant transfer to VPA</p>
                      </div>
                    </div>
                    <svg className="w-4 h-4 text-slate-400 group-hover:text-amber-600 group-hover:translate-x-1 transition-all" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>

                <button
                  onClick={() => setShowAddModal(false)}
                  className="w-full py-3 text-xs font-black text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-700/80 rounded-2xl transition-all cursor-pointer mt-1"
                >
                  Cancel
                </button>
              </>
            ) : selectedMethodType === 'BANK' ? (
              /* BANK FORM INPUT */
              <div className="space-y-3 pt-1 animate-in fade-in duration-200">
                <div className="flex items-center justify-between pb-1">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Add Bank Account</h3>
                  <button onClick={() => setSelectedMethodType(null)} className="text-xs text-blue-600 dark:text-blue-400 font-extrabold hover:underline">← Back</button>
                </div>
                <Input
                  placeholder="Account Number"
                  value={bankAccNumber}
                  onChange={(e) => setBankAccNumber(e.target.value)}
                  className="rounded-2xl"
                />
                <Input
                  placeholder="IFSC Code (e.g. SBIN0001234)"
                  value={ifsc}
                  onChange={(e) => setIfsc(e.target.value)}
                  className="rounded-2xl uppercase"
                />
                <button
                  onClick={handleAddPaymentMethod}
                  disabled={!bankAccNumber || !ifsc}
                  className="w-full rounded-2xl py-3.5 text-xs font-black bg-gradient-to-r from-blue-600 to-indigo-600 text-white disabled:opacity-50 cursor-pointer shadow-lg shadow-blue-500/25 active:scale-95 transition-all"
                >
                  Save & Verify Bank
                </button>
              </div>
            ) : (
              /* UPI FORM INPUT */
              <div className="space-y-3 pt-1 animate-in fade-in duration-200">
                <div className="flex items-center justify-between pb-1">
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Add UPI ID</h3>
                  <button onClick={() => setSelectedMethodType(null)} className="text-xs text-amber-600 dark:text-amber-400 font-extrabold hover:underline">← Back</button>
                </div>
                <Input
                  placeholder="UPI VPA (e.g. user@upi)"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  className="rounded-2xl"
                />
                <button
                  onClick={handleAddPaymentMethod}
                  disabled={!upiId}
                  className="w-full rounded-2xl py-3.5 text-xs font-black bg-gradient-to-r from-amber-500 to-orange-600 text-white disabled:opacity-50 cursor-pointer shadow-lg shadow-amber-500/25 active:scale-95 transition-all"
                >
                  Save UPI ID
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {side === 'SELL' && auth?.user && (
        <SecuritySetupModal
          open={needsSellSetup || forceSellSetupModal}
          mode="setup"
          actionLabel="sell USDT"
          onClose={() => navigate('/customer/dashboard')}
          onComplete={() => setForceSellSetupModal(false)}
        />
      )}
    </div>
  )
}

export function TransactionsFlow() {
  const q = useWallet()
  const [filterType, setFilterType] = useState('ALL')
  const [search, setSearch] = useState('')

  const allRows = q.data?.activity ?? []

  const filtered = allRows.filter((r) => {
    const matchesFilter =
      filterType === 'ALL' ||
      (filterType === 'DEPOSIT' && r.type === 'DEPOSIT') ||
      (filterType === 'WITHDRAWAL' && r.type === 'WITHDRAWAL') ||
      (filterType === 'ESCROW' && r.type === 'ESCROW') ||
      (filterType === 'SETTLEMENT' && r.type === 'SETTLEMENT') ||
      (filterType === 'DISPUTE' && r.type === 'DISPUTE')

    const matchesSearch =
      r.type.toLowerCase().includes(search.toLowerCase()) ||
      r.status.toLowerCase().includes(search.toLowerCase()) ||
      r.id.toLowerCase().includes(search.toLowerCase())

    return matchesFilter && matchesSearch
  })

  return (
    <PullToRefresh onRefresh={() => q.refetch()}>
    <div className="space-y-4 max-w-lg mx-auto w-full pb-2">
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <BackButton fallback="/customer/dashboard" />
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              Transactions
            </h1>
            <p className="text-[11px] text-slate-500">All ledger orders & escrow activity</p>
          </div>
        </div>

        <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
          {filtered.length} Records
        </span>
      </div>

      {/* Filter Chips Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {['ALL', 'DEPOSIT', 'WITHDRAWAL', 'ESCROW', 'SETTLEMENT', 'DISPUTE'].map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilterType(tab)}
            className={cn(
              'px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 transition-all cursor-pointer',
              filterType === tab
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-slate-200'
            )}
          >
            {tab === 'ALL' ? 'All Transactions' : tab}
          </button>
        ))}
      </div>

      {/* Transaction List Cards */}
      <div className="space-y-2">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
            No transactions found for this category.
          </div>
        ) : (
          filtered.map((item) => {
            const isPositive = item.direction === 'CREDIT'

            return (
              <Link
                key={item.id}
                to={`/customer/transactions/${item.id}`}
                state={{ fromTransactions: true }}
                className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-center justify-between hover:border-slate-300 dark:hover:border-slate-700 transition-all shadow-xs group cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={cn(
                      'w-10 h-10 rounded-2xl flex items-center justify-center font-bold text-sm shrink-0',
                      isPositive
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    )}
                  >
                    {isPositive ? '↓' : '↑'}
                  </div>

                  <div className="min-w-0">
                    <span className="text-xs font-black text-slate-900 dark:text-white block group-hover:text-emerald-500 transition-colors truncate">
                      {item.type.replace('_', ' ')}
                    </span>
                    <span className="text-[10px] text-slate-400 block font-mono">
                      {new Date(item.createdAt).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span
                    className={cn(
                      'text-xs font-black font-mono block',
                      isPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-white'
                    )}
                  >
                    {isPositive ? '+' : '-'}{dp2(item.amount)} {item.assetSymbol}
                  </span>
                  {item.amountInr && (
                    <span className="text-[10px] text-slate-400 font-mono">
                      ≈ ₹{grp2(item.amountInr)}
                    </span>
                  )}
                </div>
              </Link>
            )
          })
        )}
      </div>
    </div>
    </PullToRefresh>
  )
}

export function TransactionDetailFlow() {
  const { transactionId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const fromTransactions = Boolean(
    (location.state as { fromTransactions?: boolean } | null)?.fromTransactions
  )
  const q = useQuery({
    queryKey: ['activity', transactionId],
    queryFn: () => fetchActivity(transactionId ?? ''),
    retry: false,
  })

  if (q.isLoading) return <Skeleton className="h-40 m-6 rounded-3xl" />
  if (!q.data) return <p className="text-rose-500 font-bold p-6">Transaction not found.</p>
  const row = q.data

  const handleBackToTransactions = () => {
    if (fromTransactions) {
      navigate(-1)
    } else {
      navigate('/customer/transactions', { replace: true })
    }
  }

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-6">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/customer/transactions" />
        <h1 className="text-base font-black text-slate-900 dark:text-white">Transaction Details</h1>
      </div>

      <div className="rounded-[28px] bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 p-5 space-y-4 text-center shadow-xs">
        <div className="w-14 h-14 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-black text-xl mx-auto">
          ✓
        </div>

        <div>
          <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 bg-emerald-500/10 px-2.5 py-0.5 rounded-full">
            {row.status}
          </span>
          <h2 className="text-2xl font-black text-slate-900 dark:text-white mt-2 font-mono">
            {dp2(row.amount)} {row.assetSymbol}
          </h2>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-left text-xs space-y-2">
          <div className="flex justify-between">
            <span className="text-slate-500">Transaction ID:</span>
            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{row.displayId || transactionId}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Type:</span>
            <span className="font-bold text-slate-800 dark:text-slate-200">{row.type}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Timestamp:</span>
            <span className="font-mono text-slate-700 dark:text-slate-300">{new Date(row.createdAt).toLocaleString()}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Direction:</span>
            <span className="font-bold text-slate-800 dark:text-slate-200">{row.direction}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleBackToTransactions}
          className="block w-full py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold cursor-pointer"
        >
          Back to Transactions
        </button>
      </div>
    </div>
  )
}
