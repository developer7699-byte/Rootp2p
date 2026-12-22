import { useEffect, useState } from 'react'
import {
  X,
  Smartphone,
  Zap,
  Tv,
  Globe,
  Droplet,
  Flame,
  Car,
  Gamepad2,
  CheckCircle2,
  ArrowRight,
  CreditCard,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DemoBadge } from '@/components/ui/DemoBadge'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

interface BillPaymentModalProps {
  isOpen: boolean
  onClose: () => void
  /** 'creditcard' has no tab of its own in this demo modal — it opens with
   *  none preselected, which is more honest than the old behaviour of
   *  labelling a credit card bill as a mobile recharge. */
  initialCategory?: 'gaming' | 'recharge' | 'electricity' | 'dth' | 'broadband' | 'gas' | 'water' | 'fastag' | 'creditcard'
  onPaymentSuccess?: (amountInr: number, usdtAmount: number) => void
}

export function BillPaymentModal({
  isOpen,
  onClose,
  initialCategory = 'electricity',
  onPaymentSuccess,
}: BillPaymentModalProps) {
  const [activeCat, setActiveCat] = useState<string>(initialCategory)
  const [operator, setOperator] = useState(initialCategory === 'gaming' ? 'Free Fire MAX (Diamonds)' : 'BESCOM (Karnataka)')
  const [consumerId, setConsumerId] = useState(initialCategory === 'gaming' ? '2948102948' : '')
  const [amount, setAmount] = useState(initialCategory === 'gaming' ? '240' : '499')
  const [isProcessing, setIsProcessing] = useState(false)
  const [receipt, setReceipt] = useState<{ id: string; time: string } | null>(null)

  const categories = [
    { id: 'electricity', label: 'Electricity', icon: Zap },
    { id: 'broadband', label: 'Broadband', icon: Globe },
    { id: 'gas', label: 'Piped Gas', icon: Flame },
    { id: 'water', label: 'Water Bill', icon: Droplet },
    { id: 'fastag', label: 'FASTag', icon: Car },
    { id: 'creditcard', label: 'Credit Card', icon: CreditCard },
    { id: 'gaming', label: 'Game Topup', icon: Gamepad2 },
    { id: 'recharge', label: 'Mobile', icon: Smartphone },
    { id: 'dth', label: 'DTH TV', icon: Tv },
  ] as const

  const operatorsByCat: Record<string, string[]> = {
    gaming: [
      'Free Fire MAX (Diamonds)',
      'BGMI (Battlegrounds Mobile India - UC)',
      'Google Play Redeem Code',
      'Call of Duty: Mobile (CP)',
      'Roblox (Robux Gift Card)',
    ],
    recharge: ['Jio', 'Airtel', 'Vi (Vodafone Idea)', 'BSNL'],
    electricity: ['BESCOM (Karnataka)', 'Adani Electricity (Mumbai)', 'Tata Power (Delhi)', 'PSPCL (Punjab)'],
    dth: ['Tata Play (Sky)', 'Airtel Digital TV', 'Dish TV', 'Sun Direct'],
    broadband: ['JioFiber', 'Airtel Xstream', 'ACT Fibernet', 'Hathway'],
    gas: ['Mahanagar Gas (MGL)', 'Indraprastha Gas (IGL)', 'Gujarat Gas', 'Adani Total Gas'],
    water: ['Delhi Jal Board', 'Bangalore BWSSB', 'MCGM Mumbai', 'Hyderabad HMWSSB'],
    fastag: ['Paytm Payments Bank', 'ICICI Bank FASTag', 'SBI FASTag', 'HDFC Bank FASTag'],
    creditcard: ['HDFC Bank Card', 'SBI Card', 'ICICI Bank Card', 'Axis Bank Card'],
  }

  useEffect(() => {
    if (!isOpen) return
    setActiveCat(initialCategory)
    const ops = operatorsByCat[initialCategory] || []
    if (ops.length > 0) setOperator(ops[0])
    setReceipt(null)
  }, [isOpen, initialCategory])

  if (!isOpen) return null

  const quickPacksRecharge = [
    { inr: '199', desc: '1.5GB/day · 28 Days' },
    { inr: '299', desc: '2GB/day + 5G · 28 Days' },
    { inr: '719', desc: '1.5GB/day · 84 Days' },
    { inr: '999', desc: 'Unlimited 5G · 84 Days' },
  ]

  /* Game Topup mixes two delivery models. Diamonds, UC and CP are credited
   * straight to a player account, so one has to be identified. Google Play and
   * Roblox hand back a redeem code instead — there is no account in the loop
   * and so no UID to ask for. Both the identifier field and the quick packs
   * turn on this, so it is decided once rather than per-widget. */
  const isRedeemCode = operator.includes('Google Play') || operator.includes('Roblox')
  const needsIdentifier = activeCat !== 'gaming' || !isRedeemCode

  const quickPacksGaming = operator.includes('Free Fire')
    ? [
        { inr: '80', desc: '100 💎 Diamonds' },
        { inr: '160', desc: 'Weekly Pass ⚡' },
        { inr: '240', desc: '310 💎 Diamonds' },
        { inr: '400', desc: '520 💎 Diamonds' },
        { inr: '800', desc: '1060 💎 Diamonds' },
        { inr: '1600', desc: '2180 💎 Diamonds' },
      ]
    : operator.includes('BGMI')
    ? [
        { inr: '75', desc: '60 UC Pack' },
        { inr: '380', desc: '325 UC Pack' },
        { inr: '750', desc: '660 UC Royale' },
        { inr: '1900', desc: '1800 UC Pack' },
      ]
    : isRedeemCode
    ? [
        { inr: '100', desc: 'Instant Code' },
        { inr: '250', desc: 'Instant Code' },
        { inr: '500', desc: 'Instant Code' },
        { inr: '1000', desc: 'Instant Code' },
      ]
    : [
        { inr: '80', desc: '80 CP Pack' },
        { inr: '400', desc: '420 CP Pack' },
        { inr: '800', desc: '880 CP Pack' },
        { inr: '2000', desc: '2400 CP Pack' },
      ]

  const rate = 91.5 // 1 USDT = ~91.5 INR
  const usdtEquivalent = (parseFloat(amount || '0') / rate).toFixed(2)

  const handlePay = () => {
    setIsProcessing(true)
    setTimeout(() => {
      setIsProcessing(false)
      const rec = {
        id: `TXN-${Math.floor(100000 + Math.random() * 900000)}`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }
      setReceipt(rec)
      if (onPaymentSuccess) {
        onPaymentSuccess(parseFloat(amount), parseFloat(usdtEquivalent))
      }
    }, 1200)
  }

  const handleReset = () => {
    setReceipt(null)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#050814]/75 backdrop-blur-md animate-in fade-in duration-200">
      <div
        className="w-full max-w-[390px] bg-white dark:bg-[#0B0F1A] rounded-[26px] border border-slate-200 dark:border-[#1E2D45] shadow-2xl shadow-indigo-950/30 overflow-hidden flex flex-col max-h-[88%]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-slate-100 dark:border-[#1E2D45] bg-gradient-to-r from-indigo-500/[0.06] via-transparent to-transparent flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-[#6366F1] to-[#4F46E5] text-[#FFD23F] flex items-center justify-center font-bold shrink-0 shadow-md shadow-indigo-500/25">
              <Zap className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm font-black text-slate-900 dark:text-white truncate tracking-tight">
                  BBPS Utility Preview
                </h3>
                <DemoBadge />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Out-of-v1 preview · Mobile &amp; DTH are live
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-[#131B2E] border border-slate-200/80 dark:border-[#1E2D45] flex items-center justify-center text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-indigo-400/50 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {receipt ? (
          /* Success Receipt */
          <div className="p-6 text-center space-y-4 my-auto">
            <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-500 dark:text-emerald-400 flex items-center justify-center mx-auto ring-8 ring-emerald-500/10">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 rounded-full">
                Payment Successful
              </span>
              <h4 className="text-2xl font-black text-slate-900 dark:text-white mt-2.5 tabular-nums">
                ₹{amount}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Deducted: {usdtEquivalent} USDT from wallet
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200/80 dark:border-[#1E2D45] text-left text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Service</span>
                <span className="font-bold text-slate-900 dark:text-white capitalize">{activeCat}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Operator</span>
                <span className="font-bold text-slate-900 dark:text-white">{operator}</span>
              </div>
              {needsIdentifier && (
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Consumer No</span>
                  <span className="tabular-nums font-bold text-slate-900 dark:text-white">{consumerId}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Ref ID</span>
                <span className="tabular-nums font-semibold text-slate-700 dark:text-slate-300">{receipt.id}</span>
              </div>
            </div>

            <Button
              onClick={handleReset}
              className="w-full py-2.5 rounded-2xl font-black bg-gradient-to-r from-[#FFD23F] to-[#FF9500] hover:brightness-105 text-slate-950 shadow-md shadow-amber-500/20"
            >
              Done
            </Button>
          </div>
        ) : (
          /* Payment Form */
          <div className="p-4 space-y-4 overflow-y-auto">
            {/* Category horizontal scroll bar */}
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-2">
                Select Service
              </label>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {categories.map((c) => {
                  const Icon = c.icon
                  const isActive = activeCat === c.id
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setActiveCat(c.id)
                        const ops = operatorsByCat[c.id] || []
                        if (ops.length > 0) setOperator(ops[0])
                      }}
                      className={cn(
                        'flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold shrink-0 transition-all cursor-pointer border',
                        isActive
                          ? 'bg-gradient-to-r from-[#6366F1] to-[#4F46E5] text-white border-indigo-400/50 shadow-md shadow-indigo-500/25'
                          : 'bg-slate-100 dark:bg-[#0E1626] text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-[#1E2D45] hover:border-indigo-500/50'
                      )}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{c.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Operator Dropdown */}
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1.5">
                Biller / Operator
              </label>
              <select
                value={operator}
                onChange={(e) => setOperator(e.target.value)}
                className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200 dark:border-[#1E2D45] text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500/60"
              >
                {(operatorsByCat[activeCat] || []).map((op) => (
                  <option key={op} value={op} className="bg-white dark:bg-[#0E1626] text-slate-900 dark:text-white">
                    {op}
                  </option>
                ))}
              </select>
            </div>

            {/* Consumer ID / Phone / UID — absent for redeem codes, which are
                delivered to the buyer rather than credited to an account. */}
            {needsIdentifier ? (
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1.5">
                  {activeCat === 'gaming'
                    ? 'Player UID / Character ID'
                    : activeCat === 'recharge'
                    ? 'Mobile Number'
                    : 'Consumer / Account Number'}
                </label>
                <Input
                  type="text"
                  value={consumerId}
                  onChange={(e) => setConsumerId(e.target.value)}
                  placeholder={
                    activeCat === 'gaming'
                      ? 'Enter Game UID (e.g. 294819204)'
                      : activeCat === 'recharge'
                      ? '10-digit mobile'
                      : 'Consumer ID'
                  }
                  className="rounded-xl text-xs tabular-nums font-bold bg-slate-50 dark:bg-[#0E1626] border-slate-200 dark:border-[#1E2D45] focus-visible:ring-indigo-500/40"
                />
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200/80 dark:border-[#1E2D45]">
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  No game ID needed — the code is delivered to you after payment,
                  and you redeem it yourself.
                </p>
              </div>
            )}

            {/* Amount */}
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1.5">
                {activeCat === 'gaming' ? 'Top-up Package Amount (₹ INR)' : 'Bill Amount (₹ INR)'}
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#FFD23F] font-black text-xs">
                  ₹
                </span>
                <Input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Amount"
                  className="pl-7 rounded-xl text-xs tabular-nums font-bold bg-slate-50 dark:bg-[#0E1626] border-slate-200 dark:border-[#1E2D45] focus-visible:ring-indigo-500/40"
                />
              </div>

              {/* Quick Packs for Gaming or Recharge */}
              {(activeCat === 'gaming' || activeCat === 'recharge') && (
                <div className="grid grid-cols-2 gap-1.5 mt-2">
                  {(activeCat === 'gaming' ? quickPacksGaming : quickPacksRecharge).map((p) => (
                    <button
                      key={p.inr + p.desc}
                      type="button"
                      onClick={() => setAmount(p.inr)}
                      className={cn(
                        'p-2.5 rounded-xl border text-left text-[11px] transition-all cursor-pointer',
                        amount === p.inr
                          ? 'border-indigo-500/80 bg-indigo-500/15 text-slate-900 dark:text-white font-extrabold shadow-xs'
                          : 'border-slate-200 dark:border-[#1E2D45] bg-slate-50/70 dark:bg-[#0E1626] hover:border-indigo-500/40'
                      )}
                    >
                      <span className="font-extrabold text-slate-900 dark:text-white block tabular-nums">
                        ₹{p.inr}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 block truncate">{p.desc}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* USDT Conversion Banner */}
            <div className="p-3.5 rounded-2xl bg-[#FFD23F]/10 border border-[#FFD23F]/30 flex items-center justify-between text-xs">
              <div>
                <span className="text-slate-600 dark:text-slate-300 block text-[10px] font-medium">
                  Estimated USDT Deducted
                </span>
                <span className="text-sm font-black text-[#b45309] dark:text-[#FFD23F] tabular-nums">
                  {usdtEquivalent} USDT
                </span>
              </div>
              <div className="text-right text-[10px] text-slate-500 dark:text-slate-400 tabular-nums font-medium">
                1 USDT ≈ ₹{rate}
              </div>
            </div>

            {/* Submit CTA */}
            <Button
              onClick={handlePay}
              disabled={isProcessing || !amount || parseFloat(amount) <= 0}
              className="w-full py-3 rounded-2xl font-black bg-gradient-to-r from-[#FFD23F] to-[#FF9500] hover:brightness-105 text-slate-950 shadow-lg shadow-amber-500/20 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isProcessing ? (
                <span>Authorizing USDT Escrow...</span>
              ) : (
                <>
                  <span>Pay ₹{amount || 0} with USDT</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

