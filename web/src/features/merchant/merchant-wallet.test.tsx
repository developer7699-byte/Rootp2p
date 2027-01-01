import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantWallet } from './MerchantWalletPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/summary')
      return {
        balances: {
          AVAILABLE: '120.000000000000000000',
          LOCKED: '0.000000000000000000',
          BONDED: '45.000000000000000000',
          PENDING: '0.000000000000000000',
        },
        usdtInrRate: '91.5',
        total: '120.000000000000000000',
        totalInr: '10980.00',
        address: '0xabc',
        network: 'BSC_TESTNET',
      } as never
    if (path === '/wallet/activity')
      // Real v1 contract: kind/direction/at (mapped to type/createdAt by the adapter).
      return [
        { id: 'a1', kind: 'SETTLEMENT', bucket: 'AVAILABLE', direction: 'CREDIT', amount: '19.700000000000000000', assetSymbol: 'USDT', memo: 'settlement for order o1', createdAt: '2026-12-03T00:00:00.000Z' },
        { id: 'a2', kind: 'DEPOSIT', bucket: 'AVAILABLE', direction: 'CREDIT', amount: '500.000000000000000000', assetSymbol: 'USDT', memo: 'deposit', createdAt: '2026-12-02T00:00:00.000Z' },
      ] as never
    if (path === '/wallet/payment-methods') return [] as never
    return {} as never
  })
})
afterEach(cleanup)

function renderWallet(mode?: 'wallet' | 'settlements' | 'withdrawals') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MerchantWallet mode={mode} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

it('shows the bond collateral from the v1 summary, not just locked', async () => {
  renderWallet()
  expect(await screen.findByText(/45\.00 USDT/)).toBeInTheDocument()
})

it('renders the vault ledger from the live wallet activity, not a mock list', async () => {
  renderWallet()
  expect(await screen.findByText(/SETTLEMENT/)).toBeInTheDocument()
  expect(screen.getByText(/19\.70/)).toBeInTheDocument()
})

/**
 * The settlements screen read `GET /p2p/merchant/settlements`, over a
 * `settlement` table no engine path has ever inserted a row into — so it was
 * guaranteed empty for every desk, whatever it had traded. It reads the
 * settlement journals now, which are what actually moved the money.
 */
it('lists settlements from the ledger, not the table nothing writes', async () => {
  renderWallet('settlements')

  expect(await screen.findByText(/SETTLEMENT/)).toBeInTheDocument()
  expect(screen.getByText(/19\.70/)).toBeInTheDocument()
  expect(screen.queryByText(/no vault movements yet/i)).toBeNull()
  // The dead route is gone, not merely ignored.
  expect(
    mockApi.mock.calls.map(([p]) => p),
  ).not.toContain('/p2p/merchant/settlements')
})

it('keeps non-settlement movements off the settlements screen', async () => {
  renderWallet('settlements')

  await screen.findByText(/SETTLEMENT/)
  expect(screen.queryByText(/^DEPOSIT$/)).toBeNull()
  expect(screen.queryByText(/500\.00/)).toBeNull()
})
