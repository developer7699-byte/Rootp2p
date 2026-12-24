import { useMemo, useState } from 'react'
import { ChevronRight, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { parsePlanFacts, planFact, type PlanFact } from './plan-facts'
import type { PlanCategory, RechargePlan } from './recharge-adapter'

/**
 * The operator's plans, browsable.
 *
 * A flat list of every pack the vendor sells is not a list anyone reads: a
 * single operator returns dozens across half a dozen headings. So the
 * headings become tabs, and a search box cuts across all of them at once —
 * somebody who knows they want the 1099 pack should not have to guess which
 * heading it was filed under.
 *
 * Choosing a plan only fills the amount in. The money path is unchanged, so a
 * stale list cannot mis-charge anyone; the worst it can do is offer a retired
 * pack, which the vendor fails and we refund.
 */

/** A price we can put in the amount box: whole rupees, or nothing. */
function wholeRupees(amountInr: string): string | null {
  const n = Number(amountInr)
  if (!Number.isFinite(n) || n <= 0) return null
  if (!Number.isInteger(n)) return null
  return String(n)
}

type Row = { plan: RechargePlan; rupees: string; facts: PlanFact[] }

function rowsOf(category: PlanCategory): Row[] {
  return category.plans
    .map((plan) => ({
      plan,
      rupees: wholeRupees(plan.amountInr),
      facts: parsePlanFacts(plan.description),
    }))
    .filter((r): r is Row => r.rupees !== null)
}

function matches(row: Row, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const haystack = [
    row.rupees,
    row.plan.validity ?? '',
    row.plan.description ?? '',
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(q)
}

export function PlanBrowser({
  categories,
  selectedAmount,
  onPick,
}: {
  categories: PlanCategory[]
  selectedAmount: string
  onPick: (rupees: string, plan: RechargePlan) => void
}) {
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState(0)
  const [sheet, setSheet] = useState<Row | null>(null)

  const searching = query.trim() !== ''

  const tabs = useMemo(
    () => categories.map((c) => ({ name: c.name, rows: rowsOf(c) })).filter((t) => t.rows.length > 0),
    [categories],
  )

  // Searching looks across every heading; browsing stays inside one.
  const shown = useMemo(() => {
    if (!searching) return tabs[tab]?.rows ?? []
    const seen = new Set<string>()
    return tabs
      .flatMap((t) => t.rows)
      .filter((r) => matches(r, query))
      .filter((r) => {
        const key = `${r.rupees}|${r.plan.validity ?? ''}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
  }, [tabs, tab, query, searching])

  if (tabs.length === 0) return null

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 transition-all">
        <Search className="w-4 h-4 text-slate-400 shrink-0" />
        <input
          id="plan-search"
          aria-label="Search plans"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search plans, like 349 or 2GB"
          className="flex-1 min-w-0 bg-transparent text-[13px] font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
        />
        {searching && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery('')}
            className="shrink-0 text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Tabs are the vendor's own headings. Hidden while searching, which
          deliberately ignores them. */}
      {!searching && (
        <div role="tablist" className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
          {tabs.map((t, i) => (
            <button
              key={t.name}
              role="tab"
              type="button"
              aria-selected={i === tab}
              onClick={() => setTab(i)}
              className={cn(
                'shrink-0 px-3 py-1.5 rounded-full text-[12px] font-bold transition-colors cursor-pointer border',
                i === tab
                  ? 'bg-indigo-500 text-white border-indigo-500'
                  : 'bg-transparent text-slate-500 dark:text-[#94A3B8] border-slate-200 dark:border-[#24324D] hover:border-indigo-400/60',
              )}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <p className="px-3 py-6 text-center text-[12.5px] font-semibold text-slate-500 dark:text-[#94A3B8]">
          No plan matches &ldquo;{query.trim()}&rdquo;. Try a price, or enter the
          amount yourself below.
        </p>
      ) : (
        <div className="space-y-2">
          {shown.map((row) => (
            <PlanCard
              key={`${row.rupees}-${row.plan.validity ?? ''}-${row.plan.description ?? ''}`}
              row={row}
              selected={selectedAmount.trim() === row.rupees}
              onChoose={() => onPick(row.rupees, row.plan)}
              onDetails={() => setSheet(row)}
            />
          ))}
        </div>
      )}

      {sheet && (
        <PlanDetailSheet
          row={sheet}
          onUse={() => {
            onPick(sheet.rupees, sheet.plan)
            setSheet(null)
          }}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  )
}

/**
 * One plan.
 *
 * Price is the anchor — it is what people compare and what they remember —
 * so it carries the largest type, with validity and data allowance beside it
 * as labelled columns rather than buried in a sentence.
 */
function PlanCard({
  row,
  selected,
  onChoose,
  onDetails,
}: {
  row: Row
  selected: boolean
  onChoose: () => void
  onDetails: () => void
}) {
  const data = planFact(row.facts, 'data')
  const validity = row.plan.validity ?? planFact(row.facts, 'validity')
  // Whatever is left after the two columns, as a single readable line.
  const rest = row.facts
    .filter((f) => f.label?.toLowerCase() !== 'data' && f.label?.toLowerCase() !== 'validity')
    .map((f) => (f.label ? `${f.label}: ${f.value}` : f.value))

  return (
    <div
      className={cn(
        'rounded-2xl border overflow-hidden transition-all',
        selected
          ? 'border-indigo-500 bg-indigo-500/8'
          : 'border-slate-200 dark:border-[#1E2D45] bg-slate-50 dark:bg-[#0E1626]',
      )}
    >
      <button
        type="button"
        onClick={onChoose}
        className="w-full px-3.5 py-3 text-left cursor-pointer active:scale-[0.995] transition-transform"
      >
        <span className="flex items-stretch gap-3">
          <span className="shrink-0 w-[72px] text-[19px] font-black tabular-nums tracking-tight text-slate-900 dark:text-white leading-none self-center">
            &#8377;{Number(row.rupees).toLocaleString('en-IN')}
          </span>

          <span className="shrink-0 w-px bg-slate-200 dark:bg-[#1E2D45]" />

          <span className={cn('flex-1 min-w-0 grid gap-2', data ? 'grid-cols-2' : 'grid-cols-1')}>
            <span className="min-w-0">
              <span className="block text-[10px] font-semibold text-slate-400">Validity</span>
              <span className="block text-[12.5px] font-bold text-slate-900 dark:text-white truncate">
                {validity ?? '\u2014'}
              </span>
            </span>
            {data && (
              <span className="min-w-0">
                <span className="block text-[10px] font-semibold text-slate-400">Data</span>
                <span className="block text-[12.5px] font-bold text-slate-900 dark:text-white truncate">
                  {data}
                </span>
              </span>
            )}
          </span>

          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 self-center" />
        </span>

        {/* Inside the button on purpose: the benefits are what the customer is
            choosing, so the whole card has to be the target that chooses. */}
        {rest.length > 0 && (
          <span className="mt-2 block text-[11px] font-medium text-slate-600 dark:text-slate-300 line-clamp-2">
            {rest.join(' \u00b7 ')}
          </span>
        )}
      </button>

      {row.facts.length > 0 && (
        <div className="flex justify-end px-3.5 py-1.5 border-t border-slate-200/80 dark:border-[#1E2D45]">
          <button
            type="button"
            onClick={onDetails}
            className="text-[11px] font-bold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
          >
            Details
          </button>
        </div>
      )}
    </div>
  )
}

/** Everything the vendor said about one plan, before any money moves. */
function PlanDetailSheet({
  row,
  onUse,
  onClose,
}: {
  row: Row
  onUse: () => void
  onClose: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        type="button"
        aria-label="Close plan details"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 cursor-default"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Plan details`}
        className="relative w-full max-w-md max-h-[80vh] overflow-y-auto rounded-t-3xl bg-white dark:bg-[#0E1626] border-t border-x border-slate-200 dark:border-[#24324D] p-4 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[22px] font-black tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
              &#8377;{Number(row.rupees).toLocaleString('en-IN')}
            </p>
            {row.plan.validity && (
              <p className="mt-1 text-[12px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                Valid for {row.plan.validity}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="shrink-0 w-8 h-8 rounded-full bg-slate-100 dark:bg-[#162133] text-slate-500 dark:text-slate-300 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-[#1E2D45] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {row.facts.length > 0 && (
          <dl className="space-y-2.5">
            {row.facts.map((fact, i) => (
              <div
                key={`${fact.label ?? 'note'}-${i}`}
                className="flex items-start gap-3 pb-2.5 border-b border-slate-100 dark:border-[#1E2D45] last:border-0 last:pb-0"
              >
                <dt className="shrink-0 w-24 text-[11.5px] font-bold text-slate-500 dark:text-[#94A3B8]">
                  {fact.label ?? 'Also'}
                </dt>
                <dd className="flex-1 min-w-0 text-[12.5px] font-semibold text-slate-900 dark:text-white break-words">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        <button
          type="button"
          onClick={onUse}
          className="w-full py-3 rounded-2xl bg-indigo-500 text-white text-[13.5px] font-black hover:bg-indigo-600 transition-colors cursor-pointer"
        >
          Use this plan
        </button>
      </div>
    </div>
  )
}
