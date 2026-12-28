import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('./wallet-adapter', async () => {
  const actual = await vi.importActual<typeof import('./wallet-adapter')>('./wallet-adapter')
  return {
    ...actual,
    fetchWallet: vi.fn(),
    fetchActivity: vi.fn(),
  }
})

import { TransactionDetailFlow, TransactionsFlow } from './wallet-flows'
import { fetchActivity, fetchWallet } from './wallet-adapter'

const mockFetchWallet = vi.mocked(fetchWallet)
const mockFetchActivity = vi.mocked(fetchActivity)

const txRow = {
  id: 'tx-1',
  displayId: 'TX1',
  type: 'OTHER',
  status: 'COMPLETED',
  amount: '0.10',
  assetSymbol: 'USDT',
  createdAt: '2026-12-20T18:08:00.000Z',
}

function renderApp(startPath: string) {
  window.history.replaceState({ idx: 0 }, '', startPath)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <Routes>
          <Route
            path="/customer/dashboard"
            element={
              <div>
                <h1>Dashboard</h1>
                <Link to="/customer/transactions">Open Transactions</Link>
                <Link to="/customer/wallet">Open Wallet</Link>
              </div>
            }
          />
          <Route
            path="/customer/wallet"
            element={
              <div>
                <h1>Wallet</h1>
                <Link to="/customer/transactions/tx-1">Open Tx From Wallet</Link>
              </div>
            }
          />
          <Route path="/customer/transactions" element={<TransactionsFlow />} />
          <Route path="/customer/transactions/:transactionId" element={<TransactionDetailFlow />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockFetchWallet.mockResolvedValue({
    simulated: false,
    label: 'LIVE',
    usdtInrRate: '91.5',
    wallet: {
      availableUsdt: '0',
      lockedUsdt: '0',
      bondedUsdt: '0',
      totalUsdt: '0',
      inrEstimate: '0',
    },
    assets: [],
    addresses: [],
    activity: [txRow],
  })
  mockFetchActivity.mockResolvedValue(txRow)
})

it('header back from detail returns to list, and second back exits transactions', async () => {
  const user = userEvent.setup()
  renderApp('/customer/dashboard')

  await user.click(screen.getByRole('link', { name: 'Open Transactions' }))
  expect(await screen.findByText('Transactions')).toBeInTheDocument()

  await user.click(await screen.findByRole('link', { name: /OTHER/ }))
  expect(await screen.findByText('Transaction Details')).toBeInTheDocument()

  // Go back from detail to list
  await user.click(screen.getByRole('button', { name: 'Go back to previous page' }))
  await waitFor(() => expect(window.location.pathname).toBe('/customer/transactions'))
  expect(await screen.findByRole('heading', { name: 'Transactions' })).toBeInTheDocument()

  // Go back from list -> must exit to dashboard, NOT re-enter detail
  await user.click(screen.getByRole('button', { name: 'Go back to previous page' }))
  await waitFor(() => expect(window.location.pathname).toBe('/customer/dashboard'))
  expect(screen.getByText('Dashboard')).toBeInTheDocument()
})

it('Back to Transactions button from list pops history without duplicating list entry', async () => {
  const user = userEvent.setup()
  renderApp('/customer/dashboard')

  await user.click(screen.getByRole('link', { name: 'Open Transactions' }))
  await user.click(await screen.findByRole('link', { name: /OTHER/ }))
  expect(await screen.findByText('Transaction Details')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Back to Transactions' }))
  await waitFor(() => expect(window.location.pathname).toBe('/customer/transactions'))
  expect(await screen.findByRole('heading', { name: 'Transactions' })).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Go back to previous page' }))
  await waitFor(() => expect(window.location.pathname).toBe('/customer/dashboard'))
})

it('Back to Transactions button when opened from wallet replaces detail entry', async () => {
  const user = userEvent.setup()
  renderApp('/customer/dashboard')

  await user.click(screen.getByRole('link', { name: 'Open Wallet' }))
  await user.click(await screen.findByRole('link', { name: 'Open Tx From Wallet' }))
  expect(await screen.findByText('Transaction Details')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Back to Transactions' }))
  await waitFor(() => expect(window.location.pathname).toBe('/customer/transactions'))

  await user.click(screen.getByRole('button', { name: 'Go back to previous page' }))
  await waitFor(() => expect(window.location.pathname).toBe('/customer/wallet'))
})
