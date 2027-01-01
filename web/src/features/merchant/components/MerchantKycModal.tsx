import { useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  X,
  Upload,
  CheckCircle2,
  ShieldCheck,
  Clock,
  AlertTriangle,
  Loader2,
  CreditCard,
  Landmark,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  documentStatusCopy,
  fetchMerchantDocuments,
  uploadMerchantDocument,
  type MerchantDocumentKind,
} from '../merchant-documents-adapter'

export type MerchantKycModalProps = {
  open: boolean
  deskName?: string
  onClose: () => void
}

const DOCUMENTS: {
  kind: MerchantDocumentKind
  label: string
  hint: string
  icon: typeof CreditCard
}[] = [
  {
    kind: 'AADHAAR',
    label: 'Aadhaar card',
    hint: 'A clear photo of the card, both numbers readable.',
    icon: CreditCard,
  },
  {
    kind: 'BANK_PASSBOOK',
    label: 'Bank passbook',
    hint: 'The page showing your name, account number and IFSC.',
    icon: Landmark,
  },
]

/**
 * Merchant identity verification (rebuilt 2026-12-29).
 *
 * What stood here collected an Aadhaar number and a PAN into `useState`,
 * discarded both, and then showed the merchant a "verified" screen. Nothing
 * was ever uploaded and nothing was ever checked.
 *
 * Now the two images go to the engine, an admin reads them, and the desk's
 * `P2P_BUY`/`P2P_SELL` denies are lifted only when they approve. The modal
 * is no longer dismissible while the desk is locked: the old one was
 * optional, which is exactly why it could be ignored. A desk that is already
 * cleared can close it, because then it is only a receipt.
 */
export function MerchantKycModal({
  open,
  deskName,
  onClose,
}: MerchantKycModalProps) {
  const qc = useQueryClient()
  const [failure, setFailure] = useState<string | null>(null)
  const [pending, setPending] = useState<MerchantDocumentKind | null>(null)
  const inputs = {
    AADHAAR: useRef<HTMLInputElement>(null),
    BANK_PASSBOOK: useRef<HTMLInputElement>(null),
  }

  const status = useQuery({
    queryKey: ['merchant-documents'],
    queryFn: fetchMerchantDocuments,
    enabled: open,
    retry: false,
  })

  const upload = useMutation({
    mutationFn: ({ kind, file }: { kind: MerchantDocumentKind; file: File }) =>
      uploadMerchantDocument(kind, file),
    onMutate: ({ kind }) => {
      setFailure(null)
      setPending(kind)
    },
    onSuccess: () => {
      // Approval lifts a capability deny, so the feed and the desk both
      // change the moment an admin acts — neither may keep a stale answer.
      void qc.invalidateQueries({ queryKey: ['merchant-documents'] })
      void qc.invalidateQueries({ queryKey: ['merchant-desk'] })
      void qc.invalidateQueries({ queryKey: ['merchant-feed'] })
    },
    onError: (e: unknown) =>
      setFailure(e instanceof Error ? e.message : 'That upload did not work.'),
    onSettled: () => setPending(null),
  })

  if (!open) return null

  const data = status.data
  const copy = data ? documentStatusCopy(data) : null
  const locked = data ? !data.tradingUnlocked : true
  const uploadedAt = (kind: MerchantDocumentKind) =>
    kind === 'AADHAAR' ? data?.aadhaarUploadedAt : data?.bankPassbookUploadedAt
  /**
   * The merchant's own image, signed for a few minutes.
   *
   * Only the admin review screen could open these, so a desk refused over a
   * blurred passbook had no way to see which photo the admin had been
   * looking at — and no way to tell a re-upload had actually replaced it.
   */
  const previewUrl = (kind: MerchantDocumentKind) =>
    kind === 'AADHAAR' ? data?.aadhaarUrl : data?.bankPassbookUrl

  const toneStyles = {
    locked: 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300',
    waiting: 'bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-300',
    rejected: 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300',
    clear: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
  } as const

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Verify your merchant desk"
      >
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 16 }}
          className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-[28px] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
        >
          <div className="flex items-start justify-between gap-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#f7a83b]/15 border border-[#f7a83b]/35 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4.5 h-4.5 text-[#f59e26]" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-black text-slate-900 dark:text-white truncate">
                  Verify {deskName ?? 'your desk'}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Required before your desk can buy or sell
                </p>
              </div>
            </div>
            {/* Dismissible only once the desk is actually cleared. */}
            {!locked && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="p-1 rounded-full text-slate-400 hover:text-slate-600 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {status.isLoading && (
            <div className="flex items-center gap-2 text-xs text-slate-500 py-6 justify-center">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Checking your desk…</span>
            </div>
          )}

          {status.isError && (
            <p className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 dark:text-rose-400 font-semibold">
              Could not load your verification status. Close and try again.
            </p>
          )}

          {copy && (
            <div
              className={cn(
                'p-3.5 rounded-2xl border space-y-1',
                toneStyles[copy.tone],
              )}
            >
              <div className="flex items-center gap-1.5">
                {copy.tone === 'waiting' && <Clock className="w-3.5 h-3.5" />}
                {copy.tone === 'rejected' && (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                {copy.tone === 'clear' && (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span className="text-xs font-black">{copy.title}</span>
              </div>
              <p className="text-[11px] leading-relaxed opacity-90">
                {copy.body}
              </p>
            </div>
          )}

          {data && (
            <div className="space-y-2.5">
              {DOCUMENTS.map(({ kind, label, hint, icon: Icon }) => {
                const at = uploadedAt(kind)
                const busy = pending === kind
                return (
                  <div
                    key={kind}
                    className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-white/[0.03] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon className="w-4 h-4 text-slate-400 shrink-0" />
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {label}
                        </span>
                      </div>
                      {at && (
                        <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                          <CheckCircle2 className="w-3 h-3" />
                          Uploaded
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      {hint}
                    </p>

                    {previewUrl(kind) && (
                      <a
                        href={previewUrl(kind) ?? undefined}
                        target="_blank"
                        rel="noreferrer"
                        className="block rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800"
                      >
                        <img
                          src={previewUrl(kind) ?? undefined}
                          alt={`Your uploaded ${label}`}
                          className="w-full max-h-40 object-cover"
                        />
                      </a>
                    )}

                    <input
                      ref={inputs[kind]}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      aria-label={`Upload ${label}`}
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) upload.mutate({ kind, file })
                        e.target.value = ''
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => inputs[kind].current?.click()}
                      className="w-full h-10 rounded-xl text-xs font-bold"
                    >
                      {busy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                          Uploading…
                        </>
                      ) : (
                        <>
                          <Upload className="w-3.5 h-3.5 mr-1.5" />
                          {at ? `Replace ${label.toLowerCase()}` : `Upload ${label.toLowerCase()}`}
                        </>
                      )}
                    </Button>
                  </div>
                )
              })}
            </div>
          )}

          {failure && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {failure}
            </p>
          )}

          <p className="text-[10px] text-slate-400 leading-relaxed">
            PNG, JPEG or WEBP, up to 5 MB each. Your documents are stored
            privately and are only ever shown to the staff reviewing them.
          </p>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}
