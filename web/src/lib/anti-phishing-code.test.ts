import { expect, it } from 'vitest'
import { suggestAntiPhishingCode } from './anti-phishing-code'

/** The engine's rule: 4 to 16 letters, digits or dashes. */
it('suggests a code the engine will accept', () => {
  expect(suggestAntiPhishingCode()).toMatch(/^[A-Z0-9-]{4,16}$/)
})

it('looks like the one the engine issues at sign-up', () => {
  expect(suggestAntiPhishingCode()).toMatch(/^SAFE[0-9A-HJKMNP-TV-Z]{10}$/)
})

/** A suggestion a phishing kit could print is not a check. */
it('does not repeat itself', () => {
  const seen = new Set(Array.from({ length: 50 }, suggestAntiPhishingCode))

  expect(seen.size).toBe(50)
})

/** Read by eye against an email: 0/O and 1/I must not both appear. */
it('avoids the characters that are misread', () => {
  const codes = Array.from({ length: 200 }, suggestAntiPhishingCode).join('')

  expect(codes).not.toMatch(/[ILOU]/)
})
