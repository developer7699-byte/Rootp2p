import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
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
} as unknown as AuthContextValue

const SUMMARY = {
  code: 'REF7K2M9XQPTB',
  shareUrl: 'https://rootp2p.io/register?ref=REF7K2M9XQPTB',
  totalReferrals: 2,
  totalSettledUsdt: '1250.000000000000000000',
  referrals: [
    {
      name: 'Aarav S.',
      joinedAt: '2026-12-01T00:00:00.000Z',
      completedTrades: 3,
      settledUsdt: '1000.000000000000000000',
    },
    {
      name: 'Rohan K.',
      joinedAt: '2026-11-20T00:00:00.000Z',
      completedTrades: 1,
      settledUsdt: '250.000000000000000000',
    },
  ],
}

function mount(summary: unknown = SUMMARY, section: 'referrals' | 'rewards' = 'referrals') {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/referrals') return summary as never
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>
          <MemoryRouter>
            <AccountLive title="Referrals" section={section} />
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

it("shows the engine's referral code and share link", async () => {
  mount()

  expect(await screen.findByText('REF7K2M9XQPTB')).toBeInTheDocument()
  expect(screen.getByText(SUMMARY.shareUrl)).toBeInTheDocument()
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/referrals'))
})

it('lists the people who actually signed up, with what they settled', async () => {
  mount()

  expect(await screen.findByText('Aarav S.')).toBeInTheDocument()
  expect(screen.getByText('Rohan K.')).toBeInTheDocument()
  expect(screen.getByText('1000.00 USDT')).toBeInTheDocument()
  expect(screen.getByText('3 trades')).toBeInTheDocument()
})

/**
 * The thing being removed: a commission balance no journal backs. No rate is
 * agreed and no revenue account holds one, so showing a figure would be
 * money the customer believes they are owed.
 */
it('shows no commission, tier or earnings figure', async () => {
  mount()

  await screen.findByText('REF7K2M9XQPTB')
  expect(screen.queryByText(/342\.50/)).toBeNull()
  expect(screen.queryByText(/VIP Tier/i)).toBeNull()
  expect(screen.queryByText(/commission/i)).toBeNull()
  expect(screen.queryByText(/ROOTP2P-VIP/)).toBeNull()
})

it('says so plainly when nobody has used the code', async () => {
  mount({ ...SUMMARY, totalReferrals: 0, totalSettledUsdt: '0', referrals: [] })

  expect(
    await screen.findByText(/Nobody has signed up with your code yet/i),
  ).toBeInTheDocument()
})

it('surfaces a failed read instead of showing zeros', async () => {
  mockApi.mockImplementation(async () => {
    throw new Error('boom')
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>
          <MemoryRouter>
            <AccountLive title="Referrals" section="referrals" />
          </MemoryRouter>
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
  )

  expect(
    await screen.findByText(/Could not load your referrals/i),
  ).toBeInTheDocument()
})

/** Rewards has no backend; it must not invent a balance either. */
it('offers no sample rewards balance', async () => {
  mount(SUMMARY, 'rewards')

  expect(await screen.findByText(/Not live yet/i)).toBeInTheDocument()
  expect(screen.queryByText(/342\.50/)).toBeNull()
  expect(screen.queryByText(/Rewards Vault Preview/i)).toBeNull()
})
