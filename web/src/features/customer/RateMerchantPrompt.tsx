import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Star } from 'lucide-react'
import { cn } from '@/lib/utils'
import { submitOrderReview } from './orders-adapter'

/**
 * Rate the desk, once, after the order settles (2026-12-29).
 *
 * The merchant dashboard showed a rating with nothing behind it for the
 * whole of v1. This is where that number comes from.
 *
 * There is no edit: the engine keys a review by order and refuses a second
 * one, so an edit control would promise something the database declines.
 * On success the stars given stay on screen as a receipt.
 */
export function RateMerchantPrompt({ orderId }: { orderId: string }) {
  const [rating, setRating] = useState(0)
  const [hovered, setHovered] = useState(0)
  const [comment, setComment] = useState('')

  const submit = useMutation({
    mutationFn: () => submitOrderReview(orderId, rating, comment),
  })

  const shown = hovered || rating

  if (submit.isSuccess) {
    return (
      <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-white/[0.04] border border-emerald-200 dark:border-emerald-900/60 space-y-1 text-center">
        <div className="flex items-center justify-center gap-0.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <Star
              key={n}
              className={cn(
                'w-4 h-4',
                n <= rating
                  ? 'text-amber-400 fill-amber-400'
                  : 'text-slate-300 dark:text-slate-600',
              )}
            />
          ))}
        </div>
        <p className="text-[11px] text-emerald-800/90 dark:text-emerald-300/80">
          Thanks — your rating is on this desk now.
        </p>
      </div>
    )
  }

  return (
    <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-white/[0.04] border border-emerald-200 dark:border-emerald-900/60 space-y-2.5 text-left">
      <p className="text-[11px] font-bold text-emerald-900 dark:text-emerald-300 text-center">
        How was this desk?
      </p>

      <div
        className="flex items-center justify-center gap-1"
        role="radiogroup"
        aria-label="Rate this desk"
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`${n} star${n === 1 ? '' : 's'}`}
            onMouseEnter={() => setHovered(n)}
            onMouseLeave={() => setHovered(0)}
            onClick={() => setRating(n)}
            className="p-0.5 cursor-pointer active:scale-95 transition-transform"
          >
            <Star
              className={cn(
                'w-6 h-6 transition-colors',
                n <= shown
                  ? 'text-amber-400 fill-amber-400'
                  : 'text-slate-300 dark:text-slate-600',
              )}
            />
          </button>
        ))}
      </div>

      {rating > 0 && (
        <>
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={500}
            placeholder="Anything to add? (optional)"
            aria-label="Comment"
            className="w-full h-9 px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder:text-slate-400"
          />
          <button
            type="button"
            disabled={submit.isPending}
            onClick={() => submit.mutate()}
            className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black text-xs"
          >
            {submit.isPending ? 'Sending…' : 'Submit rating'}
          </button>
        </>
      )}

      {submit.isError && (
        <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 text-center">
          {submit.error instanceof Error
            ? submit.error.message
            : 'That rating did not go through.'}
        </p>
      )}
    </div>
  )
}
