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

/**
 * Validity as a person reads it. The vendor sends `22Days` and
 * `CalendarMonth` with the spaces missing; the figure itself is unchanged.
 */
/**
 * The one line a plan card can hold. The vendor's full paragraph stays on
 * the details sheet; a card that prints all of it stops being a list.
 */
export function planCardSummary(description: string | null): string | null {
  if (!description?.trim()) return null
  const text = description.replace(/\s+/g, ' ').trim()
  const facts = parsePlanFacts(description)
  const dataFact = planFact(facts, 'data')
  const bits: string[] = []

  if (dataFact) bits.push(dataFact)
  else {
    if (/unlimited\s*5g/i.test(text)) bits.push('Unlimited 5G')
    const perDay = text.match(/(\d+(?:\.\d+)?\s*GB\s*\/\s*day)/i)
    const gigabytes = text.match(/(\d+(?:\.\d+)?\s*GB)\b/i)
    if (perDay) bits.push(perDay[1].replace(/\s+/g, ''))
    else if (gigabytes) bits.push(gigabytes[1].replace(/\s+/g, ''))
  }

  if (/unlimited\s*(voice|calls)/i.test(text)) bits.push('Unlimited calls')
  const sms = text.match(/(\d+)\s*SMS/i)
  if (sms) bits.push(`${sms[1]} SMS/day`)

  if (bits.length > 0) return bits.slice(0, 3).join(' · ')

  const first = splitPlanBenefits(description)[0]?.value ?? text
  if (first.length <= 46) return first
  return `${first.slice(0, 44).trim()}…`
}

/**
 * The vendor's benefit paragraph, split where a person would pause.
 * Numbered points (`1)`, `2.`) become their own rows. Nothing is reworded.
 */
export function splitPlanBenefits(description: string | null): PlanFact[] {
  const facts = parsePlanFacts(description)
  if (facts.length === 0) return []

  const source =
    facts.length === 1 && (!facts[0].label || facts[0].label === 'Benefits')
      ? facts[0].value
      : null

  if (!source) return facts

  const parts = source
    .split(/(?=\b\d+\s*[).])/)
    .map((part) => part.replace(/^\d+\s*[).]\s*/, '').trim())
    .filter((part) => part.length > 0)

  if (parts.length < 2) return facts
  return parts.map((value) => ({ label: null, value }))
}

export function formatPlanValidity(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null
  const value = raw.trim()
  if (/^calendar\s*month$/i.test(value)) return 'Calendar month'
  return value.replace(/(\d)\s*(days?|months?|years?)\b/gi, (_, n: string, unit: string) => {
    return `${n} ${unit.toLowerCase()}`
  })
}
