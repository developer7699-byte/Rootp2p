import { beforeEach, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppProviders } from './providers'
import { useAuth } from '@/lib/auth'
import { api } from '@/lib/api'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))
const mockApi = vi.mocked(api)

function engineHappyPath() {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/me')
      return {
        id: 'u1',
        email: 'e@x.io',
        displayName: 'E',
        roles: ['SUPER_ADMIN'],
        status: 'ACTIVE',
      } as never
    if (path === '/auth/login') return {} as never
    if (path === '/auth/login/verify')
      return { accessToken: 'a', refreshToken: 'r' } as never
    if (path === '/auth/register') return { userId: 'u1' } as never
    if (path === '/auth/register/verify')
      return { accessToken: 'a', refreshToken: 'r' } as never
    if (path === '/auth/logout') return { ended: true } as never
    if (path === '/auth/mfa/begin') return { secret: 'SECRET123' } as never
    if (path === '/auth/mfa/confirm') return { enrolled: true } as never
    throw new Error('unexpected ' + path)
  })
}

function Harness() {
  const a = useAuth()
  const swallow = (p: Promise<unknown>) => void p.catch(() => {})
  const [secret, setSecret] = useState('')
  return (
    <div>
      <span data-testid="user">{a.user ? a.user.roles.join(',') : 'null'}</span>
      <button onClick={() => swallow(a.login('e@x.io', 'pw'))}>login</button>
      <button onClick={() => swallow(a.verifyLogin('e@x.io', '123'))}>vlogin</button>
      <button
        onClick={() =>
          swallow(a.register({ email: 'e@x.io', password: 'pw', displayName: 'E' }))
        }
      >
        register
      </button>
      <button onClick={() => swallow(a.verifyRegister('e@x.io', '123'))}>vregister</button>
      <span data-testid="secret">{secret}</span>
      <button onClick={async () => setSecret(await a.beginMfa().catch(() => ''))}>beginmfa</button>
      <button onClick={() => swallow(a.confirmMfa('111111'))}>confirmmfa</button>
      <button onClick={() => swallow(a.logout())}>logout</button>
    </div>
  )
}

const renderAuth = () =>
  render(
    <AppProviders>
      <Harness />
    </AppProviders>,
  )

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  engineHappyPath()
})

it('mounts logged-out and makes no auth call when there is no token', async () => {
  renderAuth()
  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('null'))
  expect(mockApi).not.toHaveBeenCalledWith('/auth/login', expect.anything())
  expect(mockApi).not.toHaveBeenCalledWith('/auth/me')
})

it('two-step login signs in and normalizes SUPER_ADMIN to ADMIN', async () => {
  const u = userEvent.setup()
  renderAuth()
  await u.click(screen.getByText('login'))
  expect(mockApi).toHaveBeenCalledWith('/auth/login', expect.anything())
  expect(screen.getByTestId('user')).toHaveTextContent('null') // no session yet
  await u.click(screen.getByText('vlogin'))
  await waitFor(() =>
    expect(screen.getByTestId('user')).toHaveTextContent('ADMIN'),
  )
  expect(mockApi).toHaveBeenCalledWith('/auth/login/verify', expect.anything())
  expect(localStorage.getItem('nx.access')).toBe('a')
})

it('two-step register reaches register then register/verify', async () => {
  const u = userEvent.setup()
  renderAuth()
  await u.click(screen.getByText('register'))
  expect(mockApi).toHaveBeenCalledWith('/auth/register', expect.anything())
  await u.click(screen.getByText('vregister'))
  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/auth/register/verify', expect.anything()),
  )
})

it('fabricates no user when verify fails', async () => {
  const u = userEvent.setup()
  renderAuth()
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/login') return {} as never
    throw new Error('bad code')
  })
  await u.click(screen.getByText('login'))
  await u.click(screen.getByText('vlogin'))
  await new Promise((r) => setTimeout(r, 0))
  expect(screen.getByTestId('user')).toHaveTextContent('null')
  expect(localStorage.getItem('nx.access')).toBeNull()
})

it('resolves a stored session on mount via /auth/me', async () => {
  localStorage.setItem('nx.access', 'existing')
  renderAuth()
  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ADMIN'))
  expect(mockApi).toHaveBeenCalledWith('/auth/me')
})

it('clears a stale token when /auth/me fails on mount', async () => {
  localStorage.setItem('nx.access', 'stale')
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/me') throw new Error('invalid')
    return {} as never
  })
  renderAuth()
  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('null'))
  expect(localStorage.getItem('nx.access')).toBeNull()
})

it('clears the session if /auth/me fails right after verify', async () => {
  const u = userEvent.setup()
  renderAuth()
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/login') return {} as never
    if (path === '/auth/login/verify')
      return { accessToken: 'a', refreshToken: 'r' } as never
    if (path === '/auth/me') throw new Error('me failed')
    return {} as never
  })
  await u.click(screen.getByText('login'))
  await u.click(screen.getByText('vlogin'))
  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('null'))
  expect(localStorage.getItem('nx.access')).toBeNull()
})

/**
 * Dropping the tokens here left the refresh token valid for its full week,
 * so a browser that had signed out still sat in the device list.
 */
it('logout ends the session on the engine, then clears tokens and user', async () => {
  const u = userEvent.setup()
  renderAuth()
  await u.click(screen.getByText('login'))
  await u.click(screen.getByText('vlogin'))
  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ADMIN'))
  await u.click(screen.getByText('logout'))
  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('null'))
  expect(mockApi).toHaveBeenCalledWith('/auth/logout', { method: 'POST' })
  expect(localStorage.getItem('nx.access')).toBeNull()
})

it('signs out locally even when the engine cannot be reached', async () => {
  const u = userEvent.setup()
  renderAuth()
  await u.click(screen.getByText('login'))
  await u.click(screen.getByText('vlogin'))
  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ADMIN'))

  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/logout') throw new Error('network down')
    return {} as never
  })
  await u.click(screen.getByText('logout'))

  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('null'))
  expect(localStorage.getItem('nx.access')).toBeNull()
})

it('beginMfa requests the authenticator secret', async () => {
  const u = userEvent.setup()
  renderAuth()
  await u.click(screen.getByText('beginmfa'))
  await waitFor(() =>
    expect(screen.getByTestId('secret')).toHaveTextContent('SECRET123'),
  )
  expect(mockApi).toHaveBeenCalledWith('/auth/mfa/begin', expect.anything())
})

it('confirmMfa confirms then reloads the user', async () => {
  const u = userEvent.setup()
  renderAuth()
  await u.click(screen.getByText('login'))
  await u.click(screen.getByText('vlogin'))
  await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('ADMIN'))
  vi.clearAllMocks()
  engineHappyPath()
  await u.click(screen.getByText('confirmmfa'))
  await waitFor(() =>
    expect(mockApi).toHaveBeenCalledWith('/auth/mfa/confirm', expect.anything()),
  )
  expect(mockApi).toHaveBeenCalledWith('/auth/me')
})

it('homeFor maps roles to dashboards', async () => {
  const { homeFor } = await import('@/lib/auth')
  expect(homeFor({ roles: ['SUPER_ADMIN'] } as never)).toBe('/admin/dashboard')
  expect(homeFor({ roles: ['MERCHANT'] } as never)).toBe('/merchant/dashboard')
  expect(homeFor({ roles: ['CUSTOMER'] } as never)).toBe('/customer/dashboard')
})

// The route gate reads the engine's role vocabulary (CUSTOMER | MERCHANT |
// SUPPORT | SUPER_ADMIN, PRD §9.2). There is no 'ADMIN' role: a gate asking
// for one locks every real operator out of the admin surface.
it('admits the engine roles a surface is gated on', async () => {
  const { admits, STAFF_ROLES } = await import('@/lib/auth')
  expect(admits({ roles: ['SUPER_ADMIN'] } as never, STAFF_ROLES)).toBe(true)
  expect(admits({ roles: ['SUPPORT'] } as never, STAFF_ROLES)).toBe(true)
  expect(admits({ roles: ['CUSTOMER'] } as never, STAFF_ROLES)).toBe(false)
  expect(admits({ roles: ['MERCHANT'] } as never, STAFF_ROLES)).toBe(false)
})

it('lets a SUPER_ADMIN through every surface, but SUPPORT only the staff one', async () => {
  const { admits } = await import('@/lib/auth')
  expect(admits({ roles: ['SUPER_ADMIN'] } as never, ['CUSTOMER'])).toBe(true)
  expect(admits({ roles: ['SUPER_ADMIN'] } as never, ['MERCHANT'])).toBe(true)
  expect(admits({ roles: ['SUPPORT'] } as never, ['MERCHANT'])).toBe(false)
  expect(admits({ roles: ['CUSTOMER'] } as never, ['CUSTOMER'])).toBe(true)
})

/**
 * The end of the referral loop. The engine attributes a sign-up to whoever
 * owns the code, but somebody has to carry the code there — and nothing did,
 * so every share link attributed nothing.
 */
it('sends the invite code a share link arrived with', async () => {
  sessionStorage.setItem('fundfusion_pending_referral_code', 'REF7K2M9XQPTB')
  const u = userEvent.setup()
  renderAuth()

  await u.click(screen.getByText('register'))

  expect(mockApi).toHaveBeenCalledWith('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: 'e@x.io',
      password: 'pw',
      displayName: 'E',
      referralCode: 'REF7K2M9XQPTB',
    }),
  })
  // Cleared, so a second account made in the same tab is its own.
  expect(sessionStorage.getItem('fundfusion_pending_referral_code')).toBeNull()
})

it('sends no referralCode field when the visit came from nowhere', async () => {
  sessionStorage.clear()
  const u = userEvent.setup()
  renderAuth()

  await u.click(screen.getByText('register'))

  expect(mockApi).toHaveBeenCalledWith('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: 'e@x.io',
      password: 'pw',
      displayName: 'E',
    }),
  })
})
