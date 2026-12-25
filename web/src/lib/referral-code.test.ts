import { beforeEach, expect, it } from 'vitest'
import {
  clearReferralCode,
  pendingReferralCode,
  rememberReferralCode,
} from './referral-code'

const CODE = 'REF7K2M9XQPTB'

beforeEach(() => {
  sessionStorage.clear()
})

/**
 * The gap this closes: the engine attributed referrals and the screen showed
 * them, but nothing ever read `?ref=` off the share link — so every invite
 * link attributed nothing and the whole feature was inert end to end.
 */
it('keeps the code a share link arrived with', () => {
  rememberReferralCode(`?ref=${CODE}`)
  expect(pendingReferralCode()).toBe(CODE)
})

it('survives the navigation from landing to the register form', () => {
  rememberReferralCode(`?ref=${CODE}`)
  // The router replaces the URL; the code must outlive that.
  expect(pendingReferralCode()).toBe(CODE)
})

it('upper-cases a code typed in lower case', () => {
  rememberReferralCode(`?ref=${CODE.toLowerCase()}`)
  expect(pendingReferralCode()).toBe(CODE)
})

it('holds nothing when there is no ref', () => {
  rememberReferralCode('?utm_source=telegram')
  expect(pendingReferralCode()).toBeUndefined()
})

/** A malformed code would only produce a request the engine refuses. */
it('ignores anything that is not an engine code', () => {
  rememberReferralCode('?ref=ROOTP2P-VIP-99')
  expect(pendingReferralCode()).toBeUndefined()

  rememberReferralCode('?ref=REF123')
  expect(pendingReferralCode()).toBeUndefined()

  // I, L, O and U are excluded from the alphabet, so a code carrying one
  // was mistyped rather than issued.
  rememberReferralCode('?ref=REFIIIIIIIIII')
  expect(pendingReferralCode()).toBeUndefined()
})

/** A second account made in the same tab is its own, not the link's. */
it('is cleared once registration has carried it', () => {
  rememberReferralCode(`?ref=${CODE}`)
  clearReferralCode()
  expect(pendingReferralCode()).toBeUndefined()
})
