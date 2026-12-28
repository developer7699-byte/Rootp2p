import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck, Loader2, FileImage, Check, X } from 'lucide-react'
import {
  fetchMerchantDocQueue,
  fetchMerchantDocs,
  reviewMerchantDocs,
} from './admin-adapter'

/**
 * The merchant vetting queue (2026-12-29).
 *
 * A desk that has uploaded its Aadhaar card and bank passbook sits here
 * with `P2P_BUY` and `P2P_SELL` denied until someone approves it. Approval
 * deletes those denies; rejection leaves them and sends the reason back to
 * the merchant's own screen, which is why the reason is mandatory.
 *
 * The images arrive as signed URLs with a five-minute TTL — the bytes never
 * come down a JSON route, and a copied link stops working quickly.
 */
export function MerchantDocumentReview() {
  const qc = useQueryClient()
  const [openDeskId, setOpenDeskId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)

  const queue = useQuery({
    queryKey: ['admin', 'merchant-doc-queue'],
    queryFn: fetchMerchantDocQueue,
  })

  const docs = useQuery({
    queryKey: ['admin', 'merchant-docs', openDeskId],
    queryFn: () => fetchMerchantDocs(openDeskId as string),
    enabled: openDeskId !== null,
    retry: false,
  })

  const decide = useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string
      decision: 'APPROVE' | 'REJECT'
    }) => reviewMerchantDocs(id, decision, reason.trim()),
    onSuccess: () => {
      setOpenDeskId(null)
      setReason('')
      setReasonError(null)
      void qc.invalidateQueries({ queryKey: ['admin', 'merchant-doc-queue'] })
    },
  })

  const reject = (id: string) => {
    if (!reason.trim()) {
      setReasonError(
        'Give a reason. The merchant sees it, and without one they cannot fix the problem.',
      )
      return
    }
    decide.mutate({ id, decision: 'REJECT' })
  }

  const pending = queue.data ?? []

  return (
    <div className="rounded-2xl border border-nx-border bg-nx-surface p-4 space-y-4">
      <div className="flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-nx-accent" />
        <h2 className="text-sm font-bold text-nx-text">
          Desks awaiting verification
        </h2>
        {pending.length > 0 && (
          <span className="px-2 py-0.5 rounded-full bg-nx-accent/15 text-nx-accent text-[10px] font-black">
            {pending.length}
          </span>
        )}
      </div>

      {queue.isLoading && (
        <p className="flex items-center gap-2 text-xs text-nx-muted">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading the queue…
        </p>
      )}

      {queue.isError && (
        <p className="text-xs text-rose-500 font-semibold">
          Could not load the verification queue.
        </p>
      )}

      {queue.isSuccess && pending.length === 0 && (
        <p className="text-xs text-nx-muted">
          No desks are waiting. New merchants appear here once they upload both
          documents.
        </p>
      )}

      <div className="space-y-2">
        {pending.map((desk) => (
          <div
            key={desk.merchantProfileId}
            className="rounded-xl border border-nx-border p-3 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-nx-text truncate">
                  {desk.deskName}
                </p>
                <p className="text-[10px] text-nx-muted font-mono">
                  submitted {new Date(desk.submittedAt).toLocaleString('en-IN')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpenDeskId(
                    openDeskId === desk.merchantProfileId
                      ? null
                      : desk.merchantProfileId,
                  )
                  setReason('')
                  setReasonError(null)
                }}
                className="px-3 py-1.5 rounded-lg bg-nx-accent/15 text-nx-accent text-[11px] font-bold shrink-0"
              >
                {openDeskId === desk.merchantProfileId
                  ? 'Hide documents'
                  : 'Review documents'}
              </button>
            </div>

            {openDeskId === desk.merchantProfileId && (
              <div className="space-y-3 pt-2 border-t border-nx-border">
                {docs.isLoading && (
                  <p className="flex items-center gap-2 text-xs text-nx-muted">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Fetching
                    documents…
                  </p>
                )}
                {docs.isError && (
                  <p className="text-xs text-rose-500 font-semibold">
                    Could not load these documents.
                  </p>
                )}

                {docs.data && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(
                      [
                        ['Aadhaar card', docs.data.aadhaarUrl],
                        ['Bank passbook', docs.data.bankPassbookUrl],
                      ] as const
                    ).map(([label, url]) => (
                      <figure key={label} className="space-y-1.5">
                        <figcaption className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-nx-muted">
                          <FileImage className="w-3 h-3" />
                          {label}
                        </figcaption>
                        {url ? (
                          <a href={url} target="_blank" rel="noopener noreferrer">
                            <img
                              src={url}
                              alt={`${label} for ${desk.deskName}`}
                              className="w-full rounded-lg border border-nx-border object-contain max-h-56 bg-black/5"
                            />
                          </a>
                        ) : (
                          <p className="text-[11px] text-nx-muted italic">
                            Not uploaded.
                          </p>
                        )}
                      </figure>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor={`reason-${desk.merchantProfileId}`}
                    className="text-[10px] font-bold uppercase tracking-wide text-nx-muted"
                  >
                    Reason (required to reject)
                  </label>
                  <input
                    id={`reason-${desk.merchantProfileId}`}
                    value={reason}
                    onChange={(e) => {
                      setReason(e.target.value)
                      setReasonError(null)
                    }}
                    placeholder="e.g. Passbook photo is blurred"
                    className="w-full h-9 px-3 rounded-lg bg-nx-bg border border-nx-border text-xs text-nx-text"
                  />
                  {reasonError && (
                    <p className="text-[11px] text-rose-500 font-semibold">
                      {reasonError}
                    </p>
                  )}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={decide.isPending}
                    onClick={() =>
                      decide.mutate({
                        id: desk.merchantProfileId,
                        decision: 'APPROVE',
                      })
                    }
                    className="flex-1 h-9 rounded-lg bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    disabled={decide.isPending}
                    onClick={() => reject(desk.merchantProfileId)}
                    className="flex-1 h-9 rounded-lg bg-rose-500 hover:bg-rose-600 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <X className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>

                {decide.isError && (
                  <p className="text-[11px] text-rose-500 font-semibold">
                    {decide.error instanceof Error
                      ? decide.error.message
                      : 'That decision did not go through.'}
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
