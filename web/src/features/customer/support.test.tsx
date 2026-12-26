import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn(), ApiError: actual.ApiError }
})

import { SupportDesk, TicketDetail } from './ops-pages'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'

const mockApi = vi.mocked(api)

const TICKET = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  displayId: 'TKT7K2M9XQPTB',
  category: 'WITHDRAWAL',
  subject: 'Withdrawal stuck on QUEUED',
  status: 'OPEN' as const,
  messageCount: 2,
  lastMessageAt: '2026-12-25T09:00:00.000Z',
  createdAt: '2026-12-25T08:00:00.000Z',
  updatedAt: '2026-12-25T09:00:00.000Z',
}

const THREAD = {
  ...TICKET,
  messages: [
    {
      id: 'm1',
      body: 'My withdrawal has not moved for two hours.',
      createdAt: '2026-12-25T08:00:00.000Z',
      mine: true,
      fromSupport: false,
    },
    {
      id: 'm2',
      body: 'Checking with custody now.',
      createdAt: '2026-12-25T09:00:00.000Z',
      mine: false,
      fromSupport: true,
    },
  ],
}

/**
 * `routePath` matters: TicketDetail reads `:ticketId` from the router, so a
 * bare element under MemoryRouter gets an undefined id and renders its
 * not-found branch instead of the thread.
 */
function wrap(ui: React.ReactElement, path = '/', routePath = '*') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={routePath} element={ui} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it("lists the engine's tickets, not the two hardcoded ones", async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/support/tickets') return [TICKET] as never
    return {} as never
  })

  wrap(<SupportDesk />)

  expect(await screen.findByText(TICKET.subject)).toBeInTheDocument()
  expect(screen.getByText(/TKT7K2M9XQPTB/)).toBeInTheDocument()
  // The seeded pair this screen used to invent.
  expect(screen.queryByText(/Escrow payment verification delay/)).toBeNull()
  expect(screen.queryByText(/Amazon gift voucher/)).toBeNull()
})

it('says so plainly when there are no tickets', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/support/tickets') return [] as never
    return {} as never
  })

  wrap(<SupportDesk />)

  expect(
    await screen.findByText(/have not opened any tickets/i),
  ).toBeInTheDocument()
})

it('opens a ticket through the engine', async () => {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/support/tickets' && method === 'GET') return [] as never
    if (path === '/support/tickets' && method === 'POST') return TICKET as never
    return {} as never
  })

  wrap(<SupportDesk />)

  await userEvent.click(
    await screen.findByRole('button', { name: /open ticket/i }),
  )
  await userEvent.type(
    screen.getByPlaceholderText(/subject \/ issue summary/i),
    'Withdrawal stuck',
  )
  await userEvent.type(
    screen.getByPlaceholderText(/describe the problem/i),
    'Two hours and counting.',
  )
  await userEvent.click(
    screen.getByRole('button', { name: /submit support request/i }),
  )

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/support/tickets', {
      method: 'POST',
      body: JSON.stringify({
        category: 'ORDER',
        subject: 'Withdrawal stuck',
        body: 'Two hours and counting.',
      }),
    }),
  )
})

it('shows the real conversation and labels support replies', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === `/support/tickets/${TICKET.id}`) return THREAD as never
    return {} as never
  })

  wrap(
    <TicketDetail />,
    `/customer/support/${TICKET.id}`,
    '/customer/support/:ticketId',
  )

  expect(
    await screen.findByText(/My withdrawal has not moved/),
  ).toBeInTheDocument()
  expect(screen.getByText(/Checking with custody now/)).toBeInTheDocument()
  expect(screen.getByText(/Support ·/)).toBeInTheDocument()
})

/**
 * The scripted reply is the thing being removed: the old screen answered
 * itself 1.2s later, claiming an escrow had been released.
 */
it('posts a reply and never invents an answer', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === `/support/tickets/${TICKET.id}` && method === 'GET')
      return THREAD as never
    if (path === `/support/tickets/${TICKET.id}/messages` && method === 'POST')
      return {
        id: 'm3',
        body: 'Here is the UTR.',
        createdAt: new Date().toISOString(),
        mine: true,
        fromSupport: false,
      } as never
    return {} as never
  })

  wrap(
    <TicketDetail />,
    `/customer/support/${TICKET.id}`,
    '/customer/support/:ticketId',
  )

  const box = await screen.findByPlaceholderText(/type your message/i)
  await userEvent.type(box, 'Here is the UTR.')
  await userEvent.click(screen.getByRole('button', { name: /send message/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith(
      `/support/tickets/${TICKET.id}/messages`,
      { method: 'POST', body: JSON.stringify({ body: 'Here is the UTR.' }) },
    ),
  )

  await vi.advanceTimersByTimeAsync(3000)
  expect(screen.queryByText(/verified with banking switch/i)).toBeNull()
  expect(screen.queryByText(/marked complete/i)).toBeNull()
  vi.useRealTimers()
})

it('offers no composer on a closed ticket', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === `/support/tickets/${TICKET.id}`)
      return { ...THREAD, status: 'RESOLVED' } as never
    return {} as never
  })

  wrap(
    <TicketDetail />,
    `/customer/support/${TICKET.id}`,
    '/customer/support/:ticketId',
  )

  expect(await screen.findByText(/This ticket is resolved/i)).toBeInTheDocument()
  expect(screen.queryByPlaceholderText(/type your message/i)).toBeNull()
})

/** One inbox, two panels: the merchant links stay inside /merchant. */
it('keeps a merchant on the merchant panel', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/support/tickets') return [TICKET] as never
    return {} as never
  })

  wrap(<SupportDesk basePath="/merchant" />, '/merchant/support')

  const link = await screen.findByRole('link', { name: new RegExp(TICKET.subject) })
  expect(link).toHaveAttribute('href', `/merchant/support/${TICKET.id}`)
})

/**
 * The profile page used to carry a second support surface — a "Contact
 * Support" modal with the email, Telegram and X links — alongside the row
 * that opened this one. The channels were merged onto this screen so there
 * is a single place to go.
 */
it('carries the direct channels the profile modal used to hold', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/support/tickets') return [] as never
    return {} as never
  })

  wrap(<SupportDesk />)

  expect(await screen.findByText('support@rootp2p.com')).toBeInTheDocument()
  expect(screen.getByText(/Join Telegram/)).toBeInTheDocument()
  expect(screen.getByText(/Follow on X/)).toBeInTheDocument()
})
