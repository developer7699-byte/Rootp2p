import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantGiftCardDesk } from './MerchantGiftCardDesk'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'

const mockApi = vi.mocked(api)

const OFFER = {
  id: 'SRC7K2M9XQPTB',
  brandSlug: 'amazon',
  productName: 'Amazon Gift Card',
  faceValueInr: '500.00',
  packLabel: '₹500 pack',
  payoutUsdt: '5.430000000000000000',
  secondsLeft: 95,
}

const JOB = {
  ...OFFER,
  id: 'SRCAAAAAAAAAA',
  bondUsdt: '5.430000000000000000',
  acceptedAt: '2026-12-25T10:00:00.000Z',
  secondsLeft: 600,
}

const DELIVERED = {
  id: 'SRCDELIVERED1',
  brandSlug: 'amazon',
  productName: 'Amazon Gift Card',
  faceValueInr: '500.00',
  packLabel: '₹500 pack',
  payoutUsdt: '5.430000000000000000',
  bondUsdt: '5.430000000000000000',
  status: 'DELIVERED' as const,
  acceptedAt: '2026-12-25T10:00:00.000Z',
  deliveredAt: '2026-12-25T10:05:00.000Z',
  bondReleasedAt: null,
  cancelReason: null,
}

const CANCELLED = {
  ...DELIVERED,
  id: 'SRCCANCELLED1',
  productName: 'Flipkart Gift Card',
  status: 'CANCELLED' as const,
  deliveredAt: null,
  bondReleasedAt: '2026-12-25T11:00:00.000Z',
  cancelReason: 'the desk did not deliver in time',
}

function mount(
  over: { feed?: unknown; accepted?: unknown; history?: unknown } = {},
) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/merchant/giftcard/feed' && method === 'GET') {
      const f = over.feed ?? [OFFER]
      if (f instanceof Error) throw f
      return f as never
    }
    if (path === '/merchant/giftcard/accepted' && method === 'GET')
      return (over.accepted ?? []) as never
    if (path === '/merchant/giftcard/history' && method === 'GET') {
      const h = over.history ?? []
      if (h instanceof Error) throw h
      return h as never
    }
    if (method === 'POST') return {} as never
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MemoryRouter>
          <MerchantGiftCardDesk />
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

/**
 * These routes shipped with store slice 3 and no screen ever called them, so
 * every desk on the platform was blind to work it could have taken.
 */
it('lists orders the engine says need sourcing', async () => {
  mount()

  expect(await screen.findByText('Amazon Gift Card')).toBeInTheDocument()
  expect(screen.getByText(/₹500 pack/)).toBeInTheDocument()
  expect(screen.getByText('+5.43')).toBeInTheDocument()
  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/merchant/giftcard/feed'),
  )
})

/** The countdown is the engine's seconds, not a clock the browser invented. */
it('shows the engine countdown rather than computing one', async () => {
  mount()
  expect(await screen.findByText(/1:35 to decide/)).toBeInTheDocument()
})

it('accepts an order with an idempotency key', async () => {
  mount()

  await userEvent.click(await screen.findByRole('button', { name: /accept/i }))

  await waitFor(() => {
    const call = mockApi.mock.calls.find(
      ([p]) => p === `/merchant/giftcard/${OFFER.id}/accept`,
    )
    expect(call).toBeTruthy()
    const init = call![1] as RequestInit & { headers: Record<string, string> }
    expect(init.method).toBe('POST')
    expect(init.headers['Idempotency-Key']).toBeTruthy()
  })
})

/**
 * The gap this screen exposed in the engine: accept used to be a one-way
 * door, with the desk's USDT bonded against a job no surface listed.
 */
it("shows what the desk has accepted, with the bond it is carrying", async () => {
  mount({ accepted: [JOB] })

  expect(await screen.findByText(/5.43 USDT bonded/)).toBeInTheDocument()
  expect(screen.getByText(/10:00/)).toBeInTheDocument()
})

it('delivers a code for an accepted job', async () => {
  mount({ accepted: [JOB] })

  await userEvent.click(
    await screen.findByRole('button', { name: /enter code/i }),
  )
  await userEvent.type(
    screen.getByLabelText(/voucher code/i),
    'AMZN-1234-5678',
  )
  await userEvent.click(screen.getByRole('button', { name: /deliver code/i }))

  await waitFor(() => {
    const call = mockApi.mock.calls.find(
      ([p]) => p === `/merchant/giftcard/${JOB.id}/deliver`,
    )
    expect(call).toBeTruthy()
    const init = call![1] as RequestInit
    expect(init.body).toBe(JSON.stringify({ code: 'AMZN-1234-5678' }))
  })
})

it('refuses to deliver an empty code', async () => {
  mount({ accepted: [JOB] })

  await userEvent.click(
    await screen.findByRole('button', { name: /enter code/i }),
  )
  expect(screen.getByRole('button', { name: /deliver code/i })).toBeDisabled()
})

it('releases a job back to other desks', async () => {
  mount({ accepted: [JOB] })

  await userEvent.click(await screen.findByRole('button', { name: /release/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith(
      `/merchant/giftcard/${JOB.id}/cancel`,
      { method: 'POST' },
    ),
  )
})

/** An unapproved desk is told so, rather than shown an empty day's work. */
it('says when the desk is not approved to source', async () => {
  mount({ feed: new Error('That desk is not approved to source gift cards.') })

  expect(
    await screen.findByText(/not approved to source gift cards/i),
  ).toBeInTheDocument()
})

it('says plainly when there is nothing to take', async () => {
  mount({ feed: [] })

  expect(
    await screen.findByText(/No orders need sourcing right now/i),
  ).toBeInTheDocument()
})

/**
 * `accepted` returns ACCEPTED rows only, so a job vanished from the desk the
 * moment its code was delivered — a merchant could see what they owed and
 * never what they had done.
 */
it('keeps a delivered job on the desk, with the bond it still holds', async () => {
  mount({ history: [DELIVERED] })

  expect(await screen.findByText('SRCDELIVERED1', { exact: false })).toBeInTheDocument()
  expect(screen.getByText('DELIVERED')).toBeInTheDocument()
  expect(screen.getByText(/5\.43 USDT paid/)).toBeInTheDocument()
  // The delivery journal does not return the bond; the complaint window has
  // to close first, and the desk is told so rather than left guessing.
  expect(screen.getByText(/bond still held/i)).toBeInTheDocument()
})

it('shows a cancelled job and why it ended', async () => {
  mount({ history: [CANCELLED] })

  expect(await screen.findByText('Flipkart Gift Card')).toBeInTheDocument()
  expect(screen.getByText('CANCELLED')).toBeInTheDocument()
  expect(screen.getByText(/did not deliver in time/)).toBeInTheDocument()
})

it('says the history is empty rather than nothing at all', async () => {
  mount({ history: [] })

  expect(
    await screen.findByText(/have not finished a sourcing job yet/i),
  ).toBeInTheDocument()
})

it('reports a failed history read instead of an empty history', async () => {
  mount({ history: new Error('history is down') })

  const alerts = await screen.findAllByRole('alert')
  expect(alerts.some((a) => /could not load your past jobs/i.test(a.textContent ?? ''))).toBe(true)
  expect(screen.queryByText(/have not finished a sourcing job yet/i)).toBeNull()
})
