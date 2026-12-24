import { describe, expect, it } from 'vitest'
import { parsePlanFacts, planFact } from './plan-facts'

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
