import { beforeEach, expect, it, vi } from 'vitest'
import { api } from './api'

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

it('calls the /api/v1 base and returns the envelope data', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { id: 'u1' } }),
  })
  vi.stubGlobal('fetch', fetchMock)

  const result = await api<{ id: string }>('/auth/me')

  expect(result).toEqual({ id: 'u1' })
  expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/v1\/auth\/me$/)
})

it('sends the bearer token from nx.access when present', async () => {
  localStorage.setItem('nx.access', 'tok123')
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: {} }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await api('/auth/me')

  const headers = new Headers(fetchMock.mock.calls[0][1].headers)
  expect(headers.get('Authorization')).toBe('Bearer tok123')
})

it('refreshes on a 401 against /api/v1/auth/refresh then retries', async () => {
  localStorage.setItem('nx.access', 'old')
  localStorage.setItem('nx.refresh', 'r1')
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ success: false, error: { code: 'TOKEN_INVALID', message: 'x' } }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { accessToken: 'new', refreshToken: 'r2' } }),
    })
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { ok: 1 } }),
    })
  vi.stubGlobal('fetch', fetchMock)

  const result = await api<{ ok: number }>('/wallet')

  expect(result).toEqual({ ok: 1 })
  expect(localStorage.getItem('nx.access')).toBe('new')
  expect(String(fetchMock.mock.calls[1][0])).toMatch(/\/api\/v1\/auth\/refresh$/)
})

it('surfaces a Nest-style error message, not the generic fallback', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false,
    status: 401,
    json: async () => ({
      message: 'That email and password do not match.',
      error: 'Unauthorized',
      statusCode: 401,
    }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await expect(api('/auth/login', { method: 'POST' })).rejects.toThrow(
    'That email and password do not match.',
  )
})

it('deduplicates concurrent refreshes so the rotated token is never replayed', async () => {
  localStorage.setItem('nx.access', 'expired')
  localStorage.setItem('nx.refresh', 'r1')

  let refreshCalls = 0
  let releaseRefresh!: () => void
  const refreshGate = new Promise<void>((resolve) => {
    releaseRefresh = resolve
  })

  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get('Authorization')
    if (url.endsWith('/auth/refresh')) {
      refreshCalls += 1
      await refreshGate
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { accessToken: 'fresh', refreshToken: 'r2' },
        }),
      }
    }
    if (auth === 'Bearer expired') {
      return {
        ok: false,
        status: 401,
        json: async () => ({
          success: false,
          error: { code: 'TOKEN_INVALID', message: 'expired' },
        }),
      }
    }
    if (auth === 'Bearer fresh') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { url } }),
      }
    }
    throw new Error(`unexpected ${url} ${auth}`)
  })
  vi.stubGlobal('fetch', fetchMock)

  const p1 = api<{ url: string }>('/auth/me')
  const p2 = api<{ url: string }>('/auth/me')

  await new Promise((r) => setTimeout(r, 0))
  expect(refreshCalls).toBe(1)
  releaseRefresh()

  const [r1, r2] = await Promise.all([p1, p2])
  expect(r1.url).toMatch(/\/auth\/me$/)
  expect(r2.url).toMatch(/\/auth\/me$/)
  expect(refreshCalls).toBe(1)
  expect(localStorage.getItem('nx.access')).toBe('fresh')
  expect(localStorage.getItem('nx.refresh')).toBe('r2')
})

it('does not call /auth/refresh when /auth/login returns 401 with stale tokens', async () => {
  localStorage.setItem('nx.access', 'stale')
  localStorage.setItem('nx.refresh', 'r-stale')
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false,
    status: 401,
    json: async () => ({
      message: 'Bad credentials',
      error: 'Unauthorized',
      statusCode: 401,
    }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await expect(api('/auth/login', { method: 'POST' })).rejects.toThrow('Bad credentials')
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('reuses a freshly rotated token when a delayed 401 arrives after refresh finished', async () => {
  localStorage.setItem('nx.access', 'expired')
  localStorage.setItem('nx.refresh', 'r1')

  let releaseSecondInitial!: () => void
  const secondGate = new Promise<void>((resolve) => {
    releaseSecondInitial = resolve
  })
  let meCalls = 0
  let refreshCalls = 0

  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get('Authorization')
    if (url.endsWith('/auth/refresh')) {
      refreshCalls += 1
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { accessToken: 'fresh', refreshToken: 'r2' },
        }),
      }
    }
    if (auth === 'Bearer expired') {
      meCalls += 1
      if (meCalls === 2) await secondGate
      return {
        ok: false,
        status: 401,
        json: async () => ({
          success: false,
          error: { code: 'TOKEN_INVALID', message: 'expired' },
        }),
      }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { ok: true } }),
    }
  })
  vi.stubGlobal('fetch', fetchMock)

  const p1 = api<{ ok: boolean }>('/auth/me')
  const p2 = api<{ ok: boolean }>('/auth/me')
  await p1
  releaseSecondInitial()
  await p2

  expect(refreshCalls).toBe(1)
})

/**
 * The engine cannot tell a second sign-in from this browser apart from a
 * sign-in on a new laptop, so every sign-in used to add a row to
 * "Signed-In Devices" that nothing ever removed.
 */
it('sends a device id, and the same one on every request', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: {} }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await api('/auth/me')
  await api('/wallet/balances')

  const first = new Headers(fetchMock.mock.calls[0][1].headers).get('X-Device-Id')
  const second = new Headers(fetchMock.mock.calls[1][1].headers).get('X-Device-Id')
  expect(first).toBeTruthy()
  expect(second).toBe(first)
  expect(localStorage.getItem('nx.device')).toBe(first)
})

it('keeps the device id it already stored, across sign-ins', async () => {
  localStorage.setItem('nx.device', 'device-abc')
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: {} }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await api('/auth/me')

  const headers = new Headers(fetchMock.mock.calls[0][1].headers)
  expect(headers.get('X-Device-Id')).toBe('device-abc')
})
