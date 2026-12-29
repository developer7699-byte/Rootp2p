import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Spread the real module and stub only what talks to the network; see the
// note in gift-history.test.tsx.
vi.mock('@/features/store/store-adapter', async () => {
  const actual =
    await vi.importActual<typeof import('@/features/store/store-adapter')>(
      '@/features/store/store-adapter',
    )
  class PriceChangedError extends Error {
    name = 'PriceChangedError'
    newPriceInr: string | null
    newUsdt: string | null
    constructor(message: string, figures: { newPriceInr: string | null; newUsdt: string | null }) {
      super(message)
      this.newPriceInr = figures.newPriceInr
      this.newUsdt = figures.newUsdt
    }
  }
  return {
    ...actual,
    fetchCatalogue: vi.fn(),
    buyGiftCard: vi.fn(),
    fetchMyVouchers: vi.fn(),
    revealVoucher: vi.fn(),
    PriceChangedError,
  }
})

import { GiftCardsPage } from './GiftCardsPage'
import { GameTopupPage } from './GameTopupPage'
import {
  fetchCatalogue,
  buyGiftCard,
  fetchMyVouchers,
  revealVoucher,
  PriceChangedError,
} from '@/features/store/store-adapter'

const mockFetchCatalogue = vi.mocked(fetchCatalogue)
const mockBuyGiftCard = vi.mocked(buyGiftCard)
const mockFetchMyVouchers = vi.mocked(fetchMyVouchers)
const mockRevealVoucher = vi.mocked(revealVoucher)

const FLIPKART_PACK_IN_STOCK = {
  packId: 101,
  optionId: 'flipkart:500.00',
  label: 'Five Hundred',
  faceValueInr: '500.00',
  priceInr: '495.00',
  inStock: true,
  usdtAmount: '5.500000000000000000',
}
const FLIPKART_PACK_OUT_OF_STOCK = {
  packId: 102,
  optionId: 'flipkart:1000.00',
  label: 'Thousand',
  faceValueInr: '1000.00',
  priceInr: '990.00',
  inStock: false,
  usdtAmount: '11.000000000000000000',
}

function catalogue(overrides: Partial<Awaited<ReturnType<typeof fetchCatalogue>>> = {}) {
  return {
    reachability: 'OK' as const,
    isStale: false,
    products: [
      {
        productId: 1,
        keyword: 'flipkart',
        name: 'Flipkart',
        category: 'Shopping',
        requiresUid: false,
        uidLabel: null,
        packs: [FLIPKART_PACK_IN_STOCK, FLIPKART_PACK_OUT_OF_STOCK],
      },
      {
        productId: 2,
        keyword: 'jio-hotstar',
        name: 'JioHotstar',
        category: 'Entertainment',
        requiresUid: false,
        uidLabel: null,
        packs: [
          {
            packId: 201,
            optionId: 'jio-hotstar:899.00',
            label: '12 Months',
            faceValueInr: '899.00',
            priceInr: '858.06',
            inStock: true,
            usdtAmount: '9.533999999999999999',
          },
        ],
      },
    ],
    ...overrides,
  }
}

function mount(entry = '/customer/gift-cards') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <GiftCardsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function mountGameTopup(entry = '/customer/game-topup') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <GameTopupPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ord-1',
    displayId: 'GFT7K2M9XQPTB',
    source: 'PROVIDER',
    productId: 1,
    productName: 'Flipkart',
    packId: 101,
    packLabel: 'Five Hundred',
    faceValueInr: '500.00',
    priceInr: '495.00',
    rateInr: '90.00',
    usdtAmount: '5.500000000000000000',
    status: 'COMPLETED' as const,
    errorCode: null,
    gamingUid: null,
    deliveryType: 'VOUCHER',
    hasCode: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  }
}

beforeEach(() => {
  mockFetchCatalogue.mockReset()
  mockBuyGiftCard.mockReset()
  mockFetchMyVouchers.mockReset()
  mockRevealVoucher.mockReset()
  mockFetchMyVouchers.mockResolvedValue([])
})
afterEach(cleanup)

it('groups brands by the category the catalogue returned', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await screen.findByText('Flipkart')
  expect(screen.getByText('Shopping')).toBeInTheDocument()
  expect(screen.getByText('Entertainment')).toBeInTheDocument()
  expect(screen.getByText('JioHotstar')).toBeInTheDocument()
})

it('shows no cashback badge anywhere', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await screen.findByText('Flipkart')
  expect(screen.queryByText(/cashback/i)).toBeNull()
})

it('offers only packs that are in stock', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.queryByText(FLIPKART_PACK_OUT_OF_STOCK.label)).toBeNull()
})

it('disables buying and shows one line when the provider is in GRACE', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue({ reachability: 'GRACE' }))
  mount()

  await user.click(await screen.findByText('Flipkart'))
  expect(screen.getByText(/paused while we reconnect/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /buy/i })).toBeDisabled()
})

it('shows nothing to buy when the provider is UNREACHABLE', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue({ reachability: 'UNREACHABLE', products: [] }))
  mount()

  await screen.findByText(/aren't available to buy right now/i)
  expect(screen.queryByText('Flipkart')).toBeNull()
  expect(screen.queryByRole('button', { name: /buy/i })).toBeNull()
})

it('shows the real USDT figure the catalogue priced, with no arithmetic needed to get it', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.getByText('≈ 5.50 USDT')).toBeInTheDocument()
})

it('disables buying with one line when the catalogue priced no USDT figure (rate feed down)', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(
    catalogue({
      products: [
        {
          productId: 1,
          keyword: 'flipkart',
          name: 'Flipkart',
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [{ ...FLIPKART_PACK_IN_STOCK, usdtAmount: null }],
        },
      ],
    }),
  )
  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.getByText(/live pricing is temporarily unavailable/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /buy/i })).toBeDisabled()
})

it('submits the exact price and USDT figures the catalogue showed on the first tap', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mockBuyGiftCard.mockResolvedValue(order())
  mockRevealVoucher.mockResolvedValue({ code: 'FLPKRT-0000', pin: '' })

  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  await user.click(screen.getByRole('button', { name: /buy flipkart/i }))

  await screen.findByText('FLPKRT-0000')
  expect(mockBuyGiftCard).toHaveBeenCalledTimes(1)
  expect(mockBuyGiftCard).toHaveBeenCalledWith(
    {
      optionId: FLIPKART_PACK_IN_STOCK.optionId,
      shownPriceInr: FLIPKART_PACK_IN_STOCK.priceInr,
      shownUsdt: FLIPKART_PACK_IN_STOCK.usdtAmount,
    },
    expect.any(String),
  )
})

it('shows the price-changed screen and buys at the new price on the second tap', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mockBuyGiftCard
    .mockRejectedValueOnce(
      new PriceChangedError(
        'The price changed while you were looking at it: this card is now ₹498.00, not ₹495.00. Nothing has been charged.',
        { newPriceInr: '498.00', newUsdt: '5.53' },
      ),
    )
    .mockResolvedValueOnce(order({ priceInr: '498.00', usdtAmount: '5.53' }))
  mockRevealVoucher.mockResolvedValue({ code: 'FLPKRT-1234', pin: '' })

  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  await user.click(screen.getByRole('button', { name: /buy flipkart/i }))

  await screen.findByText(/price changed/i)
  expect(screen.getByText('5.53 USDT')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: /confirm & pay/i }))

  await screen.findByText('FLPKRT-1234')
  expect(mockBuyGiftCard).toHaveBeenCalledTimes(2)
  expect(mockBuyGiftCard).toHaveBeenNthCalledWith(
    1,
    {
      optionId: FLIPKART_PACK_IN_STOCK.optionId,
      shownPriceInr: FLIPKART_PACK_IN_STOCK.priceInr,
      shownUsdt: FLIPKART_PACK_IN_STOCK.usdtAmount,
    },
    expect.any(String),
  )
  expect(mockBuyGiftCard).toHaveBeenNthCalledWith(
    2,
    {
      optionId: FLIPKART_PACK_IN_STOCK.optionId,
      shownPriceInr: '498.00',
      shownUsdt: '5.53',
    },
    expect.any(String),
  )
})

it('shows the code once on success, with transparent icon-only copy buttons for code and PIN', async () => {
  const user = userEvent.setup()
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mockBuyGiftCard.mockResolvedValue(order())
  mockRevealVoucher.mockResolvedValue({ code: 'FLPKRT-9999', pin: '4321' })

  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  await user.click(screen.getByRole('button', { name: /buy flipkart/i }))

  const code = await screen.findByText(/FLPKRT-9999/)
  expect(code).toBeInTheDocument()
  const copyCodeBtn = screen.getByRole('button', { name: /copy voucher code/i })
  const copyPinBtn = screen.getByRole('button', { name: /copy pin/i })
  expect(copyCodeBtn).toHaveClass('bg-transparent')
  expect(copyCodeBtn).toHaveTextContent('')
  expect(copyPinBtn).toHaveClass('bg-transparent')
  expect(copyPinBtn).toHaveTextContent('')

  await user.click(copyCodeBtn)
  expect(writeText).toHaveBeenCalledWith('FLPKRT-9999')
  await user.click(copyPinBtn)
  expect(writeText).toHaveBeenCalledWith('4321')

  // Shown exactly once.
  expect(screen.getAllByText(/FLPKRT-9999/)).toHaveLength(1)
})

it('warns that a revealed code cannot be returned, before the pay button', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.getByText(/cannot be (returned|refunded)/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /buy flipkart/i })).toBeInTheDocument()
})

it('takes the USDT figure from a refreshed catalogue when the rupee leg refuses with no USDT', async () => {
  // The rupee-leg refusal (`purchase.service.ts`) carries `priceInr` and
  // nothing else — it has not read a rate yet. The screen must not carry the
  // old USDT figure forward: `assertWithinTolerance` would measure it against
  // the new price and refuse the confirm tap too.
  const user = userEvent.setup()
  const moved = catalogue()
  moved.products[0].packs = [
    { ...FLIPKART_PACK_IN_STOCK, priceInr: '498.00', usdtAmount: '5.533333333333333333' },
    FLIPKART_PACK_OUT_OF_STOCK,
  ]
  mockFetchCatalogue.mockResolvedValueOnce(catalogue()).mockResolvedValue(moved)
  mockBuyGiftCard
    .mockRejectedValueOnce(
      new PriceChangedError(
        'The price changed while you were looking at it: this card is now ₹498.00, not ₹495.00. Nothing has been charged.',
        { newPriceInr: '498.00', newUsdt: null },
      ),
    )
    .mockResolvedValueOnce(order({ priceInr: '498.00', usdtAmount: '5.533333333333333333' }))
  mockRevealVoucher.mockResolvedValue({ code: 'FLPKRT-4321', pin: null })

  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  await user.click(screen.getByRole('button', { name: /buy flipkart/i }))

  await screen.findByText(/price changed/i)
  expect(screen.getByText('5.53 USDT')).toBeInTheDocument()
  expect(screen.queryByText('≈ 5.50 USDT')).toBeNull()

  await user.click(screen.getByRole('button', { name: /confirm & pay/i }))

  await screen.findByText('FLPKRT-4321')
  expect(mockBuyGiftCard).toHaveBeenNthCalledWith(
    2,
    {
      optionId: FLIPKART_PACK_IN_STOCK.optionId,
      shownPriceInr: '498.00',
      shownUsdt: '5.533333333333333333',
    },
    expect.any(String),
  )
})

it('renders 4 daily-rotating Top Recommended Vouchers when more than 4 brands exist', async () => {
  const eightBrands = Array.from({ length: 8 }, (_, idx) => ({
    productId: 100 + idx,
    name: `Daily Brand ${idx + 1}`,
    keyword: `brand_${idx + 1}`,
    category: idx % 2 === 0 ? 'Shopping' : 'Entertainment',
    requiresUid: false,
    uidLabel: null,
    packs: [
      {
        packId: 2000 + idx,
        optionId: `brand_${idx + 1}:100.00`,
        label: 'One Hundred',
        faceValueInr: '100.00',
        priceInr: '99.00',
        usdtAmount: '1.100000000000000000',
        inStock: true,
      },
    ],
  }))

  mockFetchCatalogue.mockResolvedValue(catalogue({ products: eightBrands }))
  mockFetchMyVouchers.mockResolvedValue([])

  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(2026, 11, 13, 12, 0, 0))
    mount()

    const dayOneSection = await screen.findByTestId('daily-recommended-vouchers')
    const dayOneNames = Array.from(dayOneSection.querySelectorAll('button p')).map(
      (el) => el.textContent,
    )
    expect(dayOneNames).toHaveLength(4)

    cleanup()

    vi.setSystemTime(new Date(2026, 11, 14, 12, 0, 0))
    mount()

    const dayTwoSection = await screen.findByTestId('daily-recommended-vouchers')
    const dayTwoNames = Array.from(dayTwoSection.querySelectorAll('button p')).map(
      (el) => el.textContent,
    )
    expect(dayTwoNames).toHaveLength(4)
    expect(dayTwoNames).not.toEqual(dayOneNames)
  } finally {
    vi.useRealTimers()
  }
})

it('renders server-provided recommendedProductIds from the catalogue API', async () => {
  const sixBrands = Array.from({ length: 6 }, (_, idx) => ({
    productId: 500 + idx,
    name: `API Brand ${idx + 1}`,
    keyword: `api_brand_${idx + 1}`,
    category: 'Shopping',
    requiresUid: false,
    uidLabel: null,
    packs: [
      {
        packId: 6000 + idx,
        optionId: `brand_${idx + 1}:100.00`,
        label: 'One Hundred',
        faceValueInr: '100.00',
        priceInr: '99.00',
        usdtAmount: '1.100000000000000000',
        inStock: true,
      },
    ],
  }))

  mockFetchCatalogue.mockResolvedValue(
    catalogue({
      products: sixBrands,
      recommendedProductIds: [505, 503, 501, 500],
    }),
  )
  mockFetchMyVouchers.mockResolvedValue([])

  mount()

  const section = await screen.findByTestId('daily-recommended-vouchers')
  const names = Array.from(section.querySelectorAll('button p')).map((el) => el.textContent)
  expect(names).toEqual(['API Brand 6', 'API Brand 4', 'API Brand 2', 'API Brand 1'])
})

it('disables out-of-stock brand cards with Out of Stock label and re-enables when back in stock', async () => {
  mockFetchCatalogue.mockResolvedValue(
    catalogue({
      products: [
        {
          productId: 901,
          keyword: 'myntra-gift-cards',
          name: 'Myntra Gift Cards',
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [
            {
              packId: 9101,
              optionId: 'myntra-gift-cards:100.00',
              label: '₹100',
              faceValueInr: '100.00',
              priceInr: '99.00',
              inStock: false,
              usdtAmount: '1.100000000000000000',
            },
          ],
        },
      ],
    }),
  )
  mockFetchMyVouchers.mockResolvedValue([])

  mount()

  const oosCard = (await screen.findByText('Myntra Gift Cards')).closest('button')
  expect(oosCard).not.toBeNull()
  expect(oosCard).toBeDisabled()
  expect(screen.getByText('Out of Stock')).toBeInTheDocument()
  expect(screen.queryByText('Get Voucher')).toBeNull()

  cleanup()

  mockFetchCatalogue.mockResolvedValue(
    catalogue({
      products: [
        {
          productId: 901,
          keyword: 'myntra-gift-cards',
          name: 'Myntra Gift Cards',
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [
            {
              packId: 9101,
              optionId: 'myntra-gift-cards:100.00',
              label: '₹100',
              faceValueInr: '100.00',
              priceInr: '99.00',
              inStock: true,
              usdtAmount: '1.100000000000000000',
            },
          ],
        },
      ],
    }),
  )

  mount()

  const liveCard = (await screen.findByText('Myntra Gift Cards')).closest('button')
  expect(liveCard).not.toBeNull()
  expect(liveCard).toBeEnabled()
  expect(screen.getByText('Get Voucher')).toBeInTheDocument()
})

/**
 * A game top-up asks twice. The provider cannot validate a player ID — a
 * wrong-but-real one sends the diamonds to a stranger and nothing can pull
 * them back — so the ID is typed, shown back on its own, and only then paid
 * for.
 */
const FREE_FIRE_PACK = {
  packId: 301,
  optionId: 'free-fire:80.00',
  label: '80 Diamonds',
  faceValueInr: '80.00',
  priceInr: '80.00',
  inStock: true,
  usdtAmount: '0.888888888888888888',
}

function topupCatalogue(lastGamingUid: string | null = null) {
  const base = catalogue()
  return {
    ...base,
    products: [
      ...base.products,
      {
        productId: 3,
        keyword: 'free-fire-diamonds',
        name: 'Free Fire Diamonds',
        category: 'Gaming',
        requiresUid: true,
        uidLabel: 'Free Fire Player UID',
        lastGamingUid,
        packs: [FREE_FIRE_PACK],
      },
    ],
  }
}

async function openTopup(user: ReturnType<typeof userEvent.setup>) {
  const cards = await screen.findAllByText('Free Fire Diamonds')
  await user.click(cards[0])
  await screen.findByText(FREE_FIRE_PACK.label)
}

it('asks for the player ID with the game’s own label', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(topupCatalogue())
  mountGameTopup()

  await openTopup(user)

  expect(screen.getByLabelText(/Free Fire Player UID/i)).toBeInTheDocument()
})

it('asks for no player ID on a voucher', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(topupCatalogue())
  mount()

  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)

  expect(screen.queryByLabelText(/player uid/i)).toBeNull()
})

it('pre-fills the last ID the customer used for that game', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(topupCatalogue('1700000001'))
  mountGameTopup()

  await openTopup(user)

  expect(screen.getByLabelText(/Free Fire Player UID/i)).toHaveValue('1700000001')
})

it('will not pay until the ID has been confirmed', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(topupCatalogue())
  mockBuyGiftCard.mockResolvedValue(order())
  mountGameTopup()

  await openTopup(user)
  await user.type(screen.getByLabelText(/Free Fire Player UID/i), '1700000042')
  await user.click(screen.getByRole('button', { name: /continue to verify uid/i }))

  // The first tap only asks the question again. Nothing has been bought.
  expect(mockBuyGiftCard).not.toHaveBeenCalled()
  expect(screen.getByText('1700000042')).toBeInTheDocument()
  expect(screen.getByText(/cannot be refunded/i)).toBeInTheDocument()
})

it('sends the ID on the buy request once it is confirmed', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(topupCatalogue())
  mockBuyGiftCard.mockResolvedValue(
    order({ productId: 3, packId: FREE_FIRE_PACK.packId, gamingUid: '1700000042', hasCode: false }),
  )
  mountGameTopup()

  await openTopup(user)
  await user.type(screen.getByLabelText(/Free Fire Player UID/i), '1700000042')
  await user.click(screen.getByRole('button', { name: /continue to verify uid/i }))
  await user.click(screen.getByRole('button', { name: /confirm & pay/i }))

  expect(mockBuyGiftCard).toHaveBeenCalledWith(
    {
      optionId: FREE_FIRE_PACK.optionId,
      shownPriceInr: FREE_FIRE_PACK.priceInr,
      shownUsdt: FREE_FIRE_PACK.usdtAmount,
      gamingUid: '1700000042',
    },
    expect.any(String),
  )
})

it('will not let an empty ID through', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(topupCatalogue())
  mountGameTopup()

  await openTopup(user)
  await user.click(screen.getByRole('button', { name: /continue to verify uid/i }))

  expect(mockBuyGiftCard).not.toHaveBeenCalled()
  expect(screen.getByLabelText(/Free Fire Player UID/i)).toBeInTheDocument()
})

it('shows a delivered top-up as delivered, and never asks for a code', async () => {
  // There is no code to reveal: the delivery was the credit to the player's
  // account. Asking anyway gets a 409 and the screen would tell the customer
  // their gift card is ready but its code could not be loaded — wrong twice
  // over, about a purchase that worked.
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(topupCatalogue())
  mockBuyGiftCard.mockResolvedValue(
    order({
      productId: 3,
      productName: 'Free Fire Diamonds',
      packId: FREE_FIRE_PACK.packId,
      gamingUid: '1700000042',
      deliveryType: 'DIRECT_TOPUP',
      hasCode: false,
    }),
  )
  mountGameTopup()

  await openTopup(user)
  await user.type(screen.getByLabelText(/Free Fire Player UID/i), '1700000042')
  await user.click(screen.getByRole('button', { name: /continue to verify uid/i }))
  await user.click(screen.getByRole('button', { name: /confirm & pay/i }))

  expect(await screen.findByText(/delivered/i)).toBeInTheDocument()
  expect(screen.getByText('1700000042')).toBeInTheDocument()
  expect(mockRevealVoucher).not.toHaveBeenCalled()
  expect(screen.queryByText(/could not be loaded/i)).toBeNull()
})

/**
 * Store slice 3: the catalogue a customer sees is the vault and the provider
 * merged. A denomination only the in-house vault holds carries no provider
 * pack id at all, and nothing on the screen says where a card came from.
 */
it('renders a denomination only the vault holds, saying nothing about the source', async () => {
  mockFetchCatalogue.mockResolvedValue(
    catalogue({
      products: [
        {
          productId: 1,
          keyword: 'flipkart',
          name: 'Flipkart',
          category: 'Shopping',
          requiresUid: false,
          uidLabel: null,
          packs: [
            FLIPKART_PACK_IN_STOCK,
            {
              // Ours alone: the provider never packaged this one.
              packId: null,
              optionId: 'flipkart:2000.00',
              label: 'Two Thousand',
              faceValueInr: '2000.00',
              priceInr: '1950.00',
              inStock: true,
              usdtAmount: '21.666666666666666666',
            },
          ],
        },
      ],
    }),
  )
  mockFetchMyVouchers.mockResolvedValue([])

  const user = userEvent.setup()
  mount()

  await user.click(await screen.findByText('Flipkart'))

  // Both denominations are offered and they look the same, because they
  // are the same to a customer.
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  expect(screen.getByText('Two Thousand')).toBeInTheDocument()
  // Both carry a price and nothing else — no badge, no note, nothing that
  // would let a customer tell which shelf a card came off. The words
  // "vault" and "merchant" are deliberately not searched for: the screen's
  // own confirmed title is "Instant Voucher Vault" and the shell navigation
  // says "Merchant", so matching either would make this a test of the
  // chrome rather than of the merge.
  expect(screen.getByText('₹1,950.00')).toBeInTheDocument()
  expect(document.body.textContent).not.toMatch(
    /in-house|our own stock|sourced from/i,
  )
})

/* =========================================================================
   ?brand= — the header search lands on the brand, not on the grid
   ========================================================================= */

it('opens the brand named in ?brand= without a click', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount('/customer/gift-cards?brand=flipkart')

  // The pack label only renders inside the brand's modal.
  expect(await screen.findByText(FLIPKART_PACK_IN_STOCK.label)).toBeInTheDocument()
})

it('ignores a ?brand= the catalogue does not carry', async () => {
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mount('/customer/gift-cards?brand=brand-we-never-stocked')

  await screen.findAllByText('Flipkart')
  expect(screen.queryByText(FLIPKART_PACK_IN_STOCK.label)).toBeNull()
})

it('opens the game named in ?brand= without a click', async () => {
  mockFetchCatalogue.mockResolvedValue(topupCatalogue())
  mountGameTopup('/customer/game-topup?brand=free-fire-diamonds')

  expect(await screen.findByText(FREE_FIRE_PACK.label)).toBeInTheDocument()
})

it('buys the chosen quantity as separate gift-card orders', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(catalogue())
  mockBuyGiftCard
    .mockResolvedValueOnce(order({ id: 'ord-1' }))
    .mockResolvedValueOnce(order({ id: 'ord-2' }))
    .mockResolvedValueOnce(order({ id: 'ord-3' }))

  mount()
  await user.click(await screen.findByText('Flipkart'))
  await screen.findByText(FLIPKART_PACK_IN_STOCK.label)
  await user.click(screen.getByRole('button', { name: /increase quantity/i }))
  await user.click(screen.getByRole('button', { name: /increase quantity/i }))
  expect(screen.getByText('≈ 16.50 USDT')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /buy 3 flipkart/i }))

  expect(await screen.findByText(/3 vouchers ordered/i)).toBeInTheDocument()
  expect(mockBuyGiftCard).toHaveBeenCalledTimes(3)
  const keys = mockBuyGiftCard.mock.calls.map((call) => call[1])
  expect(new Set(keys).size).toBe(3)
})

it('buys the chosen quantity of a game pack as separate orders', async () => {
  const user = userEvent.setup()
  mockFetchCatalogue.mockResolvedValue(topupCatalogue())
  mockBuyGiftCard
    .mockResolvedValueOnce(
      order({ id: 'game-1', productId: 3, gamingUid: '1700000042', hasCode: false }),
    )
    .mockResolvedValueOnce(
      order({ id: 'game-2', productId: 3, gamingUid: '1700000042', hasCode: false }),
    )

  mountGameTopup()
  await openTopup(user)
  await user.click(screen.getByRole('button', { name: /increase quantity/i }))
  expect(screen.getByText('1.77 USDT')).toBeInTheDocument()
  await user.type(screen.getByLabelText(/Free Fire Player UID/i), '1700000042')
  await user.click(screen.getByRole('button', { name: /continue to verify uid/i }))
  expect(screen.getByText(/× 2/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /confirm & pay/i }))

  expect(await screen.findByText(/2 orders placed/i)).toBeInTheDocument()
  expect(mockBuyGiftCard).toHaveBeenCalledTimes(2)
  expect(mockBuyGiftCard).toHaveBeenCalledWith(
    expect.objectContaining({ gamingUid: '1700000042' }),
    expect.any(String),
  )
})
