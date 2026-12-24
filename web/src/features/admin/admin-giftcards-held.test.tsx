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

const mockApi = vi.mocked(api)

const heldOrder = (over: Record<string, unknown> = {}) => ({
  id: 'gco-1',
  source: 'PROVIDER',
  productId: 42,
  productName: 'Amazon Pay',
  packId: 7,
  packLabel: '₹1,000',
  faceValueInr: '1000.00',
  priceInr: '1010.00',
  rateInr: '91.50',
  usdtAmount: '11.038251366120218579',
  status: 'MANUAL_REVIEW',
  errorCode: 'PROVIDER_FLAGGED',
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:05:00.000Z',
  userId: 'cust-abc',
  ...over,
})

interface Routed {
  path: string
  init?: { method?: string; body?: string }
}

/** The adapter sends a JSON string, as every other mutation here does. */
function sentBody(call: Routed): Record<string, unknown> | undefined {
  return call.init?.body
    ? (JSON.parse(call.init.body) as Record<string, unknown>)
    : undefined
}

/** A signed-in SUPER_ADMIN, which is who this screen is for. */
const ADMIN_AUTH = {
  user: {
    id: 'admin-1',
    email: 'admin@example.test',
    displayName: 'Admin',
    roles: ['SUPER_ADMIN'],
    status: 'ACTIVE',
  },
} as unknown as AuthContextValue

const calls: Routed[] = []
let resolveFails: (Error & { status?: number }) | null = null

function renderGiftCards(heldRows: unknown[] = []) {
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
    if (path === '/admin/store/held') return heldRows as never
    if (path.endsWith('/resolve')) {
      if (resolveFails) throw resolveFails
      return { ok: true } as never
    }
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // The page reads the signed-in role (to decide whether money columns are
  // offered) and its own path (to pick the open tab), so it needs both an
  // auth context and a router — neither of which it needed when this suite
  // was written.
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={ADMIN_AUTH}>
        <MemoryRouter>
          <AdminGiftCards />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

/** Opens the held tab and the resolve form on the one held row. */
async function openResolveForm(): Promise<void> {
  await userEvent.click(
    screen.getByRole('button', { name: /Held for Manual Review/i }),
  )
  await waitFor(() => expect(screen.getByText('cust-abc')).toBeInTheDocument())
  await userEvent.click(screen.getByRole('button', { name: /^resolve/i }))
}

function resolveCall(): Routed | undefined {
  return calls.find((c) => c.path.endsWith('/resolve'))
}

beforeEach(() => {
  mockApi.mockReset()
  calls.length = 0
  resolveFails = null
})
afterEach(cleanup)

it('lists held orders with the customer, the pack and the amount held', async () => {
  renderGiftCards([heldOrder()])
  screen.getByRole('button', { name: /Held for Manual Review/i }).click()
  await waitFor(() => expect(screen.getByText('cust-abc')).toBeInTheDocument())
  expect(screen.getByText('₹1,000')).toBeInTheDocument()
  expect(screen.getByText(/11.03 USDT/)).toBeInTheDocument()
})

it('resolves a held order as delivered with a code', async () => {
  renderGiftCards([heldOrder()])
  await openResolveForm()

  await userEvent.click(screen.getByRole('radio', { name: /delivered/i }))
  await userEvent.type(screen.getByLabelText(/^code/i), 'AMZN-GIFT-7781')
  await userEvent.type(screen.getByLabelText(/^pin/i), '4455')
  await userEvent.type(screen.getByLabelText(/reason/i), 'delivered by hand')
  await userEvent.click(screen.getByRole('button', { name: /confirm/i }))

  await waitFor(() => expect(resolveCall()).toBeDefined())
  const call = resolveCall()!
  // Our order id — the API looks the provider's id up from the row, because
  // the browser has no business knowing the engine's own identifiers.
  expect(call.path).toBe('/admin/store/orders/gco-1/resolve')
  expect(call.init?.method).toBe('POST')
  expect(sentBody(call)).toMatchObject({
    status: 'COMPLETED',
    code: 'AMZN-GIFT-7781',
    pin: '4455',
    reason: 'delivered by hand',
  })
})

it('resolves a held order as failed with a reason', async () => {
  renderGiftCards([heldOrder()])
  await openResolveForm()

  await userEvent.click(screen.getByRole('radio', { name: /failed/i }))
  await userEvent.type(screen.getByLabelText(/reason/i), 'provider never delivered')
  await userEvent.click(screen.getByRole('button', { name: /confirm/i }))

  await waitFor(() => expect(resolveCall()).toBeDefined())
  expect(sentBody(resolveCall()!)).toMatchObject({
    status: 'FAILED',
    reason: 'provider never delivered',
  })
})

it('will not submit a resolution with no reason', async () => {
  renderGiftCards([heldOrder()])
  await openResolveForm()

  await userEvent.click(screen.getByRole('radio', { name: /failed/i }))
  await userEvent.click(screen.getByRole('button', { name: /confirm/i }))

  expect(screen.getByText(/needs a reason/i)).toBeInTheDocument()
  expect(resolveCall()).toBeUndefined()
})

it('will not submit a delivered resolution with no code', async () => {
  // A COMPLETED order with no card sealed against it leaves the customer a
  // settled purchase and nothing to show for it, and the reveal route
  // answers 409 forever.
  renderGiftCards([heldOrder()])
  await openResolveForm()

  await userEvent.click(screen.getByRole('radio', { name: /delivered/i }))
  await userEvent.type(screen.getByLabelText(/reason/i), 'delivered by hand')
  await userEvent.click(screen.getByRole('button', { name: /confirm/i }))

  expect(screen.getByText(/needs the card code/i)).toBeInTheDocument()
  expect(resolveCall()).toBeUndefined()
})

it('tells the admin the customer is refunded by the engine callback, not by this button', async () => {
  // The refund is a journal our API posts when the engine's signed callback
  // arrives. A screen that implied this button moved the money would have an
  // admin reporting a bug every time it took a second.
  renderGiftCards([heldOrder()])
  await openResolveForm()

  // Said twice on purpose — once on the queue banner, once in the form the
  // admin is actually looking at when they press the button.
  expect(screen.getAllByText(/callback/i).length).toBeGreaterThanOrEqual(2)
  expect(screen.getAllByText(/not by this button/i).length).toBeGreaterThan(0)
})

it('surfaces a 503 as the engine being unreachable', async () => {
  resolveFails = Object.assign(new Error('engine down'), { status: 503 })
  renderGiftCards([heldOrder()])
  await openResolveForm()

  await userEvent.click(screen.getByRole('radio', { name: /failed/i }))
  await userEvent.type(screen.getByLabelText(/reason/i), 'provider never delivered')
  await userEvent.click(screen.getByRole('button', { name: /confirm/i }))

  await waitFor(() =>
    expect(screen.getByText(/could not be reached/i)).toBeInTheDocument(),
  )
})

// The mock Merchant Forwarded and Dispatch Simulator tabs used to sit here
// behind a Demo badge. They were removed outright instead, so every tab this
// page still shows is served by a real route. The guard is now that no mock
// tab came back unbadged, rather than that a badge is present.
it('carries no mock tab: the demo tabs were removed, not badged', async () => {
  renderGiftCards([])
  expect(screen.queryByText(/Merchant Forwarded/i)).toBeNull()
  expect(screen.queryByText(/Dispatch Simulator/i)).toBeNull()
  expect(screen.queryByText('Demo')).toBeNull()
})
