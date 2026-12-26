import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { UtilitiesHub } from './UtilitiesHubPage'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'

const mockApi = vi.mocked(api)

const OPERATORS = [
  { code: 'RC', name: 'Jio', service: 'MOBILE', numberLabel: 'Mobile number' },
  { code: 'BT', name: 'BSNL', service: 'MOBILE', numberLabel: 'Mobile number' },
  { code: 'TTV', name: 'Tata Play', service: 'DTH', numberLabel: 'Subscriber ID' },
]

const SUMMARY = {
  usdtInrRate: '97.63',
  balances: { AVAILABLE: '120.000000000000000000', LOCKED: '0', BONDED: '0' },
}

function mount(minAmountInr: string | null = '20.00') {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary') return SUMMARY as never
    if (path === '/wallet/activity') return [] as never
    if (path === '/recharge/operators') {
      if (minAmountInr === null) throw new Error('operators unavailable')
      return { operators: OPERATORS, circles: [], minAmountInr } as never
    }
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MemoryRouter initialEntries={['/customer/utilities']}>
          <UtilitiesHub />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

/**
 * The floor was the literal "Min ₹10" on both recharge cards. The operators
 * payload carries `minAmountInr` precisely so that no screen hardcodes it.
 */
it('prints the floor the vendor served, not a literal', async () => {
  mount('20.00')

  await waitFor(() => expect(screen.getAllByText('Min ₹20')).toHaveLength(2))
  expect(screen.queryByText('Min ₹10')).toBeNull()
})

it('prints no floor at all when the operator tables do not load', async () => {
  mount(null)

  await screen.findAllByText('Mobile Recharge')
  expect(screen.queryByText(/Min ₹/)).toBeNull()
})

/** Round `homemock1` Q2: a word identical on every card tells nobody anything. */
it('carries no fixed LIVE pill on the recharge cards', async () => {
  mount('20.00')

  await screen.findAllByText('Mobile Recharge')
  expect(screen.queryByText('LIVE')).toBeNull()
})

/**
 * The brand chips on the two recharge cards were four typed-out names each,
 * with a name-to-code map beside them. They are the vendor's own table now.
 */
it('draws the brand chips from the served operator table', async () => {
  mount('20.00')

  // Jio and BSNL are the MOBILE rows served; Tata Play is the only DTH one.
  expect(await screen.findAllByText('Jio')).not.toHaveLength(0)
  expect(screen.getAllByText('Tata Play').length).toBeGreaterThan(0)
  // Vi and Dish were typed out before and are not in this payload.
  expect(screen.queryByText('Vi')).toBeNull()
  expect(screen.queryByText('Dish')).toBeNull()
})
