import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AccountLive } from './ops-pages'
import { api } from '@/lib/api'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'

const mockApi = vi.mocked(api)

const auth = {
  user: { id: 'u1', email: 'a@b.co', roles: ['CUSTOMER'], status: 'ACTIVE' },
  logout: vi.fn(),
} as unknown as AuthContextValue

const device = (over: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  ipAddress: '203.0.113.9',
  lastSeenAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  current: true,
  ...over,
})

const OTHER = device({
  id: '22222222-2222-4222-8222-222222222222',
  userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36',
  ipAddress: '198.51.100.4',
  current: false,
})

function mount(rows: unknown[]) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/auth/sessions' && method === 'GET') return rows as never
    if (path === '/auth/sessions/revoke-others' && method === 'POST')
      return { revoked: 1 } as never
    if (path.startsWith('/auth/sessions/') && method === 'DELETE')
      return { id: 'gone' } as never
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>
          <MemoryRouter>
            <AccountLive title="Sessions" section="sessions" />
          </MemoryRouter>
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it('lists every signed-in device from the engine, not just this browser', async () => {
  mount([device(), OTHER])

  expect(await screen.findByText(/Chrome on Mac/)).toBeInTheDocument()
  expect(screen.getByText(/Chrome on Android/)).toBeInTheDocument()
  expect(screen.getByText('203.0.113.9')).toBeInTheDocument()
  expect(screen.getByText('198.51.100.4')).toBeInTheDocument()
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/auth/sessions'))
})

/** Signing yourself out from a list of other devices is just Log out. */
it('offers no sign-out for the device being used', async () => {
  mount([device()])

  await screen.findByText(/Chrome on Mac/)
  expect(screen.getByText('This device')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^sign out$/i })).toBeNull()
  expect(
    screen.getByRole('button', { name: /no other devices signed in/i }),
  ).toBeDisabled()
})

it('signs out one other device through the engine', async () => {
  mount([device(), OTHER])

  await screen.findByText(/Chrome on Android/)
  await userEvent.click(screen.getByRole('button', { name: /^sign out$/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith(`/auth/sessions/${OTHER.id}`, {
      method: 'DELETE',
    }),
  )
})

it('revokes other devices without ending this session', async () => {
  mount([device(), OTHER])

  await screen.findByText(/Chrome on Android/)
  await userEvent.click(
    screen.getByRole('button', { name: /sign out 1 other device/i }),
  )

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/auth/sessions/revoke-others', {
      method: 'POST',
    }),
  )
  expect(auth.logout).not.toHaveBeenCalled()
})
