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

function mount(onSubmit?: () => unknown) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/feedback' && method === 'POST') {
      if (onSubmit) return onSubmit() as never
      return { id: 'f1', createdAt: new Date().toISOString() } as never
    }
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
            <CustomerProfilePage initialTab="general" />
          </MemoryRouter>
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

async function openFeedback() {
  await userEvent.click(await screen.findByText(/user feedback/i))
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

/**
 * This form used to close itself and say "your feedback has been sent to our
 * product team" without making a request at all.
 */
it('posts the rating and the message to the engine', async () => {
  mount()
  await openFeedback()

  await userEvent.type(
    await screen.findByPlaceholderText(/tell us what you love/i),
    'The withdrawal cooldown caught me out.',
  )
  await userEvent.click(screen.getByRole('button', { name: /submit feedback/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/feedback', {
      method: 'POST',
      body: JSON.stringify({
        rating: 5,
        body: 'The withdrawal cooldown caught me out.',
      }),
    }),
  )
})

it('sends the star rating the user picked', async () => {
  mount()
  await openFeedback()

  await userEvent.click(
    await screen.findByRole('button', { name: /rate 3 out of 5/i }),
  )
  await userEvent.type(
    screen.getByPlaceholderText(/tell us what you love/i),
    'Middling.',
  )
  await userEvent.click(screen.getByRole('button', { name: /submit feedback/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 3, body: 'Middling.' }),
    }),
  )
})

/** Thanking someone for something that failed to send is the old bug. */
it('does not claim the feedback was sent when the request fails', async () => {
  mount(() => {
    throw new Error('Service unavailable')
  })
  await openFeedback()

  await userEvent.type(
    await screen.findByPlaceholderText(/tell us what you love/i),
    'Anything.',
  )
  await userEvent.click(screen.getByRole('button', { name: /submit feedback/i }))

  expect(await screen.findByText(/Service unavailable/i)).toBeInTheDocument()
  expect(screen.queryByText(/reached the product team/i)).toBeNull()
})

it('refuses to send an empty message', async () => {
  mount()
  await openFeedback()

  await screen.findByPlaceholderText(/tell us what you love/i)
  expect(
    screen.getByRole('button', { name: /submit feedback/i }),
  ).toBeDisabled()
})
