import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ForgotPasswordPage, VerifyOtpPage } from './pages'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: vi.fn() }
})

const navigate = vi.fn()
let mockLocation: { state: unknown } = { state: null }
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigate,
  useLocation: () => mockLocation,
}))

const forgotPassword = vi.fn()
const verifyResetOtp = vi.fn()
const resetPassword = vi.fn()

function renderPage(node: React.ReactNode) {
  const auth = {
    forgotPassword,
    verifyResetOtp,
    resetPassword,
    verifyLogin: vi.fn(),
    verifyRegister: vi.fn(),
    refreshUser: vi.fn(),
  } as unknown as AuthContextValue
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>{node}</AuthContext.Provider>
      </ThemeProvider>
    </MemoryRouter>,
  )
}

async function typeCode(
  u: ReturnType<typeof userEvent.setup>,
  code: string,
  prefix = 'Recovery code digit',
) {
  const first = await screen.findByLabelText(`${prefix} 1`)
  first.focus()
  await u.paste(code)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockLocation = { state: null }
  forgotPassword.mockResolvedValue(undefined)
  verifyResetOtp.mockResolvedValue({ resetToken: 'tok-123' })
  resetPassword.mockResolvedValue(undefined)
})

it('runs the minimal email → PIN → password flow with no stepper', async () => {
  const u = userEvent.setup()
  renderPage(<ForgotPasswordPage />)

  // Stage 1: email only, no stepper, no OTP or password inputs
  expect(screen.queryByText('Verify & Set')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Recovery code digit 1')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()

  await u.type(screen.getByLabelText('Email address'), 'person@example.test')
  await u.click(screen.getByRole('button', { name: 'Send code' }))

  expect(forgotPassword).toHaveBeenCalledWith('person@example.test')

  // Stage 2: PIN only, password fields stay hidden until PIN is verified
  expect(await screen.findByText('Enter code')).toBeInTheDocument()
  expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Confirm password')).not.toBeInTheDocument()

  await typeCode(u, '246810')
  await u.click(screen.getByRole('button', { name: 'Verify code' }))

  expect(verifyResetOtp).toHaveBeenCalledWith('person@example.test', '246810')

  // Stage 3: new password and confirm password only
  expect(await screen.findByText('New password', { selector: 'h2' })).toBeInTheDocument()
  const newPassInput = await screen.findByLabelText('New password')
  const confirmInput = screen.getByLabelText('Confirm password')
  const submitBtn = screen.getByRole('button', { name: 'Reset password' })

  await u.type(newPassInput, 'Example!Pass2')
  await u.type(confirmInput, 'Mismatch!1')
  expect(await screen.findByText('Passwords do not match.')).toBeInTheDocument()
  expect(submitBtn).toBeDisabled()

  await u.clear(confirmInput)
  await u.type(confirmInput, 'Example!Pass2')
  expect(submitBtn).toBeEnabled()
  await u.click(submitBtn)

  expect(resetPassword).toHaveBeenCalledWith({
    email: 'person@example.test',
    resetToken: 'tok-123',
    newPassword: 'Example!Pass2',
  })
  expect(navigate).toHaveBeenCalledWith('/login', {
    replace: true,
    state: { resetSuccess: true, email: 'person@example.test' },
  })
})

it('stays on the PIN step when the code is wrong', async () => {
  const u = userEvent.setup()
  verifyResetOtp.mockRejectedValue(new Error('Invalid code.'))
  renderPage(<ForgotPasswordPage />)

  await u.type(screen.getByLabelText('Email address'), 'person@example.test')
  await u.click(screen.getByRole('button', { name: 'Send code' }))

  await typeCode(u, '000000')
  await u.click(screen.getByRole('button', { name: 'Verify code' }))

  expect(await screen.findByText('Invalid code.')).toBeInTheDocument()
  expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Confirm password')).not.toBeInTheDocument()
})

it('keeps the email error on stage 1 when sending fails', async () => {
  const u = userEvent.setup()
  forgotPassword.mockRejectedValue(
    new Error('That account signs in with Google. Use the Google button.'),
  )
  renderPage(<ForgotPasswordPage />)

  await u.type(screen.getByLabelText('Email address'), 'google@example.test')
  await u.click(screen.getByRole('button', { name: 'Send code' }))

  expect(await screen.findByText(/signs in with Google/)).toBeInTheDocument()
  expect(screen.queryByLabelText('Recovery code digit 1')).not.toBeInTheDocument()
})

it('asks for no password in the sign-in flow', async () => {
  mockLocation = { state: { email: 'person@example.test', mode: 'login' } }
  renderPage(<VerifyOtpPage />)

  expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Verify & Continue/ })).toBeInTheDocument()
})
