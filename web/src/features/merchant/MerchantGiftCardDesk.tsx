import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift, Clock, Lock } from 'lucide-react'
import { BackButton } from '@/components/ui/BackButton'
import { ToastNotification } from '@/components/ui/ToastNotification'
import { QueryErrorState } from '@/components/ui/QueryErrorState'
import { newIdempotencyKey } from '@/lib/idempotency'
import { cn } from '@/lib/utils'
import { dp2, grp2 } from '@/features/customer/wallet-adapter'
import {
  acceptSourcing,
  cancelSourcing,
  countdown,
  deliverSourcing,
  fetchAcceptedJobs,
  fetchSourcingFeed,
  fetchSourcingHistory,
  type AcceptedJob,
} from './giftcard-desk-adapter'

/**
 * The gift-card sourcing desk.
 *
 * The engine has offered this work since store slice 3 — feed, accept,
 * deliver, cancel — and no screen ever called any of it, so every desk on
 * the platform was blind to orders it could have filled.
 *
 * Two lists, because they are two different obligations. The feed is work
 * going spare, on a deadline to decide. Accepted jobs are work this desk has
 * bonded USDT against, on a deadline to deliver a code — miss it and the
 * bond is at risk, which is why that half is shown first.
 *
 * Both countdowns come from the engine as seconds remaining. The browser
 * does not compute a deadline, so there is no clock here to drift out of
 * step with the one that actually decides.
 */
export function MerchantGiftCardDesk() {
  const qc = useQueryClient()
  const [toast, setToast] = useState<string | null>(null)
  const [delivering, setDelivering] = useState<AcceptedJob | null>(null)
  const [code, setCode] = useState('')
  const [pin, setPin] = useState('')

  const say = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['sourcing-feed'] })
    void qc.invalidateQueries({ queryKey: ['sourcing-accepted'] })
    void qc.invalidateQueries({ queryKey: ['sourcing-history'] })
    // Accepting bonds USDT and delivering releases the payout, so the
    // wallet on the next screen must not still show the old figure.
    void qc.invalidateQueries({ queryKey: ['wallet'] })
  }

  // A desk without the sourcing capability gets a 403 here, which is the
  // honest answer — not an empty list that reads as "no work today".
  const feed = useQuery({
    queryKey: ['sourcing-feed'],
    queryFn: fetchSourcingFeed,
    retry: false,
    refetchInterval: 15_000,
  })

  const accepted = useQuery({
    queryKey: ['sourcing-accepted'],
    queryFn: fetchAcceptedJobs,
    retry: false,
    refetchInterval: 15_000,
  })

  // Finished work does not change on a clock the way the feed does, so this
  // is refetched on the same invalidation as the other two rather than
  // polled.
  const history = useQuery({
    queryKey: ['sourcing-history'],
    queryFn: fetchSourcingHistory,
    retry: false,
  })

  const take = useMutation({
    mutationFn: (id: string) => acceptSourcing(id, newIdempotencyKey()),
    onSuccess: () => {
      refresh()
      say('Accepted. Your USDT is bonded until you deliver the code.')
    },
    onError: (e: unknown) =>
      say(e instanceof Error ? e.message : 'Could not accept that order.'),
  })

  const deliver = useMutation({
    mutationFn: (job: AcceptedJob) =>
      deliverSourcing(
        job.id,
        { code: code.trim(), ...(pin.trim() ? { pin: pin.trim() } : {}) },
        newIdempotencyKey(),
      ),
    onSuccess: () => {
      setDelivering(null)
      setCode('')
      setPin('')
      refresh()
      say('Code delivered. Your payout has been credited.')
    },
    onError: (e: unknown) =>
      say(e instanceof Error ? e.message : 'Could not deliver that code.'),
  })

  const giveUp = useMutation({
    mutationFn: (id: string) => cancelSourcing(id),
    onSuccess: () => {
      refresh()
      say('Released. The order goes back out to other desks.')
    },
    onError: (e: unknown) =>
      say(e instanceof Error ? e.message : 'Could not release that order.'),
  })

  const busy = take.isPending || deliver.isPending || giveUp.isPending
  const offers = feed.data ?? []
  const jobs = accepted.data ?? []
  const past = history.data ?? []

  const refused =
    feed.isError && /not approved|forbidden/i.test(String(feed.error))

  return (
    <div className="space-y-4 max-w-lg mx-auto w-full pb-4">
      <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
        <BackButton fallback="/merchant/dashboard" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
            Gift Card Desk
          </h1>
          <p className="text-[11px] text-slate-500">
            Source vouchers for customer orders
          </p>
        </div>
      </div>

      {refused ? (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 font-bold">
          This desk is not approved to source gift cards. Contact support if
          you think it should be.
        </div>
      ) : (
        <>
          {/* Work this desk already owes a code for. */}
          <section className="space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-400">
              Deliver a code
            </h2>

            {accepted.isLoading ? (
              <p className="p-6 text-center text-xs text-slate-400">Loading…</p>
            ) : accepted.isError ? (
              <QueryErrorState
                title="Could not load the work you accepted"
                error={accepted.error}
                onRetry={() => void accepted.refetch()}
              />
            ) : jobs.length === 0 ? (
              <p className="p-5 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                Nothing waiting on you.
              </p>
            ) : (
              <div className="space-y-2">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-amber-500/30 space-y-2.5 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-xs font-black text-slate-900 dark:text-white block truncate">
                          {job.productName}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {job.packLabel} · ₹{grp2(job.faceValueInr)} · {job.id}
                        </span>
                      </div>
                      <span
                        className={cn(
                          'text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 flex items-center gap-1',
                          job.secondsLeft === 0
                            ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                        )}
                      >
                        <Clock className="w-3 h-3" />
                        {job.secondsLeft === 0
                          ? 'Overdue'
                          : countdown(job.secondsLeft)}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-[10px] text-slate-500">
                      <span className="flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        {dp2(job.bondUsdt)} USDT bonded
                      </span>
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        +{dp2(job.payoutUsdt)} USDT on delivery
                      </span>
                    </div>

                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDelivering(job)
                          setCode('')
                          setPin('')
                        }}
                        disabled={busy}
                        className="flex-1 py-2 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs disabled:opacity-50 cursor-pointer"
                      >
                        Enter code
                      </button>
                      <button
                        type="button"
                        onClick={() => giveUp.mutate(job.id)}
                        disabled={busy}
                        className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs disabled:opacity-50 cursor-pointer"
                      >
                        Release
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Work going spare. */}
          <section className="space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-400">
              Available orders
            </h2>

            {feed.isLoading ? (
              <p className="p-6 text-center text-xs text-slate-400">Loading…</p>
            ) : feed.isError ? (
              <QueryErrorState
                title="Could not load the sourcing feed"
                error={feed.error}
                onRetry={() => void feed.refetch()}
              />
            ) : offers.length === 0 ? (
              <p className="p-5 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                No orders need sourcing right now.
              </p>
            ) : (
              <div className="space-y-2">
                {offers.map((offer) => (
                  <div
                    key={offer.id}
                    className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shadow-2xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                        <Gift className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                      </span>
                      <div className="min-w-0">
                        <span className="text-xs font-black text-slate-900 dark:text-white block truncate">
                          {offer.productName}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono block">
                          {offer.packLabel} · ₹{grp2(offer.faceValueInr)}
                        </span>
                        <span className="text-[10px] text-slate-400 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {countdown(offer.secondsLeft)} to decide
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0 space-y-1.5">
                      <span className="text-xs font-black text-emerald-600 dark:text-emerald-400 font-mono block">
                        +{dp2(offer.payoutUsdt)}
                      </span>
                      <button
                        type="button"
                        onClick={() => take.mutate(offer.id)}
                        disabled={busy}
                        className="px-3 py-1.5 rounded-xl bg-[#0a2316] text-white font-bold text-xs disabled:opacity-50 cursor-pointer"
                      >
                        Accept
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[10px] text-slate-400 leading-relaxed px-1">
              Accepting bonds USDT equal to the payout until you deliver a
              code. The bond caps how many orders one desk can sit on; it is
              not a fee.
            </p>
          </section>

          {/* Work already finished with, either way. */}
          <section className="space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-400">
              History
            </h2>

            {history.isLoading ? (
              <p className="p-6 text-center text-xs text-slate-400">Loading…</p>
            ) : history.isError ? (
              <QueryErrorState
                title="Could not load your past jobs"
                error={history.error}
                onRetry={() => void history.refetch()}
              />
            ) : past.length === 0 ? (
              <p className="p-5 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                You have not finished a sourcing job yet.
              </p>
            ) : (
              <div className="space-y-2">
                {past.map((job) => {
                  const delivered = job.status === 'DELIVERED'
                  return (
                    <div
                      key={job.id}
                      className="p-3.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-100 dark:border-slate-800 space-y-1.5 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-xs font-black text-slate-900 dark:text-white block truncate">
                            {job.productName}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {job.packLabel} · ₹{grp2(job.faceValueInr)} · {job.id}
                          </span>
                        </div>
                        <span
                          className={cn(
                            'text-[10px] font-black px-2 py-0.5 rounded-full shrink-0',
                            delivered
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : 'bg-slate-500/10 text-slate-500 dark:text-slate-400',
                          )}
                        >
                          {job.status}
                        </span>
                      </div>

                      <div className="text-[10px] text-slate-500 space-y-0.5">
                        {delivered ? (
                          <>
                            <span className="block font-bold text-emerald-600 dark:text-emerald-400">
                              +{dp2(job.payoutUsdt)} USDT paid
                            </span>
                            {/* The delivery journal does not return the bond;
                                a complaint window has to close first. Saying
                                so beats a merchant wondering where it went. */}
                            <span className="flex items-center gap-1">
                              <Lock className="w-3 h-3" />
                              {job.bondReleasedAt
                                ? `${dp2(job.bondUsdt)} USDT bond released`
                                : `${dp2(job.bondUsdt)} USDT bond still held — the complaint window is open`}
                            </span>
                          </>
                        ) : (
                          <span>{job.cancelReason ?? 'Released before delivery.'}</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </>
      )}

      {/* Delivery */}
      {delivering && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#121829] border border-slate-200 dark:border-slate-800 rounded-[28px] w-full max-w-[360px] p-5 space-y-3 shadow-2xl">
            <h3 className="font-extrabold text-base text-slate-900 dark:text-white">
              {delivering.productName}
            </h3>
            <p className="text-[11px] text-slate-500">
              Paste the voucher exactly as the brand issued it. It reaches the
              customer unchanged.
            </p>

            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Voucher code"
              aria-label="Voucher code"
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
            />
            <input
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="PIN (if the card has one)"
              aria-label="Voucher PIN"
              className="w-full px-3 py-2 rounded-xl text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
            />

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDelivering(null)}
                className="px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => deliver.mutate(delivering)}
                disabled={!code.trim() || deliver.isPending}
                className="flex-1 py-2.5 rounded-xl bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 font-black text-xs disabled:opacity-50 cursor-pointer"
              >
                {deliver.isPending ? 'Delivering…' : 'Deliver code'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <ToastNotification message={toast} onClose={() => setToast(null)} />
      )}
    </div>
  )
}
