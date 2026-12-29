/**
 * Client-side marker for the "Become a merchant" onboarding journey across
 * /become-merchant -> /verify-otp -> /enrol -> /merchant/dashboard.
 *
 * The backend does not accept desk metadata on /auth/register, so the chosen
 * desk name is held in sessionStorage until TOTP enrolment passes the money
 * gate (PRD §9.1), at which point POST /v1/p2p/merchant/desk opens the desk.
 *
 * A `kycPrompt` flag used to live here too, set at enrolment and read once to
 * decide whether to show an optional PAN/Aadhaar card. It is gone: document
 * verification is now the desk's real state on the server
 * (`GET /p2p/merchant/documents`), so a dismissible session flag could only
 * ever disagree with it.
 */

const PENDING_KEY = 'nx.merchant.onboarding'

export type PendingMerchantOnboarding = {
  deskName: string
  displayName: string
}

export function startMerchantOnboarding(data: PendingMerchantOnboarding): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(data))
  } catch {
    // sessionStorage unavailable (e.g. strict privacy mode) — caller falls back to location state
  }
}

export function readMerchantOnboarding(): PendingMerchantOnboarding | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingMerchantOnboarding>
    if (typeof parsed.deskName === 'string' && parsed.deskName.trim()) {
      return {
        deskName: parsed.deskName.trim(),
        displayName: typeof parsed.displayName === 'string' ? parsed.displayName : '',
      }
    }
    return null
  } catch {
    return null
  }
}

export function clearMerchantOnboarding(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY)
  } catch {
    // ignore
  }
}
