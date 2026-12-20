import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthContext, type AuthContextValue, type SessionUser } from '@/lib/auth'
import { LanguageProvider } from '@/lib/language'
import { ThemeProvider } from '@/lib/theme'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { api } from '@/lib/api'
import { QuoteFlow, WithdrawFlow } from './wallet-flows'
import { CustomerProfilePage } from './CustomerProfilePage'

const mockApi = vi.mocked(api)

function makeAuth(overrides: Partial<AuthContextValue> = {}, userOverrides: Partial<SessionUser> = {}): AuthContextValue {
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
    ...userOverrides,
  }
  return {
    user,
    loading: false,
    login: vi.fn(),
    verifyLogin: vi.fn(),
    register: vi.fn(),
    signInWithGoogle: vi.fn(),
    verifyRegister: vi.fn(),
    resendOtp: vi.fn(),
    forgotPassword: vi.fn(),
    verifyResetOtp: vi.fn(),
    resetPassword: vi.fn(),
    requestPasswordChangeOtp: vi.fn(),
    verifyPasswordChangeOtp: vi.fn(),
    confirmPasswordChange: vi.fn(),
    beginMfa: vi.fn().mockResolvedValue('JBSWY3DPEHPK3PXP'),
    confirmMfa: vi.fn().mockResolvedValue({ ...user, mfaEnrolledAt: '2026-01-01T00:00:00Z', securityMethod: 'TOTP' }),
    setupSecurityEmailOtp: vi.fn().mockResolvedValue({ ...user, securityMethod: 'EMAIL_OTP', securityConfigured: true }),
    setupSecurityPasscode: vi.fn().mockResolvedValue({ ...user, securityMethod: 'PASSCODE', securityConfigured: true, passcodeSet: true }),
    requestActionOtp: vi.fn().mockResolvedValue(undefined),
    requestSecurityChangeOtp: vi.fn().mockResolvedValue(undefined),
    verifySecurityChangeOtp: vi.fn().mockResolvedValue({
      verificationToken: 'tok-123',
      currentMethod: 'EMAIL_OTP',
      mfaEnrolled: false,
      passcodeSet: false,
    }),
    confirmSecurityPreference: vi.fn().mockResolvedValue({ ...user, securityMethod: 'PASSCODE', securityConfigured: true, passcodeSet: true }),
    refreshUser: vi.fn().mockResolvedValue(user),
    logout: vi.fn(),
    ...overrides,
  }
}

function mount(node: React.ReactNode, auth: AuthContextValue) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThemeProvider>
        <LanguageProvider>
          <AuthContext.Provider value={auth}>
            <MemoryRouter>{node}</MemoryRouter>
          </AuthContext.Provider>
        </LanguageProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/allowlist') return [] as never
    if (path === '/wallet/payment-methods') return [] as never
    if (path === '/wallet/address') return { address: '0x0000000000000000000000000000000000000001', network: 'BSC_TESTNET' } as never
    if (path === '/wallet/summary')
      return {
        balances: { AVAILABLE: '100', LOCKED: '0', BONDED: '0', PENDING: '0' },
        usdtInrRate: '90',
        total: '100',
        totalInr: '9000',
        address: '0x0000000000000000000000000000000000000001',
        network: 'BSC_TESTNET',
      } as never
    if (path === '/wallet/activity') return [] as never
    return {} as never
  })
})

it('shows hard-blocking risk popup with 3 options when unconfigured user visits Sell', async () => {
  const auth = makeAuth()
  mount(<QuoteFlow side="SELL" />, auth)

  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(/security risk warning/i)).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: /email otp/i })).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: /authenticator app/i })).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: /6-digit passcode/i })).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: /go back/i })).toBeInTheDocument()
  expect(within(dialog).queryByRole('button', { name: /^close$/i })).toBeNull()
})

it('shows hard-blocking risk popup on Withdraw and configures Email OTP on click', async () => {
  const auth = makeAuth()
  mount(<WithdrawFlow />, auth)
  const u = userEvent.setup()

  await u.click(await screen.findByRole('button', { name: /email otp/i }))
  await waitFor(() => expect(auth.setupSecurityEmailOtp).toHaveBeenCalledTimes(1))
})

it('validates 6-digit passcode confirmation before saving', async () => {
  const auth = makeAuth()
  mount(<WithdrawFlow />, auth)
  const u = userEvent.setup()

  await u.click(await screen.findByRole('button', { name: /6-digit passcode/i }))
  await u.type(screen.getByLabelText(/enter 6-digit passcode/i), '123456')
  await u.type(screen.getByLabelText(/confirm 6-digit passcode/i), '654321')
  await u.click(screen.getByRole('button', { name: /save passcode/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/i)
  expect(auth.setupSecurityPasscode).not.toHaveBeenCalled()

  await u.clear(screen.getByLabelText(/confirm 6-digit passcode/i))
  await u.type(screen.getByLabelText(/confirm 6-digit passcode/i), '123456')
  await u.click(screen.getByRole('button', { name: /save passcode/i }))
  await waitFor(() => expect(auth.setupSecurityPasscode).toHaveBeenCalledWith('123456'))
})

it('Security tab shows the 3 methods first, then asks for email OTP to confirm the change', async () => {
  const auth = makeAuth({}, { securityMethod: 'EMAIL_OTP', securityConfigured: true })
  mount(<CustomerProfilePage initialTab="security" />, auth)
  const u = userEvent.setup()

  expect(await screen.findByText('Email OTP')).toBeInTheDocument()
  await u.click(screen.getByRole('button', { name: /2-factor authentication/i }))

  // Options appear immediately — no upfront OTP gate
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByRole('button', { name: /email otp/i })).toBeDisabled()
  await u.click(within(dialog).getByRole('button', { name: /6-digit passcode/i }))

  // Configure new passcode, then continue -> auto-sends Email OTP
  await u.type(screen.getByLabelText(/enter 6-digit passcode/i), '654321')
  await u.type(screen.getByLabelText(/confirm 6-digit passcode/i), '654321')
  await u.click(screen.getByRole('button', { name: /^continue$/i }))

  await waitFor(() => expect(auth.requestSecurityChangeOtp).toHaveBeenCalledTimes(1))
  expect(await screen.findByText(/confirm with email otp/i)).toBeInTheDocument()

  // Type the 6 digits into OtpPinInput
  const firstDigit = screen.getByLabelText('Email OTP digit 1')
  await u.click(firstDigit)
  await u.paste('246810')

  await u.click(screen.getByRole('button', { name: /verify & save/i }))
  await waitFor(() => expect(auth.verifySecurityChangeOtp).toHaveBeenCalledWith('246810'))
  await waitFor(() =>
    expect(auth.confirmSecurityPreference).toHaveBeenCalledWith({
      verificationToken: 'tok-123',
      method: 'PASSCODE',
      passcode: '654321',
    }),
  )
})
