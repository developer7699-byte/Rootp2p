import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { GoogleSignInButton } from './GoogleSignInButton'
import { AuthContext, type AuthContextValue, type SessionUser } from '@/lib/auth'
import { api } from '@/lib/api'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))
const mockApi = vi.mocked(api)

const navigate = vi.fn()
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigate,
}))

/**
 * Stands in for the script Google serves. The test never reaches the network,
 * so what it proves is our half of the contract: the button is only drawn
 * when the API says Google is configured, and the credential Google hands
 * back goes to the API and lands the person somewhere real.
 */
let initialized: { client_id: string } | undefined
let credentialCallback: ((r: { credential: string }) => void) | undefined
let rendered = false

function installGsi() {
  initialized = undefined
  credentialCallback = undefined
  rendered = false
  window.google = {
    accounts: {
      id: {
        initialize: (config) => {
          initialized = config
          credentialCallback = config.callback
        },
        renderButton: () => {
          rendered = true
        },
      },
    },
  }
}

const signInWithGoogle = vi.fn()

function renderButton(onError?: (m: string) => void) {
  const auth = { signInWithGoogle } as unknown as AuthContextValue
  return render(
    <MemoryRouter>
      <AuthContext.Provider value={auth}>
        <GoogleSignInButton onError={onError} />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  installGsi()
})

it('draws nothing at all when the API has no client id', async () => {
  mockApi.mockResolvedValue({ configured: false, clientId: '' } as never)

  renderButton()

  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/auth/google/config'))
  // A visible button that cannot work is exactly what the demo mock was.
  expect(rendered).toBe(false)
  expect(screen.queryByText(/continue with email/i)).toBeNull()
})

it('initializes Google with the client id the API serves', async () => {
  mockApi.mockResolvedValue({
    configured: true,
    clientId: 'abc.apps.googleusercontent.com',
  } as never)

  renderButton()

  await waitFor(() => expect(rendered).toBe(true))
  expect(initialized?.client_id).toBe('abc.apps.googleusercontent.com')
  expect(await screen.findByText(/or continue with email/i)).toBeTruthy()
})

it('sends an unenrolled customer to the dashboard (deferred 2FA)', async () => {
  mockApi.mockResolvedValue({ configured: true, clientId: 'abc' } as never)
  signInWithGoogle.mockResolvedValue({
    id: 'u1',
    email: 'e@x.io',
    displayName: 'E',
    roles: ['CUSTOMER'],
    status: 'ACTIVE',
    mfaEnrolledAt: null,
  } satisfies SessionUser)

  renderButton()
  await waitFor(() => expect(credentialCallback).toBeDefined())
  credentialCallback!({ credential: 'id-token-from-google' })

  await waitFor(() => expect(signInWithGoogle).toHaveBeenCalledWith('id-token-from-google'))
  // Deferred 2FA (Q1): customers skip TOTP at onboarding.
  expect(navigate).toHaveBeenCalledWith('/customer/dashboard', { replace: true })
})

it('sends an unenrolled admin to /enrol (PRD §9.4)', async () => {
  mockApi.mockResolvedValue({ configured: true, clientId: 'abc' } as never)
  signInWithGoogle.mockResolvedValue({
    id: 'a1',
    email: 'admin@x.io',
    displayName: 'Admin',
    roles: ['SUPER_ADMIN'],
    status: 'ACTIVE',
    mfaEnrolledAt: null,
  } satisfies SessionUser)

  renderButton()
  await waitFor(() => expect(credentialCallback).toBeDefined())
  credentialCallback!({ credential: 'id-token-admin' })

  await waitFor(() => expect(signInWithGoogle).toHaveBeenCalledWith('id-token-admin'))
  expect(navigate).toHaveBeenCalledWith('/enrol', { replace: true })
})

it('reports a refused sign-in instead of failing silently', async () => {
  mockApi.mockResolvedValue({ configured: true, clientId: 'abc' } as never)
  signInWithGoogle.mockRejectedValue(new Error('That account is not active.'))
  const onError = vi.fn()

  renderButton(onError)
  await waitFor(() => expect(credentialCallback).toBeDefined())
  credentialCallback!({ credential: 'id-token' })

  await waitFor(() => expect(onError).toHaveBeenCalledWith('That account is not active.'))
})
