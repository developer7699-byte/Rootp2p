import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { CustomerProfilePage } from './CustomerProfilePage'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const auth = {
  user: { id: 'u1', email: 'a@b.co', displayName: 'Aarav', roles: ['CUSTOMER'], status: 'ACTIVE' },
} as unknown as AuthContextValue

const PREFS = {
  emailOptOut: ['SETTLEMENT'],
  optOutable: ['SETTLEMENT', 'DEPOSIT', 'WITHDRAWAL', 'GIFT_CARD', 'RECHARGE'],
}

function mount(prefs: unknown = PREFS) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/notifications/preferences' && method === 'GET')
      return prefs as never
    if (path === '/notifications/preferences' && method === 'PUT')
      return { ...PREFS, emailOptOut: [] } as never
    if (path === '/wallet/payment-methods') return [] as never
    if (path === '/wallet/allowlist') return [] as never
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

async function openModal() {
  await userEvent.click(
    await screen.findByRole('button', { name: /notification/i }),
  )
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it('shows a switch per category the engine will accept an opt-out for', async () => {
  mount()
  await openModal()

  expect(await screen.findByRole('switch', { name: /trade receipts/i })).toBeInTheDocument()
  expect(screen.getByRole('switch', { name: /deposits/i })).toBeInTheDocument()
  expect(screen.getByRole('switch', { name: /withdrawals/i })).toBeInTheDocument()
})

/**
 * The switches that used to be here controlled nothing: push left v1 with the
 * PWA, and the in-app record and security alerts are not refusable.
 */
it('offers no switch for push or security', async () => {
  mount()
  await openModal()

  await screen.findByRole('switch', { name: /trade receipts/i })
  expect(screen.queryByText(/Push Notifications/i)).toBeNull()
  expect(screen.queryByText(/Security & Login Alerts/i)).toBeNull()
})

/** The engine stores opt-OUTs; the switch reads as "send me these". */
it('shows an opted-out category as off', async () => {
  mount()
  await openModal()

  const settlement = await screen.findByRole('switch', { name: /trade receipts/i })
  expect(settlement).toHaveAttribute('aria-checked', 'false')
  expect(screen.getByRole('switch', { name: /deposits/i })).toHaveAttribute(
    'aria-checked',
    'true',
  )
})

it('saves the whole opt-out set when a switch is flipped', async () => {
  mount()
  await openModal()

  await userEvent.click(
    await screen.findByRole('switch', { name: /trade receipts/i }),
  )

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify({ emailOptOut: [] }),
    }),
  )
})

it('adds a category to the opt-out set when switched off', async () => {
  mount({ ...PREFS, emailOptOut: [] })
  await openModal()

  await userEvent.click(await screen.findByRole('switch', { name: /deposits/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify({ emailOptOut: ['DEPOSIT'] }),
    }),
  )
})
