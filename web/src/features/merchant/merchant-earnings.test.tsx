import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantEarnings } from './MerchantEarningsPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const STATS = {
  completedTrades: 4,
  settledUsdt: '100.000000000000000000',
  settledInr: '9150.00',
  platformFeesPaidUsdt: '1.000000000000000000',
  todaySettledUsdt: '0.000000000000000000',
  todaySettledInr: '0.00',
  averageRating: null,
  ratingCount: 0,
  completionRate: null,
}

/** A desk row as `GET /p2p/merchant/desk` returns it. */
function desk(over: Record<string, unknown> = {}) {
  return {
    id: 'd1',
    deskName: 'Orbit Desk',
    status: 'ACTIVE',
    buyEnabled: true,
    sellEnabled: true,
    minOrderUsdt: null,
    maxOrderUsdt: null,
    platformMinUsdt: '10.00',
    platformMaxUsdt: '5000.00',
    ...over,
  }
}

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MerchantEarnings />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Route `/p2p/merchant/desk` to `deskRow`; stats are always the same here. */
function serve(deskRow: unknown, stats: unknown = STATS) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/merchant/stats') return stats as never
    if (path === '/p2p/merchant/desk') return deskRow as never
    return {} as never
  })
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})

afterEach(() => cleanup())

it('shows LIVE when the desk is active and taking a side', async () => {
  serve(desk())
  mount()
  expect(await screen.findByText('LIVE')).toBeInTheDocument()
})

/**
 * The regression this file exists for. The badge was the literal string
 * `LIVE`, so a desk with both sides switched off still advertised itself as
 * trading.
 */
it('shows PAUSED, not LIVE, when the merchant has closed both sides', async () => {
  serve(desk({ buyEnabled: false, sellEnabled: false }))
  mount()
  expect(await screen.findByText('PAUSED')).toBeInTheDocument()
  expect(screen.queryByText('LIVE')).not.toBeInTheDocument()
})

it('shows the real status when the platform has stopped the desk', async () => {
  serve(desk({ status: 'INACTIVE' }))
  mount()
  // Twice: the header badge and the Desk Status row.
  expect(await screen.findAllByText('INACTIVE')).toHaveLength(2)
  expect(screen.queryByText('LIVE')).not.toBeInTheDocument()
})

it('does not claim LIVE when the merchant has no desk', async () => {
  serve(null)
  mount()
  expect(await screen.findByText('No desk')).toBeInTheDocument()
  expect(screen.queryByText('LIVE')).not.toBeInTheDocument()
})

it('does not claim LIVE when the desk query fails', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/merchant/stats') return STATS as never
    throw new Error('desk unavailable')
  })
  mount()
  expect(await screen.findByText('Status unavailable')).toBeInTheDocument()
  expect(screen.queryByText('LIVE')).not.toBeInTheDocument()
})

/**
 * These stats counted P2P trades only, so a desk that had delivered a
 * gift-card sourcing job and been paid for it saw none of that money here.
 */
it('shows the gift-card payouts a desk has earned', async () => {
  serve(desk(), {
    ...STATS,
    giftCard: {
      deliveredJobs: 3,
      payoutUsdt: '16.290000000000000000',
      todayPayoutUsdt: '5.430000000000000000',
      bondHeldUsdt: '5.430000000000000000',
    },
  })
  mount()

  expect(await screen.findByText(/gift card sourcing/i)).toBeInTheDocument()
  expect(screen.getByText('3')).toBeInTheDocument()
  expect(screen.getByText('16.29 USDT')).toBeInTheDocument()
  // The delivery journal does not return the bond; the complaint window has
  // to close first, so the desk is told what is still held.
  expect(screen.getByText(/bond still held/i)).toBeInTheDocument()
})

/** Two different trades with two different risks: never one combined total. */
it('keeps the sourcing payout out of the P2P settled volume', async () => {
  serve(desk(), {
    ...STATS,
    giftCard: {
      deliveredJobs: 3,
      payoutUsdt: '16.290000000000000000',
      todayPayoutUsdt: '5.430000000000000000',
      bondHeldUsdt: '0',
    },
  })
  mount()

  await screen.findByText(/gift card sourcing/i)
  // The hero still reports the P2P figure alone.
  expect(screen.getByText('₹9,150.00')).toBeInTheDocument()
  expect(screen.queryByText(/116\.29/)).toBeNull()
})

it('hides the sourcing card for a desk that has never sourced', async () => {
  serve(desk())
  mount()

  await screen.findByText(/orbit desk/i)
  expect(screen.queryByText(/gift card sourcing/i)).toBeNull()
})
