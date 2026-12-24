import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/**
 * The routes, through the router rather than by mounting a component.
 *
 * `gift-cards-route.test.tsx` exists because a screen tested by direct mount
 * passed throughout while the route itself served a client-side mock nobody
 * noticed. The same trap is live here: `/customer/utilities/mobile-recharge`
 * served `UtilityFlow` — four hardcoded operator buttons and
 * `parseFloat(amount) / 91.5` — and every test of the real screen would pass
 * while customers kept seeing the mock.
 */

vi.mock('@/features/recharge/recharge-adapter', async () => {
  const actual = await vi.importActual<
    typeof import('@/features/recharge/recharge-adapter')
  >('@/features/recharge/recharge-adapter')
  return {
    ...actual,
    fetchOperators: vi.fn(async () => ({
      operators: [
        { code: 'RC', name: 'Jio', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
        { code: 'BT', name: 'BSNL Top-up', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
        { code: 'TTV', name: 'Tata Play', service: 'DTH' as const, numberLabel: 'Subscriber ID' },
      ],
      circles: [{ code: '0', name: 'Unknown' }],
      minAmountInr: '10',
    })),
    fetchQuote: vi.fn(),
    buyRecharge: vi.fn(),
    fetchRecharge: vi.fn(),
    fetchMyRecharges: vi.fn(async () => []),
    fetchBillers: vi.fn(async (service: 'electricity' | 'fastag' | 'postpaid') =>
      service === 'electricity'
        ? [{ code: 'BESCOM', name: 'BESCOM (Karnataka)', service: 'electricity' as const }]
        : service === 'postpaid'
          ? [{ code: 'PAT', name: 'Airtel Postpaid', service: 'postpaid' as const }]
          : [{ code: 'ICF', name: 'ICICI Bank FASTag', service: 'fastag' as const }],
    ),
  }
})

// The layout is a whole mobile shell with its own contexts and is not what
// this test is about; the route table under it is.
vi.mock('@/layouts/CustomerLayout', () => ({
  CustomerLayout: () => <Outlet />,
}))

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth')>('@/lib/auth')
  return {
    ...actual,
    useAuth: () => ({
      user: {
        id: 'u-1',
        email: 'customer@example.test',
        displayName: 'Customer',
        roles: ['CUSTOMER'],
        mfaEnrolledAt: '2026-01-01T00:00:00.000Z',
      },
      isLoading: false,
      login: vi.fn(),
      logout: vi.fn(),
      refresh: vi.fn(),
    }),
  }
})

import { AppRoutes } from '@/App'

beforeEach(() => {
  localStorage.setItem('nx.access', 'test-token')
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
})

function mountAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** The picker appears only after a number the operator can be detected from. */
async function openOperators(number: string) {
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText(/mobile number|subscriber id|viewing card/i), number)
  await user.click(await screen.findByRole('button', { name: /select operator|change operator/i }))
}

it('serves the real recharge screen at /customer/utilities/mobile-recharge', async () => {
  mountAt('/customer/utilities/mobile-recharge')
  await openOperators('7011605451')

  // Served by GET /v1/recharge/operators. `BSNL Top-up` is the giveaway: the
  // mock's four buttons said plain "BSNL", which cannot say which of the two
  // BSNL products was meant.
  expect(await screen.findByRole('button', { name: /BSNL Top-up/ })).toBeInTheDocument()
  expect(screen.queryByText(/BBPS/i)).not.toBeInTheDocument()
})

it('serves the real DTH screen at /customer/utilities/dth', async () => {
  mountAt('/customer/utilities/dth')
  await openOperators('3012763522')

  expect(await screen.findByRole('button', { name: /Tata Play/ })).toBeInTheDocument()
  // The DTH identifier is labelled by the operator, not by one word for all five.
  expect(screen.getByLabelText(/Subscriber ID/i)).toBeInTheDocument()
})

it('serves the recharge history at /customer/utilities/recharges', async () => {
  mountAt('/customer/utilities/recharges')

  expect(await screen.findByText(/my recharges/i)).toBeInTheDocument()
})

it('serves the live electricity biller list at /customer/utilities/electricity', async () => {
  mountAt('/customer/utilities/electricity')

  expect(await screen.findByRole('button', { name: /BESCOM \(Karnataka\)/ })).toBeInTheDocument()
  expect(screen.queryByText(/demo/i)).not.toBeInTheDocument()
  expect(screen.queryByText(/BBPS/i)).not.toBeInTheDocument()
})

it('serves the live postpaid operator list at /customer/utilities/postpaid', async () => {
  mountAt('/customer/utilities/postpaid')

  expect(await screen.findByRole('button', { name: /Airtel Postpaid/ })).toBeInTheDocument()
  expect(screen.queryByText(/demo/i)).not.toBeInTheDocument()
})

it('serves the live FASTag issuer list at /customer/utilities/fastag', async () => {
  mountAt('/customer/utilities/fastag')

  expect(await screen.findByRole('button', { name: /ICICI Bank FASTag/ })).toBeInTheDocument()
  expect(screen.queryByText(/demo/i)).not.toBeInTheDocument()
})

it('sends the old bill-payment route back to the utilities hub', async () => {
  mountAt('/customer/utilities/bill-payment')

  expect(await screen.findByText(/electricity bill/i)).toBeInTheDocument()
  expect(screen.queryByText(/demo/i)).not.toBeInTheDocument()
})
