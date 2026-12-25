import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { QrPayStatusPage } from './QrPayStatusPage'
import { OrdersList } from '@/features/customer/ops-pages'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

type Over = Record<string, unknown>
const detail = (over: Over = {}) => ({
  id: 'qp1',
  displayId: 'QR-1',
  status: 'AWAITING_MERCHANT',
  payeeName: 'Chai Point',
  vpa: 'shop@okaxis',
  amountInr: '500.00',
  usdtAmount: '5.5',
  createdAt: '2026-12-01T00:00:00.000Z',
  paidBy: null,
  utr: null,
  hasEvidence: false,
  ...over,
})

function renderStatus() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/customer/pay/payments/qp1']}>
        <Routes>
          <Route path="/customer/pay/payments/:paymentId" element={<QrPayStatusPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it('shows paidBy.holderName and the UTR once paid, and shows the screenshot when there is one', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/pay/payments/qp1') {
      return detail({
        status: 'PAYMENT_SUBMITTED',
        paidBy: { holderName: 'RAJESH KUMAR', upiVpa: 'rajesh@okicici' },
        utr: 'UTR123456789',
        hasEvidence: true,
      }) as never
    }
    if (path === '/pay/payments/qp1/evidence') return { url: 'https://cdn.example.test/signed-abc' } as never
    throw new Error(`unexpected call ${path}`)
  })
  renderStatus()

  expect(await screen.findByText(/paid by rajesh kumar/i)).toBeInTheDocument()
  expect(screen.getByText('UTR123456789')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /view screenshot/i })).toBeInTheDocument()
})

it('before a merchant accepts, it shows neither a payer nor a reference and claims nothing', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/pay/payments/qp1') return detail() as never
    throw new Error(`unexpected call ${path}`)
  })
  renderStatus()

  await screen.findByText(/in progress/i)
  expect(screen.queryByText(/paid by/i)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /view screenshot/i })).not.toBeInTheDocument()
  expect(screen.queryByText('UTR123456789')).not.toBeInTheDocument()
})

/* -------------------------------------------------------------------------
 * QR payments must never land in the trading history list — they are an
 * ordinary sell order underneath, so they would otherwise show up in the
 * same /p2p/orders join.
 * ---------------------------------------------------------------------- */
const p2pOrder = (over: Over = {}) => ({
  orderId: 'o1',
  displayId: 'ORD1',
  status: 'ACCEPTED',
  side: 'SELL',
  usdtAmount: '5.5',
  inrAmount: '500.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.5',
  role: 'CUSTOMER',
  merchantUserId: null,
  utr: null,
  payeeInstruction: null,
  broadcastAt: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

function renderOrdersList() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <OrdersList />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

it('excludes a QR payment from the trading history list while keeping an ordinary sell', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/orders') {
      return [
        p2pOrder({ orderId: 'qr-order-1', displayId: 'QR-ORDER-1' }),
        p2pOrder({ orderId: 'ordinary-sell-1', displayId: 'ORDINARY-1' }),
      ] as never
    }
    if (path === '/pay/payments') {
      // The QR list is the only place this order's QR-ness is knowable from
      // the customer side.
      return [detail({ id: 'qr-order-1' })] as never
    }
    return [] as never
  })
  renderOrdersList()

  await waitFor(() => expect(screen.getByText(/ordinary-1/i)).toBeInTheDocument())
  expect(screen.queryByText(/qr-order-1/i)).not.toBeInTheDocument()
})
