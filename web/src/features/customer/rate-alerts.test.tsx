import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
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

const ALERT = {
  id: '11111111-1111-4111-8111-111111111111',
  direction: 'ABOVE' as const,
  targetInr: '92.00',
  active: true,
  triggeredAt: null,
  triggeredRateInr: null,
  createdAt: '2026-12-25T00:00:00.000Z',
}

function mount(page: unknown = { alerts: [], currentRateInr: '90.25' }, onCreate?: () => unknown) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/rate-alerts' && method === 'GET') return page as never
    if (path === '/rate-alerts' && method === 'POST') {
      if (onCreate) return onCreate() as never
      return ALERT as never
    }
    if (path.startsWith('/rate-alerts/') && method === 'DELETE')
      return { id: ALERT.id } as never
    if (path === '/wallet/payment-methods') return [] as never
    if (path === '/wallet/allowlist') return [] as never
    if (path === '/notifications/preferences')
      return { emailOptOut: [], optOutable: [] } as never
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>
          <MemoryRouter>
            <CustomerProfilePage initialTab="preference" />
          </MemoryRouter>
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

async function openAlerts() {
  await userEvent.click(await screen.findByText(/rate alert/i))
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

/** The ₹88.50 this screen used to show was a literal in the markup. */
it("shows the engine's live rate, not a hardcoded one", async () => {
  mount()
  await openAlerts()

  expect(await screen.findByText('₹90.25')).toBeInTheDocument()
  expect(screen.getByText('per USDT')).toBeInTheDocument()
  expect(screen.queryByText(/88\.50/)).toBeNull()
})

it('says so when pricing is down rather than printing a price', async () => {
  mount({ alerts: [], currentRateInr: null })
  await openAlerts()

  expect(await screen.findByText(/Pricing is unavailable/i)).toBeInTheDocument()
  expect(screen.getByText('—')).toBeInTheDocument()
  expect(screen.queryByText(/₹\d/)).toBeNull()
})

it('saves an alert through the engine', async () => {
  mount()
  await openAlerts()

  await userEvent.type(
    await screen.findByLabelText(/target price in rupees/i),
    '92.00',
  )
  await userEvent.click(screen.getByRole('button', { name: /save rate alert/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/rate-alerts', {
      method: 'POST',
      body: JSON.stringify({ direction: 'ABOVE', targetInr: '92.00' }),
    }),
  )
})

it('sends the direction the user picked', async () => {
  mount()
  await openAlerts()

  await userEvent.selectOptions(
    await screen.findByLabelText(/alert direction/i),
    'BELOW',
  )
  await userEvent.type(screen.getByLabelText(/target price in rupees/i), '85.00')
  await userEvent.click(screen.getByRole('button', { name: /save rate alert/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/rate-alerts', {
      method: 'POST',
      body: JSON.stringify({ direction: 'BELOW', targetInr: '85.00' }),
    }),
  )
})

/** The old button closed the modal and claimed success without a request. */
it('does not claim the alert was set when the engine refuses it', async () => {
  mount({ alerts: [], currentRateInr: '95.00' }, () => {
    throw new Error('USDT is already at ₹95.00, so that alert would fire immediately.')
  })
  await openAlerts()

  await userEvent.type(
    await screen.findByLabelText(/target price in rupees/i),
    '92.00',
  )
  await userEvent.click(screen.getByRole('button', { name: /save rate alert/i }))

  expect(await screen.findByText(/would fire immediately/i)).toBeInTheDocument()
})

it('lists alerts already set, and what a fired one did', async () => {
  mount({
    alerts: [
      ALERT,
      {
        ...ALERT,
        id: '22222222-2222-4222-8222-222222222222',
        active: false,
        triggeredRateInr: '93.10',
      },
    ],
    currentRateInr: '90.25',
  })
  await openAlerts()

  expect(await screen.findByText('Waiting')).toBeInTheDocument()
  expect(screen.getByText(/Fired at ₹93\.10/)).toBeInTheDocument()
})

it('removes an alert', async () => {
  mount({ alerts: [ALERT], currentRateInr: '90.25' })
  await openAlerts()

  await userEvent.click(
    await screen.findByRole('button', { name: /remove alert above/i }),
  )

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith(`/rate-alerts/${ALERT.id}`, {
      method: 'DELETE',
    }),
  )
})
