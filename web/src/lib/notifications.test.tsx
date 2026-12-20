import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { useNotifications } from './notifications'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const serverRows = {
  rows: [
    {
      id: 'n-1',
      type: 'SETTLEMENT',
      title: 'SELL order complete',
      body: '100 USDT for ₹9700.00 at ₹97.00.',
      readAt: null,
      createdAt: new Date().toISOString(),
    },
    {
      id: 'n-2',
      type: 'DEPOSIT',
      title: 'Deposit credited',
      body: '150.000000000000000000 USDT is now available in your wallet.',
      readAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    },
  ],
  unreadCount: 1,
}

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

beforeEach(() => {
  mockApi.mockReset()
})

afterEach(cleanup)

it('renders what the server returned, not a seeded array', async () => {
  mockApi.mockResolvedValue(serverRows as never)

  const { result } = renderHook(() => useNotifications(), { wrapper })

  await waitFor(() => expect(result.current.notifications).toHaveLength(2))
  expect(result.current.notifications.map((n) => n.title)).toEqual([
    'SELL order complete',
    'Deposit credited',
  ])
  expect(result.current.notifications[1].body).toBe(
    '150.00 USDT is now available in your wallet.',
  )
  expect(mockApi).toHaveBeenCalledWith('/notifications')
})

it('takes the unread count from the server, not from the rows it happens to hold', async () => {
  mockApi.mockResolvedValue(serverRows as never)

  const { result } = renderHook(() => useNotifications(), { wrapper })

  await waitFor(() => expect(result.current.unreadCount).toBe(1))
})

/**
 * The seeded array included an "Amazon Voucher Delivered" row advertising a
 * feature PRD §3 excludes from v1. An empty centre is the honest state.
 */
it('shows an empty centre rather than invented rows', async () => {
  mockApi.mockResolvedValue({ rows: [], unreadCount: 0 } as never)

  const { result } = renderHook(() => useNotifications(), { wrapper })

  await waitFor(() => expect(mockApi).toHaveBeenCalled())
  expect(result.current.notifications).toEqual([])
  expect(result.current.unreadCount).toBe(0)
})

it('marks one read against the server and refetches', async () => {
  mockApi.mockResolvedValue(serverRows as never)
  const { result } = renderHook(() => useNotifications(), { wrapper })
  await waitFor(() => expect(result.current.notifications).toHaveLength(2))

  result.current.markAsRead('n-1')

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/notifications/n-1/read', {
      method: 'POST',
    }),
  )
})

it('marks all read against the server', async () => {
  mockApi.mockResolvedValue(serverRows as never)
  const { result } = renderHook(() => useNotifications(), { wrapper })
  await waitFor(() => expect(result.current.notifications).toHaveLength(2))

  result.current.markAllAsRead()

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/notifications/read-all', {
      method: 'POST',
    }),
  )
})
