import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AppProviders } from '@/app/providers'
import { MobileSimulatorLayout } from './MobileSimulatorLayout'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

/**
 * The merchant's bell badge counted unread rows in the browser-local
 * merchant store, while the notices page it opens reads the engine. The two
 * disagreed by construction: a notification written by the engine never
 * reached the badge, and a locally seeded notice showed a count for a row
 * the server had never heard of.
 */
function renderMerchantHeader(unreadCount: number) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/notifications') return { rows: [], unreadCount } as never
    return {} as never
  })

  render(
    <AppProviders>
      <MemoryRouter initialEntries={['/merchant/dashboard']}>
        <Routes>
          <Route
            path="/merchant/*"
            element={<MobileSimulatorLayout panelType="merchant" />}
          />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it("shows the engine's unread count on the merchant bell", async () => {
  renderMerchantHeader(3)

  const bell = await screen.findByRole('link', { name: /view notifications/i })
  await waitFor(() => expect(bell).toHaveTextContent('3'))
  expect(mockApi).toHaveBeenCalledWith('/notifications')
})

it('shows no badge when the engine reports nothing unread', async () => {
  renderMerchantHeader(0)

  const bell = await screen.findByRole('link', { name: /view notifications/i })
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/notifications'))
  expect(bell).not.toHaveTextContent(/\d/)
})
