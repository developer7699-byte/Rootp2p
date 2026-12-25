import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

import { CustomerProfilePage } from './CustomerProfilePage'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const row = (over: Record<string, unknown> = {}) => ({
  id: 'pm-1',
  type: 'UPI',
  label: 'Primary GPay',
  holderName: 'Aarav Sharma',
  accountNumber: null,
  ifsc: null,
  upiVpa: 'aarav@okhdfcbank',
  isDefault: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

function engine(list: () => unknown[]) {
  mockApi.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (path === '/wallet/payment-methods' && method === 'GET') return list() as never
    if (path === '/wallet/payment-methods' && method === 'POST') return row({ id: 'pm-new' }) as never
    if (path === '/wallet/payment-methods/validate-upi' && method === 'POST')
      return { valid: true, holderName: 'Aarav Sharma' } as never
    // The profile also reads the withdrawal allowlist; this suite is not
    // about it, but the page renders nothing at all if it answers a non-array.
    if (path === '/wallet/allowlist' && method === 'GET') return [] as never
    return {} as never
  })
}

const auth = {
  user: { id: 'u1', email: 'a@b.co', displayName: 'Aarav', roles: ['CUSTOMER'], status: 'ACTIVE' },
} as unknown as AuthContextValue

async function openModal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <ThemeProvider>
          <MemoryRouter>
            <CustomerProfilePage />
          </MemoryRouter>
        </ThemeProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
  // Payment Accounts was moved out of Preference and now sits under Security.
  await userEvent.click(await screen.findByRole('tab', { name: /security/i }))
  await userEvent.click(await screen.findByRole('button', { name: /payment accounts/i }))
  return { invalidate }
}

const calls = (method: string) =>
  mockApi.mock.calls.filter(([, i]) => ((i as RequestInit | undefined)?.method ?? 'GET') === method)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

it("lists the customer's payment methods from v1, not a mock", async () => {
  engine(() => [row()])
  await openModal()
  expect(await screen.findByText('Primary GPay')).toBeInTheDocument()
  expect(screen.getByText('aarav@okhdfcbank')).toBeInTheDocument()
  expect(screen.queryByText('Google Pay / PhonePe')).toBeNull()
  expect(mockApi).toHaveBeenCalledWith('/wallet/payment-methods')
})

it('the add form carries holder name and type-specific fields', async () => {
  engine(() => [row()])
  await openModal()
  await screen.findByText('Primary GPay')
  await userEvent.click(screen.getByRole('button', { name: /add new payment method/i }))
  // UPI: label + holder + VPA
  expect(screen.getByPlaceholderText('Account Holder Name')).toBeInTheDocument()
  expect(screen.getByPlaceholderText('VPA (e.g. name@upi)')).toBeInTheDocument()
  // BANK: label + holder + account + IFSC
  await userEvent.click(screen.getByRole('button', { name: /bank account/i }))
  expect(screen.getByPlaceholderText('Account Holder Name')).toBeInTheDocument()
  expect(screen.getByPlaceholderText('Account Number')).toBeInTheDocument()
  expect(screen.getByPlaceholderText(/ifsc/i)).toBeInTheDocument()
})

it('deletes a payment method via DELETE :id', async () => {
  engine(() => [row()])
  const { invalidate } = await openModal()
  await screen.findByText('Primary GPay')
  await userEvent.click(document.querySelector('svg.lucide-trash-2')!.closest('button')!)
  await waitFor(() => expect(calls('DELETE')).toHaveLength(1))
  expect(calls('DELETE')[0][0]).toBe('/wallet/payment-methods/pm-1')
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payment-methods'] }))
})

it('a UPI add verifies server-side then POSTs the method', async () => {
  engine(() => [row()])
  await openModal()
  await screen.findByText('Primary GPay')
  await userEvent.click(screen.getByRole('button', { name: /add new payment method/i }))
  await userEvent.type(screen.getByPlaceholderText('Label (e.g. Google Pay)'), 'New GPay')
  await userEvent.type(screen.getByPlaceholderText('Account Holder Name'), 'Aarav Sharma')
  await userEvent.type(screen.getByPlaceholderText('VPA (e.g. name@upi)'), 'x@upi')
  await userEvent.click(screen.getByRole('button', { name: /save method/i }))
  await waitFor(() =>
    expect(calls('POST').some(([p]) => p === '/wallet/payment-methods/validate-upi')).toBe(true),
  )
  await waitFor(() =>
    expect(calls('POST').some(([p]) => p === '/wallet/payment-methods')).toBe(true),
  )
})

it('a BANK add POSTs holder, account and IFSC to v1', async () => {
  engine(() => [row()])
  await openModal()
  await screen.findByText('Primary GPay')
  await userEvent.click(screen.getByRole('button', { name: /add new payment method/i }))
  await userEvent.click(screen.getByRole('button', { name: /bank account/i }))
  await userEvent.type(screen.getByPlaceholderText('Bank Name'), 'HDFC')
  await userEvent.type(screen.getByPlaceholderText('Account Holder Name'), 'Aarav Sharma')
  await userEvent.type(screen.getByPlaceholderText('Account Number'), '50100123456789')
  await userEvent.type(screen.getByPlaceholderText(/ifsc/i), 'HDFC0001234')
  await userEvent.click(screen.getByRole('button', { name: /save method/i }))
  await waitFor(() => {
    const post = calls('POST').find(([p]) => p === '/wallet/payment-methods')
    expect(post).toBeTruthy()
    const body = JSON.parse(String((post![1] as RequestInit).body))
    expect(body).toMatchObject({
      type: 'BANK',
      holderName: 'Aarav Sharma',
      accountNumber: '50100123456789',
      ifsc: 'HDFC0001234',
    })
  })
})
