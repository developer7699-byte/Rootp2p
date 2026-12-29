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
  // The session flag that used to be asserted here is gone: whether the
  // verification card shows is now the desk's real state on the server, not
  // a one-shot marker enrolment left behind.
  expect(readMerchantOnboarding()).toBeNull()
})

/**
 * The modal used to collect a PAN and an Aadhaar number into `useState`,
 * throw both away, and offer "skip for now". It now asks for two images,
 * and a locked desk cannot dismiss it — that dismissal is precisely how the
 * old prompt came to gate nothing.
 */
it('asks a locked desk for both documents and offers no way out', async () => {
  mockApi.mockResolvedValue({
    status: 'APPLIED',
    reviewNote: null,
    aadhaarUploadedAt: null,
    bankPassbookUploadedAt: null,
    tradingUnlocked: false,
  } as never)
  const onClose = vi.fn()
  wrap(<MerchantKycModal open deskName="Alpha Desk" onClose={onClose} />)

  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(await screen.findByText(/Verify your desk to start trading/i)).toBeInTheDocument()
  expect(screen.getByLabelText('Upload Aadhaar card')).toBeInTheDocument()
  expect(screen.getByLabelText('Upload Bank passbook')).toBeInTheDocument()

  expect(screen.queryByRole('button', { name: /skip for now/i })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  expect(onClose).not.toHaveBeenCalled()
})

it('shows the rejection reason so the merchant can fix it', async () => {
  mockApi.mockResolvedValue({
    status: 'REJECTED',
    reviewNote: 'Passbook photo is blurred.',
    aadhaarUploadedAt: '2026-12-29T00:00:00.000Z',
    bankPassbookUploadedAt: '2026-12-29T00:00:00.000Z',
    tradingUnlocked: false,
  } as never)
  wrap(<MerchantKycModal open deskName="Alpha Desk" onClose={vi.fn()} />)

  expect(await screen.findByText('Passbook photo is blurred.')).toBeInTheDocument()
})

it('lets a cleared desk close the modal', async () => {
  mockApi.mockResolvedValue({
    status: 'ACTIVE',
    reviewNote: null,
    aadhaarUploadedAt: '2026-12-29T00:00:00.000Z',
    bankPassbookUploadedAt: '2026-12-29T00:00:00.000Z',
    tradingUnlocked: true,
  } as never)
  const u = userEvent.setup()
  const onClose = vi.fn()
  wrap(<MerchantKycModal open deskName="Alpha Desk" onClose={onClose} />)

  await u.click(await screen.findByRole('button', { name: 'Close' }))
  expect(onClose).toHaveBeenCalledTimes(1)
})
