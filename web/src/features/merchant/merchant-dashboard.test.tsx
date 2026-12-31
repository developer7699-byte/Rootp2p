import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantHome } from './MerchantDashboardPage'
import { api } from '@/lib/api'
import { AuthContext, type AuthContextValue, type SessionUser } from '@/lib/auth'

const mockApi = vi.mocked(api)

const merchantUser: SessionUser = {
  id: 'm1',
  email: 'm@b.co',
  displayName: 'Orbit',
  roles: ['MERCHANT'],
  status: 'ACTIVE',
}

const summary = (over: Record<string, unknown> = {}) => ({
  balances: {
    AVAILABLE: '120.000000000000000000',
    LOCKED: '30.000000000000000000',
    BONDED: '45.000000000000000000',
    PENDING: '0.000000000000000000',
  },
  usdtInrRate: '91.5',
  total: '150.000000000000000000',
  totalInr: '13725.00',
  address: '0xabc',
  network: 'BSC_TESTNET',
  ...over,
})

const feedOrder = (over: Record<string, unknown> = {}) => ({
  orderId: 'feed-1',
  side: 'BUY',
  usdtAmount: '50.000000000000000000',
  inrAmount: '4575.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.75',
  broadcastAt: '2026-12-03T00:00:00.000Z',
  expiresAt: '2026-12-03T00:10:00.000Z',
  obligationUsdt: '50.000000000000000000',
  ...over,
})

const order = (over: Record<string, unknown> = {}) => ({
  orderId: 'ord-buy',
  status: 'PAYMENT_SUBMITTED',
  side: 'BUY',
  usdtAmount: '20.000000000000000000',
  inrAmount: '1830.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.3',
  role: 'MERCHANT',
  merchantUserId: 'm1',
  utr: '42910',
  payeeInstruction: null,
  broadcastAt: null,
  updatedAt: '2026-12-03T00:00:00.000Z',
  ...over,
})

function engine(opts: {
  sum?: Record<string, unknown>
  feed?: unknown[]
  orders?: unknown[]
  desk?: unknown
}) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary') return summary(opts.sum) as never
    if (path === '/wallet/activity') return [] as never
    if (path === '/p2p/merchant/feed') return (opts.feed ?? []) as never
    if (path === '/p2p/orders') return (opts.orders ?? []) as never
    if (path === '/p2p/merchant/desk')
      return (opts.desk ?? { id: 'd1', deskName: 'Alpha Desk', status: 'ACTIVE', buyEnabled: true, sellEnabled: true }) as never
    return {} as never
  })
}

function renderHome(user: SessionUser | null = merchantUser) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const auth = { user, logout: vi.fn() } as unknown as AuthContextValue
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <MemoryRouter>
          <MerchantHome />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})
afterEach(cleanup)

it('shows the live desk vault — available, locked escrow and bond — from the v1 summary', async () => {
  engine({})
  renderHome()
  // available and locked carried through dp2 from 18-dp server strings
  expect(await screen.findByText(/120\.00 USDT/)).toBeInTheDocument()
  expect(screen.getByText(/30\.00 USDT/)).toBeInTheDocument()
  // BONDED surfaced so a SELL accept is visible, not swallowed
  expect(screen.getByText(/45\.00 USDT/)).toBeInTheDocument()
})

it('lists live customer orders from the merchant feed', async () => {
  engine({ feed: [feedOrder(), feedOrder({ orderId: 'feed-2', inrAmount: '9150.00' })] })
  renderHome()
  expect(await screen.findByText(/feed-1/)).toBeInTheDocument()
  expect(screen.getByText(/feed-2/)).toBeInTheDocument()
  // INR grouped, USDT at 2dp — never a JS-number format
  expect(screen.getByText(/9,150\.00/)).toBeInTheDocument()
})

it('surfaces a BUY needing receipt-confirmation under action required', async () => {
  engine({ orders: [order()] })
  renderHome()
  expect(await screen.findByText(/ord-buy/)).toBeInTheDocument()
  expect(screen.getByText(/Verify & Release/i)).toBeInTheDocument()
})

it('surfaces a SELL the merchant must pay (submit UTR) under action required', async () => {
  engine({ orders: [order({ orderId: 'ord-sell', side: 'SELL', status: 'ACCEPTED', utr: null })] })
  renderHome()
  expect(await screen.findByText(/ord-sell/)).toBeInTheDocument()
  expect(screen.getByText(/Submit UTR/i)).toBeInTheDocument()
})

it('does not fabricate unbacked desk stats — rating/earnings render as —', async () => {
  engine({})
  renderHome()
  await screen.findByText(/120\.00 USDT/)
  // the mock store seeded a 4.9 rating and ₹ earnings; the live dashboard must not invent them
  expect(screen.queryByText(/4\.9 Rating/)).not.toBeInTheDocument()
})

it('surfaces a feed failure honestly instead of showing the empty-book message', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary') return summary() as never
    if (path === '/wallet/activity') return [] as never
    if (path === '/p2p/merchant/feed') throw new Error('403 no desk')
    if (path === '/p2p/orders') return [] as never
    if (path === '/p2p/merchant/desk') return null as never
    return {} as never
  })
  renderHome()
  expect(await screen.findByText(/could not load the order feed/i)).toBeInTheDocument()
  expect(screen.queryByText(/appear here automatically/)).not.toBeInTheDocument()
})

it('surfaces a wallet failure instead of a silent zero balance', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary') throw new Error('500')
    if (path === '/wallet/activity') return [] as never
    if (path === '/p2p/merchant/feed') return [] as never
    if (path === '/p2p/orders') return [] as never
    if (path === '/p2p/merchant/desk') return null as never
    return {} as never
  })
  renderHome()
  expect(await screen.findByText(/could not load the desk balance/i)).toBeInTheDocument()
})

/**
 * A gift card order neither our stock nor Rooter can serve is broadcast to
 * desks an admin has granted GIFT_CARD_SOURCE (`/merchant/gift-card-desk`).
 * Quick Actions is the only reachable surface a desk can click into it from,
 * so the tile must be a real link there, gated on the session's capability.
 */
it('gives a desk holding GIFT_CARD_SOURCE a way into the gift card desk', async () => {
  engine({})
  renderHome({ ...merchantUser, capabilities: ['GIFT_CARD_SOURCE'] })
  expect(await screen.findByRole('link', { name: 'Gift Card Desk' })).toHaveAttribute(
    'href',
    '/merchant/gift-card-desk',
  )
})

it('hides the gift card desk from a desk without the capability', async () => {
  engine({})
  renderHome({ ...merchantUser, capabilities: [] })
  await screen.findByText('Desk Profile')
  expect(screen.queryByRole('link', { name: 'Gift Card Desk' })).not.toBeInTheDocument()
})

it('hides the gift card desk, and does not throw, when the session has no capabilities field at all', async () => {
  engine({})
  renderHome(merchantUser)
  await screen.findByText('Desk Profile')
  expect(screen.queryByRole('link', { name: 'Gift Card Desk' })).not.toBeInTheDocument()
})

it('hides the gift card desk, and does not throw, for a null session', async () => {
  engine({})
  renderHome(null)
  await screen.findByText('Desk Profile')
  expect(screen.queryByRole('link', { name: 'Gift Card Desk' })).not.toBeInTheDocument()
})
