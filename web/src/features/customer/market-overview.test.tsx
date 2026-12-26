import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { CustomerProfilePage } from './CustomerProfilePage'
import { api } from '@/lib/api'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'

const mockApi = vi.mocked(api)

const auth = {
  user: { id: 'u1', email: 'a@b.co', displayName: 'Aarav', roles: ['CUSTOMER'], status: 'ACTIVE' },
} as unknown as AuthContextValue

function mount(rates: { buyInr: string | null; sellInr: string | null }) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/rates') return rates as never
    if (path === '/rate-alerts')
      return { alerts: [], currentRateInr: '90.00' } as never
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>
          <MemoryRouter>
            <CustomerProfilePage initialTab="general" />
          </MemoryRouter>
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

/**
 * The buy and sell prices here were ₹89.95 and ₹89.80 in the markup, beside
 * a 24h volume, an escrow time and a dispute rate that no part of the engine
 * reports. The prices are now the band the admin configures; the other three
 * are gone rather than invented.
 */
it('shows the band the engine quotes, not a pair of literals', async () => {
  mount({ buyInr: '91.40', sellInr: '88.60' })

  await userEvent.click(await screen.findByText(/trade market overview/i))

  // The row that opens the modal carries the buy price too, so it is the
  // sell price that is unique to the modal.
  expect(await screen.findByText('₹88.60')).toBeInTheDocument()
  expect(screen.getAllByText('₹91.40').length).toBeGreaterThan(0)
  expect(screen.queryByText(/89\.95|89\.80/)).toBeNull()
})

it('invents no volume, escrow time or dispute rate', async () => {
  mount({ buyInr: '91.40', sellInr: '88.60' })

  await userEvent.click(await screen.findByText(/trade market overview/i))
  await screen.findByText('₹88.60')

  expect(screen.queryByText(/24h P2P Volume/i)).toBeNull()
  expect(screen.queryByText(/Escrow Release/i)).toBeNull()
  expect(screen.queryByText(/Dispute Rate/i)).toBeNull()
})

it('says so when there is no price rather than printing one', async () => {
  mount({ buyInr: null, sellInr: null })

  await userEvent.click(await screen.findByText(/trade market overview/i))

  expect(
    await screen.findByText(/Pricing is unavailable/i),
  ).toBeInTheDocument()
  expect(screen.queryByText(/₹\d/)).toBeNull()
})
