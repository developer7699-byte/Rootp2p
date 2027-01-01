import { AlertCircle } from 'lucide-react'

/**
 * What a failed read looks like.
 *
 * A list that renders "nothing here" when its request failed tells the
 * merchant their order book is empty, which is a different claim from "we
 * could not ask". Six screens drew the same wrong conclusion, so the honest
 * branch lives in one place rather than being copied into each of them.
 *
 * `onRetry` is required: an error the reader cannot act on is a dead end.
 */
export function QueryErrorState({
  title,
  error,
  onRetry,
}: {
  title: string
  error: unknown
  onRetry: () => void
}) {
  const detail =
    error instanceof Error && error.message
      ? error.message
      : 'Please check your connection and try again.'

  return (
    <div
      role="alert"
      className="p-6 rounded-3xl bg-white dark:bg-[#111827] border border-rose-200 dark:border-rose-500/25 text-center space-y-3 shadow-2xs"
    >
      <div className="w-11 h-11 rounded-2xl bg-rose-500/10 text-rose-500 mx-auto flex items-center justify-center">
        <AlertCircle className="w-5 h-5" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-black text-slate-900 dark:text-white">{title}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">{detail}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#f7a83b] hover:bg-[#f59e26] text-slate-950 text-xs font-black cursor-pointer transition-transform active:scale-95"
      >
        Retry
      </button>
    </div>
  )
}
