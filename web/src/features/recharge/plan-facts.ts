/**
 * A plan's benefits, as the vendor sends them.
 *
 * A1Topup packs everything it knows about a plan into one string —
 * `DATA : 1 GB | VALIDITY : 1 day` — which is unreadable at a glance and
 * useless for comparing two plans side by side. The screen needs the parts:
 * a card columns the data allowance next to the price, and the detail sheet
 * lists every benefit on its own line.
 *
 * The vendor's own wording is preserved exactly. Only the shape changes.
 */
export type PlanFact = {
  /** The vendor's label, title-cased. `null` when the segment is prose. */
  label: string | null
  value: string
}

/** Vendor labels that are acronyms, so title-casing must leave them alone. */
const ACRONYMS = new Set(['SMS', 'STD', 'ISD', 'OTT', 'GB', 'MB', 'TV'])

function titleCase(label: string): string {
  const upper = label.toUpperCase()
  if (ACRONYMS.has(upper)) return upper
  return label.charAt(0).toUpperCase() + label.slice(1).toLowerCase()
}

export function parsePlanFacts(description: string | null): PlanFact[] {
  if (!description || !description.trim()) return []

  return description
    .split('|')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      // Split on the FIRST colon only: a value can carry its own, and
      // "valid 9:00 to 21:00" must survive intact.
      const at = segment.indexOf(':')
      if (at === -1) return { label: null, value: segment }

      const label = segment.slice(0, at).trim()
      const value = segment.slice(at + 1).trim()
      // A colon with nothing usable either side is prose, not a fact.
      if (!label || !value) return { label: null, value: segment }

      return { label: titleCase(label), value }
    })
}

/** The value the vendor gave for `name`, or null. Never guesses. */
export function planFact(facts: PlanFact[], name: string): string | null {
  const wanted = name.toLowerCase()
  return facts.find((f) => f.label?.toLowerCase() === wanted)?.value ?? null
}
