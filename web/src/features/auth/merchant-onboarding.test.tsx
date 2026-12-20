import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

const navigateSpy = vi.fn()
let mockLocation: { state: unknown } = { state: null }
vi.mock('react-router-dom', async (orig) => {
  const actual = await orig<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => navigateSpy, useLocation: () => mockLocation }
})

import { BecomeMerchantPage, LoginPage, RegisterPage } from './pages'
import { MfaEnrollPage } from './MfaEnrollPage'
import {
  readMerchantOnboarding,
  shouldShowMerchantKycModal,
  startMerchantOnboarding,
} from './merchant-onboarding'
import { MerchantKycModal } from '@/features/merchant/components/MerchantKycModal'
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
  sessionStorage.clear()
  vi.clearAllMocks()
  navigateSpy.mockReset()
  mockLocation = { state: null }
  mockApi.mockResolvedValue({} as never)
})

it('shows Become a merchant button on login and signup pages', () => {
  const loginView = wrap(<LoginPage />)
  expect(screen.getByRole('link', { name: /become a merchant/i })).toHaveAttribute(
    'href',
    '/become-merchant',
  )
  loginView.unmount()

  wrap(<RegisterPage />)
  expect(screen.getByRole('link', { name: /become a merchant/i })).toHaveAttribute(
    'href',
    '/become-merchant',
  )
})

it('submits merchant signup form and forwards to OTP with onboarding state', async () => {
  const u = userEvent.setup()
  const { container } = wrap(<BecomeMerchantPage />)

  await u.type(screen.getByPlaceholderText('Full Name'), 'Riya Sharma')
  await u.type(screen.getByPlaceholderText('Email address'), 'riya@desk.io')
  await u.type(screen.getByPlaceholderText(/password/i), 'secret123')
  fireEvent.submit(container.querySelector('form')!)

  await waitFor(() =>
    expect(navigateSpy).toHaveBeenCalledWith('/verify-otp', {
      state: {
        email: 'riya@desk.io',
        mode: 'register',
        merchantOnboarding: true,
        deskName: "Riya Sharma's Desk",
      },
    }),
  )
  expect(mockApi).toHaveBeenCalledWith(
    '/auth/register',
    expect.objectContaining({ method: 'POST' }),
  )
  expect(readMerchantOnboarding()).toEqual({
    deskName: "Riya Sharma's Desk",
    displayName: 'Riya Sharma',
  })
})

it('opens merchant desk after TOTP confirm, refreshes user, queues KYC modal, and routes to merchant dashboard', async () => {
  localStorage.setItem('nx.access', 'tok')
  startMerchantOnboarding({ deskName: 'Alpha Desk', displayName: 'Riya' })
  let deskOpened = false

  mockApi.mockImplementation(async (path: string, opts?: RequestInit) => {
    if (path === '/auth/me') {
      return {
        id: 'u1',
        email: 'riya@desk.io',
        displayName: 'Riya',
        roles: deskOpened ? ['CUSTOMER', 'MERCHANT'] : ['CUSTOMER'],
        status: 'ACTIVE',
        mfaEnrolledAt: deskOpened ? '2026-12-19T00:00:00Z' : null,
      } as never
    }
    if (path === '/auth/mfa/begin') return { secret: 'TOTPKEY99' } as never
    if (path === '/auth/mfa/confirm') return { enrolled: true } as never
    if (path === '/p2p/merchant/desk' && opts?.method === 'POST') {
      deskOpened = true
      return {
        id: 'd1',
        deskName: 'Alpha Desk',
        status: 'ACTIVE',
        buyEnabled: true,
        sellEnabled: true,
      } as never
    }
    return {} as never
  })

  const { container } = wrap(<MfaEnrollPage />)
  await waitFor(() => expect(screen.getByText('TOTPKEY99')).toBeInTheDocument())

  fireEvent.paste(screen.getByRole('group'), {
    clipboardData: { getData: () => '123456' },
  })
  fireEvent.submit(container.querySelector('form')!)

  await waitFor(() =>
    expect(navigateSpy).toHaveBeenCalledWith('/merchant/dashboard', { replace: true }),
  )
  expect(mockApi).toHaveBeenCalledWith(
    '/p2p/merchant/desk',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ deskName: 'Alpha Desk' }),
    }),
  )
  expect(shouldShowMerchantKycModal()).toBe(true)
  expect(readMerchantOnboarding()).toBeNull()
})

it('renders animated PAN & Aadhaar KYC modal and closes cleanly without calling API', async () => {
  const u = userEvent.setup()
  const onClose = vi.fn()
  render(<MerchantKycModal open deskName="Alpha Desk" ownerName="Riya" onClose={onClose} />)

  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Welcome to RootP2P' })).toBeInTheDocument()
  expect(screen.queryByText(/Welcome to Alpha Desk/i)).not.toBeInTheDocument()
  const panInput = screen.getByLabelText('PAN Number')
  await u.type(panInput, 'abcde1234f')
  expect(panInput).toHaveValue('ABCDE1234F')

  await u.click(screen.getByRole('button', { name: 'Aadhaar Card' }))
  const aadhaarInput = await screen.findByLabelText('Aadhaar Number')
  await u.type(aadhaarInput, '123456789012')
  expect(aadhaarInput).toHaveValue('1234 5678 9012')

  await u.click(screen.getByRole('button', { name: /skip for now/i }))
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(mockApi).not.toHaveBeenCalled()
})
