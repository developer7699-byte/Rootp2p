import { api } from '@/lib/api'

/**
 * The prices the platform is quoting right now (`/v1/rates`).
 *
 * Indicative. The rate that binds a trade is taken by the engine when the
 * order is created, not read here. Either side is null when there is no
 * price to show — a dead feed with no admin-typed band — and a screen then
 * says so rather than printing a number nobody set.
 */
export type PlatformRates = {
  buyInr: string | null
  sellInr: string | null
}

export async function fetchPlatformRates(): Promise<PlatformRates> {
  return api<PlatformRates>('/rates')
}
