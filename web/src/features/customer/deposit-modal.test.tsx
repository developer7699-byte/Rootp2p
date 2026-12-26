import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
  return { ...actual, api: vi.fn() }
})

import { DepositModal } from './components/DepositModal'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)
const DERIVED = '0x8Ac70Cc894B230b4dbAe1D14a96c277bc6Ca8930'

function mount(answer: () => unknown) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/wallet/address') return answer() as never
    return {} as never
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <DepositModal isOpen onClose={() => {}} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mockApi.mockReset()
})
afterEach(cleanup)

it('shows the address the engine derived for this account', async () => {
  mount(() => ({ address: DERIVED, network: 'BSC' }))
  expect(await screen.findByText(DERIVED)).toBeInTheDocument()
  await waitFor(() => expect(mockApi).toHaveBeenCalledWith('/wallet/address'))
})

it('shows no address at all until the engine answers', () => {
  mount(() => new Promise(() => {}))
  expect(screen.queryByText(/^0x[a-fA-F0-9]{40}$/)).toBeNull()
  expect(screen.queryByRole('button', { name: /copy/i })).toBeNull()
})

it('says so when the address cannot be read, rather than showing one', async () => {
  mount(() => {
    throw new Error('refused')
  })
  expect(await screen.findByText(/could not load your deposit address/i)).toBeInTheDocument()
  expect(screen.queryByText(/^0x[a-fA-F0-9]{40}$/)).toBeNull()
})

it('keeps the row compact and reveals the full address in a tooltip', async () => {
  const user = userEvent.setup()
  mount(() => ({ address: DERIVED, network: 'BSC' }))
  const row = await screen.findByRole('button', { name: /show full deposit address/i })
  expect(row).toHaveClass('truncate')
  expect(screen.queryByRole('tooltip')).toBeNull()
  await user.click(row)
  expect(screen.getByRole('tooltip')).toHaveTextContent(DERIVED)
})

it('never renders a hardcoded address', async () => {
  mount(() => ({ address: DERIVED, network: 'BSC' }))
  await screen.findByText(DERIVED)
  expect(
    screen.queryByText('0x71C9484920492850294829482948294829482948'),
  ).toBeNull()
})
