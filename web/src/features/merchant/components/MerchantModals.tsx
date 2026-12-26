import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { fetchPaymentMethods, methodDetails } from '@/features/customer/payment-methods-adapter'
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
  const availableRaw = wallet.data?.wallet?.availableUsdt
  const w = useUsdtWithdrawal(
    () => onSuccess('Withdrawal submitted.'),
    availableRaw,
  )
  const [adding, setAdding] = useState(false)

  const inputBase =
    'w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-white/[0.09] bg-slate-50/70 dark:bg-white/[0.03] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors focus:outline-none focus:bg-white dark:focus:bg-white/[0.05] focus:border-[#f7a83b] focus:ring-2 focus:ring-[#f7a83b]/20'

  const labelBase =
    'block text-xs font-semibold text-slate-700 dark:text-slate-300'

  const handleSetMax = () => {
    if (!availableRaw) return
    w.setAmount(availableRaw)
  }

  return (
    <div className="space-y-5">
      {/* Add Allowlisted Address Mode (replaces stacked dual-form clutter) */}
      {adding ? (
        <form
          className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/80 dark:bg-white/[0.025] p-4 space-y-4"
          onSubmit={(ev) => {
            ev.preventDefault()
            if (w.canSave) {
              w.add.mutate(undefined, { onSuccess: () => setAdding(false) })
            }
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                Add allowlisted address
              </h4>
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                New addresses go through a cooldown before they can be used for withdrawals.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAdding(false)
                w.add.reset()
              }}
              className="shrink-0 text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="merchant-new-address" className={labelBase}>
                BEP-20 Address
              </label>
              <input
                id="merchant-new-address"
                type="text"
                value={w.address}
                onChange={(e) => w.setAddress(e.target.value)}
                placeholder="0x… destination address"
                aria-label="New withdrawal address"
                autoFocus
                className={cn(inputBase, 'font-mono text-xs')}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="merchant-new-address-label" className={labelBase}>
                Label <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                id="merchant-new-address-label"
                type="text"
                value={w.label}
                onChange={(e) => w.setLabel(e.target.value)}
                placeholder="e.g. Treasury Wallet"
                aria-label="Label for the new address"
                className={inputBase}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="merchant-new-address-code" className={labelBase}>
                Authenticator code
              </label>
              <div className="relative">
                <ShieldCheck className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-slate-500" />
                <input
                  id="merchant-new-address-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  value={w.code}
                  onChange={(e) => w.setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit code"
                  aria-label="Code to save the address"
                  className={cn(inputBase, 'pl-10 font-mono tabular-nums tracking-[0.22em] placeholder:font-sans placeholder:tracking-normal')}
                />
              </div>
            </div>
          </div>

          {w.add.isError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3 py-2.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{(w.add.error as Error).message}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={!w.canSave}
            className="w-full h-11 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-bold text-xs transition-all cursor-pointer hover:opacity-90 active:scale-[0.99] disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-white/[0.06] dark:disabled:text-slate-500 disabled:cursor-not-allowed disabled:hover:opacity-100"
          >
            {w.add.isPending ? 'Saving…' : 'Save address'}
          </button>
        </form>
      ) : (
        <>
          {/* Destination Picker */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className={labelBase}>Destination (allowlisted)</label>
              {w.entries.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-[#f7a83b] hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add address</span>
                </button>
              )}
            </div>

            {w.list.isLoading ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/70 dark:bg-white/[0.025] px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                Loading your addresses…
              </div>
            ) : w.entries.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300/90 dark:border-white/[0.12] bg-slate-50/70 dark:bg-white/[0.02] px-4 py-5 text-center space-y-3">
                <div className="mx-auto w-10 h-10 rounded-full bg-amber-500/10 text-amber-600 dark:text-[#f7a83b] flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    No saved addresses yet
                  </p>
                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 max-w-[240px] mx-auto">
                    Add one to withdraw to it.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-[#f7a83b] text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add address</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2" role="radiogroup" aria-label="Withdrawal address">
                {w.entries.map((e) => {
                  const cooling = isCooling(e.usableFrom)
                  const active = w.selected === e.id
                  return (
                    <label
                      key={e.id}
                      className={cn(
                        'p-3 rounded-2xl border text-xs flex items-start gap-3 transition-all',
                        cooling
                          ? 'border-slate-200 dark:border-white/[0.06] bg-slate-50/40 dark:bg-white/[0.015] opacity-65 cursor-not-allowed'
                          : active
                            ? 'border-[#f7a83b] bg-[#f7a83b]/10 ring-1 ring-[#f7a83b]/30 cursor-pointer'
                            : 'border-slate-200 dark:border-white/[0.08] bg-slate-50/60 dark:bg-white/[0.025] hover:border-slate-300 dark:hover:border-white/[0.16] cursor-pointer',
                      )}
                    >
                      <input
                        type="radio"
                        name="merchant-withdraw-destination"
                        className="mt-0.5 accent-[#f7a83b]"
                        disabled={cooling}
                        checked={active}
                        onChange={() => w.setSelected(e.id)}
                      />
                      <span className="min-w-0 flex-1 space-y-0.5">
                        {e.label && (
                          <span className="block font-semibold text-slate-900 dark:text-white">
                            {e.label}
                          </span>
                        )}
                        <span className="block break-all font-mono text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                          {e.address}
                        </span>
                        {cooling && (
                          <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            <Lock className="w-2.5 h-2.5" />
                            <span>Usable from {new Date(e.usableFrom).toLocaleString()}</span>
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
              className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <p className="font-bold text-slate-900 dark:text-white text-xs">
                  {withdrawalStatusLabel(w.receipt.status)}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono break-all">
                  {w.receipt.amount} USDT · fee {w.receipt.fee} · {w.receipt.address}
                </p>
              </div>
            </div>
          )}

          {/* Withdrawal Form */}
          <form
            className="space-y-4 pt-1"
            onSubmit={(ev) => {
              ev.preventDefault()
              w.submitWithdraw()
            }}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="merchant-withdraw-amount" className={labelBase}>
                  Withdrawal Amount (USDT)
                </label>
                {availableRaw && (
                  <button
                    type="button"
                    onClick={handleSetMax}
                    className="text-[11px] font-semibold text-amber-600 dark:text-[#f7a83b] hover:underline cursor-pointer tabular-nums"
                  >
                    Max: {grp2(dp2(availableRaw))}
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  id="merchant-withdraw-amount"
                  type="text"
                  inputMode="decimal"
                  value={w.amount}
                  onChange={(e) => w.setAmount(e.target.value)}
                  placeholder="0.00"
                  className={cn(inputBase, 'pr-16 font-semibold tabular-nums')}
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold tracking-wide text-slate-400 dark:text-slate-500">
                  USDT
                </span>
              </div>
              {w.amountError && (
                <p role="alert" className="flex items-center gap-1.5 text-[11px] font-medium text-rose-500 pt-0.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{w.amountError}</span>
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="merchant-withdraw-code" className={labelBase}>
                Code to authorize withdrawal
              </label>
              <div className="relative">
                <ShieldCheck className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-slate-500" />
                <input
                  id="merchant-withdraw-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  value={w.wCode}
                  onChange={(e) => w.setWCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit authenticator code"
                  className={cn(inputBase, 'pl-10 font-mono tabular-nums tracking-[0.22em] placeholder:font-sans placeholder:tracking-normal')}
                />
              </div>
            </div>

            {w.withdraw.isError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3 py-2.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{(w.withdraw.error as Error).message}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!w.canWithdraw}
              className="w-full h-11 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-bold text-xs shadow-lg shadow-amber-500/20 active:scale-[0.99] transition-all cursor-pointer disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-white/[0.06] dark:disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed disabled:active:scale-100"
            >
              {w.withdraw.isPending ? 'Submitting…' : 'Confirm USDT Withdrawal'}
            </button>
          </form>
        </>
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
  const [tab, setTab] = useState<'BANK' | 'CRYPTO'>('CRYPTO')
  // The desk's real balance. The header used to read a hardcoded 5,420 from
  // the browser-local store.
  const walletSnap = useQuery({
    queryKey: ['wallet'],
    queryFn: () => fetchWallet(),
    retry: false,
  })

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-[400px] bg-white dark:bg-[#0f1623] rounded-[24px] border border-slate-200/80 dark:border-white/[0.08] shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Send className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
                Withdraw &amp; Settle
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Available:{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {walletSnap.data?.wallet?.availableUsdt
                    ? `${grp2(walletSnap.data.wallet.availableUsdt)} USDT`
                    : '—'}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          <div className="flex p-1 rounded-xl bg-slate-100 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] gap-1">
            <button
              type="button"
              onClick={() => setTab('BANK')}
              role="tab"
              aria-selected={tab === 'BANK'}
              className={cn(
                'flex-1 h-9 px-2.5 rounded-lg font-semibold text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap',
                tab === 'BANK'
                  ? 'bg-white dark:bg-[#1b2435] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              )}
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span>Getting rupees</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('CRYPTO')}
              role="tab"
              aria-selected={tab === 'CRYPTO'}
              className={cn(
                'flex-1 h-9 px-2.5 rounded-lg font-semibold text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap',
                tab === 'CRYPTO'
                  ? 'bg-white dark:bg-[#1b2435] text-amber-700 dark:text-[#f7a83b] shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              )}
            >
              <UsdtLogo className="w-3.5 h-3.5 shrink-0" />
              <span>USDT Transfer</span>
            </button>
          </div>

          {tab === 'BANK' ? (
            /*
             * There is no INR payout to make, and this tab used to pretend
             * otherwise: a hardcoded 5,420 USDT balance, three invented bank
             * accounts, and a button that decremented a number in the
             * browser while no money moved anywhere.
             *
             * The platform never holds rupees (PRD §1, §16) — that is the
             * constraint the whole design follows from, not an unfinished
             * feature. Rupees move bank-to-bank between a customer and a
             * merchant; the platform records the UTR and moves the USDT.
             * So a desk converts USDT to rupees by *selling* it, and both
             * ways of doing that are live.
             */
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/25 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                The platform never holds rupees, so there is no INR payout it
                can send you. Your desk turns USDT into rupees in one of two
                ways, and both are live.
              </div>

              <Link
                to="/merchant/available-orders"
                onClick={onClose}
                className="block p-3.5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/60 dark:bg-white/[0.025] hover:border-blue-500/50 transition-colors"
              >
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Take buy orders
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-0.5">
                  A customer pays rupees straight into your bank and the
                  platform releases their USDT to you. This is how a desk
                  earns its spread.
                </p>
              </Link>

              <button
                type="button"
                onClick={() => setTab('CRYPTO')}
                className="w-full text-left p-3.5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/60 dark:bg-white/[0.025] hover:border-blue-500/50 transition-colors cursor-pointer"
              >
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Withdraw USDT on-chain
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-0.5">
                  Send it to your own allowlisted address and off-ramp it
                  wherever you already do. That is the USDT Transfer tab.
                </p>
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
  /** The merchant's own chosen payment method, on a SELL order only (below). */
  onConfirm: (paymentMethodId?: string) => void
  pending: boolean
  error: string | null
}) {
  // A SELL merchant pays out of their own account. On an ordinary sell the
  // engine ignores this (the customer's payee was already bound at
  // confirm) and defaults to the merchant's own `isDefault` method exactly
  // as it always has; on a QR pay sell it is the shop's PAYER row, and the
  // name on whichever method is chosen is the name the customer reads back
  // against the shop soundbox's announcement. The feed carries no flag
  // telling the two kinds of sell apart ahead of time (`FeedOrder` has no
  // QR signal), so this can only ever be an optional override, never a
  // required choice — a required one would gate every ordinary sell accept
  // behind an unexplained dropdown for a value the engine discards.
  const isSell = order?.side === 'SELL'
  const methodsQuery = useQuery({
    queryKey: ['payment-methods'],
    queryFn: fetchPaymentMethods,
    enabled: isSell && isOpen,
  })
  // `isSuccess`/`isError` kept apart from `methods.length === 0` on purpose:
  // "loaded, none saved" and "failed to load" both leave `data` undefined,
  // but only the first should read as "nothing to offer" — the second gets
  // its own notice rather than silently vanishing.
  //
  // `['payment-methods']` is also queried unconditionally elsewhere on this
  // page (`PayeeRequiredBanner`), so this observer can see that query's
  // cached state even while its own `enabled` is false — normalize to an
  // array defensively rather than trust the cache's shape.
  const methods = Array.isArray(methodsQuery.data) ? methodsQuery.data : []
  const methodsLoaded = isSell && methodsQuery.isSuccess
  const [selectedMethodId, setSelectedMethodId] = useState('')

  useEffect(() => {
    setSelectedMethodId('')
  }, [order?.orderId])

  // Pre-select the merchant's own default once it loads — this is what the
  // server will use if the choice is left alone, so the dropdown should
  // show the truth rather than a blank that implies nothing is chosen.
  useEffect(() => {
    if (!methodsLoaded || selectedMethodId) return
    const def = methods.find((m) => m.isDefault)
    if (def) setSelectedMethodId(def.id)
  }, [methodsLoaded, methods, selectedMethodId])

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

          {isSell && methodsLoaded && methods.length > 0 && (
            <div className="space-y-1.5">
              <label htmlFor="accept-payment-method" className="text-[11px] font-bold text-slate-500 block">
                Pay from
              </label>
              <p className="text-[10px] text-slate-400 -mt-1">
                Used only if this turns out to be a payment you make yourself — ignored otherwise.
              </p>
              <select
                id="accept-payment-method"
                value={selectedMethodId}
                onChange={(e) => setSelectedMethodId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
              >
                {methods.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} · {methodDetails(m)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {isSell && methodsQuery.isError && (
            <p className="text-[11px] text-slate-500">
              Could not load your payment methods — your default on file will be used.
            </p>
          )}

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
            onClick={() => onConfirm(selectedMethodId || undefined)}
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

