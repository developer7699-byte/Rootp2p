import { api } from '@/lib/api'

/**
 * Price alerts (`/v1/rate-alerts`).
 *
 * An alert fires once and switches itself off. A rate sitting near the
 * target crosses back and forth all afternoon, and one that re-fires on
 * every crossing turns a single piece of news into a stream of them.
 */
export type RateAlert = {
  id: string
  direction: 'ABOVE' | 'BELOW'
  targetInr: string
  active: boolean
  triggeredAt: string | null
  triggeredRateInr: string | null
  createdAt: string
}

export type RateAlertsPage = {
  alerts: RateAlert[]
  /** The engine's indicative rate. Null when pricing is down. */
  currentRateInr: string | null
}

export async function fetchRateAlerts(): Promise<RateAlertsPage> {
  return api<RateAlertsPage>('/rate-alerts')
}

export async function createRateAlert(input: {
  direction: 'ABOVE' | 'BELOW'
  targetInr: string
}): Promise<RateAlert> {
  return api<RateAlert>('/rate-alerts', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function deleteRateAlert(id: string): Promise<void> {
  await api<{ id: string }>(`/rate-alerts/${id}`, { method: 'DELETE' })
}
