import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { GoogleSignInButton } from './GoogleSignInButton'
import { AuthContext, type AuthContextValue, type SessionUser } from '@/lib/auth'
import { ApiError, api } from '@/lib/api'

// Spread, not replaced: GoogleSignInButton tells an unreachable API from a
// refusing one with `instanceof ApiError`, which a bare { api } mock deletes.
vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  api: vi.fn(),
}))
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
  // A visible button that cannot work is exactly what the demo mock was, and
  // reserved space for one that is not coming is a gap nothing ever fills.
  await waitFor(() => expect(screen.queryByTestId('google-button-placeholder')).toBeNull())
  expect(rendered).toBe(false)
  expect(screen.queryByText(/continue with email/i)).toBeNull()
})

it('holds the space, and the divider, before Google has drawn anything', async () => {
  // The config never settles, so this is the state someone opening the page
  // on a slow connection actually sees.
  mockApi.mockReturnValue(new Promise(() => {}) as never)

  renderButton()

  // Reserved at the height GSI's large button draws, so nothing moves when it
  // lands — the email form below it does not get shoved down.
  const placeholder = await screen.findByTestId('google-button-placeholder')
  expect(placeholder.parentElement?.className).toContain('h-10')
  expect(screen.getByText(/or continue with email/i)).toBeTruthy()
})

it('drops the placeholder once Google draws the real button', async () => {
  mockApi.mockResolvedValue({ configured: true, clientId: 'abc' } as never)

  renderButton()

  await waitFor(() => expect(rendered).toBe(true))
  await waitFor(() => expect(screen.queryByTestId('google-button-placeholder')).toBeNull())
})

it('gives the space back when Google\'s script never loads', async () => {
  mockApi.mockResolvedValue({ configured: true, clientId: 'abc' } as never)
  // No window.google and no script event: loadGsi rejects.
  delete window.google
  // Restored by hand: this config has no restoreMocks, and a leaked
  // appendChild would silently change every spec after this one.
  const spy = vi
    .spyOn(document.head, 'appendChild')
    .mockImplementation(((node: Node) => {
      queueMicrotask(() => node.dispatchEvent(new Event('error')))
      return node
    }) as typeof document.head.appendChild)

  try {
    renderButton()

    await waitFor(() => expect(screen.queryByTestId('google-button-placeholder')).toBeNull())
    expect(screen.queryByText(/or continue with email/i)).toBeNull()
  } finally {
    spy.mockRestore()
  }
})

it('waits out an API that is not listening yet, instead of losing the button', async () => {
  // Exactly what a dev boot does: Vite answers 502 for a not-yet-compiled API.
  // One fetch and the button is written off until someone reloads.
  mockApi
    .mockRejectedValueOnce(new ApiError(502, 'ERROR', 'Request failed'))
    .mockResolvedValue({ configured: true, clientId: 'abc' } as never)

  renderButton()

  await waitFor(() => expect(rendered).toBe(true), { timeout: 3_000 })
  expect(mockApi).toHaveBeenCalledTimes(2)
})

it('keeps waiting past the first backoff, so a slow restart does not drop the button', async () => {
  // Six refusals is longer than the old budget. The button used to be written
  // off here, and stayed gone after the API came back until a reload.
  vi.useFakeTimers()
  try {
    let calls = 0
    mockApi.mockImplementation(async () => {
      calls += 1
      if (calls <= 6) throw new ApiError(502, 'ERROR', 'Request failed')
      return { configured: true, clientId: 'abc' } as never
    })

    renderButton()
    await vi.waitFor(() => expect(mockApi).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('google-button-placeholder')).toBeTruthy()

    for (const ms of [500, 1_000, 2_000, 4_000, 8_000, 8_000]) {
      await vi.advanceTimersByTimeAsync(ms)
    }

    await vi.waitFor(() => expect(rendered).toBe(true))
    expect(mockApi.mock.calls.length).toBeGreaterThan(6)
    expect(screen.getByText(/or continue with email/i)).toBeTruthy()
  } finally {
    vi.useRealTimers()
  }
})

it('does not retry an API that answered, only one that did not', async () => {
  // A listening API saying no is a real answer. Asking it five more times
  // makes the same mistake slower.
  mockApi.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'No such route'))

  renderButton()

  await waitFor(() => expect(screen.queryByTestId('google-button-placeholder')).toBeNull())
  expect(mockApi).toHaveBeenCalledTimes(1)
  expect(rendered).toBe(false)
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
