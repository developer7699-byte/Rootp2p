import { describe, expect, it } from 'vitest'
import {
  formatPlanValidity,
  parsePlanFacts,
  planCardSummary,
  planFact,
  splitPlanBenefits,
} from './plan-facts'

describe('parsePlanFacts', () => {
  it('splits the vendor blob into the facts a card can column', () => {
    // The shape A1Topup actually sends (`a1plan.adapter.spec.ts`).
    expect(parsePlanFacts('DATA : 1 GB | VALIDITY : 1 day')).toEqual([
      { label: 'Data', value: '1 GB' },
      { label: 'Validity', value: '1 day' },
    ])
  })

  it('keeps the vendor order and tolerates its spacing', () => {
    expect(
      parsePlanFacts('Calls: Unlimited |Data : 2GB/day|  SMS :100/day  '),
    ).toEqual([
      { label: 'Calls', value: 'Unlimited' },
      { label: 'Data', value: '2GB/day' },
      { label: 'SMS', value: '100/day' },
    ])
  })

  it('carries a segment that is only prose, so nothing is silently dropped', () => {
    // Plan copy is marketing text as often as it is key/value, and a plan the
    // screen cannot parse still has to be readable before someone pays for it.
    expect(parsePlanFacts('Unlimited 5G on select handsets')).toEqual([
      { label: null, value: 'Unlimited 5G on select handsets' },
    ])
  })

  it('has nothing to show for an absent description', () => {
    expect(parsePlanFacts(null)).toEqual([])
    expect(parsePlanFacts('   ')).toEqual([])
  })

  it('keeps a value that contains its own colon', () => {
    expect(parsePlanFacts('Note : valid 9:00 to 21:00')).toEqual([
      { label: 'Note', value: 'valid 9:00 to 21:00' },
    ])
  })
})

describe('planFact', () => {
  const facts = parsePlanFacts('DATA : 1 GB | VALIDITY : 1 day')

  it('finds a fact however the vendor cased its label', () => {
    expect(planFact(facts, 'data')).toBe('1 GB')
    expect(planFact(facts, 'DATA')).toBe('1 GB')
  })

  it('answers null rather than guessing when the fact is absent', () => {
    expect(planFact(facts, 'calls')).toBeNull()
  })
})

describe('planCardSummary', () => {
  it('keeps a long vendor paragraph off the card', () => {
    expect(
      planCardSummary(
        'Benefits: 1) Unlimited 5G data with active base plan validity, 2) 30GB 4G/5G data thereafter unlimited at 64Kbps. 3) 15 Premium OTTs',
      ),
    ).toBe('Unlimited 5G · 30GB')
  })

  it('uses the parsed data allowance when the vendor labelled it', () => {
    expect(planCardSummary('DATA : 1.5 GB/day | CALLS : Unlimited')).toBe('1.5 GB/day')
  })

  it('keeps a short first benefit when the vendor gave no data figure', () => {
    expect(
      planCardSummary(
        'Benefits: 1) Data: Unlimited 4G and 5G Data between 12AM - 5 AM only 2) Validity: 28 Days',
      ),
    ).toBe('Data: Unlimited 4G and 5G Data between 12AM…')
  })
})

describe('splitPlanBenefits', () => {
  it('breaks a numbered vendor paragraph into separate lines', () => {
    expect(
      splitPlanBenefits('Benefits: 1) Data: Unlimited 4G 2) Validity: 28 Days').map((f) => f.value),
    ).toEqual(['Data: Unlimited 4G', 'Validity: 28 Days'])
  })
})

describe('formatPlanValidity', () => {
  it('puts the missing space back without changing the figure', () => {
    expect(formatPlanValidity('22Days')).toBe('22 days')
    expect(formatPlanValidity('28 days')).toBe('28 days')
    expect(formatPlanValidity('CalendarMonth')).toBe('Calendar month')
  })
})
