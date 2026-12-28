import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { MerchantDocumentReview } from './MerchantDocumentReview'
import { AppProviders } from '@/app/providers'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const DESK = {
  merchantProfileId: 'p1',
  deskName: 'Bandra Desk',
  userId: 'u1',
  submittedAt: '2026-12-29T00:00:00.000Z',
}

const DOCS = {
  deskName: 'Bandra Desk',
  status: 'UNDER_REVIEW',
  aadhaarUrl: 'https://signed.test/aadhaar',
  bankPassbookUrl: 'https://signed.test/passbook',
}

/** Route the mocked `api()` by path, so the queue and the docs differ. */
function routeApi(overrides: Record<string, unknown> = {}) {
  mockApi.mockImplementation(((path: string) => {
    if (path in overrides) return Promise.resolve(overrides[path])
    if (path === '/admin/merchants/documents/queue') return Promise.resolve([DESK])
    if (path === '/admin/merchants/p1/documents') return Promise.resolve(DOCS)
    return Promise.resolve({})
  }) as never)
}

const wrap = () =>
  render(
    <AppProviders>
      <MerchantDocumentReview />
    </AppProviders>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  routeApi()
})

it('lists desks waiting for review', async () => {
  wrap()

  expect(await screen.findByText('Bandra Desk')).toBeInTheDocument()
})

it('refuses to submit a rejection with no reason, and sends nothing', async () => {
  const u = userEvent.setup()
  wrap()

  await u.click(await screen.findByRole('button', { name: /review documents/i }))
  await u.click(await screen.findByRole('button', { name: /reject/i }))

  expect(await screen.findByText(/give a reason/i)).toBeInTheDocument()
  expect(mockApi).not.toHaveBeenCalledWith(
    '/admin/merchants/p1/review',
    expect.anything(),
  )
})

it('sends the reason with a rejection', async () => {
  const u = userEvent.setup()
  wrap()

  await u.click(await screen.findByRole('button', { name: /review documents/i }))
  await u.type(
    await screen.findByLabelText(/reason/i),
    'Passbook photo is blurred',
  )
  await u.click(screen.getByRole('button', { name: /reject/i }))

  expect(mockApi).toHaveBeenCalledWith('/admin/merchants/p1/review', {
    method: 'POST',
    body: JSON.stringify({
      decision: 'REJECT',
      reason: 'Passbook photo is blurred',
    }),
  })
})

it('approves without needing a reason', async () => {
  const u = userEvent.setup()
  wrap()

  await u.click(await screen.findByRole('button', { name: /review documents/i }))
  await u.click(await screen.findByRole('button', { name: /approve/i }))

  expect(mockApi).toHaveBeenCalledWith('/admin/merchants/p1/review', {
    method: 'POST',
    body: JSON.stringify({ decision: 'APPROVE', reason: '' }),
  })
})

it('shows an empty state rather than a spinner when nothing is waiting', async () => {
  routeApi({ '/admin/merchants/documents/queue': [] })
  wrap()

  expect(await screen.findByText(/no desks are waiting/i)).toBeInTheDocument()
})
