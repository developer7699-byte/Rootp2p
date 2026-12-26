import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthContext, type AuthContextValue, type SessionUser } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { api } from '@/lib/api'
import { CustomerProfilePage } from './CustomerProfilePage'

const mockApi = vi.mocked(api)

/**
 * My Info and the security rows, against the engine.
 *
 * Five things on this screen were invented in the browser: a nickname that
 * lived in React state until the next refresh, one referral code printed for
 * every account, one registration month, a VIP tier no table defines, and two
 * hardcoded devices that "signed out" by filtering an array. The columns and
 * the routes behind the honest four have existed all along.
 */
const DEVICES = [
  {
    id: 'd1',
    userAgent: 'Mozilla/5.0 (Macintosh) Chrome/120',
    ipAddress: '103.212.44.18',
    lastSeenAt: '2026-12-20T10:00:00.000Z',
    expiresAt: '2027-01-20T10:00:00.000Z',
    current: true,
  },
  {
    id: 'd2',
    userAgent: 'Mozilla/5.0 (iPhone) Safari/17',
    ipAddress: '49.36.120.91',
    lastSeenAt: '2026-12-19T10:00:00.000Z',
    expiresAt: '2027-01-19T10:00:00.000Z',
    current: false,
  },
]

function makeAuth(
  overrides: Partial<AuthContextValue> = {},
  userOverrides: Partial<SessionUser> = {},
): AuthContextValue {
  const user: SessionUser = {
    id: 'u1',
    email: 'alice@example.com',
    displayName: 'Alice',
    roles: ['CUSTOMER'],
    status: 'ACTIVE',
    emailVerifiedAt: '2026-01-01T00:00:00Z',
    mfaEnrolledAt: null,
    securityMethod: null,
    securityConfigured: false,
    passcodeSet: false,
    referralCode: 'REF7K2M9XQPTB',
    antiPhishingCode: null,
    createdAt: '2026-03-14T08:00:00.000Z',
    ...userOverrides,
  }
  return {
    user,
    loading: false,
    updateProfile: vi.fn().mockResolvedValue({ ...user, displayName: 'Aarav' }),
    ...overrides,
  } as unknown as AuthContextValue
}

function mount(
  auth: AuthContextValue,
  tab: 'my_info' | 'security' | 'preference' = 'my_info',
) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ThemeProvider>
        <AuthContext.Provider value={auth}>
          <MemoryRouter>
            <CustomerProfilePage initialTab={tab} />
          </MemoryRouter>
        </AuthContext.Provider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/sessions') return DEVICES as never
    if (path === '/wallet/payment-methods') return [] as never
    if (path === '/wallet/allowlist') return [] as never
    if (path === '/rate-alerts') return { alerts: [], currentRateInr: '90.00' } as never
    return {} as never
  })
})

it("shows this account's own referral code, not one printed for everybody", async () => {
  mount(makeAuth())

  expect(await screen.findByText('REF7K2M9XQPTB')).toBeInTheDocument()
  expect(screen.queryByText('RP-892019')).toBeNull()
})

it('copies the real code', async () => {
  const u = userEvent.setup()
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  mount(makeAuth())

  await u.click(await screen.findByRole('button', { name: /copy referral code/i }))

  expect(writeText).toHaveBeenCalledWith('REF7K2M9XQPTB')
})

it('shows the month the account actually opened', async () => {
  mount(makeAuth())

  expect(await screen.findByText(/Mar 2026/)).toBeInTheDocument()
  expect(screen.queryByText('Nov 2026')).toBeNull()
})

it('shows the name the engine holds', async () => {
  mount(makeAuth())

  expect(await screen.findByText('@Alice')).toBeInTheDocument()
  expect(screen.queryByText(/developer7699/)).toBeNull()
})

it('saves a new nickname through the engine, trimmed', async () => {
  const auth = makeAuth()
  mount(auth)
  const u = userEvent.setup()

  await u.click(await screen.findByRole('button', { name: /edit display name/i }))
  const input = await screen.findByPlaceholderText(/enter custom nickname/i)
  await u.clear(input)
  await u.type(input, '  Aarav  ')
  await u.click(screen.getByRole('button', { name: /^save$/i }))

  await waitFor(() =>
    expect(auth.updateProfile).toHaveBeenCalledWith({ displayName: 'Aarav' }),
  )
})

it('keeps the old name and says so when the engine refuses', async () => {
  const auth = makeAuth({
    updateProfile: vi
      .fn()
      .mockRejectedValue(new Error('A display name cannot be blank.')),
  })
  mount(auth)
  const u = userEvent.setup()

  await u.click(await screen.findByRole('button', { name: /edit display name/i }))
  const input = await screen.findByPlaceholderText(/enter custom nickname/i)
  await u.clear(input)
  await u.type(input, 'Aarav')
  await u.click(screen.getByRole('button', { name: /^save$/i }))

  expect(
    await screen.findByText(/A display name cannot be blank\./),
  ).toBeInTheDocument()
  expect(screen.getByText('@Alice')).toBeInTheDocument()
})

/** No tier exists: no volume table, no fee schedule, no journal behind one. */
it('shows no VIP tier', async () => {
  mount(makeAuth())

  await screen.findByText('@Alice')
  expect(screen.queryByText(/VIP/i)).toBeNull()
})

it('counts the devices the engine reports', async () => {
  mount(makeAuth(), 'security')

  expect(await screen.findByText(/2 Active devices/i)).toBeInTheDocument()
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/auth/sessions'))
})

it('sends device management to the one screen that owns it', async () => {
  mount(makeAuth(), 'security')
  const u = userEvent.setup()

  await u.click(await screen.findByText(/2 Active devices/i))

  // The fake in-page list is gone: no invented device, no local sign-out.
  expect(screen.queryByText(/Chrome on Windows 11/)).toBeNull()
  expect(screen.queryByText(/Log Out All Other Devices/i)).toBeNull()
})

it('says how many rate alerts are really waiting', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/sessions') return DEVICES as never
    if (path === '/rate-alerts')
      return {
        currentRateInr: '90.00',
        alerts: [
          {
            id: 'a1',
            direction: 'ABOVE',
            targetInr: '95.00',
            active: true,
            triggeredAt: null,
            triggeredRateInr: null,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          {
            id: 'a2',
            direction: 'BELOW',
            targetInr: '80.00',
            active: false,
            triggeredAt: '2026-12-02T00:00:00.000Z',
            triggeredRateInr: '79.50',
            createdAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      } as never
    return {} as never
  })
  mount(makeAuth(), 'preference')

  // One is waiting; the other already fired and switched itself off.
  expect(await screen.findByText('1 waiting')).toBeInTheDocument()
})

it('does not call an empty alert list Active', async () => {
  mount(makeAuth(), 'preference')

  expect(await screen.findByText('None set')).toBeInTheDocument()
})

/**
 * The anti-phishing code (questions round profilemock1, Q1).
 *
 * It was ROOT-SAFE-92 for every account, saved to React state, under copy
 * telling the reader that an email without that code is fraudulent — while
 * no email carried one.
 */
it('says the code is not set rather than inventing one', async () => {
  mount(makeAuth(), 'security')

  // Scoped to this row: the 2FA row above it also reads "Not set".
  const row = (await screen.findByText(/anti-phishing/i)).closest('button')!
  expect(within(row).getByText('Not set')).toBeInTheDocument()
  expect(screen.queryByText('ROOT-SAFE-92')).toBeNull()
})

it("shows the code the engine holds", async () => {
  mount(makeAuth({}, { antiPhishingCode: 'NEHA-99' }), 'security')

  expect(await screen.findByText('NEHA-99')).toBeInTheDocument()
})

it('saves a chosen code through the engine', async () => {
  const auth = makeAuth()
  mount(auth, 'security')
  const u = userEvent.setup()

  await u.click(await screen.findByText(/anti-phishing/i))
  await u.type(await screen.findByLabelText(/choose your code/i), 'root-safe-92')
  await u.click(screen.getByRole('button', { name: /save code/i }))

  await waitFor(() =>
    expect(auth.updateProfile).toHaveBeenCalledWith({
      antiPhishingCode: 'ROOT-SAFE-92',
    }),
  )
})

it('shows what the engine said when it refuses a code', async () => {
  const auth = makeAuth({
    updateProfile: vi
      .fn()
      .mockRejectedValue(
        new Error('An anti-phishing code is 4 to 16 letters, digits or dashes.'),
      ),
  })
  mount(auth, 'security')
  const u = userEvent.setup()

  await u.click(await screen.findByText(/anti-phishing/i))
  await u.type(await screen.findByLabelText(/choose your code/i), 'ab')
  await u.click(screen.getByRole('button', { name: /save code/i }))

  // The engine's own sentence, not the input hint that repeats its wording.
  expect(
    await screen.findByText(/^An anti-phishing code is 4 to 16 letters/),
  ).toBeInTheDocument()
})

it('fills the box with a fresh code on Generate, and saves that one', async () => {
  const auth = makeAuth()
  mount(auth, 'security')
  const u = userEvent.setup()

  await u.click(await screen.findByText(/anti-phishing/i))
  await u.click(screen.getByRole('button', { name: /generate/i }))

  const input = screen.getByLabelText(/choose your code/i) as HTMLInputElement
  expect(input.value).toMatch(/^SAFE[0-9A-HJKMNP-TV-Z]{10}$/)

  // The code in force changes on save, not on Generate.
  expect(auth.updateProfile).not.toHaveBeenCalled()
  await u.click(screen.getByRole('button', { name: /save code/i }))
  await waitFor(() =>
    expect(auth.updateProfile).toHaveBeenCalledWith({
      antiPhishingCode: input.value,
    }),
  )
})

it('replaces the code already in force', async () => {
  const auth = makeAuth({}, { antiPhishingCode: 'SAFE7K2M9XQPTB' })
  mount(auth, 'security')
  const u = userEvent.setup()

  await u.click(await screen.findByText(/anti-phishing/i))
  await u.click(screen.getByRole('button', { name: /generate/i }))
  const input = screen.getByLabelText(/change custom code/i) as HTMLInputElement
  await u.click(screen.getByRole('button', { name: /save code/i }))

  expect(input.value).not.toBe('SAFE7K2M9XQPTB')
  await waitFor(() =>
    expect(auth.updateProfile).toHaveBeenCalledWith({
      antiPhishingCode: input.value,
    }),
  )
})
