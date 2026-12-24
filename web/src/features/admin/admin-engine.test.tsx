import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminGiftCards } from './AdminGiftCardsPage'
import { api } from '@/lib/api'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { MemoryRouter } from 'react-router-dom'
/** A signed-in SUPER_ADMIN, which is who these screens are for. */
const ADMIN_AUTH = {
  user: {
    id: 'admin-1',
    email: 'admin@example.test',
    displayName: 'Admin',
    roles: ['SUPER_ADMIN'],
    status: 'ACTIVE',
  },
} as unknown as AuthContextValue


const mockApi = vi.mocked(api)

/** What `GET /api/v1/health` on the engine actually answers. */
const health = (over: Record<string, unknown> = {}) => ({
  status: 'ok',
  version: '3.0.0',
  mode: 'DRY_RUN',
  purchases_paused: false,
  pause_reason: '',
  accounts_total: 5,
  accounts_healthy: 4,
  catalog_sync_stale: false,
  last_sync_at: '2026-12-13T06:30:00.000Z',
  unacknowledged_alerts: 2,
  ...over,
})

interface Routed {
  path: string
  init?: { method?: string; body?: string }
}

/** The adapter sends a JSON string, the way every other mutation here does. */
function sentBody(call: Routed): unknown {
  return call.init?.body ? JSON.parse(call.init.body) : undefined
}

function renderEngine(
  opts: { health?: unknown; healthFails?: Error } = {},
): { calls: Routed[] } {
  const calls: Routed[] = []
  mockApi.mockImplementation(async (path: string, init?: unknown) => {
    calls.push({ path, init: init as Routed['init'] })
    // The vault reads fire on every tab — the stock tile above the tabs is
    // served by them. Answered with an empty vault so this suite exercises
    // the engine, not the vault. Guarded on the path being a string at all:
    // this double is also reached once while React is tearing the tree down.
    if (typeof path === 'string' && path.startsWith('/admin/store/vault/brands')) {
      return [] as never
    }
    if (typeof path === 'string' && path.startsWith('/admin/store/vault')) {
      return { cards: [], summary: { count: 0, faceValueInr: '0.00' } } as never
    }
    if (path === '/admin/store/held') return [] as never
    if (path === '/admin/store/engine/health') {
      if (opts.healthFails) throw opts.healthFails
      return (opts.health ?? health()) as never
    }
    return { ok: true } as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // These screens read the signed-in role and their own path, so they need
  // an auth context and a router. Neither was required when this suite was
  // written.
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={ADMIN_AUTH}>
        <MemoryRouter>
          <AdminGiftCards />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
  return { calls }
}

async function openEngineTab(): Promise<void> {
  await userEvent.click(
    screen.getByRole('button', { name: /fulfilment engine/i }),
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

it('shows the engine mode, healthy accounts and sync freshness', async () => {
  renderEngine()
  await openEngineTab()

  // DRY_RUN is rendered, not assumed: an engine in DRY_RUN buys nothing, and
  // an admin who cannot see that from the screen will read a day of
  // "successful" orders as real.
  await waitFor(() => expect(screen.getAllByText(/DRY_RUN/).length).toBeGreaterThan(0))
  expect(screen.getByText(/4 of 5/)).toBeInTheDocument()
  expect(screen.getByText(/catalogue is fresh/i)).toBeInTheDocument()
})

it('shows a stale catalogue as stale', async () => {
  renderEngine({ health: health({ catalog_sync_stale: true }) })
  await openEngineTab()

  await waitFor(() =>
    expect(screen.getByText(/catalogue is stale/i)).toBeInTheDocument(),
  )
})

it('shows a dead engine as unavailable, not as zero accounts', async () => {
  // A 503 rendered as "0 of 0 accounts healthy" is a screen that looks like a
  // working engine with nothing in it — the one reading an admin must never
  // be given, because the answer to each is different.
  renderEngine({ healthFails: new Error('503 engine unreachable') })
  await openEngineTab()

  await waitFor(() =>
    expect(screen.getByText(/could not be reached/i)).toBeInTheDocument(),
  )
  expect(screen.queryByText(/0 of 0/)).toBeNull()
})

it('requires a reason to pause', async () => {
  const { calls } = renderEngine()
  await openEngineTab()
  await waitFor(() => expect(screen.getAllByText(/DRY_RUN/).length).toBeGreaterThan(0))

  await userEvent.click(screen.getByRole('button', { name: /^pause/i }))

  expect(screen.getByText(/needs a reason/i)).toBeInTheDocument()
  expect(calls.some((c) => c.path === '/admin/store/engine/pause')).toBe(false)
})

it('warns that a pause holds customer money before confirming', async () => {
  const { calls } = renderEngine()
  await openEngineTab()
  await waitFor(() => expect(screen.getAllByText(/DRY_RUN/).length).toBeGreaterThan(0))

  await userEvent.type(
    // Addressed by id rather than by label. The engine tab carries several
    // reason fields now — a catalogue change, a margin change, and signing
    // an account back in — so the label alone is ambiguous and this is the
    // pause's own.
    document.getElementById('engine-pause-reason')!,
    'provider price feed is wrong',
  )
  await userEvent.click(screen.getByRole('button', { name: /^pause/i }))

  // The warning is the point of the confirmation. A paused engine queues
  // orders and each queued order keeps its customer's USDT locked, exactly
  // as a held one does — and the copy has to say "not refunded", because
  // "paused" on its own reads as "nothing is happening".
  expect(screen.getByText(/not refunded/i)).toBeInTheDocument()
  expect(screen.getAllByText(/locked/i).length).toBeGreaterThan(0)
  expect(calls.some((c) => c.path === '/admin/store/engine/pause')).toBe(false)

  await userEvent.click(screen.getByRole('button', { name: /confirm/i }))

  await waitFor(() =>
    expect(calls.some((c) => c.path === '/admin/store/engine/pause')).toBe(
      true,
    ),
  )
  const pause = calls.find((c) => c.path === '/admin/store/engine/pause')!
  expect(pause.init?.method).toBe('POST')
  expect(sentBody(pause)).toMatchObject({
    reason: 'provider price feed is wrong',
  })
})

it('offers resume once the engine is paused', async () => {
  renderEngine({
    health: health({
      purchases_paused: true,
      pause_reason: 'provider price feed is wrong',
    }),
  })
  await openEngineTab()

  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^resume/i })).toBeInTheDocument(),
  )
  // And says why it is paused, so the admin resuming is not the only person
  // who knows.
  expect(screen.getByText(/provider price feed is wrong/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^pause/i })).toBeNull()
})

it('no longer badges the engine tab as a demo', async () => {
  renderEngine()
  await openEngineTab()
  await waitFor(() => expect(screen.getAllByText(/DRY_RUN/).length).toBeGreaterThan(0))

  const tab = screen.getByRole('button', { name: /fulfilment engine/i })
  expect(tab.textContent).not.toMatch(/demo/i)
})
