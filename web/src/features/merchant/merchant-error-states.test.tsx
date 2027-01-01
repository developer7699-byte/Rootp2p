import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantAvailable } from './pages'
import { MerchantWallet } from './MerchantWalletPage'
import { MerchantNotices } from './MerchantNoticesPage'
import { MerchantPaymentMethods } from './MerchantPaymentMethodsPage'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'

const mockApi = vi.mocked(api)

/**
 * A screen whose read failed must not render the empty state. "No orders"
 * and "we could not ask" are different claims, and six screens used to make
 * the first one whatever happened.
 */
function mount(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

/** Every route rejects — the failure mode the panel used to swallow. */
function allRoutesDown(message = 'Network is down') {
  mockApi.mockImplementation(async () => {
    throw new Error(message)
  })
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it('available orders shows the failure and a retry, not "no orders"', async () => {
  allRoutesDown()
  mount(<MerchantAvailable />)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    /could not load the order book/i,
  )
  expect(screen.getByText('Network is down')).toBeInTheDocument()
  expect(screen.queryByText(/no available orders/i)).toBeNull()
  expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
})

it('retrying re-asks the engine', async () => {
  allRoutesDown()
  mount(<MerchantAvailable />)
  await screen.findByRole('alert')

  const before = mockApi.mock.calls.filter((c) => c[0] === '/p2p/merchant/feed').length
  await userEvent.click(screen.getByRole('button', { name: /retry/i }))

  await waitFor(() =>
    expect(
      mockApi.mock.calls.filter((c) => c[0] === '/p2p/merchant/feed').length,
    ).toBeGreaterThan(before),
  )
})

it('settlements reports a failed read instead of an empty ledger', async () => {
  allRoutesDown()
  mount(<MerchantWallet mode="settlements" />)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    /could not load these movements/i,
  )
  expect(screen.queryByText(/no vault movements yet/i)).toBeNull()
})

it('withdrawals reports a failed read instead of an empty ledger', async () => {
  allRoutesDown()
  mount(<MerchantWallet mode="withdrawals" />)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    /could not load these movements/i,
  )
  expect(screen.queryByText(/no vault movements yet/i)).toBeNull()
})

it('payment methods reports a failed read', async () => {
  allRoutesDown()
  mount(<MerchantPaymentMethods />)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    /could not load your settlement accounts/i,
  )
})

it('notifications report a failed read instead of an empty centre', async () => {
  allRoutesDown()
  mount(<MerchantNotices />)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    /could not load your notifications/i,
  )
  expect(screen.queryByText(/no notifications yet/i)).toBeNull()
})

it('marking all read says so only when the engine took it', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/notifications') {
      return {
        rows: [
          {
            id: 'n1',
            type: 'SETTLEMENT',
            title: 'Order settled',
            body: 'You received 97.00 USDT.',
            readAt: null,
            createdAt: new Date().toISOString(),
          },
        ],
        unreadCount: 1,
      } as never
    }
    throw new Error('read-all is down')
  })
  mount(<MerchantNotices />)
  await screen.findByText('Order settled')

  await userEvent.click(screen.getByRole('button', { name: /mark all/i }))

  expect(
    await screen.findByText(/could not mark them read/i),
  ).toBeInTheDocument()
  expect(screen.queryByText(/all notifications marked as read/i)).toBeNull()
})
