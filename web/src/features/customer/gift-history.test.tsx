import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Spread the real module and stub only what talks to the network. Listing
// exports by hand means every pure helper the page later imports —
// `isGamingProduct`, `orderOwesCode` — breaks this file instead of the code.
vi.mock('@/features/store/store-adapter', async () => {
  const actual =
    await vi.importActual<typeof import('@/features/store/store-adapter')>(
      '@/features/store/store-adapter',
    )
  return {
    ...actual,
    fetchCatalogue: vi.fn(),
    fetchMyVouchers: vi.fn(),
    revealVoucher: vi.fn(),
  }
})

import { GiftHistory } from './ops-pages'
import {
  fetchCatalogue,
  fetchMyVouchers,
  revealVoucher,
  type GiftCardOrder,
} from '@/features/store/store-adapter'

const mockFetchCatalogue = vi.mocked(fetchCatalogue)
const mockFetchMyVouchers = vi.mocked(fetchMyVouchers)
const mockRevealVoucher = vi.mocked(revealVoucher)

const order = (over: Partial<GiftCardOrder> = {}): GiftCardOrder => ({
  id: 'ord-1',
  source: 'rooter',
  productId: 10,
  productName: 'Amazon Pay Gift Card',
  packId: 1,
  packLabel: '₹1,000',
  faceValueInr: '1000.00',
  priceInr: '1000.00',
  rateInr: '91.50',
  usdtAmount: '10.92',
  status: 'COMPLETED',
  errorCode: null,
  gamingUid: null,
  deliveryType: 'VOUCHER',
  hasCode: true,
  createdAt: '2026-11-10T10:00:00.000Z',
  updatedAt: '2026-11-10T10:05:00.000Z',
  ...over,
})

function renderHistory(scope: 'vouchers' | 'gaming' = 'vouchers') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <GiftHistory scope={scope} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockFetchCatalogue.mockReset()
  mockFetchMyVouchers.mockReset()
  mockRevealVoucher.mockReset()
  mockFetchCatalogue.mockResolvedValue({ reachability: 'OK', isStale: false, products: [] })
})
afterEach(cleanup)

it("lists the caller's own orders", async () => {
  mockFetchMyVouchers.mockResolvedValue([
    order({ id: 'ord-1', productName: 'Amazon Pay Gift Card' }),
    order({ id: 'ord-2', productName: 'Flipkart Gift Card' }),
  ])
  renderHistory()
  await waitFor(() => expect(screen.getByText('Amazon Pay Gift Card')).toBeInTheDocument())
  expect(screen.getByText('Flipkart Gift Card')).toBeInTheDocument()
})

it('renders no code until one is revealed', async () => {
  mockFetchMyVouchers.mockResolvedValue([order({ id: 'ord-1' })])
  renderHistory()
  await waitFor(() => expect(screen.getByText('Amazon Pay Gift Card')).toBeInTheDocument())
  expect(screen.queryByText(/AMZN-/)).toBeNull()
  expect(mockRevealVoucher).not.toHaveBeenCalled()
})

it('does not flash the reveal button while an opened card is loading', async () => {
  let finish: (value: { code: string; pin: string }) => void = () => {}
  mockFetchMyVouchers.mockResolvedValue([order({ id: 'ord-1' })])
  mockRevealVoucher.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  renderHistory()
  await waitFor(() => expect(screen.getByText('Amazon Pay Gift Card')).toBeInTheDocument())

  fireEvent.click(screen.getByRole('button', { name: /open amazon pay gift card/i }))

  expect(await screen.findByText(/opening voucher/i)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^reveal$/i })).toBeNull()

  finish({ code: 'AMZN-8921-9923', pin: '882910' })
  expect(await screen.findByText('AMZN-8921-9923')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^reveal$/i })).toBeNull()
})

it('fetches and shows one code when its card is opened', async () => {
  mockFetchMyVouchers.mockResolvedValue([
    order({ id: 'ord-1', productName: 'Amazon Pay Gift Card' }),
    order({ id: 'ord-2', productName: 'Flipkart Gift Card' }),
  ])
  mockRevealVoucher.mockResolvedValue({ code: 'AMZN-8921-9923', pin: '882910' })
  renderHistory()
  await waitFor(() => expect(screen.getByText('Amazon Pay Gift Card')).toBeInTheDocument())

  fireEvent.click(screen.getByRole('button', { name: /open amazon pay gift card/i }))

  await waitFor(() => expect(screen.getByText('AMZN-8921-9923')).toBeInTheDocument())
  expect(mockRevealVoucher).toHaveBeenCalledTimes(1)
  expect(mockRevealVoucher).toHaveBeenCalledWith('ord-1')
  expect(screen.queryByText(/FLPKRT-/i)).toBeNull()
})

it('closes the open voucher when another card is opened', async () => {
  mockFetchMyVouchers.mockResolvedValue([
    order({ id: 'ord-1', productName: 'Amazon Pay Gift Card' }),
    order({ id: 'ord-2', productName: 'Flipkart Gift Card' }),
  ])
  mockRevealVoucher.mockImplementation(async (id: string) =>
    id === 'ord-1'
      ? { code: 'AMZN-8921-9923', pin: '882910' }
      : { code: 'FLPKRT-1111-2222', pin: '445566' },
  )
  renderHistory()
  await waitFor(() => expect(screen.getByText('Amazon Pay Gift Card')).toBeInTheDocument())

  fireEvent.click(screen.getByRole('button', { name: /open amazon pay gift card/i }))
  expect(await screen.findByText('AMZN-8921-9923')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: /open flipkart gift card/i }))
  expect(await screen.findByText('FLPKRT-1111-2222')).toBeInTheDocument()
  expect(screen.queryByText('AMZN-8921-9923')).toBeNull()
})

it('refreshes the voucher list when the page is pulled down', async () => {
  mockFetchMyVouchers.mockResolvedValue([order({ id: 'ord-1' })])
  const view = renderHistory()
  await waitFor(() => expect(screen.getByText('Amazon Pay Gift Card')).toBeInTheDocument())
  mockFetchMyVouchers.mockResolvedValue([
    order({ id: 'ord-1' }),
    order({ id: 'ord-2', productName: 'Flipkart Gift Card' }),
  ])

  const root = view.container.firstElementChild as HTMLElement
  fireEvent.pointerDown(root, { clientY: 16, pointerType: 'mouse', button: 0 })
  fireEvent.pointerMove(root, { clientY: 190, pointerType: 'mouse' })
  fireEvent.pointerUp(root, { clientY: 190, pointerType: 'mouse' })

  expect(await screen.findByText('Flipkart Gift Card')).toBeInTheDocument()
})

it('shows a held order as held, with no reveal control', async () => {
  mockFetchMyVouchers.mockResolvedValue([order({ id: 'ord-1', status: 'MANUAL_REVIEW' })])
  renderHistory()
  // The status chip renders in more than one place on this screen (and
  // "held" also appears in the copy explaining it), so this asks whether
  // the order reads as held at all rather than pinning where it says so.
  await waitFor(() =>
    expect(screen.getAllByText(/^Held for review$/i).length).toBeGreaterThan(0),
  )
  expect(screen.queryByRole('button', { name: /reveal/i })).toBeNull()
})

it('shows a failed order as refunded, with no reveal control', async () => {
  mockFetchMyVouchers.mockResolvedValue([order({ id: 'ord-1', status: 'FAILED' })])
  renderHistory()
  await waitFor(() =>
    expect(screen.getAllByText(/^Refunded$/).length).toBeGreaterThan(0),
  )
  expect(screen.queryByRole('button', { name: /reveal/i })).toBeNull()
})

it('shows a completed top-up as delivered to its account, with no reveal control', async () => {
  // A top-up has no code: the delivery was the credit to the player's game
  // account. A reveal button here would call a route that answers 409 for
  // this order, on a purchase that worked.
  mockFetchMyVouchers.mockResolvedValue([
    order({
      id: 'ord-topup',
      productId: 3,
      productName: 'Free Fire Diamonds',
      packLabel: '80 Diamonds',
      gamingUid: '1700000042',
      deliveryType: 'DIRECT_TOPUP',
      hasCode: false,
    }),
  ])

  renderHistory('gaming')

  expect(await screen.findByText('1700000042')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /reveal/i })).toBeNull()
  expect(mockRevealVoucher).not.toHaveBeenCalled()
})

it('shows voucher expiry date before and after reveal when present', async () => {
  mockFetchMyVouchers.mockResolvedValue([
    order({ id: 'ord-exp', expiresAt: '2027-12-31T00:00:00.000Z' }),
  ])
  mockRevealVoucher.mockResolvedValue({
    code: 'AMZN-EXP-1234',
    pin: '112233',
    expiresAt: '2027-12-31T00:00:00.000Z',
  })

  renderHistory()

  expect(await screen.findByText(/Expires 31 Dec 2027/)).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: /open amazon pay gift card/i }))
  expect(await screen.findByText('AMZN-EXP-1234')).toBeInTheDocument()
  expect(screen.getByText('Expiry Date')).toBeInTheDocument()
  expect(screen.getByText('31 Dec 2027')).toBeInTheDocument()
})

it('marks past expiry dates as expired and omits expiry when null', async () => {
  mockFetchMyVouchers.mockResolvedValue([
    order({ id: 'ord-past', expiresAt: '2025-01-15T00:00:00.000Z' }),
    order({ id: 'ord-none', productName: 'Flipkart Gift Card', expiresAt: null }),
  ])

  renderHistory()

  expect(await screen.findByText(/Expired 15 Jan 2025/)).toBeInTheDocument()
  expect(screen.getByText('Flipkart Gift Card')).toBeInTheDocument()
  expect(screen.queryByText(/^Expires /)).toBeNull()
})
