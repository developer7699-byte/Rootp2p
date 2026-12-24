import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

// Spread, not replaced: GoogleSignInButton tells an unreachable API from a
// refusing one with `instanceof ApiError`, which a bare { api } mock deletes.
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  api: vi.fn(),
}))

const navigateSpy = vi.fn()
let mockLocation: { state: unknown } = { state: null }
vi.mock('react-router-dom', async (orig) => {
  const actual = await orig<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => navigateSpy, useLocation: () => mockLocation }
})

import { LoginPage, RegisterPage, VerifyOtpPage } from './pages'
import { AppProviders } from '@/app/providers'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const wrap = (node: React.ReactNode) =>
  render(
    <MemoryRouter>
      <AppProviders>{node}</AppProviders>
    </MemoryRouter>,
  )

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  navigateSpy.mockReset()
  mockLocation = { state: null }
  mockApi.mockResolvedValue({} as never)
})


/**
 * The one-time code is six per-digit boxes now, not a single text field. Each
 * exposes `aria-label="OTP code digit N"`, and typing into the first one
 * advances through the rest — so this types the code the way a person does
 * rather than asserting on markup that has already changed once.
 */
async function typeOtp(
  u: ReturnType<typeof userEvent.setup>,
  code: string,
): Promise<void> {
  const first = screen.getByLabelText('OTP code digit 1')
  first.focus()
  await u.paste(code)
}

it('login routes to the OTP step with mode login', async () => {
  const u = userEvent.setup()
  const { container } = wrap(<LoginPage />)
  await u.type(screen.getByPlaceholderText('Email address'), 'e@x.io')
  await u.type(screen.getByPlaceholderText('Password'), 'pw1234')
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() =>
    expect(navigateSpy).toHaveBeenCalledWith('/verify-otp', {
      state: { email: 'e@x.io', mode: 'login' },
    }),
  )
  expect(mockApi).toHaveBeenCalledWith('/auth/login', expect.anything())
})

it('register routes to the OTP step with mode register', async () => {
  const u = userEvent.setup()
  const { container } = wrap(<RegisterPage />)
  await u.type(screen.getByPlaceholderText('Display Name'), 'Ed')
  await u.type(screen.getByPlaceholderText('Email address'), 'e@x.io')
  await u.type(screen.getByPlaceholderText(/password/i), 'pw1234')
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() =>
    expect(navigateSpy).toHaveBeenCalledWith('/verify-otp', {
      state: { email: 'e@x.io', mode: 'register' },
    }),
  )
})

it('verify shows the engine error on a wrong code', async () => {
  mockLocation = { state: { email: 'e@x.io', mode: 'login' } }
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/login/verify') throw new Error('bad code')
    return {} as never
  })
  const u = userEvent.setup()
  const { container } = wrap(<VerifyOtpPage />)
  await typeOtp(u, '000000')
  fireEvent.submit(container.querySelector('form')!)
  const el = await screen.findByText('bad code')
  expect(el.className).toMatch(/rose|red/)
  expect(el.className).not.toMatch(/emerald/)
})

it('verify success navigates by role to the customer dashboard', async () => {
  mockLocation = { state: { email: 'e@x.io', mode: 'login' } }
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/login/verify')
      return { accessToken: 'a', refreshToken: 'r' } as never
    if (path === '/auth/me')
      return {
        id: 'u1',
        email: 'e@x.io',
        displayName: 'E',
        roles: ['CUSTOMER'],
        status: 'ACTIVE',
        mfaEnrolledAt: '2026-01-01T00:00:00Z',
      } as never
    return {} as never
  })
  const u = userEvent.setup()
  const { container } = wrap(<VerifyOtpPage />)
  await typeOtp(u, '123456')
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() =>
    expect(navigateSpy).toHaveBeenCalledWith('/customer/dashboard'),
  )
})

it('verify routes an unenrolled customer to /customer/dashboard (deferred 2FA)', async () => {
  mockLocation = { state: { email: 'e@x.io', mode: 'login' } }
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/login/verify')
      return { accessToken: 'a', refreshToken: 'r' } as never
    if (path === '/auth/me')
      return {
        id: 'u1',
        email: 'e@x.io',
        displayName: 'E',
        roles: ['CUSTOMER'],
        status: 'ACTIVE',
        mfaEnrolledAt: null,
      } as never
    return {} as never
  })
  const u = userEvent.setup()
  const { container } = wrap(<VerifyOtpPage />)
  await typeOtp(u, '123456')
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(navigateSpy).toHaveBeenCalledWith('/customer/dashboard'))
})

it('verify routes an unenrolled admin to /enrol (PRD §9.4)', async () => {
  mockLocation = { state: { email: 'admin@x.io', mode: 'login' } }
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/login/verify')
      return { accessToken: 'a', refreshToken: 'r' } as never
    if (path === '/auth/me')
      return {
        id: 'a1',
        email: 'admin@x.io',
        displayName: 'Admin',
        roles: ['SUPER_ADMIN'],
        status: 'ACTIVE',
        mfaEnrolledAt: null,
      } as never
    return {} as never
  })
  const u = userEvent.setup()
  const { container } = wrap(<VerifyOtpPage />)
  await typeOtp(u, '123456')
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(navigateSpy).toHaveBeenCalledWith('/enrol'))
})
