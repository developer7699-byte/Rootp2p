import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: vi.fn(),
}))

// `uploadQrPaymentEvidence` does its own `fetch` (multipart), so it cannot
// be driven through the `api()` mock above — mock the adapter directly,
// keeping every other export real.
vi.mock('@/features/pay/pay-adapter', async (orig) => ({
  ...(await orig<typeof import('@/features/pay/pay-adapter')>()),
  uploadQrPaymentEvidence: vi.fn(),
}))

import { MerchantOrderDetail } from './MerchantOrderDetailPage'
import { MerchantAvailable } from './MerchantAvailablePage'
import { api } from '@/lib/api'
import { uploadQrPaymentEvidence } from '@/features/pay/pay-adapter'

const mockApi = vi.mocked(api)
const mockUpload = vi.mocked(uploadQrPaymentEvidence)

type Over = Record<string, unknown>

/** A QR pay order as the accepting merchant sees it (PRD §7.8): the shop's
 *  own VPA sits in `payeeInstruction`, frozen there at the customer's
 *  confirm — this merchant never had, and never gets, the customer's own. */
const qrOrder = (over: Over = {}) => ({
  orderId: 'o1',
  displayId: 'QR1',
  status: 'ACCEPTED',
  side: 'SELL',
  usdtAmount: '5.5',
  inrAmount: '500.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.5',
  role: 'MERCHANT',
  merchantUserId: 'me',
  utr: null,
  payeeInstruction: {
    payeeUserId: null,
    type: 'UPI',
    holderName: 'Chai Point',
    accountNumber: null,
    ifsc: null,
    upiVpa: 'shop@okaxis',
  },
  broadcastAt: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

function renderDetail() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/merchant/orders/o1']}>
        <Routes>
          <Route path="/merchant/orders/:orderId" element={<MerchantOrderDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it("shows the shop's own VPA as the destination, never anything belonging to the customer", async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/orders/o1') return qrOrder() as never
    return {} as never
  })
  renderDetail()

  // The settlement account line is the shop's own VPA — nothing here reads
  // from anywhere a customer's own payout details would live.
  const settlementRow = (await screen.findByText(/settlement account/i)).closest('div')
  expect(settlementRow).toHaveTextContent('shop@okaxis')
  expect(screen.queryByText('customer@okaxis')).not.toBeInTheDocument()
})

it('with evidence required, the mark-paid control is disabled until a screenshot is attached', async () => {
  let utrAttempts = 0
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/orders/o1') return qrOrder({ status: 'ACCEPTED' }) as never
    if (path === '/p2p/orders/o1/utr') {
      utrAttempts += 1
      if (utrAttempts === 1) {
        throw new Error('Upload a screenshot of this payment before submitting a reference.')
      }
      return qrOrder({ status: 'PAYMENT_SUBMITTED' }) as never
    }
    return {} as never
  })
  mockUpload.mockResolvedValue({ uploaded: true })
  renderDetail()

  const utrInput = await screen.findByLabelText(/utr reference/i)
  await userEvent.type(utrInput, '429104829104')
  const submit = screen.getByRole('button', { name: /^submit utr$/i })
  await userEvent.click(submit)

  // The engine's own refusal reveals the requirement; the control is now
  // disabled until a screenshot lands.
  await waitFor(() => expect(submit).toBeDisabled())
  expect(screen.getByText(/attach a screenshot/i)).toBeInTheDocument()

  const file = new File(['x'], 'proof.png', { type: 'image/png' })
  const fileInput = screen.getByLabelText(/attach screenshot/i)
  await userEvent.upload(fileInput, file)
  await userEvent.click(screen.getByRole('button', { name: /^attach screenshot$/i }))

  await waitFor(() => expect(mockUpload).toHaveBeenCalledWith('o1', file))
  await waitFor(() => expect(submit).not.toBeDisabled())
})

/* -------------------------------------------------------------------------
 * Accepting a sell requires choosing which of the merchant's own accounts
 * they are paying from — on a QR pay sell this is the PAYER row the
 * customer reads back against the shop soundbox's announcement, and the
 * feed cannot tell the two kinds of sell apart ahead of time.
 * ---------------------------------------------------------------------- */
const sellFeedOrder = (over: Over = {}) => ({
  orderId: 'f1',
  side: 'SELL',
  usdtAmount: '5.500000000000000000',
  inrAmount: '500.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.5',
  broadcastAt: '2026-12-02T00:00:00.000Z',
  expiresAt: '2026-12-02T00:15:00.000Z',
  obligationUsdt: '5.5',
  ...over,
})

const methods = [
  {
    id: 'pm-1',
    type: 'UPI',
    label: 'Personal UPI',
    holderName: 'Merchant One',
    accountNumber: null,
    ifsc: null,
    upiVpa: 'merchant@okicici',
    isDefault: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'pm-2',
    type: 'BANK',
    label: 'Business account',
    holderName: 'Merchant One Pvt Ltd',
    accountNumber: '000111222333',
    ifsc: 'HDFC0000001',
    upiVpa: null,
    isDefault: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
]

function renderFeed() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <MerchantAvailable />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

it('does not gate accepting a sell on choosing a method, but offers one (pre-filled with the default) that can override it', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/merchant/feed') return [sellFeedOrder()] as never
    if (path === '/wallet/payment-methods') return methods as never
    if (path.endsWith('/accept')) return { orderId: 'f1' } as never
    return {} as never
  })
  renderFeed()

  await userEvent.click(await screen.findByRole('button', { name: /^accept order$/i }))
  const confirm = await screen.findByRole('button', { name: /accept order & lock escrow/i })

  // A merchant with saved methods is not blocked — confirming works with
  // zero clicks beyond confirm, exactly as it always has for an ordinary
  // sell (the engine discards the choice unless the payee turns out to be
  // external).
  expect(confirm).not.toBeDisabled()

  // The picker pre-fills with the merchant's own default rather than a
  // blank, since that is what the server will use if left alone.
  const select = await screen.findByLabelText(/pay from/i)
  await waitFor(() => expect(select).toHaveValue('pm-1'))

  // Overriding it is still possible, for the one case (QR pay) where it
  // actually matters.
  await userEvent.selectOptions(select, 'pm-2')
  await userEvent.click(confirm)
  await waitFor(() => {
    const call = mockApi.mock.calls.find(([p]) => (p as string).endsWith('/accept'))
    expect(call).toBeTruthy()
    const [, init] = call!
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ paymentMethodId: 'pm-2' })
  })
})

/* -------------------------------------------------------------------------
 * Round `qr-scan-primary-2026-12-26` Q1: the merchant is shown the shop's
 * own QR, rebuilt from nothing — the exact payload the customer scanned is
 * stored with the order and rendered here. A QR regenerated from the VPA
 * alone would drop `mc`, `tr` and `sign` and scan as a plain transfer.
 * ---------------------------------------------------------------------- */

const SHOP_QR = 'upi://pay?pa=shop@okaxis&pn=Chai%20Point&mc=5411&tr=TR1&sign=SIGNED'

it("renders the shop's own scanned QR for the merchant to pay from", async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/orders/o1') {
      return qrOrder({
        payeeInstruction: { ...qrOrder().payeeInstruction, qrPayload: SHOP_QR },
      }) as never
    }
    return {} as never
  })
  renderDetail()

  const qr = await screen.findByRole('img', { name: /shop’s qr code/i })
  expect(qr).toBeInTheDocument()
  // The VPA line stays: a QR a merchant cannot scan is not a destination.
  expect(screen.getByText('shop@okaxis')).toBeInTheDocument()
})

it('shows no QR when the order carries none — an older payment, or a typed UPI ID', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/orders/o1') return qrOrder() as never
    return {} as never
  })
  renderDetail()

  expect(await screen.findByText('shop@okaxis')).toBeInTheDocument()
  expect(screen.queryByRole('img', { name: /shop’s qr code/i })).not.toBeInTheDocument()
})
