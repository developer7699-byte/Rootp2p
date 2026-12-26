import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { GlobalSearch } from './components/GlobalSearch'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const CATALOGUE = {
  products: [
    {
      productId: 11,
      keyword: 'flipkart',
      name: 'Flipkart',
      category: 'Shopping',
      requiresUid: false,
      uidLabel: null,
      packs: [
        { packId: 1, optionId: 'flipkart:500', label: '₹500', faceValueInr: '500.00', priceInr: '485.00', inStock: false, usdtAmount: null },
        { packId: 2, optionId: 'flipkart:250', label: '₹250', faceValueInr: '250.00', priceInr: '242.50', inStock: true, usdtAmount: null },
      ],
    },
    {
      productId: 12,
      keyword: 'freefire',
      name: 'Free Fire Diamonds',
      category: 'Gaming',
      requiresUid: true,
      uidLabel: 'Player ID',
      packs: [
        { packId: 3, optionId: 'freefire:100', label: '100 💎', faceValueInr: '100.00', priceInr: '97.00', inStock: true, usdtAmount: null },
      ],
    },
  ],
  reachability: 'OK',
  isStale: false,
}

const BILLERS: Record<string, Array<{ code: string; name: string; service: string }>> = {
  electricity: [{ code: 'BESCOM', name: 'Bangalore Electricity Supply (BESCOM)', service: 'electricity' }],
  fastag: [{ code: 'FTICICI', name: 'ICICI FASTag', service: 'fastag' }],
  postpaid: [{ code: 'APOST', name: 'Airtel Postpaid', service: 'postpaid' }],
}

const OPERATORS = {
  operators: [
    { code: 'JO', name: 'Jio', service: 'MOBILE', numberLabel: 'Mobile number' },
    { code: 'TP', name: 'Tata Play', service: 'DTH', numberLabel: 'Subscriber ID' },
  ],
  circles: [],
  minAmountInr: '10.00',
}

function mount(rates: { buyInr: string | null; sellInr: string | null } = { buyInr: '91.40', sellInr: '88.60' }) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/store/catalogue') return CATALOGUE as never
    if (path === '/recharge/operators') return OPERATORS as never
    if (path === '/rates') return rates as never
    if (path.startsWith('/recharge/billers')) {
      const service = new URLSearchParams(path.split('?')[1]).get('service') ?? ''
      return { billers: BILLERS[service] ?? [] } as never
    }
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <GlobalSearch />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return screen.getByRole('searchbox')
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it('shows nothing, and fetches nothing, until a character is typed', async () => {
  mount()

  expect(screen.queryByText('Flipkart')).toBeNull()
  expect(screen.queryByText('Jio')).toBeNull()
  expect(mockApi).not.toHaveBeenCalled()
})

it('sends a voucher search straight to that voucher', async () => {
  const box = mount()

  await userEvent.type(box, 'flip')

  const row = await screen.findByText('Flipkart')
  expect(row.closest('a')).toHaveAttribute('href', '/customer/gift-cards?brand=flipkart')
  // ₹250 is in stock and ₹500 is not, so ₹250 is the price to advertise.
  expect(screen.getByText(/From ₹250/)).toBeInTheDocument()
})

it('sends a game search to the game, with the id it will ask for', async () => {
  const box = mount()

  await userEvent.type(box, 'free fire')

  const row = await screen.findByText('Free Fire Diamonds')
  expect(row.closest('a')).toHaveAttribute('href', '/customer/game-topup?brand=freefire')
  expect(screen.getByText(/needs your Player ID/)).toBeInTheDocument()
})

it('sends an operator search to its recharge screen, preselected', async () => {
  const box = mount()

  await userEvent.type(box, 'jio')

  const row = await screen.findByText('Jio')
  expect(row.closest('a')).toHaveAttribute(
    'href',
    '/customer/utilities/mobile-recharge?op=JO',
  )
})

it('finds a screen by the words someone would type for it', async () => {
  const box = mount()

  await userEvent.type(box, 'cash out')

  const row = await screen.findByText('Withdraw USDT')
  expect(row.closest('a')).toHaveAttribute('href', '/customer/wallet/withdraw')
})

it('prints the quoted band, not a hardcoded rate', async () => {
  const box = mount()

  await userEvent.type(box, 'usdt')

  expect(await screen.findByText(/Buy ₹91.40 · Sell ₹88.60/)).toBeInTheDocument()
  expect(screen.queryByText(/91\.45/)).toBeNull()
})

it('drops the USDT row when no price is set', async () => {
  const box = mount({ buyInr: null, sellInr: null })

  await userEvent.type(box, 'usdt')

  await screen.findByText('Buy USDT') // the screen, which always exists
  expect(screen.queryByText('Buy / Sell USDT')).toBeNull()
})

it('finds an electricity board from the live biller list', async () => {
  const box = mount()

  await userEvent.type(box, 'bescom')

  const row = await screen.findByText('Bangalore Electricity Supply (BESCOM)')
  expect(row.closest('a')).toHaveAttribute(
    'href',
    '/customer/utilities/electricity?op=BESCOM',
  )
})

it('says so plainly when the platform has no match', async () => {
  const box = mount()

  await userEvent.type(box, 'bitcoin')

  expect(await screen.findByText(/Nothing on the platform matches/)).toBeInTheDocument()
})

it('clears itself once a result is taken', async () => {
  const box = mount()

  await userEvent.type(box, 'flip')
  await userEvent.click(await screen.findByText('Flipkart'))

  expect(box).toHaveValue('')
  expect(screen.queryByText(/From ₹250/)).toBeNull()
})
