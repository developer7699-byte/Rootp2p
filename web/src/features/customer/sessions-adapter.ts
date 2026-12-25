import { api } from '@/lib/api'

/**
 * One signed-in device, as `GET /auth/sessions` reports it.
 *
 * `id` is the session family, not a row: the engine rotates refresh tokens
 * on every access refresh, so a device is the family those rows share.
 * `lastSeenAt` is that last refresh — the device's current session began
 * earlier, and the engine does not claim to know when.
 */
export type DeviceSession = {
  id: string
  userAgent: string | null
  ipAddress: string | null
  lastSeenAt: string
  expiresAt: string
  /** The device making the request. Never offered as something to sign out. */
  current: boolean
}

export async function fetchSessions(): Promise<DeviceSession[]> {
  return api<DeviceSession[]>('/auth/sessions')
}

export async function revokeSession(id: string): Promise<void> {
  await api<{ id: string }>(`/auth/sessions/${id}`, { method: 'DELETE' })
}

/** Signs out every device except this one. Returns how many ended. */
export async function revokeOtherSessions(): Promise<number> {
  const res = await api<{ revoked: number }>('/auth/sessions/revoke-others', {
    method: 'POST',
  })
  return res.revoked
}

/**
 * A readable name for a user-agent string.
 *
 * Deliberately coarse. The point is to help someone recognise their own
 * devices, and a precise parse of a header that lies by convention would
 * suggest a certainty this does not have. Anything unrecognised keeps the
 * raw string, which is more useful than calling it "Unknown".
 */
export function deviceName(userAgent: string | null): string {
  if (!userAgent) return 'Unidentified device'

  const platform = /iphone|ipad/i.test(userAgent)
    ? 'iPhone / iPad'
    : /android/i.test(userAgent)
      ? 'Android'
      : /macintosh|mac os/i.test(userAgent)
        ? 'Mac'
        : /windows/i.test(userAgent)
          ? 'Windows'
          : /linux/i.test(userAgent)
            ? 'Linux'
            : null

  const browser = /edg\//i.test(userAgent)
    ? 'Edge'
    : /opr\/|opera/i.test(userAgent)
      ? 'Opera'
      : /chrome\//i.test(userAgent)
        ? 'Chrome'
        : /safari\//i.test(userAgent)
          ? 'Safari'
          : /firefox\//i.test(userAgent)
            ? 'Firefox'
            : null

  if (platform && browser) return `${browser} on ${platform}`
  return platform ?? browser ?? userAgent
}
