import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantOrderDetail, MerchantOrders } from './pages'
import { ApiError, api } from '@/lib/api'

const mockApi = vi.mocked(api)

type Over = Record<string, unknown>
const order = (over: Over = {}) => ({
  orderId: 'o1',
  status: 'PAYMENT_SUBMITTED',
  side: 'BUY',
  usdtAmount: '50.000000000000000000',
  inrAmount: '4575.00',
  customerRate: '91.5',
  platformFeeUsdt: '0.5',
  role: 'MERCHANT',
  merchantUserId: 'm1',
  utr: '429104829104',
  payeeInstruction: null,
  broadcastAt: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

function engine(o: Over | unknown, extra?: (path: string, init?: RequestInit) => unknown) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const e = extra?.(path, init)
    if (e !== undefined) return e as never
    if (path === '/p2p/orders/o1') return o as never
    // The engine answers null for an order with no dispute. The catch-all
    // below returns `{}`, which is not a payload this route ever sends.
    if (path === '/p2p/orders/o1/dispute' && (init?.method ?? 'GET') === 'GET')
      return null as never
    return {} as never
  })
}

function detail() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const spy = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/merchant/orders/o1']}>
        <Routes>
          <Route path="/merchant/orders/:orderId" element={<MerchantOrderDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { qc, spy }
}

function list(filter?: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <MerchantOrders filter={filter} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const calls = (pred: (p: string, i?: RequestInit) => boolean) =>
  mockApi.mock.calls.filter(([p, i]) => pred(p as string, i as RequestInit | undefined))

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('lists only orders where role === MERCHANT (minePaged returns both)', async () => {
  engine(null, (p) =>
    p.startsWith('/p2p/orders?')
      ? [order({ orderId: 'm-1' }), order({ orderId: 'x-customer', role: 'CUSTOMER' })]
      : undefined,
  )
  list()
  await waitFor(() => expect(screen.getByText(/#m-1/)).toBeInTheDocument())
  expect(screen.queryByText(/x-customer/)).toBeNull()
  // money renders from server strings via dp2/grp2
  expect(screen.getByText(/4,575\.00/)).toBeInTheDocument()
  expect(screen.getByText(/50\.00 USDT/)).toBeInTheDocument()
  // no gift-card voucher inputs on the live list
  expect(screen.queryByText(/voucher/i)).toBeNull()
})

/**
 * The list used to fire one unpaged request, so a desk past its first page
 * could not reach the rest of its own history — the Completed tab just
 * stopped growing.
 */
it('walks past the first page on the last row it holds', async () => {
  const page = (n: number, count: number) =>
    Array.from({ length: count }, (_, i) =>
      order({
        orderId: `p${n}-${i}`,
        status: 'COMPLETED',
        updatedAt: `2026-12-${String(n * 10 + i).padStart(2, '0')}T00:00:00.000Z`,
      }),
    )
  const first = page(1, 50)
  const second = page(2, 2)

  engine(null, (p) => {
    if (!p.startsWith('/p2p/orders?')) return undefined
    const q = new URLSearchParams(p.split('?')[1])
    if (!q.get('beforeId')) return first
    // Only the cursor the page actually holds gets the next slice.
    return q.get('beforeId') === first[49].orderId ? second : []
  })

  list()
  await screen.findByText(/#p1-0/)
  expect(screen.queryByText(/#p2-0/)).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: /load older orders/i }))

  expect(await screen.findByText(/#p2-0/)).toBeInTheDocument()
  // The first page is still on screen: paging appends, it does not replace.
  expect(screen.getByText(/#p1-0/)).toBeInTheDocument()
})

it('stops offering more once a short page comes back', async () => {
  engine(null, (p) =>
    p.startsWith('/p2p/orders?') ? [order({ orderId: 'only-1' })] : undefined,
  )
  list()
  await screen.findByText(/#only-1/)

  expect(screen.queryByRole('button', { name: /load older orders/i })).toBeNull()
})

it('active vs completed tabs split on isTerminal', async () => {
  const rows = [
    order({ orderId: 'a-1', status: 'ACCEPTED' }),
    order({ orderId: 'a-2', status: 'DISPUTED' }),
    order({ orderId: 'd-1', status: 'COMPLETED' }),
    order({ orderId: 'd-2', status: 'REFUNDED' }),
    order({ orderId: 'd-3', status: 'EXPIRED' }),
  ]
  engine(null, (p) => (p.startsWith('/p2p/orders?') ? rows : undefined))
  list()
  await screen.findByText(/#a-1/)
  await userEvent.click(screen.getByRole('button', { name: /active escrows/i }))
  expect(screen.getByText(/#a-1/)).toBeInTheDocument()
  expect(screen.getByText(/#a-2/)).toBeInTheDocument()
  expect(screen.queryByText(/#d-1/)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: /^completed$/i }))
  expect(screen.getByText(/#d-1/)).toBeInTheDocument()
  expect(screen.getByText(/#d-2/)).toBeInTheDocument()
  expect(screen.getByText(/#d-3/)).toBeInTheDocument()
  expect(screen.queryByText(/#a-1/)).toBeNull()
})

it('BUY + PAYMENT_SUBMITTED shows the confirm-receipt control; others show a read-only wait', async () => {
  engine(order())
  detail()
  expect(await screen.findByRole('button', { name: /verify bank receipt & release usdt/i })).toBeInTheDocument()
  // the merchant never submits the UTR on BUY
  expect(screen.queryByPlaceholderText(/manual utr/i)).toBeNull()
  cleanup()

  for (const o of [
    order({ status: 'ACCEPTED' }),
    order({ side: 'SELL', status: 'PAYMENT_SUBMITTED' }),
    order({ role: 'CUSTOMER' }),
    order({ status: 'COMPLETED' }),
  ]) {
    engine(o)
    detail()
    await screen.findByText(/#o1/)
    expect(screen.queryByRole('button', { name: /verify bank receipt/i })).toBeNull()
    expect(screen.queryByPlaceholderText(/manual utr/i)).toBeNull()
    cleanup()
  }
})

it('confirm-receipt sends the Idempotency-Key and on COMPLETED invalidates wallet/overview', async () => {
  let done = false
  engine(null, (p, init) => {
    if (p === '/p2p/orders/o1/confirm') {
      done = true
      return order({ status: 'COMPLETED' })
    }
    if (p === '/p2p/orders/o1') return order({ status: done ? 'COMPLETED' : 'PAYMENT_SUBMITTED' })
    return undefined
  })
  const { spy } = detail()
  await userEvent.click(await screen.findByRole('button', { name: /verify bank receipt & release usdt/i }))
  // server values in the modal
  expect(screen.getAllByText('429104829104')).toHaveLength(2) // page + modal
  const release = screen.getByRole('button', { name: /release usdt to buyer/i })
  expect(release).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.click(release)
  await waitFor(() => expect(calls((p) => p === '/p2p/orders/o1/confirm')).toHaveLength(1))
  const [, init] = calls((p) => p === '/p2p/orders/o1/confirm')[0]
  const key = new Headers(init?.headers).get('Idempotency-Key')
  expect(key).toBeTruthy()
  await waitFor(() => {
    const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey))
    expect(keys).toEqual(expect.arrayContaining(['["wallet"]', '["overview"]', '["merchant-orders"]']))
  })
})

it('a retried confirm reuses the same Idempotency-Key', async () => {
  let n = 0
  engine(order(), (p) => {
    if (p === '/p2p/orders/o1/confirm') {
      n += 1
      if (n === 1) throw new ApiError(500, 'INTERNAL', 'try again')
      return order({ status: 'COMPLETED' })
    }
    return undefined
  })
  detail()
  await userEvent.click(await screen.findByRole('button', { name: /verify bank receipt & release usdt/i }))
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.click(screen.getByRole('button', { name: /release usdt to buyer/i }))
  await screen.findByText(/failed: try again/i)
  await userEvent.click(screen.getByRole('button', { name: /release usdt to buyer/i }))
  await waitFor(() => expect(calls((p) => p === '/p2p/orders/o1/confirm')).toHaveLength(2))
  const ks = calls((p) => p === '/p2p/orders/o1/confirm').map(([, i]) =>
    new Headers((i as RequestInit).headers).get('Idempotency-Key'),
  )
  expect(ks[0]).toBeTruthy()
  expect(ks[1]).toBe(ks[0])
})

it('a failed confirm/dispute renders with the "Failed:" prefix, not as green success', async () => {
  engine(order(), (p) => {
    if (p === '/p2p/orders/o1/confirm') throw new ApiError(409, 'BAD_STATE', 'order not payable')
    if (p === '/p2p/orders/o1/dispute') throw new ApiError(409, 'BAD_STATE', 'dispute window closed')
    return undefined
  })
  detail()
  await userEvent.click(await screen.findByRole('button', { name: /verify bank receipt & release usdt/i }))
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.click(screen.getByRole('button', { name: /release usdt to buyer/i }))
  const f1 = await screen.findByText(/failed: order not payable/i)
  expect(f1.className).not.toMatch(/emerald|green/)
  expect(screen.queryByText(/escrow released/i)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: /close/i }))

  await userEvent.click(screen.getByRole('button', { name: /raise dispute/i }))
  await userEvent.click(screen.getByRole('button', { name: /submit dispute/i }))
  const f2 = await screen.findByText(/failed: dispute window closed/i)
  expect(f2.className).not.toMatch(/emerald|green/)
  expect(screen.queryByText(/dispute raised/i)).toBeNull()
})

/**
 * The first two lifecycle steps were `done: true` literals, so every order
 * opened with two green ticks — including ones that never found a desk.
 */
async function lifecycle(over: Record<string, unknown>) {
  engine(null, (p) => (p === '/p2p/orders/o1' ? order(over) : undefined))
  detail()
  await screen.findByText('Matched')
  // Each step renders a ✓ when done and its 1-based index when not.
  const stepOf = (label: string) =>
    screen.getByText(label).previousElementSibling?.textContent
  return {
    matched: stepOf('Matched'),
    locked: stepOf('Locked'),
    inrSent: stepOf('INR Sent'),
    settled: stepOf('Settled'),
  }
}

it('does not tick Matched or Locked on an order no desk ever took', async () => {
  const steps = await lifecycle({
    status: 'EXPIRED',
    merchantUserId: null,
    utr: null,
  })

  expect(steps.matched).toBe('1')
  expect(steps.locked).toBe('2')
  expect(steps.inrSent).toBe('3')
  expect(steps.settled).toBe('4')
})

it('ticks Matched but not Locked while an order is still out for acceptance', async () => {
  const steps = await lifecycle({
    status: 'AWAITING_MERCHANT',
    merchantUserId: 'm1',
    utr: null,
  })

  expect(steps.matched).toBe('✓')
  expect(steps.locked).toBe('2')
  expect(steps.inrSent).toBe('3')
})

it('keeps INR Sent ticked once a reference exists, dispute or not', async () => {
  const steps = await lifecycle({ status: 'DISPUTED', utr: '429104829104' })

  expect(steps.matched).toBe('✓')
  expect(steps.locked).toBe('✓')
  expect(steps.inrSent).toBe('✓')
  expect(steps.settled).toBe('4')
})

it('ticks every step on a settled order', async () => {
  const steps = await lifecycle({ status: 'COMPLETED' })

  expect(Object.values(steps)).toEqual(['✓', '✓', '✓', '✓'])
})

/**
 * The merchant could raise a dispute and never learn what came of it: every
 * read was `admin/disputes*`, so the panel went quiet on submit.
 */
function withDispute(orderOver: Record<string, unknown>, dispute: unknown) {
  engine(null, (p) => {
    if (p === '/p2p/orders/o1') return order(orderOver)
    if (p === '/p2p/orders/o1/dispute') return dispute
    return undefined
  })
  detail()
}

it('shows an open dispute and says nobody has decided yet', async () => {
  withDispute(
    { status: 'DISPUTED' },
    {
      id: 'd1',
      displayId: 'DSPABCDEFGHIJ',
      orderDisplayId: 'ORD123',
      status: 'OPEN',
      reason: 'the customer never paid',
      openedByMe: true,
      outcome: null,
      counterpartyAmount: null,
      penaltyAmount: null,
      resolutionReason: null,
      resolvedAt: null,
      createdAt: '2026-12-25T10:00:00.000Z',
    },
  )

  expect(await screen.findByText(/DSPABCDEFGHIJ/)).toBeInTheDocument()
  expect(screen.getByText(/you raised this/i)).toBeInTheDocument()
  expect(screen.getByText(/the customer never paid/)).toBeInTheDocument()
  expect(screen.getByText(/no money moves until they decide/i)).toBeInTheDocument()
})

it('shows the outcome and the penalty taken from this desk', async () => {
  withDispute(
    { status: 'REFUNDED' },
    {
      id: 'd1',
      displayId: 'DSPABCDEFGHIJ',
      orderDisplayId: 'ORD123',
      status: 'RESOLVED_CUSTOMER',
      reason: 'no rupees arrived',
      openedByMe: false,
      outcome: 'REFUND_WITH_PENALTY',
      counterpartyAmount: '0.000000000000000000',
      penaltyAmount: '10.000000000000000000',
      resolutionReason: 'merchant confirmed they never sent the transfer',
      resolvedAt: '2026-12-26T10:00:00.000Z',
      createdAt: '2026-12-25T10:00:00.000Z',
    },
  )

  expect(await screen.findByText(/REFUND WITH PENALTY/)).toBeInTheDocument()
  expect(screen.getByText(/−10\.00 USDT/)).toBeInTheDocument()
  expect(screen.getByText(/never sent the transfer/)).toBeInTheDocument()
})

/** Null, not 0: a zero reads as a penalty that happened to be free. */
it('shows no penalty row when none was taken from this desk', async () => {
  withDispute(
    { status: 'COMPLETED' },
    {
      id: 'd1',
      displayId: 'DSPABCDEFGHIJ',
      orderDisplayId: 'ORD123',
      status: 'RESOLVED_MERCHANT',
      reason: 'no rupees arrived',
      openedByMe: false,
      outcome: 'RELEASE',
      counterpartyAmount: null,
      penaltyAmount: null,
      resolutionReason: 'bank statement shows the transfer',
      resolvedAt: '2026-12-26T10:00:00.000Z',
      createdAt: '2026-12-25T10:00:00.000Z',
    },
  )

  expect(await screen.findByText(/RELEASE/)).toBeInTheDocument()
  expect(screen.queryByText(/penalty from your bond/i)).toBeNull()
})

it('shows no dispute card on an order that has none', async () => {
  withDispute({ status: 'COMPLETED' }, null)

  await screen.findByText(/Trade Escrow Lifecycle/i)
  expect(screen.queryByText(/^Dispute DSP/)).toBeNull()
})

it('detail polls every 4s and stops on a terminal status', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let status = 'ACCEPTED'
  engine(null, (p) => (p === '/p2p/orders/o1' ? order({ status }) : undefined))
  detail()
  const fetches = () => calls((p) => p === '/p2p/orders/o1').length
  await waitFor(() => expect(fetches()).toBe(1))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4100)
  })
  await waitFor(() => expect(fetches()).toBe(2))
  status = 'COMPLETED'
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4100)
  })
  await waitFor(() => expect(fetches()).toBe(3))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(12000)
  })
  expect(fetches()).toBe(3)
})

it('dispute posts the reason (no idempotency key) and moves to DISPUTED', async () => {
  let disputed = false
  // The same path now also serves a GET that reads the dispute back, so the
  // POST has to be picked out by method rather than by path alone.
  const posted = (p: string, i?: RequestInit) =>
    p === '/p2p/orders/o1/dispute' && i?.method === 'POST'
  engine(null, (p, i) => {
    if (posted(p, i)) {
      disputed = true
      return {}
    }
    if (p === '/p2p/orders/o1') return order({ status: disputed ? 'DISPUTED' : 'PAYMENT_SUBMITTED' })
    return undefined
  })
  detail()
  await userEvent.click(await screen.findByRole('button', { name: /raise dispute/i }))
  await userEvent.click(screen.getByRole('button', { name: /submit dispute/i }))
  await waitFor(() => expect(calls(posted)).toHaveLength(1))
  const [, init] = calls(posted)[0]
  expect(new Headers(init?.headers).get('Idempotency-Key')).toBeNull()
  expect(JSON.parse(String(init?.body)).reason).toMatch(/payment not received/i)
  expect(await screen.findByText(/DISPUTED/)).toBeInTheDocument()
})

it('no dispute is offered on a customer-role row', async () => {
  engine(order({ role: 'CUSTOMER' }))
  detail()
  await screen.findByText(/#o1/)
  expect(screen.queryByRole('button', { name: /raise dispute/i })).toBeNull()
})

it('hero shows release copy only when the merchant can actually release (BUY), never on SELL', async () => {
  engine(order())
  detail()
  await screen.findByText(/release ready/i)
  cleanup()

  for (const o of [order({ side: 'SELL' }), order({ side: 'SELL', status: 'ACCEPTED' })]) {
    engine(o)
    detail()
    await screen.findByText(/#o1/)
    expect(screen.queryByText(/release ready/i)).toBeNull()
    expect(screen.queryByText(/click release usdt/i)).toBeNull()
    expect(screen.queryByText(/settlement account/i)).toBeNull()
    cleanup()
  }
})

// --- the paying merchant's sell-side UTR control (spec §7.2.1) ---

it('offers the UTR form to the paying merchant on an accepted sell', async () => {
  engine(order({ status: 'ACCEPTED', side: 'SELL', utr: null }))
  detail()
  expect(await screen.findByLabelText(/UTR reference/i)).toBeInTheDocument()
  expect(screen.queryByText(/not available on this screen yet/i)).toBeNull()
})

it('submits the UTR the merchant types', async () => {
  engine(order({ status: 'ACCEPTED', side: 'SELL', utr: null }))
  detail()
  await userEvent.type(await screen.findByLabelText(/UTR reference/i), '429104829104')
  await userEvent.click(screen.getByRole('button', { name: /submit utr/i }))

  await waitFor(() =>
    expect(calls((p, i) => p === '/p2p/orders/o1/utr' && i?.method === 'POST')).toHaveLength(1),
  )
  const [, init] = calls((p) => p === '/p2p/orders/o1/utr')[0]
  expect(JSON.parse(String((init as RequestInit).body))).toEqual({ utr: '429104829104' })
})

// A guard, not a proof: it passes before the control exists because no UTR form
// exists anywhere. Its value is after — it pins the form to SUBMIT_UTR, so the
// form cannot later leak onto the branch where the merchant is the receiver.
it('offers no UTR form to the receiving merchant on a buy', async () => {
  engine(order({ status: 'PAYMENT_SUBMITTED', side: 'BUY' }))
  detail()
  await screen.findByRole('button', { name: /verify bank receipt/i })
  expect(screen.queryByLabelText(/UTR reference/i)).toBeNull()
})

// The component is REUSED across order ids: `/merchant/orders/:orderId` matches
// the same route, so React reconciles the same instance and its state survives
// the navigation. That is exactly why `keyFor(oid)` resets the idempotency key.
// A half-typed reference surviving into another order would be recorded against
// the wrong one, and a UTR is the evidence a dispute is decided on.
it('clears a half-typed UTR when the merchant moves to another order', async () => {
  const sell = (oid: string) =>
    order({ orderId: oid, status: 'ACCEPTED', side: 'SELL', utr: null })
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/orders/o1') return sell('o1') as never
    if (path === '/p2p/orders/o2') return sell('o2') as never
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/merchant/orders/o1']}>
        <Link to="/merchant/orders/o2">next order</Link>
        <Routes>
          <Route path="/merchant/orders/:orderId" element={<MerchantOrderDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )

  await userEvent.type(await screen.findByLabelText(/UTR reference/i), '429104829104')
  await userEvent.click(screen.getByRole('link', { name: /next order/i }))

  await waitFor(() => expect(screen.getByText(/#o2/)).toBeInTheDocument())
  expect(await screen.findByLabelText(/UTR reference/i)).toHaveValue('')
})
