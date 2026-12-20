import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { QuoteFlow, ConvertFlow } from './wallet-flows'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const quote = (o: Record<string, string> = {}, id = 'q1') => ({
  id,
  side: 'BUY',
  usdtAmount: '100.000000000000000000',
  inrAmount: '10088.50',
  customerRate: '100.885',
  referenceRate: '98',
  markupBps: 100,
  platformFeeUsdt: '0.5',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  ...o,
})

let confirmImpl: (body: unknown, key: string) => unknown
let quoteImpl: (body: { usdtAmount: string }) => unknown

const sellMethod = {
  id: 'pm-1',
  type: 'BANK',
  label: 'HDFC Main',
  holderName: 'Alice',
  accountNumber: '50100123456789',
  ifsc: 'HDFC0001234',
  upiVpa: null,
  isDefault: true,
  createdAt: '2026-12-01T00:00:00.000Z',
}
let methodsImpl: () => unknown = () => [sellMethod]

function engine() {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/p2p/quotes') return quoteImpl(JSON.parse(String(init?.body))) as never
    if (path === '/p2p/orders' && init?.method === 'POST') {
      const key = (init.headers as Record<string, string>)['Idempotency-Key']
      return confirmImpl(JSON.parse(String(init.body)), key) as never
    }
    if (path === '/wallet/payment-methods' && (init?.method ?? 'GET') === 'GET') {
      return methodsImpl() as never
    }
    if (path === '/wallet/payment-methods' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, string>
      return {
        id: 'pm-new',
        type: body.type,
        label: body.label,
        holderName: body.holderName,
        accountNumber: body.accountNumber ?? null,
        ifsc: body.ifsc ?? null,
        upiVpa: body.upiVpa ?? null,
        isDefault: false,
        createdAt: '2026-12-20T00:00:00.000Z',
      } as never
    }
    return {} as never
  })
}
const calls = (p: string) => mockApi.mock.calls.filter((c) => c[0] === p)

function mount(el: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const spy = vi.spyOn(qc, 'invalidateQueries')
  const { container } = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/customer/buy']}>
        <Routes>
          <Route path="/customer/buy" element={el} />
          <Route path="/customer/orders/:id" element={<p>ORDER PAGE</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { spy, container }
}

async function typeAmount(v: string) {
  const u = userEvent.setup()
  await u.clear(screen.getByPlaceholderText('0.00'))
  await u.type(screen.getByPlaceholderText('0.00'), v)
  return u
}
async function toConfirm(u: ReturnType<typeof userEvent.setup>) {
  // Single-screen flow: tapping "Review Order" shows a 1s loading state before opening the drawer.
  await u.click(screen.getByRole('button', { name: /^Review Order$/i }))
  await screen.findByRole('dialog', undefined, { timeout: 2500 })
}

beforeEach(() => {
  vi.clearAllMocks()
  quoteImpl = () => quote()
  confirmImpl = () => ({ id: 'o1' })
  methodsImpl = () => [sellMethod]
  engine()
})

/**
 * The confirm and review controls are `SwipeActionButton`s now, not plain
 * buttons. They expose `role="button"` with the slider's own label, and they
 * complete on Enter — a click only nudges the thumb to invite a swipe, which
 * is why `userEvent.click` silently does nothing to them.
 */
async function swipe(name: RegExp, until?: () => boolean): Promise<void> {
  const fire = () => {
    const control = screen.getByRole('button', { name })
    control.focus()
    fireEvent.keyDown(control, { key: 'Enter' })
  }
  fire()
  if (!until) return
  // A slider that has just completed ignores a second activation until it
  // bounces back (650ms), so a retry is a user pressing again until it
  // takes — which is exactly what this does rather than sleeping blind.
  await waitFor(
    () => {
      if (until()) return
      fire()
      throw new Error('not yet')
    },
    { timeout: 3000, interval: 100 },
  )
}

/**
 * The rate line is split across elements now — "1 USDT = ₹" in one node and
 * the figure in another — so an exact-text query cannot see it. The question
 * this asks is only "is this figure on the screen", which the flattened text
 * answers without pinning the markup that broke the old assertion.
 */
function expectRateShown(rate: string): void {
  const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
  expect(text).toContain(`1 USDT = ₹${rate}`)
}

it('BUY shows one platform price from the quote, no dealer list', async () => {
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await toConfirm(u)
  await waitFor(() => expectRateShown('100.88'))
  expect(screen.queryByText(/dealer|merchant list/i)).toBeNull()
  expect(screen.queryByRole('list')).toBeNull()
})

it('BUY shows the quote values before confirming', async () => {
  mount(<QuoteFlow side="BUY" />)
  await typeAmount('100')
  await waitFor(() => expect(screen.getByText('₹10,088.50 INR')).toBeInTheDocument())
  expect(calls('/p2p/quotes')).toHaveLength(1)
  expect(JSON.parse(String(calls('/p2p/quotes')[0][1]?.body))).toEqual({ side: 'BUY', usdtAmount: '100' })
  expect(calls('/p2p/orders')).toHaveLength(0)
})

it('BUY confirms with quoteId and a fresh Idempotency-Key', async () => {
  const keys: string[] = []
  confirmImpl = (b, k) => (keys.push(k), expect(b).toEqual({ quoteId: 'q1' }), { id: 'o1' })
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  await waitFor(() => expect(keys).toHaveLength(1))
  expect(keys[0]).toMatch(/.+/)
})

it('BUY sends one order however many times the slider is activated', async () => {
  // Was a double-click test. The control is a swipe now and a click only
  // nudges the thumb, so the equivalent impatience is activating it twice —
  // which `SwipeActionButton` refuses once it has completed.
  confirmImpl = () => new Promise(() => {})
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  await swipe(/Slide to Confirm Buy/i)
  expect(calls('/p2p/orders')).toHaveLength(1)
})

it('BUY regenerates the key for a new quote', async () => {
  const keys: string[] = []
  let n = 0
  quoteImpl = () => quote({}, `q${++n}`)
  confirmImpl = (_b, k) => {
    keys.push(k)
    throw new Error('nope')
  }
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  await screen.findByText('nope')
  fireEvent.keyDown(window, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await u.type(screen.getByPlaceholderText('0.00'), '5')
  await waitFor(() => expect(n).toBe(2))
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  await waitFor(() => expect(keys).toHaveLength(2))
  expect(keys[1]).not.toBe(keys[0])
})

it('BUY retry of the same quote reuses the key', async () => {
  const keys: string[] = []
  confirmImpl = (_b, k) => {
    keys.push(k)
    throw new Error('nope')
  }
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  await screen.findByText('nope')
  await swipe(/Slide to Confirm Buy/i, () => keys.length === 2)
  expect(keys[1]).toBe(keys[0])
})

it('BUY renders money only through the string-safe formatter', async () => {
  quoteImpl = () => quote({ inrAmount: '12' })
  mount(<QuoteFlow side="BUY" />)
  await typeAmount('1')
  await waitFor(() => expect(screen.getByText('₹12.00 INR')).toBeInTheDocument())
})

it('BUY surfaces the engine error in the reused surface', async () => {
  confirmImpl = () => {
    throw new Error('The smallest order is 1 USDT')
  }
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  expect(await screen.findByText('The smallest order is 1 USDT')).toBeInTheDocument()
  expect(screen.queryByText(/broadcasted!/i)).toBeNull()
  expect(screen.queryByText(/sent to 14/i)).toBeNull()
})

it('BUY a stale quote at confirm surfaces the engine expiry error, no refresh control', async () => {
  confirmImpl = () => {
    throw new Error('Quote has expired')
  }
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  expect(await screen.findByText('Quote has expired')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /refresh/i })).toBeNull()
})

it('BUY surfaces a createQuote failure', async () => {
  quoteImpl = () => {
    throw new Error('The smallest order is 1 USDT')
  }
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('0.5')
  await toConfirm(u)
  expect(await screen.findByRole('alert')).toHaveTextContent('The smallest order is 1 USDT')
})

it('BUY on success invalidates wallet/overview/orders and routes to the order', async () => {
  const { spy } = mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  expect(await screen.findByText('ORDER PAGE')).toBeInTheDocument()
  const keysInv = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey))
  expect(keysInv).toEqual(expect.arrayContaining(['["wallet"]', '["overview"]', '["orders"]']))
})

it('SELL is live: amount input quotes side SELL', async () => {
  mount(<QuoteFlow side="SELL" />)
  expect(screen.getByPlaceholderText('0.00')).toBeInTheDocument()
  await typeAmount('100')
  await waitFor(() => expect(calls('/p2p/quotes')).toHaveLength(1))
  expect(JSON.parse(String(calls('/p2p/quotes')[0][1]?.body))).toEqual({ side: 'SELL', usdtAmount: '100' })
})

it('SELL confirms with quoteId + the selected payout methodId + an Idempotency-Key', async () => {
  let seenBody: { quoteId: string; paymentMethodId?: string } | null = null
  let seenKey: string | undefined
  confirmImpl = (body, key) => {
    seenBody = body as { quoteId: string; paymentMethodId?: string }
    seenKey = key
    return { id: 'o-sell-1' }
  }
  mount(<QuoteFlow side="SELL" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await u.click(await screen.findByRole('button', { name: /HDFC Main/i }))
  await swipe(/Slide to Confirm Sell/i)
  expect(await screen.findByText('ORDER PAGE')).toBeInTheDocument()
  expect(seenBody).toEqual({ quoteId: 'q1', paymentMethodId: 'pm-1' })
  expect(seenKey).toMatch(/.+/)
})

it('SELL cannot review or confirm without choosing a payout method', async () => {
  methodsImpl = () => []
  mount(<QuoteFlow side="SELL" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  // `disabledLabel` is the visible text; the slider's accessible name stays
  // its `label`, so the disabled state is read off aria rather than the name.
  expect(await screen.findByText(/Select payout account first/i)).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: /Slide to Confirm Sell/i }),
  ).toHaveAttribute('aria-disabled', 'true')
  expect(calls('/p2p/orders')).toHaveLength(0)
})

it('SELL can add a payout account inline inside the drawer without losing the quote', async () => {
  const saved: Record<string, unknown>[] = []
  methodsImpl = () => saved
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/p2p/quotes') return quoteImpl(JSON.parse(String(init?.body))) as never
    if (path === '/p2p/orders' && init?.method === 'POST') {
      const key = (init.headers as Record<string, string>)['Idempotency-Key']
      return confirmImpl(JSON.parse(String(init.body)), key) as never
    }
    if (path === '/wallet/payment-methods' && (init?.method ?? 'GET') === 'GET') {
      return methodsImpl() as never
    }
    if (path === '/wallet/payment-methods' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, string>
      const created = {
        id: 'pm-new',
        type: body.type,
        label: body.label,
        holderName: body.holderName,
        accountNumber: body.accountNumber ?? null,
        ifsc: body.ifsc ?? null,
        upiVpa: body.upiVpa ?? null,
        isDefault: false,
        createdAt: '2026-12-20T00:00:00.000Z',
      }
      saved.push(created)
      return created as never
    }
    return {} as never
  })
  let seenBody: { quoteId: string; paymentMethodId?: string } | null = null
  confirmImpl = (body) => {
    seenBody = body as { quoteId: string; paymentMethodId?: string }
    return { id: 'o-sell-2' }
  }
  mount(<QuoteFlow side="SELL" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await u.click(await screen.findByRole('button', { name: /Add a payout account/i }))
  await u.type(screen.getByPlaceholderText(/Label/i), 'ICICI Savings')
  await u.type(screen.getByPlaceholderText(/Account holder name/i), 'Alice')
  await u.type(screen.getByPlaceholderText(/Account number/i), '123456789012')
  await u.type(screen.getByPlaceholderText(/IFSC code/i), 'icic0001234')
  await u.click(screen.getByRole('button', { name: /Save & Select Account/i }))
  expect(await screen.findByText('ICICI Savings')).toBeInTheDocument()
  expect(screen.getByText('₹10,088.50')).toBeInTheDocument()
  await swipe(/Slide to Confirm Sell/i)
  expect(await screen.findByText('ORDER PAGE')).toBeInTheDocument()
  expect(seenBody).toEqual({ quoteId: 'q1', paymentMethodId: 'pm-new' })
})

it('shows a 1s loading state on Review Order, then opens the drawer without a close button', async () => {
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await u.click(screen.getByRole('button', { name: /^Review Order$/i }))
  expect(screen.getByRole('button', { name: /Preparing order/i })).toBeDisabled()
  expect(screen.queryByRole('dialog', { name: /Confirm Buy/i })).toBeNull()
  expect(
    await screen.findByRole('dialog', { name: /Confirm Buy/i }, { timeout: 2500 }),
  ).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Close$/i })).toBeNull()
})

it('Escape closes the drawer and preserves the typed amount', async () => {
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  expect(screen.getByRole('dialog', { name: /Confirm Buy/i })).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog', { name: /Confirm Buy/i })).toBeNull())
  expect(screen.getByPlaceholderText('0.00')).toHaveValue('100')
})

it('CONVERT stays a flagged mock (ConvertFlow), no v1 call', async () => {
  mount(<ConvertFlow />)
  expect(screen.getByText('Convert')).toBeInTheDocument()
  expect(mockApi).not.toHaveBeenCalled()
})

it('BUY with no quote shows no fabricated rate or total in header or CONFIRM summary', async () => {
  quoteImpl = () => {
    throw new Error('The smallest order is 1 USDT')
  }
  const { container } = mount(<QuoteFlow side="BUY" />)
  expect(container.textContent).not.toContain('91.50')
  const u = await typeAmount('0.5')
  await toConfirm(u)
  expect(await screen.findByRole('alert')).toHaveTextContent('The smallest order is 1 USDT')
  expect(container.textContent).not.toContain('91.50')
  expect(container.textContent).not.toContain('0.00')
  expect(screen.getAllByText(/^1 USDT = ₹—$/).length).toBeGreaterThanOrEqual(1)
})

it('BUY once a quote lands the header and CONFIRM summary show the real rate and total', async () => {
  const { container } = mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  expect(container.textContent).toContain('1 USDT = ₹100.88')
  await toConfirm(u)
  expectRateShown('100.88')
  expect(screen.getByText('₹10,088.50')).toBeInTheDocument()
})

it('BUY after an expiry rejection re-quotes with a new key so a second confirm can succeed', async () => {
  const keys: string[] = []
  const quoteIds: string[] = []
  let n = 0
  quoteImpl = () => quote({}, `q${++n}`)
  confirmImpl = (b, k) => {
    keys.push(k)
    quoteIds.push((b as { quoteId: string }).quoteId)
    if (keys.length === 1) throw new Error('That quote has expired. Ask for a fresh price.')
    return { id: 'o1' }
  }
  mount(<QuoteFlow side="BUY" />)
  const u = await typeAmount('100')
  await waitFor(() => screen.getByText('₹10,088.50 INR'))
  await toConfirm(u)
  await swipe(/Slide to Confirm Buy/i)
  await screen.findByText(/has expired/)
  await waitFor(() => expect(n).toBe(2))
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /Slide to Confirm Buy/i }),
    ).toHaveAttribute('aria-disabled', 'false'),
  )
  await swipe(/Slide to Confirm Buy/i, () => keys.length === 2)
  expect(await screen.findByText('ORDER PAGE')).toBeInTheDocument()
  expect(quoteIds).toEqual(['q1', 'q2'])
  expect(keys[1]).not.toBe(keys[0])
})

it('BUY strips a trailing dot before asking the engine for a quote', async () => {
  const seen: string[] = []
  quoteImpl = (b) => {
    seen.push(b.usdtAmount)
    return quote()
  }
  mount(<QuoteFlow side="BUY" />)
  await typeAmount('100.')
  await waitFor(() => expect(seen.length).toBeGreaterThan(0))
  expect(seen.every((a) => a === '100' || a === '10' || a === '1')).toBe(true)
  expect(seen).not.toContain('100.')
})
