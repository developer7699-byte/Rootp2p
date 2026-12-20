import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { QRCodeSVG } from 'qrcode.react'
import { fetchAddress, fetchWallet, networkLabel } from '@/features/customer/wallet-adapter'
import {
  useUsdtWithdrawal,
  isCooling,
  withdrawalStatusLabel,
} from '@/features/customer/use-usdt-withdrawal'
import {
  X,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Building2,
  CreditCard,
  QrCode,
  ShieldCheck,
  Send,
  Plus,
  Trash2,
  Lock,
  ArrowRight,
  TrendingUp,
} from 'lucide-react'
import { useMerchantStore, type SettlementAccount } from '@/lib/merchant-store'
import { UsdtLogo } from '@/components/brand/UsdtLogo'
import { cn } from '@/lib/utils'
import { dp2, grp2 } from '@/features/customer/wallet-adapter'
import type { OrderDetail } from '../../customer/orders-adapter'
import type { FeedOrder } from '../merchant-orders-adapter'

/* =========================================================================
   1. DEPOSIT LIQUIDITY MODAL
   ========================================================================= */
/**
 * Where a desk tops up its liquidity, from the engine.
 *
 * It used to offer three networks and a hardcoded address for each, plus a
 * button that wrote a balance into localStorage and toasted a successful
 * deposit. None of those addresses belong to anyone here, so a desk
 * following this screen lost whatever it sent. The address is now the
 * account's own derived one, the only network offered is the one the watcher
 * scans, and the simulated top-up is gone: a deposit is credited by the
 * watcher at 15 confirmations or not at all.
 */
export function DepositLiquidityModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean
  onClose: () => void
  onSuccess?: (msg: string) => void
}) {
  const [copied, setCopied] = useState(false)
  const addr = useQuery({
    queryKey: ['address'],
    queryFn: () => fetchAddress(),
    enabled: isOpen,
    retry: false,
  })
  const address = addr.data?.address ?? null

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-[360px] bg-white dark:bg-[#111827] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85%]">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <UsdtLogo className="w-8 h-8 shadow-xs" />
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Deposit USDT Vault</h3>
              <p className="text-[11px] text-slate-500">Add desk trading liquidity</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5 text-xs">
          <div className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-center font-bold text-slate-600 dark:text-slate-300">
            BNB Smart Chain ({networkLabel(addr.data?.network)}) only
          </div>

          {/* QR Code Container */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-center space-y-2">
            <div className="w-28 h-28 bg-white p-2 rounded-xl shadow-inner mx-auto flex items-center justify-center border">
              {address ? (
                <QRCodeSVG value={address} size={96} level="M" />
              ) : (
                <span className="text-[10px] text-slate-400 font-bold px-2">
                  {addr.isError ? 'No address to show' : 'Loading…'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 font-mono break-all px-2">
              {address ??
                (addr.isError ? 'Could not load your deposit address' : 'Loading…')}
            </p>
            {address && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(address)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 2000)
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-[10px] cursor-pointer"
              >
                {copied ? <Check className="w-3 h-3 text-[#f59e26]" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied!' : 'Copy Deposit Address'}</span>
              </button>
            )}
          </div>

          <p className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
            Send only USDT on BNB Smart Chain ({networkLabel(addr.data?.network)}) to this address. Your balance updates automatically once the deposit is confirmed.
          </p>

        </div>
      </div>
    </div>
  )
}

/* =========================================================================
   2. WITHDRAW / BANK SETTLEMENT MODAL
   ========================================================================= */
/**
 * The merchant's on-chain withdrawal, against the real engine.
 *
 * This used to be `withdrawLiquidity()` on a local store: it decremented
 * client state, wrote a ledger row reading COMPLETED, and told the merchant
 * their USDT had been sent — with no request ever leaving the browser, on a
 * network ("TRC20") this product does not run. A merchant's proceeds are real
 * money, so the screen reports what the engine did and nothing else.
 *
 * The logic is `useUsdtWithdrawal`, shared with the customer's screen. Only
 * the markup differs, because only the markup is different.
 */
function MerchantCryptoWithdraw({ onSuccess }: { onSuccess: (msg: string) => void }) {
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => fetchWallet(), retry: false })
  const w = useUsdtWithdrawal(
    () => onSuccess('Withdrawal submitted.'),
    wallet.data?.wallet?.availableUsdt,
  )
  const [adding, setAdding] = useState(false)

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">
          Destination (allowlisted)
        </label>
        {w.list.isLoading ? (
          <p className="text-[11px] text-slate-500">Loading your addresses…</p>
        ) : w.entries.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            No saved addresses yet. Add one to withdraw to it.
          </p>
        ) : (
          <div className="space-y-1.5" role="radiogroup" aria-label="Withdrawal address">
            {w.entries.map((e) => {
              const cooling = isCooling(e.usableFrom)
              return (
                <label
                  key={e.id}
                  className={cn(
                    'p-2.5 rounded-xl border text-xs flex items-start gap-2',
                    cooling
                      ? 'border-slate-200 dark:border-slate-700 opacity-60 cursor-not-allowed'
                      : w.selected === e.id
                        ? 'border-[#f7a83b] bg-[#f7a83b]/10 cursor-pointer'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 cursor-pointer',
                  )}
                >
                  <input
                    type="radio"
                    name="merchant-withdraw-destination"
                    className="mt-0.5"
                    disabled={cooling}
                    checked={w.selected === e.id}
                    onChange={() => w.setSelected(e.id)}
                  />
                  <span className="min-w-0">
                    {e.label && (
                      <span className="block font-bold text-slate-900 dark:text-white">{e.label}</span>
                    )}
                    <span className="block break-all font-mono text-[10px] text-slate-600 dark:text-slate-300">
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
      </div>

      {w.receipt && (
        <div
          role="status"
          className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1"
        >
          <p className="font-black text-slate-900 dark:text-white text-xs">
            {withdrawalStatusLabel(w.receipt.status)}
          </p>
          <p className="text-[10px] text-slate-500 font-mono break-all">
            {w.receipt.amount} USDT · fee {w.receipt.fee} · {w.receipt.address}
          </p>
        </div>
      )}

      <form
        className="space-y-3"
        onSubmit={(ev) => {
          ev.preventDefault()
          w.submitWithdraw()
        }}
      >
        <div className="space-y-1">
          <label
            htmlFor="merchant-withdraw-amount"
            className="text-[11px] font-bold text-slate-600 dark:text-slate-400"
          >
            Withdrawal Amount (USDT)
          </label>
          <input
            id="merchant-withdraw-amount"
            type="text"
            inputMode="decimal"
            value={w.amount}
            onChange={(e) => w.setAmount(e.target.value)}
            placeholder="0.00"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-xs text-slate-900 dark:text-white"
          />
          {w.amountError && (
            <p role="alert" className="text-[11px] font-bold text-rose-500">
              {w.amountError}
            </p>
          )}
        </div>

        <div className="space-y-1">
          <label
            htmlFor="merchant-withdraw-code"
            className="text-[11px] font-bold text-slate-600 dark:text-slate-400"
          >
            Code to authorize withdrawal
          </label>
          <input
            id="merchant-withdraw-code"
            type="text"
            inputMode="numeric"
            maxLength={6}
            autoComplete="one-time-code"
            value={w.wCode}
            onChange={(e) => w.setWCode(e.target.value)}
            placeholder="6-digit authenticator code"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-xs tracking-widest text-slate-900 dark:text-white"
          />
        </div>

        {w.withdraw.isError && (
          <p className="text-[11px] font-bold text-rose-500">
            {(w.withdraw.error as Error).message}
          </p>
        )}

        <button
          type="submit"
          disabled={!w.canWithdraw}
          className="w-full py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
        >
          {w.withdraw.isPending ? 'Submitting…' : 'Confirm USDT Withdrawal'}
        </button>
      </form>

      {!adding ? (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="w-full text-center text-[11px] font-extrabold text-amber-700 dark:text-[#f7a83b] hover:underline cursor-pointer"
        >
          + Add address
        </button>
      ) : (
        <form
          className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800"
          onSubmit={(ev) => {
            ev.preventDefault()
            if (w.canSave) w.add.mutate()
          }}
        >
          <input
            type="text"
            value={w.address}
            onChange={(e) => w.setAddress(e.target.value)}
            placeholder="0x… destination address"
            aria-label="New withdrawal address"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] text-slate-900 dark:text-white"
          />
          <input
            type="text"
            value={w.label}
            onChange={(e) => w.setLabel(e.target.value)}
            placeholder="Label (optional)"
            aria-label="Label for the new address"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-900 dark:text-white"
          />
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            autoComplete="one-time-code"
            value={w.code}
            onChange={(e) => w.setCode(e.target.value.replace(/\D/g, ''))}
            placeholder="6-digit authenticator code"
            aria-label="Code to save the address"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px] tracking-widest text-slate-900 dark:text-white"
          />
          {w.add.isError && (
            <p className="text-[11px] font-bold text-rose-500">{(w.add.error as Error).message}</p>
          )}
          <button
            type="submit"
            disabled={!w.canSave}
            className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-[11px] disabled:opacity-50 cursor-pointer"
          >
            {w.add.isPending ? 'Saving…' : 'Save address'}
          </button>
        </form>
      )}
    </div>
  )
}

export function WithdrawPayoutModal({
  isOpen,
  onClose,
  onSuccess,
}: {
  isOpen: boolean
  onClose: () => void
  onSuccess: (msg: string) => void
}) {
  const { availableUsdt, accounts, settleToBank } = useMerchantStore()
  const [tab, setTab] = useState<'BANK' | 'CRYPTO'>('BANK')
  const [amount, setAmount] = useState('25000')
  const [selectedAccount, setSelectedAccount] = useState<string>(accounts[0]?.id || '')

  if (!isOpen) return null

  const handleSettleBank = () => {
    const val = parseFloat(amount)
    if (!val || val <= 0) return
    const acc = accounts.find((a) => a.id === selectedAccount) || accounts[0]
    const ok = settleToBank(val, acc?.label || 'Bank')
    if (ok) {
      onSuccess(`₹${val.toLocaleString('en-IN')} successfully settled to ${acc?.label}!`)
      onClose()
    } else {
      alert('Insufficient available liquidity to settle this amount.')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-[360px] bg-white dark:bg-[#111827] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85%]">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
              <Send className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Withdraw & Settle</h3>
              <p className="text-[11px] text-slate-500">Available: {availableUsdt.toFixed(2)} USDT</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5 text-xs">
          <div className="flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 gap-1">
            <button
              type="button"
              onClick={() => setTab('BANK')}
              className={cn(
                'flex-1 py-1.5 rounded-lg font-bold text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5',
                tab === 'BANK'
                  ? 'bg-white dark:bg-[#1e293b] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-500'
              )}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Settle to Bank (INR)</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('CRYPTO')}
              className={cn(
                'flex-1 py-1.5 rounded-lg font-bold text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5',
                tab === 'CRYPTO'
                  ? 'bg-white dark:bg-[#1e293b] text-amber-700 dark:text-[#f7a83b] shadow-xs'
                  : 'text-slate-500'
              )}
            >
              <span>USDT Transfer</span>
            </button>
          </div>

          {tab === 'BANK' ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Select Bank Account</label>
                <div className="space-y-1.5">
                  {accounts.map((acc) => (
                    <div
                      key={acc.id}
                      onClick={() => setSelectedAccount(acc.id)}
                      className={cn(
                        'p-2.5 rounded-xl border text-xs cursor-pointer flex items-center justify-between',
                        selectedAccount === acc.id
                          ? 'border-blue-500 bg-blue-500/10'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40'
                      )}
                    >
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{acc.label}</p>
                        <p className="text-[10px] text-slate-500 font-mono">{acc.details}</p>
                      </div>
                      {selectedAccount === acc.id && (
                        <CheckCircle2 className="w-4 h-4 text-blue-500" />
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Settlement Amount (INR)</label>
                <div className="relative">
                  <input
                    type="number"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="25000"
                    className="w-full pl-8 pr-12 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-sm text-slate-900 dark:text-white"
                  />
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">₹</span>
                </div>
                <p className="text-[10px] text-slate-500 pt-0.5">
                  Estimated deduction: ≈ {(parseFloat(amount || '0') / 91.5).toFixed(2)} USDT
                </p>
              </div>

              <button
                type="button"
                onClick={handleSettleBank}
                className="w-full py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs shadow-md shadow-blue-500/20 active:scale-95 transition-all cursor-pointer"
              >
                Instant Bank Settlement
              </button>
            </div>
          ) : (
            <MerchantCryptoWithdraw onSuccess={onSuccess} />
          )}
        </div>
      </div>
    </div>
  )
}

/* =========================================================================
   3. ACCEPT ORDER MODAL
   ========================================================================= */
export function AcceptOrderModal({
  order,
  isOpen,
  onClose,
  onConfirm,
  pending,
  error,
}: {
  order: FeedOrder | null
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  pending: boolean
  error: string | null
}) {
  if (!isOpen || !order) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-[360px] bg-white dark:bg-[#111827] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85%]">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-[#f7a83b]/20 text-amber-800 dark:text-[#f7a83b] flex items-center justify-center font-bold">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Accept P2P Order</h3>
              <p className="text-[11px] text-slate-500">Order #{order.orderId}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex justify-between items-center text-slate-500">
              <span>Settlement Amount</span>
              <span className="font-mono font-black text-amber-700 dark:text-[#f7a83b] text-sm">
                ₹{grp2(order.inrAmount)}
              </span>
            </div>
            <div className="flex justify-between items-center text-slate-500">
              <span>Order Size</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {dp2(order.usdtAmount)} USDT
              </span>
            </div>
            <div className="flex justify-between items-center text-slate-500">
              <span>Escrow Lock</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {dp2(order.obligationUsdt)} USDT
              </span>
            </div>
          </div>

          {error ? (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-[#f7a83b]/15 border border-[#f7a83b]/30 text-amber-900 dark:text-[#f7a83b] text-[11px] font-semibold leading-relaxed">
              Upon accepting, {dp2(order.obligationUsdt)} USDT will be locked in escrow.
            </div>
          )}

          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className="w-full py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-50 text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 active:scale-95 transition-all cursor-pointer"
          >
            Accept Order & Lock Escrow
          </button>
        </div>
      </div>
    </div>
  )
}

/* =========================================================================
   4. RELEASE ESCROW MODAL
   ========================================================================= */
export function ReleaseEscrowModal({
  order,
  isOpen,
  onClose,
  onConfirm,
  busy = false,
  error = null,
}: {
  order: OrderDetail | null
  isOpen: boolean
  onClose: () => void
  /** Fires the confirm-receipt mutation; the page owns the Idempotency-Key. */
  onConfirm: () => void
  busy?: boolean
  /** Engine refusal, already `Failed:`-prefixed by the caller. */
  error?: string | null
}) {
  const [confirmed, setConfirmed] = useState(false)

  if (!isOpen || !order) return null

  const payee = order.payeeInstruction
  const payeeLine = payee
    ? payee.type === 'UPI'
      ? payee.upiVpa
      : `${payee.accountNumber ?? ''} / ${payee.ifsc ?? ''}`
    : null

  const handleRelease = () => {
    if (!confirmed || busy) return
    onConfirm()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-[360px] bg-white dark:bg-[#111827] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85%]">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-[#f7a83b]/20 text-amber-800 dark:text-[#f7a83b] flex items-center justify-center font-bold">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Confirm Bank Receipt</h3>
              <p className="text-[11px] text-slate-500">Order #{order.orderId}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
          {/* UTR Verification Pill */}
          <div className="p-4 rounded-2xl bg-[#f7a83b]/15 border border-[#f7a83b]/30 space-y-1.5">
            <p className="text-[10px] font-black uppercase text-amber-800 dark:text-[#f7a83b] tracking-wider">
              Buyer Submitted Bank UTR
            </p>
            <p className="font-mono text-base font-black text-slate-900 dark:text-white">
              {order.utr ?? '-'}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Amount to verify: <span className="font-bold text-slate-900 dark:text-white">₹{grp2(order.inrAmount)}</span>
              {payeeLine ? <> into <span className="font-mono">{payeeLine}</span></> : null}
            </p>
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded accent-[#f7a83b] text-[#f7a83b] focus:ring-[#f7a83b]"
            />
            <span className="text-[11px] text-slate-700 dark:text-slate-300 font-semibold leading-relaxed">
              I have logged into my mobile bank app and confirmed receipt of <strong>₹{grp2(order.inrAmount)}</strong>. I authorize the release of <strong>{dp2(order.usdtAmount)} USDT</strong> from escrow.
            </span>
          </label>

          {error && (
            <p role="alert" className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <button
            type="button"
            disabled={!confirmed || busy}
            onClick={handleRelease}
            className="w-full py-3 rounded-2xl bg-[#f7a83b] hover:bg-[#f59e26] disabled:opacity-40 text-slate-950 font-black text-xs shadow-md shadow-amber-500/20 active:scale-95 transition-all cursor-pointer"
          >
            {busy ? 'Releasing...' : 'Release USDT to Buyer'}
          </button>
        </div>
      </div>
    </div>
  )
}

/* =========================================================================
   5. DISPUTE ORDER MODAL
   ========================================================================= */
export function DisputeOrderModal({
  order,
  isOpen,
  onClose,
  onSubmit,
  busy = false,
  error = null,
}: {
  order: OrderDetail | null
  isOpen: boolean
  onClose: () => void
  /** Posts the dispute; the page owns the mutation (no idempotency key). */
  onSubmit: (reason: string) => void
  busy?: boolean
  /** Engine refusal, already `Failed:`-prefixed by the caller. */
  error?: string | null
}) {
  const [reason, setReason] = useState('Payment not received in bank account')
  const [details, setDetails] = useState('')

  if (!isOpen || !order) return null

  const handleDispute = () => {
    if (busy) return
    onSubmit(details.trim() ? `${reason} - ${details.trim()}` : reason)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-[360px] bg-white dark:bg-[#111827] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85%]">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center font-bold">
              <AlertCircle className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Raise Escrow Dispute</h3>
              <p className="text-[11px] text-slate-500">Order #{order.orderId}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5 text-xs">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Dispute Reason</label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
            >
              <option value="Payment not received in bank account">Payment not received in bank account</option>
              <option value="Third-party bank account transfer">Third-party bank account transfer</option>
              <option value="Incorrect UTR reference number">Incorrect UTR reference number</option>
              <option value="Short payment amount received">Short payment amount received</option>
              <option value="Buyer unresponsive">Buyer unresponsive</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400">Additional Evidence / Notes</label>
            <textarea
              rows={3}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="State bank statement status or relevant details..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white resize-none"
            />
          </div>

          {error && (
            <p role="alert" className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleDispute}
            className="w-full py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-md shadow-rose-600/20 active:scale-95 transition-all cursor-pointer"
          >
            {busy ? 'Submitting...' : 'Submit Dispute'}
          </button>
        </div>
      </div>
    </div>
  )
}

