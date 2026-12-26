import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { BillPage } from './BillPage'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const BILLERS = [
  { code: 'BESCOM', name: 'Bangalore Electricity Supply', service: 'electricity' },
  { code: 'TPOWER', name: 'Tata Power', service: 'electricity' },
  { code: 'BSES', name: 'BSES Rajdhani', service: 'electricity' },
]

function mount(entry = '/customer/utilities/electricity') {
  mockApi.mockImplementation(async (path: string) => {
    if (path.startsWith('/recharge/billers')) return { billers: BILLERS } as never
    return {} as never
  })

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <BillPage service="electricity" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// mockReset() returns the mock, and vitest calls a hook's returned function as
// its teardown -- which would invoke api() with no path at all.
beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

/**
 * The search hint named BESCOM, Tata Power and BSES from this file. The
 * vendor's electricity catalogue runs to eighty-eight boards and is not the
 * same in every state, so the hint names three the vendor actually served.
 */
it('takes the search hint from the served biller list', async () => {
  mount()

  expect(
    await screen.findByPlaceholderText('Bangalore Electricity Supply, Tata Power, BSES Rajdhani'),
  ).toBeInTheDocument()
})

it('preselects the board named in ?op=, so a search lands on it', async () => {
  mount('/customer/utilities/electricity?op=TPOWER')

  // The consumer-number field appears only once a board is chosen, and the
  // chosen board's name is printed above it — so Tata Power renders twice:
  // its row in the list, and the panel the selection opened.
  expect(await screen.findByText('Consumer number')).toBeInTheDocument()
  expect(screen.getAllByText('Tata Power')).toHaveLength(2)
})

it('chooses no board when ?op= names one the vendor does not serve', async () => {
  mount('/customer/utilities/electricity?op=NOT-A-BOARD')

  await screen.findByText('Tata Power')
  expect(screen.queryByText('Consumer number')).toBeNull()
})
