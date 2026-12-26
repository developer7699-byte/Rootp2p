const API = import.meta.env.VITE_API_URL ?? '/api/v1'

type Envelope<T> = {
  success: boolean
  data?: T
  error?: { code: string; message: string }
  meta?: { simulated?: boolean }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    // The raw parsed response body, for the rare caller that needs a
    // field beyond status/code/message (e.g. the store's PRICE_CHANGED
    // figures). Most callers never touch this.
    public body?: unknown,
  ) {
    super(message)
  }
}

const PUBLIC_AUTH_PATHS = new Set([
  '/auth/refresh',
  '/auth/login',
  '/auth/login/verify',
  '/auth/register',
  '/auth/register/verify',
  '/auth/forgot-password',
  '/auth/forgot-password/verify',
  '/auth/reset-password',
  '/auth/google',
])

/**
 * This browser's id for itself.
 *
 * A session family is one sign-in, not one device, and the engine cannot
 * tell a second sign-in from this browser apart from a sign-in on a new
 * laptop. Without this, "Signed-In Devices" grew a row every time you signed
 * in here and never lost one, since logging out only dropped the tokens.
 * Kept across sign-outs on purpose — that is what makes it a device.
 */
export function deviceId(): string {
  let id = localStorage.getItem('nx.device')
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem('nx.device', id)
  }
  return id
}

let refreshPromise: Promise<string | null> | null = null

async function doRefresh(failedToken: string): Promise<string | null> {
  // Another request (or another tab while we waited for the lock) may have
  // already rotated the tokens.
  const latestAccess = localStorage.getItem('nx.access')
  if (latestAccess && latestAccess !== failedToken) {
    return latestAccess
  }

  const refreshToken = localStorage.getItem('nx.refresh')
  if (!refreshToken) return null

  try {
    const refreshRes = await fetch(`${API}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId() },
      body: JSON.stringify({ refreshToken }),
    })
    const refreshBody = (await refreshRes.json().catch(() => ({}))) as Envelope<{
      accessToken: string
      refreshToken: string
    }>
    if (refreshRes.ok && refreshBody.success && refreshBody.data?.accessToken) {
      // Do not resurrect a session if the user logged out while refreshing.
      if (localStorage.getItem('nx.refresh') !== refreshToken) {
        return localStorage.getItem('nx.access')
      }
      localStorage.setItem('nx.access', refreshBody.data.accessToken)
      localStorage.setItem('nx.refresh', refreshBody.data.refreshToken)
      return refreshBody.data.accessToken
    }
    return null
  } catch {
    return null
  }
}

async function refreshAccessToken(failedToken: string): Promise<string | null> {
  const latestAccess = localStorage.getItem('nx.access')
  if (latestAccess && latestAccess !== failedToken) {
    return latestAccess
  }

  if (!refreshPromise) {
    refreshPromise = (
      typeof navigator !== 'undefined' && navigator.locks?.request
        ? navigator.locks.request('nx.auth.refresh', () => doRefresh(failedToken))
        : doRefresh(failedToken)
    ).finally(() => {
      refreshPromise = null
    })
  }

  return refreshPromise
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem('nx.access')
  const headers = new Headers(init?.headers)
  headers.set('Content-Type', 'application/json')
  headers.set('X-Device-Id', deviceId())
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let res = await fetch(`${API}${path}`, { ...init, headers })
  let body = (await res.json().catch(() => ({}))) as Envelope<T>

  // Auto-refresh token on 401 or TOKEN_INVALID (single-flight so concurrent
  // requests do not replay the same rotated refresh token and trip reuse
  // detection on the server).
  if (
    (!res.ok || !body.success) &&
    (res.status === 401 || body.error?.code === 'TOKEN_INVALID') &&
    token &&
    localStorage.getItem('nx.refresh') &&
    !PUBLIC_AUTH_PATHS.has(path)
  ) {
    const nextToken = await refreshAccessToken(token)
    if (nextToken) {
      headers.set('Authorization', `Bearer ${nextToken}`)
      res = await fetch(`${API}${path}`, { ...init, headers })
      body = (await res.json().catch(() => ({}))) as Envelope<T>
    }
  }

  if (!res.ok || !body.success) {
    // Enveloped errors carry {error:{code,message}}; raw Nest exceptions carry
    // a top-level {message} (sometimes an array from ValidationPipe).
    const rawMsg =
      body.error?.message ??
      (body as { message?: string | string[] }).message
    const message = Array.isArray(rawMsg)
      ? rawMsg.join(', ')
      : rawMsg ?? 'Request failed'
    throw new ApiError(res.status, body.error?.code ?? 'ERROR', message, body)
  }
  return body.data as T
}
