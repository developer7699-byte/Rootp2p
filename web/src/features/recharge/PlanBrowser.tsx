import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  formatPlanValidity,
  parsePlanFacts,
  planCardSummary,
  planFact,
  splitPlanBenefits,
  type PlanFact,
} from './plan-facts'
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

/**
 * The subscriber's own offers, as a tab rather than a button.
 *
 * `rofferCheck` is billed per lookup and cannot be cached across customers —
 * the offers belong to one number — so it is fetched the first time the tab
 * is opened and not before. Round `a1plan-full-surface-2026-12-25` Q2 chose
 * "only when the customer asks"; a tab is still asking, and it puts the
 * answer where the other prices already are.
 */
export type SpecialOffersTab = {
  status: 'idle' | 'loading' | 'error' | 'ready'
  /** Already shaped as plans, so they render through the same card. */
  plans: RechargePlan[]
  error?: string
  onOpen: () => void
}

/** Pinned first, ahead of every vendor heading. */
const SPECIAL_TAB = 'Special for you'

/**
 * Below this the list is not given its own scrollbar.
 *
 * A box shorter than a couple of cards shows nothing useful and traps the
 * flick that was meant to scroll the page; letting the page scroll is the
 * better failure on a short screen.
 */
const MIN_LIST_HEIGHT = 260

export function PlanBrowser({
  categories,
  selectedAmount,
  onPick,
  specialOffers,
  title,
  hint,
}: {
  categories: PlanCategory[]
  selectedAmount: string
  onPick: (rupees: string, plan: RechargePlan) => void
  specialOffers?: SpecialOffersTab
  /** Rendered inside the sticky header, so it pins with the search and tabs. */
  title?: string
  hint?: string
}) {
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState(0)
  const [sheet, setSheet] = useState<Row | null>(null)
  const [visibleCount, setVisibleCount] = useState(5)

  const searching = query.trim() !== ''

  const tabs = useMemo(() => {
    const rank = (name: string) => {
      const n = name.toLowerCase()
      if (n.includes('popular') || n.includes('recommended')) return 0
      if (n.includes('unlimited')) return 1
      if (n.includes('trai')) return 6
      return 3
    }
    const vendor = categories
      .map((c, index) => ({ name: c.name, rows: rowsOf(c), index }))
      .filter((t) => t.rows.length > 0)
      .sort((a, b) => rank(a.name) - rank(b.name) || a.index - b.index)

    // Pinned ahead of the vendor's own headings, and present before anything
    // is fetched — the tab is what triggers the fetch, so it cannot wait for
    // rows to exist. `Recommended Packs` stays the opening tab.
    if (!specialOffers) return vendor
    return [
      {
        name: SPECIAL_TAB,
        rows: rowsOf({ name: SPECIAL_TAB, plans: specialOffers.plans }),
        index: -1,
      },
      ...vendor,
    ]
  }, [categories, specialOffers])

  // Index 0 is the special tab when it exists, so the default lands on the
  // first vendor heading instead.
  const [tabTouched, setTabTouched] = useState(false)
  const defaultTab = specialOffers ? 1 : 0
  const activeTab = tabTouched ? tab : defaultTab

  // Searching looks across every heading; browsing stays inside one.
  const matched = useMemo(() => {
    if (!searching) return tabs[activeTab]?.rows ?? []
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
  }, [tabs, activeTab, query, searching])

  const shown = matched.slice(0, visibleCount)
  const hasMore = matched.length > shown.length

  /**
   * Reveal the next batch when the end of the list comes into view.
   *
   * `rootMargin` fires it a screen early, so the cards are already mounted by
   * the time someone scrolls to where they would have been. Everything is
   * already in memory — this paginates rendering, not fetching, and costs the
   * vendor nothing.
   */
  const rootRef = useRef<HTMLDivElement | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)
  const headerRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const stickRef = useRef<HTMLDivElement | null>(null)
  const paneRef = useRef<HTMLElement | null>(null)

  /**
   * The list scrolls inside itself — but only once the header is actually
   * pinned to the top (round `plan-list-scroll-2026-12-25` Q1: "when the top
   * header comes to very top then the list start scrolling if list is going
   * outside viewport").
   *
   * **The two halves are separate on purpose.** `listMaxHeight` is how much
   * room there would be; `stuck` is whether that bound should apply yet.
   * Binding it unconditionally truncates the list while the header is still
   * halfway down the page, which is the screen that looks broken: three
   * plans and then the footer, with the rest unreachable.
   *
   * **Measured, not a `vh` guess.** The scrolling ancestor is the layout's
   * own pane, not the viewport — inside the phone simulator those are
   * wildly different heights, so a `70vh` box would overflow the frame.
   *
   * **Why this cannot oscillate.** Capping the list shortens the page, and a
   * shorter page can clamp `scrollTop`, which would unstick the header and
   * uncap the list again. It is safe here because the cap is applied exactly
   * when the header reaches the top: at that moment `scrollTop` is roughly
   * the content above this component, and the capped layout is still a full
   * pane tall below it, so the clamp never fires.
   */
  const [listMaxHeight, setListMaxHeight] = useState<number | null>(null)
  const [stuck, setStuck] = useState(false)

  useEffect(() => {
    const header = headerRef.current
    const root = rootRef.current
    if (!header || !root) return

    let pane: HTMLElement | null = root.parentElement
    while (pane) {
      const overflowY = getComputedStyle(pane).overflowY
      if (overflowY === 'auto' || overflowY === 'scroll') break
      pane = pane.parentElement
    }
    if (!pane) return
    paneRef.current = pane
    const scrollPane = pane

    if (typeof ResizeObserver === 'undefined') return
    const measure = () => {
      // A little breathing room so the last card is not flush with the edge.
      const room = scrollPane.clientHeight - header.offsetHeight - 12
      setListMaxHeight(room > MIN_LIST_HEIGHT ? room : null)
    }
    measure()

    const observer = new ResizeObserver(measure)
    observer.observe(scrollPane)
    observer.observe(header)
    return () => observer.disconnect()
  }, [])

  /**
   * Is the header pinned?
   *
   * A zero-height marker sits immediately above it. While that marker is
   * still on screen the header is travelling with the page; the moment it
   * scrolls out, the header has reached the top and is stuck. Reading
   * `getBoundingClientRect` on every scroll frame would answer the same
   * question and cost a layout each time.
   */
  useEffect(() => {
    const marker = stickRef.current
    const pane = paneRef.current
    if (!marker || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      ([entry]) => setStuck(!entry.isIntersecting),
      { root: pane, threshold: 0 },
    )
    observer.observe(marker)
    return () => observer.disconnect()
  }, [listMaxHeight])

  /** The bound only binds once the header has arrived. */
  const listBound = stuck ? listMaxHeight : null

  /**
   * Switching tabs puts the list back at its own top.
   *
   * Two things drag the page away otherwise. The browser scrolls a freshly
   * focused button into view, and the scroll offset is kept across the
   * switch — so leaving a long tab for a short one lands you past the end of
   * the new list, looking at nothing. Scrolling back is the correction, and
   * it has to happen after the click's focus scroll rather than before it.
   */
  function openTab(index: number, special: boolean) {
    setTab(index)
    setTabTouched(true)
    setVisibleCount(5)

    // The lookup is billed, so it happens on the first open and never on render.
    if (special && specialOffers?.status === 'idle') specialOffers.onOpen()

    requestAnimationFrame(() => {
      // Guarded because jsdom has no layout and so no `scrollIntoView`; this
      // is an affordance, and it must never be the reason a tab fails to
      // change.
      const bring = (el: Element | null | undefined, into: ScrollIntoViewOptions) => {
        if (typeof el?.scrollIntoView === 'function') el.scrollIntoView(into)
      }
      // `inline` only for the rail: it scrolls sideways, and a vertical nudge
      // here would fight the one below.
      bring(railRef.current?.children[index], {
        inline: 'nearest',
        block: 'nearest',
        behavior: 'smooth',
      })
      // While pinned the list owns the scrolling, so the top to return to is
      // the list's own, not the page's.
      if (listBound && listRef.current) listRef.current.scrollTop = 0
      else bring(rootRef.current, { block: 'start', behavior: 'smooth' })
    })
  }

  const sentinelRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore) return
    if (typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((n) => n + 8)
        }
      },
      // Once the list has its own scrollbar the page no longer moves with
      // it, so the sentinel has to be watched against the list box itself.
      // Before that it is the page that scrolls, and `root: null` is right.
      { root: listBound ? listRef.current : null, rootMargin: '600px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, activeTab, query, listBound])

  if (tabs.length === 0) return null

  return (
    <div ref={rootRef} className="space-y-3">
      {/* Heading, search and tabs pin as one block.
 
          Three separate sticky elements would land on top of each other as
          the list scrolls; one wrapper keeps them in the order they are read.
          `top-0` because the scrolling ancestor is the layout's own
          `overflow-y-auto` pane and the app header sits outside it, and the
          negative margins bleed the backdrop to the card's edges so plan
          cards cannot scroll visibly past either side. */}
      {/* Zero height, zero layout: it exists only to be watched. */}
      <div ref={stickRef} aria-hidden className="h-px -mb-px" />
      <div
        ref={headerRef}
        className={cn(
          'sticky top-0 z-10 -mx-3.5 min-[380px]:-mx-4 px-3.5 min-[380px]:px-4 pt-2 pb-0',
          'bg-white dark:bg-[#0B0F1A] space-y-2.5',
          // The scroll pane carries its own padding, and `sticky` resolves
          // `top` against the scrollport's *padding* edge — so the header
          // pins a few pixels below the visible top and cards scroll through
          // the band above it. Matching that padding by hand does not hold:
          // the pane breaks at `sm` and this card at `min-[380px]`, so the
          // two numbers disagree at most widths.
          //
          // This paints the band instead of measuring it. The pseudo-element
          // sits directly above the header, travels with it, and adds no
          // layout — so the gap is covered whatever the pane's padding turns
          // out to be, and nothing moves when the header is not stuck.
          'relative before:absolute before:inset-x-0 before:bottom-full before:h-8',
          'before:bg-white dark:before:bg-[#0B0F1A] before:content-[""]',
        )}
      >
        {title && (
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[13px] font-black text-slate-900 dark:text-white">{title}</h2>
            {hint && <span className="text-[10.5px] font-semibold text-slate-400">{hint}</span>}
          </div>
        )}
        <div className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-slate-50 dark:bg-[#0E1626] border border-slate-200 dark:border-[#24324D] focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 transition-all">
        <Search className="w-4 h-4 text-slate-400 shrink-0" />
        <input
          id="plan-search"
          aria-label="Search plans"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setVisibleCount(5)
          }}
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

      {/* Vendor headings as one scrolling rail, the way every recharge app
          does it: a wrapped grid of eight headings cost four rows of screen
          above the plans people actually came to read. Hidden while
          searching, which looks across all of them. */}
      {!searching && (
        <div
          ref={railRef}
          role="tablist"
          // `scroll-px-4` keeps a scrolled-to tab off the hard edge, where a
          // focus ring would otherwise be clipped into a half-rectangle.
          className="flex items-stretch gap-4 overflow-x-auto scroll-px-4 border-b border-slate-200 dark:border-[#24324D] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {tabs.map((t, i) => {
            const active = i === activeTab
            const special = t.name === SPECIAL_TAB
            return (
              <button
                key={t.name}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => openTab(i, special)}
                className={cn(
                  'relative shrink-0 whitespace-nowrap pb-2 pt-1 text-[13px] font-bold transition-colors cursor-pointer rounded-md',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60',
                  active
                    ? 'text-indigo-600 dark:text-indigo-300'
                    : 'text-slate-500 dark:text-[#94A3B8] hover:text-slate-800 dark:hover:text-white',
                )}
              >
                <span className="inline-flex items-center gap-1.5">
                  {special && (
                    // CC0, from icosix.com. Keyed to transparent and scaled
                    // from 640px/1.24MB to 64px/47KB — the original would
                    // have been a megabyte of download for a 16px icon, on a
                    // white square that the dark theme would have shown.
                    <img
                      src="/special-offer-gift.gif"
                      alt=""
                      aria-hidden
                      width={18}
                      height={18}
                      className="inline-block h-[18px] w-[18px] shrink-0 select-none"
                      draggable={false}
                    />
                  )}
                  {t.name}
                </span>
                {active && (
                  <span className="absolute inset-x-0 -bottom-px h-[2.5px] rounded-full bg-indigo-500" />
                )}
              </button>
            )
          })}
        </div>
      )}
      </div>

      {/* The special tab is the one that can be empty, loading or failed:
          every other tab only exists because it already has rows. */}
      {!searching && specialOffers && tabs[activeTab]?.name === SPECIAL_TAB && specialOffers.status !== 'ready' && (
        <p
          className={cn(
            'px-3 py-6 text-center text-[12.5px] font-semibold',
            specialOffers.status === 'error'
              ? 'text-amber-600 dark:text-amber-300'
              : 'text-slate-500 dark:text-[#94A3B8]',
          )}
        >
          {specialOffers.status === 'loading'
            ? 'Checking offers for your number\u2026'
            : specialOffers.status === 'error'
              ? (specialOffers.error ?? 'Offers could not be checked right now.')
              : 'Tap to check the offers on your number.'}
        </p>
      )}

      {matched.length === 0 ? (
        searching ? (
          <p className="px-3 py-6 text-center text-[12.5px] font-semibold text-slate-500 dark:text-[#94A3B8]">
            No plan matches &ldquo;{query.trim()}&rdquo;. Try a price or a data amount.
          </p>
        ) : tabs[activeTab]?.name === SPECIAL_TAB && specialOffers?.status === 'ready' ? (
          <p className="px-3 py-6 text-center text-[12.5px] font-semibold text-slate-500 dark:text-[#94A3B8]">
            No special offer is available for this number.
          </p>
        ) : null
      ) : (
        <div
          ref={listRef}
          className={cn(
            'space-y-2',
            // Scroll chaining is deliberately left on. Round
            // `plan-list-scroll-2026-12-25` Q1: "when it reached end then
            // scroll to top we come to top then again we can scroll the
            // header down" — the way back out of this box is to scroll it to
            // its own top and keep going, which hands the scroll to the page
            // and brings the header down with it.
            //
            // `overscroll-contain` would block precisely that. It refuses to
            // chain for *any* gesture that starts inside the box, not just
            // the one flick that ran past the end, so the header could only
            // be recovered by catching the thin strip beside the cards. The
            // scrollbar itself only exists while pinned.
            listBound && 'overflow-y-auto pr-0.5',
          )}
          style={listBound ? { maxHeight: `${listBound}px` } : undefined}
        >
          {shown.map((row) => (
            <PlanCard
              key={`${row.rupees}-${row.plan.validity ?? ''}-${row.plan.description ?? ''}`}
              row={row}
              selected={selectedAmount.trim() === row.rupees}
              onChoose={() => onPick(row.rupees, row.plan)}
              onDetails={() => setSheet(row)}
            />
          ))}
          {matched.length > shown.length && (
            // The list grows as it is scrolled rather than on a tap. The
            // sentinel sits below the last rendered card, so the next batch
            // is in place before it is reached; `Show more` is kept as the
            // button inside it for anyone the observer cannot serve.
            <div ref={sentinelRef} className="pt-1 pb-2">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + 8)}
                className="w-full min-h-11 rounded-2xl border border-slate-200 dark:border-[#24324D] bg-slate-50 dark:bg-[#0E1626] text-[12.5px] font-bold text-indigo-600 dark:text-indigo-300 cursor-pointer"
              >
                Show {Math.min(8, matched.length - shown.length)} more plans
              </button>
            </div>
          )}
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
  const summary = planCardSummary(row.plan.description)
  const data =
    planFact(row.facts, 'data') ??
    summary?.match(/\d+(?:\.\d+)?GB(?:\/day)?|Unlimited 5G/i)?.[0] ??
    null
  const validity = formatPlanValidity(row.plan.validity ?? planFact(row.facts, 'validity'))

  const columns = [
    validity ? { label: 'Validity', value: validity } : null,
    data ? { label: 'Data', value: data } : null,
  ].filter((column): column is { label: string; value: string } => column !== null)

  return (
    <div
      className={cn(
        'rounded-2xl border overflow-hidden transition-all',
        selected
          ? 'border-indigo-500 bg-indigo-500/8 shadow-sm'
          : 'border-slate-200 dark:border-[#1E2D45] bg-white dark:bg-[#0E1626] shadow-[0_1px_0_rgba(15,23,42,0.04)]',
      )}
    >
      <button
        type="button"
        onClick={onChoose}
        className="w-full px-3.5 py-3 text-left cursor-pointer active:scale-[0.995] transition-transform"
      >
        <span className="flex items-start gap-3">
          <span className="shrink-0 min-w-[4.5rem] text-[20px] font-black tabular-nums tracking-tight text-slate-900 dark:text-white leading-none pt-0.5">
            &#8377;{Number(row.rupees).toLocaleString('en-IN')}
          </span>

          {/* Only the columns the vendor actually answered with. An R-Offer
              carries a price and a sentence and nothing else — `rofferCheck`
              has no validity field — so a `Validity —` column there was a
              heading over a dash. The benefits line below picks up the space. */}
          {/* Rendered even with nothing in it. It is what holds the middle
              of the row open, so the chevron stays pinned to the right edge
              instead of sliding up against the price on a card the vendor
              gave no validity or data for. */}
          <span
            className={cn(
              'flex-1 min-w-0 grid gap-2',
              columns.length > 1 ? 'grid-cols-2' : 'grid-cols-1',
            )}
          >
            {columns.map((column) => (
              <span key={column.label} className="min-w-0">
                <span className="block text-[10px] font-semibold text-slate-400">
                  {column.label}
                </span>
                <span className="block text-[12.5px] font-bold text-slate-900 dark:text-white break-words">
                  {column.value}
                </span>
              </span>
            ))}
          </span>

          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
        </span>

        {/* Inside the button on purpose: the benefits are what the customer is
            choosing, so the whole card has to be the target that chooses. */}
        {summary && !data && (
          <span
            className={cn(
              'mt-2 block text-[11px] font-medium text-slate-600 dark:text-slate-300',
              // With no columns at all the sentence is the whole card, so it
              // gets two lines instead of one. Suppressed entirely when a
              // Data column exists, which it would only restate.
              columns.length === 0 ? 'line-clamp-2' : 'line-clamp-1',
            )}
          >
            {summary}
          </span>
        )}
      </button>

      {row.plan.description && (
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
  const host = document.querySelector('main') ?? document.body

  const facts = splitPlanBenefits(row.plan.description)

  return createPortal(
    <div className="absolute inset-0 z-50 flex items-end justify-center">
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
        className="relative w-full max-h-[min(72%,560px)] overflow-y-auto rounded-t-3xl bg-white dark:bg-[#0E1626] border-t border-x border-slate-200 dark:border-[#24324D] p-4 pb-24 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[22px] font-black tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
              &#8377;{Number(row.rupees).toLocaleString('en-IN')}
            </p>
            {formatPlanValidity(row.plan.validity) && (
              <p className="mt-1 text-[12px] font-semibold text-slate-500 dark:text-[#94A3B8]">
                Valid for {formatPlanValidity(row.plan.validity)}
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

        {facts.length > 0 && facts.every((fact) => !fact.label) ? (
          <ol className="space-y-2">
            {facts.map((fact, i) => (
              <li
                key={i}
                className="flex items-start gap-2.5 pb-2.5 border-b border-slate-100 dark:border-[#1E2D45] last:border-0 last:pb-0"
              >
                <span className="shrink-0 w-5 h-5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 text-[10px] font-black grid place-items-center">
                  {i + 1}
                </span>
                <span className="flex-1 min-w-0 text-[12.5px] font-semibold text-slate-900 dark:text-white break-words">
                  {fact.value}
                </span>
              </li>
            ))}
          </ol>
        ) : facts.length > 0 ? (
          <dl className="space-y-2.5">
            {facts.map((fact, i) => (
              <div
                key={`${fact.label ?? 'note'}-${i}`}
                className="flex items-start gap-3 pb-2.5 border-b border-slate-100 dark:border-[#1E2D45] last:border-0 last:pb-0"
              >
                <dt className="shrink-0 w-24 text-[11.5px] font-bold text-slate-500 dark:text-[#94A3B8]">
                  {fact.label ?? 'Note'}
                </dt>
                <dd className="flex-1 min-w-0 text-[12.5px] font-semibold text-slate-900 dark:text-white break-words">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        <button
          type="button"
          onClick={onUse}
          className="w-full py-3 rounded-2xl bg-indigo-500 text-white text-[13.5px] font-black hover:bg-indigo-600 transition-colors cursor-pointer"
        >
          Use this plan
        </button>
      </div>
    </div>,
    host,
  )
}
