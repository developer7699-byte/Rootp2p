const KEY = 'fundfusion_pending_referral_code'

/**
 * The `?ref=` an invite link arrives with, held until the account is created.
 *
 * It has to survive a navigation: somebody lands on the share link, reads the
 * page, then clicks through to Register. Without this the code is lost at the
 * first route change and every share link attributes nothing — which is
 * exactly the state the referral feature was in before this existed.
 *
 * `sessionStorage`, not `localStorage`, on purpose. The claim is "this visit
 * came from that link", and it should expire with the visit rather than sit
 * on the machine attributing a sign-up weeks later to a link somebody once
 * opened.
 */
export function rememberReferralCode(search: string): void {
  const code = new URLSearchParams(search).get('ref')?.trim()
  if (!code) return

  // The engine's codes are REF + 10 characters from a confusable-free
  // alphabet. Anything else is a typo or someone probing, and storing it
  // would only produce a request the engine answers with "no such code".
  if (!/^REF[0-9A-HJKMNP-TV-Z]{10}$/i.test(code)) return

  try {
    sessionStorage.setItem(KEY, code.toUpperCase())
  } catch {
    // A browser refusing storage costs an attribution, never a sign-up.
  }
}

export function pendingReferralCode(): string | undefined {
  try {
    return sessionStorage.getItem(KEY) ?? undefined
  } catch {
    return undefined
  }
}

/** Cleared once registration has carried it, so a second account is its own. */
export function clearReferralCode(): void {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* nothing to clear */
  }
}
