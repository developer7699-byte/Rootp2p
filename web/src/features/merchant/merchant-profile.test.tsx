import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantProfile } from './MerchantProfilePage'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'
import { AuthContext, type AuthContextValue } from '@/lib/auth'

const mockApi = vi.mocked(api)

const desk = {
  id: 'desk-1',
  deskName: 'Orbit Desk',
  status: 'ACTIVE',
  buyEnabled: true,
  sellEnabled: true,
  minOrderUsdt: null,
  maxOrderUsdt: null,
  platformMinUsdt: '10.000000000000000000',
  platformMaxUsdt: '5000.000000000000000000',
}

const auth = {
  user: {
    id: 'u1',
    email: 'm@b.co',
    displayName: 'Orbit',
    roles: ['MERCHANT'],
    status: 'ACTIVE',
  },
  logout: vi.fn(),
} as unknown as AuthContextValue

const clearedDocuments = {
  status: 'ACTIVE',
  reviewNote: null,
  aadhaarUploadedAt: '2026-12-29T00:00:00.000Z',
  bankPassbookUploadedAt: '2026-12-29T00:00:00.000Z',
  tradingUnlocked: true,
}

function mount(deskRow: unknown = desk, documents: unknown = clearedDocuments) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/p2p/merchant/desk') return deskRow as never
    if (path === '/p2p/merchant/stats')
      return {
        completedTrades: 12,
        settledUsdt: '1250.000000000000000000',
        settledInr: '121250.00',
        platformFeesPaidUsdt: '37.500000000000000000',
        todaySettledUsdt: '0',
        todaySettledInr: '0',
        averageRating: null,
        ratingCount: 0,
        completionRate: null,
      } as never
    if (path === '/wallet/payment-methods') return [] as never
    // An ACTIVE desk is one whose documents an admin cleared; the page now
    // reads that separately from the operational status.
    if (path === '/p2p/merchant/documents') return documents as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <ThemeProvider>
          <MemoryRouter>
            <MerchantProfile />
          </MemoryRouter>
        </ThemeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
  localStorage.clear()
})
afterEach(cleanup)

it('shows the desk name and status the engine returned', async () => {
  mount()
  expect(await screen.findByText('Orbit Desk')).toBeInTheDocument()
  expect(screen.getByText('ACTIVE')).toBeInTheDocument()
})

/**
 * Pausing is a real route now (`PATCH /p2p/merchant/desk/availability`). It
 * used to be a toast saying nothing had changed, over two columns the engine
 * wrote at desk open and honoured nowhere.
 */
it('pauses the desk through the engine', async () => {
  mount()
  await screen.findByText('Orbit Desk')
  await userEvent.click(screen.getByRole('button', { name: /pause/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/p2p/merchant/desk/availability', {
      method: 'PATCH',
      body: JSON.stringify({ buyEnabled: false, sellEnabled: false }),
    }),
  )
})

it('offers Resume, and resumes, when both sides are closed', async () => {
  mount({ ...desk, buyEnabled: false, sellEnabled: false })
  await screen.findByText('Orbit Desk')

  await userEvent.click(await screen.findByRole('button', { name: /resume/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/p2p/merchant/desk/availability', {
      method: 'PATCH',
      body: JSON.stringify({ buyEnabled: true, sellEnabled: true }),
    }),
  )
})

/** A desk closed by the merchant reads Offline, not Online-but-idle. */
it('reports a self-paused desk as offline even though status is ACTIVE', async () => {
  mount({ ...desk, buyEnabled: false, sellEnabled: false })
  await screen.findByText('Orbit Desk')

  expect(screen.getByText(/offline/i)).toBeInTheDocument()
})

/**
 * The platform's lever, not the merchant's: the dispute tracker sets status
 * INACTIVE after enough defaults, and a desk must not resume itself out of
 * that. The engine refuses it; the button does not offer it.
 */
it('cannot be resumed from here when the platform paused the desk', async () => {
  mount({ ...desk, status: 'INACTIVE', buyEnabled: false, sellEnabled: false })
  await screen.findByText('Orbit Desk')

  expect(screen.getByRole('button', { name: /resume/i })).toBeDisabled()
})

/**
 * Limits are a real route now, and they are in USDT. The screen used to ask
 * for rupees, which no check anywhere compared against.
 */
it('saves the desk order limits through the engine', async () => {
  mount()
  await screen.findByText('Orbit Desk')
  await userEvent.click(screen.getByText(/Trading Ticket Limits/i))

  await userEvent.type(
    await screen.findByLabelText(/smallest order you take/i),
    '25',
  )
  await userEvent.type(screen.getByLabelText(/largest order you take/i), '500')
  await userEvent.click(screen.getByRole('button', { name: /save limits/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/p2p/merchant/desk/limits', {
      method: 'PATCH',
      body: JSON.stringify({ minOrderUsdt: '25', maxOrderUsdt: '500' }),
    }),
  )
})

/** Empty means "use the platform's bound", which is not the same as zero. */
it('clears a limit when the field is left empty', async () => {
  mount()
  await screen.findByText('Orbit Desk')
  await userEvent.click(screen.getByText(/Trading Ticket Limits/i))

  await userEvent.type(
    await screen.findByLabelText(/largest order you take/i),
    '500',
  )
  await userEvent.click(screen.getByRole('button', { name: /save limits/i }))

  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/p2p/merchant/desk/limits', {
      method: 'PATCH',
      body: JSON.stringify({ minOrderUsdt: null, maxOrderUsdt: '500' }),
    }),
  )
})

it("shows the platform default when the desk has set no limits", async () => {
  mount()
  expect(await screen.findByText(/Platform default/i)).toBeInTheDocument()
})

it("shows the desk's own range once it has one", async () => {
  mount({
    ...desk,
    minOrderUsdt: '25.000000000000000000',
    maxOrderUsdt: '500.000000000000000000',
  })

  expect(await screen.findByText(/25\.00 - 500\.00 USDT/)).toBeInTheDocument()
})

it('shows no desk rating the engine does not hold', async () => {
  mount()
  await screen.findByText('Orbit Desk')
  expect(screen.queryByText(/99\.8%/)).toBeNull()
})

it('surfaces a refused desk read honestly', async () => {
  mockApi.mockImplementation(async () => {
    throw new Error('nope')
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <ThemeProvider>
          <MemoryRouter>
            <MerchantProfile />
          </MemoryRouter>
        </ThemeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
  await waitFor(() => expect(mockApi).toHaveBeenCalled())
  expect(screen.queryByText('Orbit Desk')).toBeNull()
})

/**
 * "Gold 1.50%" described a commission the platform pays a desk. No such flow
 * exists — on a sell the merchant's margin is their own spread outside the
 * system, and on a buy they pay the platform a fee (PRD §16).
 */
it('shows settled volume rather than an invented commission tier', async () => {
  mount()

  expect(await screen.findByText(/1250\.00 USDT settled/)).toBeInTheDocument()
  expect(screen.queryByText(/Gold/i)).toBeNull()
  expect(screen.queryByText(/1\.50%/)).toBeNull()
})

/**
 * A locked desk used to read the bare enum "APPLIED" here, with no
 * explanation and no way to act — the upload card existed only on the
 * dashboard.
 */
it('tells a locked desk why, and offers the upload card', async () => {
  mount(desk, {
    status: 'APPLIED',
    reviewNote: null,
    aadhaarUploadedAt: null,
    bankPassbookUploadedAt: null,
    tradingUnlocked: false,
  })

  expect(
    await screen.findByText(/Verify your desk to start trading/i),
  ).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: /desk verification/i }))
  expect(await screen.findByLabelText('Upload Aadhaar card')).toBeInTheDocument()
})

/**
 * The dispute tracker pauses a desk that has defaulted too often, and used
 * to write the reason only to the audit log — so the merchant saw a desk
 * that had quietly stopped taking orders and no explanation in the panel.
 */
it('tells a merchant why the platform paused their desk', async () => {
  mount(
    { ...desk, status: 'INACTIVE', buyEnabled: false, sellEnabled: false },
    {
      status: 'INACTIVE',
      reviewNote:
        'Your desk was paused after 3 disputes were resolved against it, at or above the platform limit of 3. Contact support to have it reviewed.',
      aadhaarUploadedAt: '2026-12-29T00:00:00.000Z',
      bankPassbookUploadedAt: '2026-12-29T00:00:00.000Z',
      tradingUnlocked: false,
    },
  )

  expect(await screen.findByText(/your desk has been paused/i)).toBeInTheDocument()
  expect(screen.getByText(/3 disputes were resolved against it/i)).toBeInTheDocument()
})

it('falls back to a plain reason when the engine recorded none', async () => {
  mount(
    { ...desk, status: 'INACTIVE', buyEnabled: false, sellEnabled: false },
    {
      status: 'INACTIVE',
      reviewNote: null,
      aadhaarUploadedAt: '2026-12-29T00:00:00.000Z',
      bankPassbookUploadedAt: '2026-12-29T00:00:00.000Z',
      tradingUnlocked: false,
    },
  )

  expect(await screen.findByText(/your desk has been paused/i)).toBeInTheDocument()
  expect(screen.getByText(/contact support/i)).toBeInTheDocument()
})
