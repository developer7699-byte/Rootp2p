import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { MerchantSecurity } from './MerchantSecurityPage'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'
import { AuthContext, type AuthContextValue } from '@/lib/auth'

const mockApi = vi.mocked(api)

/**
 * `auth/change-password/*`, `auth/mfa/*` and `auth/sessions` have all
 * existed since the customer app shipped, and the merchant panel called
 * none of them — a desk holding customer money could not change its own
 * password or see what was signed in.
 */
const requestOtp = vi.fn()
const verifyOtp = vi.fn()
const confirmChange = vi.fn()

function authValue(over: Record<string, unknown> = {}): AuthContextValue {
  return {
    user: {
      id: 'u1',
      email: 'desk@example.test',
      displayName: 'Orbit Desk',
      roles: ['MERCHANT'],
      status: 'ACTIVE',
      ...((over.user as Record<string, unknown>) ?? {}),
    },
    requestPasswordChangeOtp: requestOtp,
    verifyPasswordChangeOtp: verifyOtp,
    confirmPasswordChange: confirmChange,
    logout: vi.fn(),
  } as unknown as AuthContextValue
}

function mount(auth: AuthContextValue = authValue()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <ThemeProvider>
          <MemoryRouter>
            <MerchantSecurity />
          </MemoryRouter>
        </ThemeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
  mockApi.mockImplementation(async () => ({}) as never)
  requestOtp.mockReset().mockResolvedValue(undefined)
  verifyOtp
    .mockReset()
    .mockResolvedValue({ verificationToken: 'vt-1', hasPassword: true })
  confirmChange.mockReset().mockResolvedValue(undefined)
})
afterEach(cleanup)

it('offers password, two-factor and devices on one screen', async () => {
  mount()

  expect(await screen.findByText(/login password/i)).toBeInTheDocument()
  expect(screen.getByText(/two-factor authentication/i)).toBeInTheDocument()
  // The page subtitle names all three too, so match the link itself.
  expect(
    screen.getByRole('link', { name: /signed-in devices/i }),
  ).toHaveAttribute('href', '/merchant/sessions')
})

it('walks the engine’s three-step password change', async () => {
  mount()

  await userEvent.click(
    await screen.findByRole('button', { name: /change password/i }),
  )
  await waitFor(() => expect(requestOtp).toHaveBeenCalledTimes(1))

  // The emailed code, then the passwords — the engine spends a token from
  // the first on the second.
  const boxes = await screen.findAllByRole('textbox')
  await userEvent.type(boxes[0], '123456')
  await userEvent.click(screen.getByRole('button', { name: /continue/i }))
  await waitFor(() => expect(verifyOtp).toHaveBeenCalledWith('123456'))

  await userEvent.type(
    await screen.findByLabelText(/current password/i),
    'OldPass!1',
  )
  await userEvent.type(screen.getByLabelText(/new password/i), 'NewPass!1')
  await userEvent.click(screen.getByRole('button', { name: /save new password/i }))

  await waitFor(() =>
    expect(confirmChange).toHaveBeenCalledWith({
      verificationToken: 'vt-1',
      currentPassword: 'OldPass!1',
      newPassword: 'NewPass!1',
    }),
  )
})

/**
 * A Google-only account has no current password. Sending an empty string
 * would make the engine interpret one that was never set.
 */
it('omits the current password for an account that has none', async () => {
  verifyOtp.mockResolvedValue({ verificationToken: 'vt-2', hasPassword: false })
  mount()

  await userEvent.click(
    await screen.findByRole('button', { name: /change password/i }),
  )
  const boxes = await screen.findAllByRole('textbox')
  await userEvent.type(boxes[0], '123456')
  await userEvent.click(screen.getByRole('button', { name: /continue/i }))

  const next = await screen.findByLabelText(/new password/i)
  expect(screen.queryByLabelText(/current password/i)).toBeNull()

  await userEvent.type(next, 'NewPass!1')
  await userEvent.click(screen.getByRole('button', { name: /save new password/i }))

  await waitFor(() =>
    expect(confirmChange).toHaveBeenCalledWith({
      verificationToken: 'vt-2',
      newPassword: 'NewPass!1',
    }),
  )
})

it('reports a refused code instead of moving on', async () => {
  verifyOtp.mockRejectedValue(new Error('That code has expired.'))
  mount()

  await userEvent.click(
    await screen.findByRole('button', { name: /change password/i }),
  )
  const boxes = await screen.findAllByRole('textbox')
  await userEvent.type(boxes[0], '000000')
  await userEvent.click(screen.getByRole('button', { name: /continue/i }))

  expect(await screen.findByRole('alert')).toHaveTextContent(/expired/i)
  expect(screen.queryByLabelText(/new password/i)).toBeNull()
})

it('says two-factor is not set up when the account has no factor', async () => {
  mount()

  expect(await screen.findByText(/not set up yet/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /set up/i })).toBeInTheDocument()
})
