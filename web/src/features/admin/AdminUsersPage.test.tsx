import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { AdminUsers } from './AdminUsersPage'
import { api } from '@/lib/api'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { MemoryRouter } from 'react-router-dom'
/** A signed-in SUPER_ADMIN, which is who these screens are for. */
const ADMIN_AUTH = {
  user: {
    id: 'admin-1',
    email: 'admin@example.test',
    displayName: 'Admin',
    roles: ['SUPER_ADMIN'],
    status: 'ACTIVE',
  },
} as unknown as AuthContextValue


const mockApi = vi.mocked(api)

const user = (over: Record<string, unknown> = {}) => ({
  id: 'usr-1',
  email: 'alice@example.test',
  displayName: 'Alice',
  status: 'ACTIVE',
  roles: ['CUSTOMER'],
  emailVerifiedAt: '2026-11-01T00:00:00.000Z',
  mfaEnrolledAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  ...over,
})

function renderUsers(rows: unknown[]) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/admin/users') return rows as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // These screens read the signed-in role and their own path, so they need
  // an auth context and a router. Neither was required when this suite was
  // written.
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={ADMIN_AUTH}>
        <MemoryRouter>
          <AdminUsers />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

beforeEach(() => mockApi.mockReset())
afterEach(cleanup)

it('GETs /admin/users', async () => {
  renderUsers([])
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/admin/users'))
})

it('renders the live user identity, role and status', async () => {
  renderUsers([user({ roles: ['MERCHANT', 'CUSTOMER'] })])
  // The page renders a table and a card list, both in the DOM, so the name and
  // the email legitimately appear twice — count rather than demand one node.
  await waitFor(() => expect(screen.getAllByText('Alice').length).toBeGreaterThan(0))
  expect(screen.getAllByText('alice@example.test').length).toBeGreaterThan(0)
  expect(screen.getAllByText('MERCHANT').length).toBeGreaterThan(0)
  expect(screen.getAllByText('CUSTOMER').length).toBeGreaterThan(0)
  expect(screen.getAllByText('ACTIVE').length).toBeGreaterThan(0)
})

/**
 * Replaces an older test that clicked a per-row "Suspend Demo" button and
 * asserted it claimed no success. That button is gone: the row now opens an
 * inspector where an admin applies a real capability override, which is a
 * deliberate redesign rather than a regression — the demo-gated control was
 * replaced by the thing it was standing in for. What is still worth pinning
 * is that the row reaches the inspector at all, and that opening it writes
 * nothing.
 */
it('opens the capability inspector from a row without calling the API', async () => {
  renderUsers([user()])
  await waitFor(() => expect(screen.getAllByText('Alice').length).toBeGreaterThan(0))
  const callsBefore = mockApi.mock.calls.length

  // One button per layout; either reaches the same inspector.
  await userEvent.click(
    screen.getAllByRole('button', { name: /^Inspect & Capabilities$/i })[0],
  )

  await waitFor(() =>
    expect(screen.getByRole('button', { name: /GRANT/i })).toBeInTheDocument(),
  )
  // Opening an inspector is a read of what is already on screen.
  expect(mockApi.mock.calls).toHaveLength(callsBefore)
})