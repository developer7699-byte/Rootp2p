import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { WithdrawPayoutModal } from './components/MerchantModals'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const USABLE = { id: 'w1', address: '0x20CB704450730ad96816387Ff2557bfAB2D5F428', label: 'MetaMask', usableFrom: '2020-01-01T00:00:00.000Z' }
const COOLING = { id: 'w2', address: '0x0000000000000000000000000000000000000111', label: 'Fresh', usableFrom: '2099-01-01T00:00:00.000Z' }

/** Every call the modal makes, in order, so a test can assert the request itself. */
function engine(allowlist: unknown[] = [USABLE], over: Record<string, unknown> = {}) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/allowlist') return allowlist as never
    if (path === '/wallet/summary')
      return {
        balances: { AVAILABLE: '528.500000000000000000', LOCKED: '0', BONDED: '30', PENDING: '0' },
        usdtInrRate: '91.5',
        total: '528.500000000000000000',
        totalInr: '48357.75',
        address: '0xdep',
        network: 'BSC_TESTNET',
      } as never
    if (path === '/wallet/activity') return [] as never
    if (path in over) return over[path] as never
    return {} as never
  })
}

function openModal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <WithdrawPayoutModal isOpen onClose={() => {}} onSuccess={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * The USDT tab. It is the default now — the Bank tab stopped offering an
 * action once the fake INR payout was removed — but this still clicks it, so
 * the test does not silently depend on which tab opens first.
 *
 * Addressed by `role="tab"` rather than by button text: the panel it opens
 * also contains the word USDT.
 */
async function cryptoTab() {
  await userEvent.click(await screen.findByRole('tab', { name: /usdt/i }))
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  engine()
})
afterEach(cleanup)

/**
 * The regression this file exists for. This modal used to call
 * `withdrawLiquidity()` on a local store: it mutated client state, wrote a
 * ledger row reading COMPLETED, and told the merchant their money had been
 * sent. No request left the browser. A merchant's proceeds are real money and
 * the screen must not claim to have moved them on its own authority.
 */
it('withdraws to an allowlisted address rather than free text', async () => {
  openModal()
  await cryptoTab()

  expect(await screen.findByText(/MetaMask/)).toBeInTheDocument()
  // A typed destination is exactly what PRD §8.4's allowlist exists to forbid.
  expect(screen.queryByPlaceholderText(/T\.\.\. or 0x\.\.\./i)).not.toBeInTheDocument()
})

it('posts the withdrawal to the engine with an Idempotency-Key', async () => {
  engine([USABLE], {
    '/wallet/withdrawals': { id: 'wd1', amount: '25', fee: '0.2', address: USABLE.address, status: 'APPROVED', txHash: null, createdAt: '2026-12-16T00:00:00.000Z' },
  })
  openModal()
  await cryptoTab()

  await userEvent.click(await screen.findByRole('radio', { name: /MetaMask/ }))
  await userEvent.type(screen.getByLabelText(/withdrawal amount/i), '25')
  await userEvent.type(screen.getByLabelText(/authorize/i), '123456')
  await userEvent.click(screen.getByRole('button', { name: /confirm usdt withdrawal/i }))

  await waitFor(() => {
    const call = mockApi.mock.calls.find(([p]) => p === '/wallet/withdrawals')
    expect(call).toBeTruthy()
    const init = call?.[1] as { method?: string; headers?: Record<string, string>; body?: string }
    expect(init.method).toBe('POST')
    expect(init.headers?.['Idempotency-Key']).toMatch(/.+/)
    expect(JSON.parse(init.body ?? '{}')).toMatchObject({
      address: USABLE.address,
      amount: '25',
      code: '123456',
    })
  })
})

it('reports the status the server returned, never an invented COMPLETED', async () => {
  engine([USABLE], {
    '/wallet/withdrawals': { id: 'wd1', amount: '25', fee: '0.2', address: USABLE.address, status: 'QUEUED', txHash: null, createdAt: '2026-12-16T00:00:00.000Z' },
  })
  openModal()
  await cryptoTab()

  await userEvent.click(await screen.findByRole('radio', { name: /MetaMask/ }))
  await userEvent.type(screen.getByLabelText(/withdrawal amount/i), '25')
  await userEvent.type(screen.getByLabelText(/authorize/i), '123456')
  await userEvent.click(screen.getByRole('button', { name: /confirm usdt withdrawal/i }))

  expect(await screen.findByText(/queued for review/i)).toBeInTheDocument()
  expect(screen.queryByText(/COMPLETED/i)).not.toBeInTheDocument()
})

it('surfaces the engine refusal instead of reporting a send', async () => {
  engine([USABLE])
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/allowlist') return [USABLE] as never
    if (path === '/wallet/withdrawals') throw new Error('Insufficient AVAILABLE balance.')
    return {} as never
  })
  openModal()
  await cryptoTab()

  await userEvent.click(await screen.findByRole('radio', { name: /MetaMask/ }))
  await userEvent.type(screen.getByLabelText(/withdrawal amount/i), '9999')
  await userEvent.type(screen.getByLabelText(/authorize/i), '123456')
  await userEvent.click(screen.getByRole('button', { name: /confirm usdt withdrawal/i }))

  expect(await screen.findByText(/Insufficient AVAILABLE balance/i)).toBeInTheDocument()
})

it('will not submit without a six digit authenticator code', async () => {
  openModal()
  await cryptoTab()

  await userEvent.click(await screen.findByRole('radio', { name: /MetaMask/ }))
  await userEvent.type(screen.getByLabelText(/withdrawal amount/i), '25')
  await userEvent.type(screen.getByLabelText(/authorize/i), '123')

  expect(screen.getByRole('button', { name: /confirm usdt withdrawal/i })).toBeDisabled()
})

it('does not offer an address still inside its cooldown', async () => {
  engine([COOLING])
  openModal()
  await cryptoTab()

  expect(await screen.findByRole('radio', { name: /Fresh/ })).toBeDisabled()
})
