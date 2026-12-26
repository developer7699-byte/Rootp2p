import { useEffect, useState } from 'react'
import { X, Copy, Check, ShieldCheck, ArrowDownLeft } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { QRCodeSVG } from 'qrcode.react'
import { fetchAddress, networkLabel } from '../wallet-adapter'

interface DepositModalProps {
  isOpen: boolean
  onClose: () => void
  onDepositSuccess?: (amount: number) => void
}

/**
 * The deposit address, from the engine.
 *
 * This modal used to render a hardcoded BEP-20 address with a copy button
 * and a decorative QR beside it. Nobody holds the key to that address, so
 * every deposit made from this screen was lost — on mainnet that is customer
 * money, permanently. The address now comes from `GET /wallet/address`, which
 * is the account's own derived address and the only one the deposit watcher
 * scans, and the QR encodes that same string rather than a drawing of one.
 *
 * When the read has not answered, or refuses, the screen shows **no address
 * at all**. A placeholder on a deposit screen is not a loading state.
 */
export function DepositModal({ isOpen, onClose }: DepositModalProps) {
  const [copied, setCopied] = useState(false)
  const [showFullAddress, setShowFullAddress] = useState(false)
  const addr = useQuery({
    queryKey: ['address'],
    queryFn: () => fetchAddress(),
    enabled: isOpen,
    retry: false,
  })
  const address = addr.data?.address ?? null
  const net = networkLabel(addr.data?.network)

  useEffect(() => {
    if (!isOpen) setShowFullAddress(false)
  }, [isOpen])

  if (!isOpen) return null

  const handleCopy = () => {
    if (!address) return
    navigator.clipboard?.writeText(address)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className="w-full max-w-[360px] bg-white dark:bg-[#121829] rounded-[28px] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85%]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-400/20 text-[#f7a83b] flex items-center justify-center font-black">
              <ArrowDownLeft className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                Deposit USDT ({net})
              </h3>
              <p className="text-[10px] text-slate-400 font-medium">
                BNB Smart Chain · Zero deposit fee
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-800 dark:hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 overflow-y-auto">
          {/* Exclusive BEP20 Network Badge Card */}
          <div className="p-2.5 rounded-2xl bg-gradient-to-r from-amber-400/15 via-yellow-400/10 to-orange-400/10 border border-amber-400/25 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#f7a83b] text-slate-950 flex items-center justify-center font-black text-xs shadow-xs">
                ⚡
              </div>
              <div>
                <span className="text-xs font-black text-slate-900 dark:text-white block">
                  BNB Smart Chain ({net})
                </span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium block">
                  Official USDT Contract · Fastest Rail
                </span>
              </div>
            </div>
            <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
              Active
            </span>
          </div>

          {/* QR Code Container */}
          <div className="flex flex-col items-center justify-center p-3.5 bg-slate-50 dark:bg-slate-800/30 rounded-2xl border border-slate-100 dark:border-slate-800/80">
            <div className="w-34 h-34 bg-white p-2.5 rounded-2xl shadow-sm flex items-center justify-center border border-slate-200/80">
              {address ? (
                <QRCodeSVG value={address} size={120} level="M" />
              ) : (
                <span className="text-[10px] text-slate-400 font-bold text-center px-2">
                  {addr.isError ? 'No address to show' : 'Loading your address…'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 font-bold mt-2 flex items-center gap-1">
              <span>Scan to deposit USDT ({net})</span>
            </p>
          </div>

          {/* Address Bar */}
          <div>
            <div className="flex items-center justify-between text-xs text-slate-400 font-medium mb-1">
              <span>{net} Deposit Address:</span>
              <span className="text-[#f7a83b] font-black">{net}</span>
            </div>
            <div className="relative">
              {address && showFullAddress && (
                <div
                  role="tooltip"
                  className="absolute left-0 right-0 bottom-[calc(100%+6px)] z-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] px-2.5 py-2 shadow-lg"
                >
                  <p className="text-[10px] min-[380px]:text-[11px] leading-snug font-mono font-bold text-slate-800 dark:text-slate-100 break-all select-all">
                    {address}
                  </p>
                </div>
              )}
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                {address ? (
                  <button
                    type="button"
                    aria-label="Show full deposit address"
                    aria-expanded={showFullAddress}
                    onClick={() => setShowFullAddress((open) => !open)}
                    className="min-w-0 flex-1 text-left text-xs font-mono font-bold text-slate-800 dark:text-slate-200 truncate pr-2 cursor-pointer"
                  >
                    {address}
                  </button>
                ) : (
                  <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 truncate pr-2">
                    {addr.isError
                      ? 'Could not load your deposit address'
                      : 'Loading…'}
                  </span>
                )}
                {address && (
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="shrink-0 p-1.5 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-amber-500 shadow-xs transition-colors flex items-center gap-1 text-[11px] font-bold cursor-pointer active:scale-95"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied!' : 'Copy'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Network Safety Tip */}
          <div className="p-3 rounded-2xl bg-amber-400/10 border border-amber-400/20 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-[#f7a83b] shrink-0 mt-0.5 stroke-[2.2]" />
            <p className="leading-snug">
              Deposit strictly <strong>USDT via BNB Smart Chain ({net})</strong>. Any other asset sent to this address may be permanently lost. It credits after 15 confirmations.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
