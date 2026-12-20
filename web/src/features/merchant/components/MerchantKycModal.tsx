import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  X,
  CreditCard,
  Fingerprint,
  Upload,
  CheckCircle2,
  ShieldCheck,
  Sparkles,
  FileText,
  ArrowRight,
  Lock,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PLATFORM_NAME } from '@/lib/brand'
import { cn } from '@/lib/utils'

type DocTab = 'pan' | 'aadhaar'

export type MerchantKycModalProps = {
  open: boolean
  deskName?: string
  ownerName?: string
  onClose: () => void
}

function formatPan(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 10)
}

function formatAadhaar(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 12)
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ')
}

function maskPreviewAadhaar(formatted: string): string {
  if (!formatted.trim()) return '••••  ••••  ••••'
  const raw = formatted.replace(/\s/g, '').padEnd(12, '•')
  return `${raw.slice(0, 4)}  ${raw.slice(4, 8)}  ${raw.slice(8, 12)}`
}

/**
 * Optional, closable PAN & Aadhaar verification card modal shown after a new
 * merchant finishes onboarding.
 *
 * Purely presentational right now: nothing is uploaded to the backend and
 * closing or submitting this card has zero effect on merchant capabilities,
 * desk status, or P2P eligibility.
 */
export function MerchantKycModal({
  open,
  ownerName,
  onClose,
}: MerchantKycModalProps) {
  const [activeTab, setActiveTab] = useState<DocTab>('pan')
  const [panNumber, setPanNumber] = useState('')
  const [aadhaarNumber, setAadhaarNumber] = useState('')
  const [panFile, setPanFile] = useState<string | null>(null)
  const [aadhaarFile, setAadhaarFile] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)

  const panInputRef = useRef<HTMLInputElement>(null)
  const aadhaarInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (open) {
      setSubmitted(false)
    }
  }, [open])

  const panDigitsOk = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panNumber)
  const aadhaarDigitsOk = aadhaarNumber.replace(/\D/g, '').length === 12
  const panReady = Boolean(panNumber || panFile)
  const aadhaarReady = Boolean(aadhaarNumber || aadhaarFile)

  const handleFilePick = (
    tab: DocTab,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (tab === 'pan') setPanFile(file.name)
    else setAadhaarFile(file.name)
  }

  const handleSave = () => {
    setSubmitted(true)
    window.setTimeout(() => {
      onClose()
    }, 1100)
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="merchant-kyc-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-md"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 14 }}
            transition={{ type: 'spring', stiffness: 320, damping: 26 }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-[380px] sm:max-w-lg max-h-[92%] flex flex-col rounded-[28px] sm:rounded-[32px] bg-white dark:bg-[#0f1526] border border-slate-200/90 dark:border-slate-800 shadow-[0_30px_90px_rgba(15,23,42,0.45)] overflow-hidden"
          >
            {/* Ambient background glow */}
            <div className="absolute -top-24 -left-24 w-60 h-60 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none" />
            <div className="absolute -top-20 -right-20 w-56 h-56 rounded-full bg-amber-400/20 blur-3xl pointer-events-none" />

            {/* Sticky Top Header */}
            <div className="relative z-10 shrink-0 px-4 pt-4 pb-2.5 sm:px-6 sm:pt-5 sm:pb-3 border-b border-slate-100 dark:border-slate-800/80 flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9.5px] sm:text-[10px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-700 dark:text-[#f7a83b] border border-amber-500/30">
                  <Sparkles className="w-3 h-3 shrink-0" />
                  <span>Merchant Verification · Optional</span>
                </div>
                <h2
                  id="merchant-kyc-title"
                  className="text-lg sm:text-xl font-black tracking-tight text-slate-900 dark:text-white leading-tight break-words"
                >
                  Welcome to {PLATFORM_NAME}
                </h2>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  Add your <strong className="text-slate-700 dark:text-slate-200">PAN card</strong> and{' '}
                  <strong className="text-slate-700 dark:text-slate-200">Aadhaar number</strong> when ready.
                  Your desk is already active.
                </p>
              </div>

              {/* Close button */}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close KYC verification modal"
                className="shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-slate-100/90 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/20 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Middle Content */}
            <div className="relative z-10 flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 py-3.5 sm:px-6 sm:py-4 space-y-4">
              {/* Creative animated 3D stacked card stage */}
              <div className="relative h-40 sm:h-48 flex items-center justify-center [perspective:1100px] select-none">
                {/* Floating ambient ring */}
                <motion.div
                  aria-hidden="true"
                  animate={{ rotate: 360 }}
                  transition={{ duration: 24, repeat: Infinity, ease: 'linear' }}
                  className="absolute w-52 h-52 rounded-full border border-dashed border-indigo-400/25 dark:border-amber-400/20 pointer-events-none"
                />

                {/* PAN CARD */}
                <motion.button
                  type="button"
                  onClick={() => setActiveTab('pan')}
                  aria-label="Preview PAN card"
                  animate={
                    activeTab === 'pan'
                      ? {
                          x: 0,
                          y: 0,
                          scale: 1,
                          rotate: -1,
                          rotateY: 0,
                          zIndex: 20,
                          opacity: 1,
                        }
                      : {
                          x: 34,
                          y: -14,
                          scale: 0.86,
                          rotate: 7,
                          rotateY: -12,
                          zIndex: 10,
                          opacity: 0.72,
                        }
                  }
                  whileHover={{ scale: activeTab === 'pan' ? 1.02 : 0.9 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 22 }}
                  className="absolute w-[252px] sm:w-[305px] h-[148px] sm:h-[176px] rounded-2xl text-left p-3.5 sm:p-4 text-white overflow-hidden shadow-[0_22px_50px_rgba(37,99,235,0.38)] border border-sky-200/40 cursor-pointer bg-gradient-to-br from-[#1d4ed8] via-[#2563eb] to-[#4338ca]"
                >
                  {/* Holographic sweep */}
                  {activeTab === 'pan' && (
                    <motion.div
                      aria-hidden="true"
                      animate={{ x: ['-120%', '220%'] }}
                      transition={{ duration: 2.8, repeat: Infinity, repeatDelay: 1.8, ease: 'easeInOut' }}
                      className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent skew-x-[-20deg] pointer-events-none"
                    />
                  )}
                  {/* Laser scan beam */}
                  {activeTab === 'pan' && (
                    <motion.div
                      aria-hidden="true"
                      animate={{ y: [0, 150, 0] }}
                      transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                      className="absolute inset-x-0 top-2 h-[2px] bg-gradient-to-r from-transparent via-cyan-300 to-transparent shadow-[0_0_12px_#67e8f9] opacity-80 pointer-events-none"
                    />
                  )}

                  {/* Decorative emblem circles */}
                  <div className="absolute -bottom-8 -right-8 w-28 h-28 rounded-full bg-cyan-300/15 blur-xl pointer-events-none" />

                  <div className="relative z-10 flex flex-col justify-between h-full">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-[9px] font-bold tracking-[0.18em] uppercase text-sky-100/90">
                          Income Tax Department
                        </p>
                        <p className="text-[11px] font-black tracking-wide text-white">
                          GOVT. OF INDIA · PAN
                        </p>
                      </div>
                      <motion.div
                        animate={{ rotate: activeTab === 'pan' ? [0, 8, -8, 0] : 0 }}
                        transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 border border-white/25 backdrop-blur-sm"
                      >
                        <CreditCard className="h-4 w-4 text-sky-100" />
                      </motion.div>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[9px] uppercase tracking-widest text-sky-100/75">
                        Permanent Account Number
                      </p>
                      <p className="font-mono text-base sm:text-xl font-black tracking-[0.16em] text-white drop-shadow-sm">
                        {panNumber ? panNumber.padEnd(10, '•') : 'ABCDE •••• F'}
                      </p>
                    </div>

                    <div className="flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[8px] uppercase tracking-widest text-sky-100/70">
                          Account Holder
                        </p>
                        <p className="text-[11px] font-bold truncate">
                          {ownerName || 'Merchant Partner'}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 px-2 py-0.5 rounded-full text-[9px] font-black border backdrop-blur-sm',
                          panFile || panDigitsOk
                            ? 'bg-emerald-400/25 border-emerald-200/50 text-emerald-100'
                            : 'bg-white/15 border-white/25 text-sky-100',
                        )}
                      >
                        {panFile ? 'File Ready' : panDigitsOk ? 'Valid Format' : 'Preview'}
                      </span>
                    </div>
                  </div>
                </motion.button>

                {/* AADHAAR CARD */}
                <motion.button
                  type="button"
                  onClick={() => setActiveTab('aadhaar')}
                  aria-label="Preview Aadhaar card"
                  animate={
                    activeTab === 'aadhaar'
                      ? {
                          x: 0,
                          y: 0,
                          scale: 1,
                          rotate: 1,
                          rotateY: 0,
                          zIndex: 20,
                          opacity: 1,
                        }
                      : {
                          x: -34,
                          y: -14,
                          scale: 0.86,
                          rotate: -7,
                          rotateY: 12,
                          zIndex: 10,
                          opacity: 0.72,
                        }
                  }
                  whileHover={{ scale: activeTab === 'aadhaar' ? 1.02 : 0.9 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 22 }}
                  className="absolute w-[252px] sm:w-[305px] h-[148px] sm:h-[176px] rounded-2xl text-left overflow-hidden shadow-[0_22px_50px_rgba(245,158,11,0.3)] border border-amber-300/60 dark:border-amber-400/40 cursor-pointer bg-gradient-to-br from-[#fffaf0] via-white to-[#ecfdf5] dark:from-[#1b1929] dark:via-[#171e30] dark:to-[#11241f] text-slate-900 dark:text-white"
                >
                  {/* Tricolour ribbon */}
                  <div className="h-2 w-full bg-gradient-to-r from-[#ff9933] via-white to-[#138808]" />

                  {/* Holographic sweep */}
                  {activeTab === 'aadhaar' && (
                    <motion.div
                      aria-hidden="true"
                      animate={{ x: ['-120%', '220%'] }}
                      transition={{ duration: 2.8, repeat: Infinity, repeatDelay: 1.8, ease: 'easeInOut' }}
                      className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-amber-300/25 to-transparent skew-x-[-20deg] pointer-events-none"
                    />
                  )}
                  {/* Laser scan beam */}
                  {activeTab === 'aadhaar' && (
                    <motion.div
                      aria-hidden="true"
                      animate={{ y: [0, 148, 0] }}
                      transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                      className="absolute inset-x-0 top-3 h-[2px] bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_10px_#34d399] opacity-80 pointer-events-none"
                    />
                  )}

                  <div className="relative z-10 p-3.5 sm:p-4 pt-2.5 sm:pt-3 flex flex-col justify-between h-[calc(100%-8px)]">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-[9px] font-bold tracking-[0.16em] uppercase text-amber-600 dark:text-amber-400">
                          Unique Identification
                        </p>
                        <p className="text-[11px] font-black tracking-wide text-slate-900 dark:text-white">
                          GOVT. OF INDIA · AADHAAR
                        </p>
                      </div>
                      <motion.div
                        animate={{ scale: activeTab === 'aadhaar' ? [1, 1.08, 1] : 1 }}
                        transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                      >
                        <Fingerprint className="h-4 w-4" />
                      </motion.div>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[9px] uppercase tracking-widest text-slate-500 dark:text-slate-400">
                        12-Digit Aadhaar Number
                      </p>
                      <p className="font-mono text-base sm:text-xl font-black tracking-[0.12em] text-slate-900 dark:text-white">
                        {maskPreviewAadhaar(aadhaarNumber)}
                      </p>
                    </div>

                    <div className="flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[8px] uppercase tracking-widest text-slate-500 dark:text-slate-400">
                          Desk Owner
                        </p>
                        <p className="text-[11px] font-bold truncate">
                          {ownerName || 'Merchant Partner'}
                        </p>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 px-2 py-0.5 rounded-full text-[9px] font-black border',
                          aadhaarFile || aadhaarDigitsOk
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 border-amber-500/35 text-amber-700 dark:text-amber-300',
                        )}
                      >
                        {aadhaarFile
                          ? 'File Ready'
                          : aadhaarDigitsOk
                            ? 'Valid Format'
                            : 'Preview'}
                      </span>
                    </div>
                  </div>
                </motion.button>
              </div>

              {/* Submitted confirmation state */}
              <AnimatePresence mode="wait">
                {submitted ? (
                  <motion.div
                    key="submitted"
                    initial={{ opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-5 text-center space-y-2"
                  >
                    <motion.div
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={{ type: 'spring', stiffness: 400, damping: 18 }}
                      className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30"
                    >
                      <CheckCircle2 className="h-6 w-6" />
                    </motion.div>
                    <p className="text-sm font-black text-slate-900 dark:text-white">
                      Saved locally as preview
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Opening your Merchant Dashboard…
                    </p>
                  </motion.div>
                ) : (
                  <motion.div
                    key="form"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="space-y-4"
                  >
                    {/* Segmented Switcher */}
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/70">
                      {(
                        [
                          { id: 'pan', label: 'PAN Card', icon: CreditCard, done: panReady },
                          { id: 'aadhaar', label: 'Aadhaar Card', icon: Fingerprint, done: aadhaarReady },
                        ] as const
                      ).map(({ id, label, icon: Icon, done }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setActiveTab(id)}
                          className={cn(
                            'relative flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer',
                            activeTab === id
                              ? 'bg-white dark:bg-[#0f1526] text-slate-900 dark:text-white shadow-sm'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200',
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>{label}</span>
                          {done && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                        </button>
                      ))}
                    </div>

                    {/* Active tab inputs */}
                    <AnimatePresence mode="wait">
                      {activeTab === 'pan' ? (
                        <motion.div
                          key="pan-fields"
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 10 }}
                          transition={{ duration: 0.18 }}
                          className="space-y-3"
                        >
                          <div className="space-y-1">
                            <label
                              htmlFor="merchant-pan-input"
                              className="text-[11px] font-bold text-slate-600 dark:text-slate-300"
                            >
                              PAN Number
                            </label>
                            <Input
                              id="merchant-pan-input"
                              value={panNumber}
                              onChange={(e) => setPanNumber(formatPan(e.target.value))}
                              placeholder="ABCDE1234F"
                              maxLength={10}
                              className="h-10 font-mono uppercase tracking-widest rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500"
                            />
                          </div>

                          <input
                            ref={panInputRef}
                            type="file"
                            accept="image/*,.pdf"
                            className="hidden"
                            onChange={(e) => handleFilePick('pan', e)}
                          />
                          <button
                            type="button"
                            onClick={() => panInputRef.current?.click()}
                            className="w-full flex items-center justify-between gap-3 p-3 rounded-2xl border-2 border-dashed border-sky-300/80 dark:border-sky-500/35 bg-sky-50/70 dark:bg-sky-500/5 hover:bg-sky-50 dark:hover:bg-sky-500/10 transition cursor-pointer text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                                {panFile ? <FileText className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                  {panFile ?? 'Upload PAN card (Image or PDF)'}
                                </p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {panFile ? 'Click to replace file' : 'Local preview only — not uploaded yet'}
                                </p>
                              </div>
                            </div>
                            <ArrowRight className="h-4 w-4 text-sky-500 shrink-0" />
                          </button>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="aadhaar-fields"
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.18 }}
                          className="space-y-3"
                        >
                          <div className="space-y-1">
                            <label
                              htmlFor="merchant-aadhaar-input"
                              className="text-[11px] font-bold text-slate-600 dark:text-slate-300"
                            >
                              Aadhaar Number
                            </label>
                            <Input
                              id="merchant-aadhaar-input"
                              inputMode="numeric"
                              value={aadhaarNumber}
                              onChange={(e) => setAadhaarNumber(formatAadhaar(e.target.value))}
                              placeholder="1234 5678 9012"
                              maxLength={14}
                              className="h-10 font-mono tracking-widest rounded-xl bg-slate-50 dark:bg-[#0c101d] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500"
                            />
                          </div>

                          <input
                            ref={aadhaarInputRef}
                            type="file"
                            accept="image/*,.pdf"
                            className="hidden"
                            onChange={(e) => handleFilePick('aadhaar', e)}
                          />
                          <button
                            type="button"
                            onClick={() => aadhaarInputRef.current?.click()}
                            className="w-full flex items-center justify-between gap-3 p-3 rounded-2xl border-2 border-dashed border-amber-300/80 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/5 hover:bg-amber-50 dark:hover:bg-amber-500/10 transition cursor-pointer text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                {aadhaarFile ? <FileText className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                  {aadhaarFile ?? 'Upload Aadhaar card (Image or PDF)'}
                                </p>
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {aadhaarFile ? 'Click to replace file' : 'Local preview only — not uploaded yet'}
                                </p>
                              </div>
                            </div>
                            <ArrowRight className="h-4 w-4 text-amber-500 shrink-0" />
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {/* Honest capability notice */}
                    <div className="flex items-start gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                      <p className="leading-snug">
                        This does <strong>not</strong> restrict your merchant capabilities right now.
                        You can skip and close this card anytime.
                      </p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Sticky Bottom Actions Footer (Always visible on all screen heights) */}
            {!submitted && (
              <div className="relative z-10 shrink-0 px-4 py-3 sm:px-6 sm:py-3.5 border-t border-slate-100 dark:border-slate-800/80 bg-white/95 dark:bg-[#0f1526]/95 backdrop-blur-md flex flex-col-reverse min-[360px]:flex-row gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={onClose}
                  className="flex-1 h-10 rounded-full text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Skip for now
                </Button>
                <Button
                  type="button"
                  onClick={handleSave}
                  className="flex-1 h-10 rounded-full text-xs font-black bg-gradient-to-r from-[#f7a83b] via-amber-500 to-orange-500 text-slate-950 shadow-lg shadow-amber-500/25 hover:opacity-95 cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>{panReady || aadhaarReady ? 'Save & continue' : 'Continue to desk'}</span>
                </Button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
