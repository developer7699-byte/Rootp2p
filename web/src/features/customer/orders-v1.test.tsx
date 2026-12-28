import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { OrderDetail, OrdersList } from './ops-pages'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

type Over = Record<string, unknown>
const order = (over: Over = {}) => ({
  orderId: 'o1',
  displayId: 'ORD7K2M9XQPTB',
  status: 'ACCEPTED',
  side: 'BUY',
  usdtAmount: '50.000000000000000000',
  inrAmount: '4575.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.5',
  role: 'CUSTOMER',
  merchantUserId: 'm1',
  utr: null,
  payeeInstruction: null,
  broadcastAt: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

const UPI = {
  payeeUserId: 'm1',
  type: 'UPI',
  holderName: 'Orbit Desk',
  accountNumber: null,
  ifsc: null,
  upiVpa: 'orbit@okaxis',
}
const BANK = {
  payeeUserId: 'm1',
  type: 'BANK',
  holderName: 'Orbit Desk LLP',
  accountNumber: '123456789012',
  ifsc: 'HDFC0001234',
  upiVpa: null,
}

function engine(o: Over | unknown, extra?: (path: string, init?: RequestInit) => unknown) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const e = extra?.(path, init)
    if (e !== undefined) return e as never
    if (path === '/p2p/orders/o1') return o as never
    return {} as never
  })
}

function detail() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const spy = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/customer/orders/o1']}>
        <Routes>
          <Route path="/customer/orders/:orderId" element={<OrderDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { qc, spy }
}

function list() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <OrdersList />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const calls = (pred: (p: string, i?: RequestInit) => boolean) =>
  mockApi.mock.calls.filter(([p, i]) => pred(p as string, i as RequestInit | undefined))

beforeEach(() => vi.clearAllMocks())

it("lists the customer's orders from /p2p/orders with no mock fallback", async () => {
  engine(null, (p) =>
    p === '/p2p/orders'
      ? [
          order({ orderId: 'c1', displayId: 'c1' }),
          order({ orderId: 'x-merchant', displayId: 'x-merchant', role: 'MERCHANT' }),
        ]
      : undefined,
  )
  list()
  await waitFor(() => expect(screen.getByText(/ID: c1/)).toBeInTheDocument())
  expect(screen.queryByText(/x-merchant/)).toBeNull()
  expect(screen.queryByText(/ord-89201/)).toBeNull()
})

it('a failed list shows no fabricated demo orders', async () => {
  engine(null, (p) => {
    if (p === '/p2p/orders') throw new Error('boom')
    return undefined
  })
  list()
  await waitFor(() => expect(mockApi).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 30))
  expect(screen.queryByText(/ord-89201/)).toBeNull()
  expect(screen.queryByText(/Starbucks/)).toBeNull()
})

it('shows "awaiting payee" before a payee is bound, and the frozen UPI payee after', async () => {
  engine(order())
  const a = detail()
  await waitFor(() => expect(screen.getByText(/awaiting payee/i)).toBeInTheDocument())
  a.qc.clear()
  document.body.innerHTML = ''
  engine(order({ payeeInstruction: UPI }))
  detail()
  await waitFor(() => expect(screen.getByText('orbit@okaxis')).toBeInTheDocument())
  expect(screen.queryByText(/awaiting payee/i)).toBeNull()
})

it('shows bank account details for a BANK payee', async () => {
  engine(order({ payeeInstruction: BANK }))
  detail()
  await waitFor(() => expect(screen.getByText('123456789012 / HDFC0001234')).toBeInTheDocument())
  expect(screen.getByText('HDFC0001234')).toBeInTheDocument()
  // the payment-row value is the account, never the holder name
  expect(screen.getAllByText('Orbit Desk LLP')).toHaveLength(1)
})

it('SELL/ACCEPTED offers no customer action (no submit-UTR)', async () => {
  engine(order({ side: 'SELL', status: 'ACCEPTED', payeeInstruction: UPI }))
  detail()
  await screen.findByRole('button', { name: /raise dispute/i })
  expect(screen.queryByRole('button', { name: /submit utr/i })).toBeNull()
})

it('SELL/ACCEPTED does not render the transfer-INR panel; BUY/ACCEPTED does', async () => {
  engine(order({ side: 'SELL', status: 'ACCEPTED', payeeInstruction: UPI }))
  const a = detail()
  await waitFor(() => expect(screen.getAllByText(/ACCEPTED/).length).toBeGreaterThan(0))
  expect(screen.queryByText(/Transfer Exact INR/i)).toBeNull()
  expect(screen.queryByRole('button', { name: /submit utr/i })).toBeNull()
  a.qc.clear()
  document.body.innerHTML = ''
  engine(order({ side: 'BUY', status: 'ACCEPTED', payeeInstruction: UPI }))
  detail()
  expect(await screen.findByText(/Transfer Exact INR/i)).toBeInTheDocument()
})

it('BUY/PAYMENT_SUBMITTED never offers confirm-receipt', async () => {
  engine(order({ side: 'BUY', status: 'PAYMENT_SUBMITTED', utr: 'U1' }))
  detail()
  expect(await screen.findByText(/UTR Submitted/i)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /confirm receipt/i })).toBeNull()
})

it('submits a UTR on a BUY in ACCEPTED', async () => {
  engine(order({ payeeInstruction: UPI }), (p, i) =>
    p === '/p2p/orders/o1/utr' && i?.method === 'POST' ? order({ status: 'PAYMENT_SUBMITTED', utr: 'U1' }) : undefined,
  )
  detail()
  await userEvent.type(await screen.findByPlaceholderText(/429104829104/), '429104829104')
  await userEvent.click(screen.getByRole('button', { name: /submit utr/i }))
  await waitFor(() => {
    const c = calls((p) => p === '/p2p/orders/o1/utr')
    expect(c).toHaveLength(1)
    expect(JSON.parse((c[0][1] as RequestInit).body as string)).toEqual({ utr: '429104829104' })
  })
})

it('confirms receipt on a SELL in PAYMENT_SUBMITTED with an Idempotency-Key', async () => {
  engine(order({ side: 'SELL', status: 'PAYMENT_SUBMITTED', utr: 'U1' }), (p, i) =>
    p === '/p2p/orders/o1/confirm' && i?.method === 'POST' ? order({ status: 'COMPLETED' }) : undefined,
  )
  detail()
  await userEvent.click(await screen.findByRole('button', { name: /confirm receipt/i }))
  await waitFor(() => {
    const c = calls((p) => p === '/p2p/orders/o1/confirm')
    expect(c).toHaveLength(1)
    const key = new Headers((c[0][1] as RequestInit).headers).get('Idempotency-Key')
    expect(key).toMatch(/^[0-9a-f-]{36}$/)
  })
})

it('opens a dispute in a disputable state', async () => {
  engine(order({ payeeInstruction: UPI }), (p, i) => (p === '/p2p/orders/o1/dispute' && i?.method === 'POST' ? {} : undefined))
  detail()
  await userEvent.click(await screen.findByRole('button', { name: /raise dispute/i }))
  await waitFor(() => {
    const c = calls((p) => p === '/p2p/orders/o1/dispute')
    expect(c).toHaveLength(1)
    expect(JSON.parse((c[0][1] as RequestInit).body as string).reason).toBe(
      'Dispute opened by customer from the order screen',
    )
  })
})

it('dispute is disabled when the state forbids it', async () => {
  engine(order({ status: 'AWAITING_MERCHANT' }))
  detail()
  expect(await screen.findByRole('button', { name: /raise dispute/i })).toBeDisabled()
})

it('polls while non-terminal and stops at a terminal state', async () => {
  engine(order())
  const { qc } = detail()
  await screen.findByText(/Order Details/)
  await waitFor(() => expect(qc.getQueryCache().find({ queryKey: ['order', 'o1'] })?.observers.length).toBe(1))
  const opt = qc.getQueryCache().find({ queryKey: ['order', 'o1'] })!.observers[0].options
    .refetchInterval as unknown as (q: unknown) => unknown
  expect(opt({ state: { data: { status: 'ACCEPTED' } } })).toBe(4000)
  expect(opt({ state: { data: undefined } })).toBe(4000)
  for (const s of ['COMPLETED', 'REFUNDED', 'EXPIRED']) expect(opt({ state: { data: { status: s } } })).toBe(false)
})

it.each(['COMPLETED', 'REFUNDED', 'EXPIRED'])('invalidates wallet and overview on a terminal %s', async (s) => {
  engine(order({ status: s }))
  const { spy } = detail()
  await waitFor(() => {
    const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey))
    expect(keys).toContain('["wallet"]')
    expect(keys).toContain('["overview"]')
    expect(keys).toContain('["orders"]')
  })
})

it('a new action clears the previous failure notice', async () => {
  let n = 0
  engine(order({ payeeInstruction: UPI }), (p, i) => {
    if (p === '/p2p/orders/o1/utr' && i?.method === 'POST') {
      if (++n === 1) throw new Error('first boom')
      return new Promise(() => {}) // second attempt stays pending
    }
    return undefined
  })
  detail()
  const input = await screen.findByPlaceholderText(/429104829104/)
  await userEvent.type(input, '429104829104')
  await userEvent.click(screen.getByRole('button', { name: /submit utr/i }))
  expect(await screen.findByText(/^Failed: first boom/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /submit utr/i }))
  await waitFor(() => expect(n).toBe(2))
  expect(screen.queryByText(/first boom/)).toBeNull()
})

it('renders the locked rate at 2dp, string-safe', async () => {
  engine(order({ customerRate: '91.123456789012345678' }))
  detail()
  expect(await screen.findByText('₹91.12 / USDT')).toBeInTheDocument()
  expect(screen.queryByText(/91\.1234/)).toBeNull()
})

it('does not invalidate wallet for a non-terminal order', async () => {
  engine(order())
  const { spy } = detail()
  await screen.findByText(/Order Details/)
  await waitFor(() => expect(screen.getAllByText(/ACCEPTED/).length).toBeGreaterThan(0))
  expect(spy.mock.calls.some((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey) === '["wallet"]')).toBe(false)
})

it('shows the engine refusal rather than a blank screen', async () => {
  engine(order({ payeeInstruction: UPI }), (p, i) => {
    if (p === '/p2p/orders/o1/utr' && i?.method === 'POST') throw new Error('ORDER_EXPIRED: order has expired')
    return undefined
  })
  detail()
  await userEvent.type(await screen.findByPlaceholderText(/429104829104/), '429104829104')
  await userEvent.click(screen.getByRole('button', { name: /submit utr/i }))
  await waitFor(() => expect(screen.getByText(/ORDER_EXPIRED: order has expired/)).toBeInTheDocument())
  expect(screen.getByText(/^Failed: ORDER_EXPIRED/)).toBeInTheDocument()
})

it('a failed order load shows the error, not a fabricated order', async () => {
  engine(null, (p) => {
    if (p === '/p2p/orders/o1') throw new Error('Order not found')
    return undefined
  })
  detail()
  await waitFor(() => expect(screen.getByText(/Order not found/)).toBeInTheDocument())
  expect(screen.queryByText(/Orbit Desk LLP/)).toBeNull()
  expect(screen.queryByText(/UTR99482019482/)).toBeNull()
})

it('does not offer cancel broadcast, because an unmatched order expires on its own', async () => {
  engine(order({ status: 'AWAITING_MERCHANT' }))
  detail()
  expect(await screen.findByText(/expires on its own/i)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /cancel broadcast/i })).toBeNull()
  expect(mockApi.mock.calls.some((c) => String(c[0]).includes('/cancel'))).toBe(false)
})
