import { api } from '@/lib/api'

/**
 * Refer and earn (`GET /v1/referrals`).
 *
 * There is no earnings field, and the screen must not invent one. The engine
 * has no referral commission: no rate is agreed, no revenue account exists,
 * and no journal posts one. PRD §5 rule 1 is that balances come from the
 * ledger and nowhere else, so a commission figure assembled in the browser
 * would be a number the customer reads as money they are owed.
 *
 * What is here is real: the code, who used it, and what they have settled.
 */
export type Referral = {
  /** Masked by the engine — a first name and an initial. */
  name: string
  joinedAt: string
  completedTrades: number
  settledUsdt: string
}

export type ReferralSummary = {
  code: string
  shareUrl: string
  totalReferrals: number
  totalSettledUsdt: string
  referrals: Referral[]
}

export async function fetchReferrals(): Promise<ReferralSummary> {
  return api<ReferralSummary>('/referrals')
}
