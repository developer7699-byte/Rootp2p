import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ApiError } from '@/lib/api'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/**
 * Operator detection and the plan list (round
 * `recharge-plan-api-2026-12-24`, and Q2 of the round before it).
 *
 * Separate from `RechargePage.test.tsx` because that file deliberately does
 * **not** mock these two calls: with them unmocked the real adapter runs, the
 * fetch fails, and all thirty of its tests still pass — which is the
 * fallback this feature promises, proven by accident and worth keeping that
 * way.
 */

vi.mock('@/features/recharge/recharge-adapter', async () => {
  const actual = await vi.importActual<
    typeof import('@/features/recharge/recharge-adapter')
  >('@/features/recharge/recharge-adapter')
  return {
    ...actual,
    fetchOperators: vi.fn(),
    fetchQuote: vi.fn(),
    buyRecharge: vi.fn(),
    fetchRecharge: vi.fn(),
    detectOperator: vi.fn(),
    fetchPlans: vi.fn(),
  }
})

import { RechargePage } from './RechargePage'
import {
  detectOperator,
  fetchOperators,
  fetchPlans,
  fetchQuote,
  type ServiceType,
} from '@/features/recharge/recharge-adapter'

const mockFetchOperators = vi.mocked(fetchOperators)
const mockFetchQuote = vi.mocked(fetchQuote)
const mockDetect = vi.mocked(detectOperator)
const mockPlans = vi.mocked(fetchPlans)

const MOBILE_OPERATORS = [
  { code: 'RC', name: 'Jio', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'A', name: 'Airtel', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'V', name: 'Vi (Vodafone)', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'BT', name: 'BSNL Top-up', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'BR', name: 'BSNL Special Tariff', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
]

const DTH_OPERATORS = [
  { code: 'ATV', name: 'Airtel Digital TV', service: 'DTH' as const, numberLabel: 'Viewing card number' },
  { code: 'TTV', name: 'Tata Play', service: 'DTH' as const, numberLabel: 'Subscriber ID' },
]

/** Observed from the vendor: Airtel on a Punjab number, circle code `02`. */
const DETECTED_AIRTEL = {
  operatorCode: 'A',
  operatorName: 'AIRTEL',
  planCircleCode: '02',
  circleName: 'Punjab',
}

const DETECTED_DTH = {
  operatorCode: 'ATV',
  operatorName: 'AIRTEL DTH',
  subscriberName: 'MR Milind .',
  balanceInr: '278.25',
}

const PLANS = [
  {
    name: 'Recommended Packs',
    plans: [
      { amountInr: '299.00', validity: '28 days', description: 'DATA : 1.5 GB/day' },
      { amountInr: '19.00', validity: '1 day', description: 'DATA : 1 GB' },
    ],
  },
  {
    name: 'Truly Unlimited',
    plans: [{ amountInr: '349.00', validity: '28 days', description: 'Unlimited 5G' }],
  },
]

beforeEach(() => {
  mockFetchOperators.mockResolvedValue({
    operators: [...MOBILE_OPERATORS, ...DTH_OPERATORS],
    circles: [{ code: '0', name: 'Unknown' }],
    minAmountInr: '10',
  })
  mockFetchQuote.mockResolvedValue({
    amountInr: '299.00',
    rateInr: '91.50',
    usdtAmount: '3.267759562841530054',
    minAmountInr: '10',
  })
  mockDetect.mockResolvedValue(DETECTED_AIRTEL)
  mockPlans.mockResolvedValue(PLANS)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function mount(service: ServiceType = 'MOBILE') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <RechargePage service={service} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function typeNumber(value: string, label = /Mobile number/i) {
  const user = userEvent.setup()
  await screen.findByRole('button', { name: /select operator/i })
  await user.type(screen.getByLabelText(label), value)
  return user
}

/**
 * What the screen currently says the operator is.
 *
 * Two shapes, because the picker collapses: once an operator is settled it
 * becomes the identity row above the plans, and the dropdown goes away behind
 * "Change".
 */
const selectedOperator = () => {
  const row = screen.queryByRole('group', { name: /selected operator/i })
  if (row) return row.textContent ?? ''
  return screen.getByRole('button', { name: /select operator/i }).textContent ?? ''
}

it('pre-selects the detected operator over the default', async () => {
  mount()
  // Nothing is pre-selected: the picker waits for the number to say which
  // operator it is.
  await waitFor(() => expect(selectedOperator()).toMatch(/Choose your operator/i))

  await typeNumber('9876543210')

  await waitFor(() => expect(mockDetect).toHaveBeenCalledWith('9876543210', 'MOBILE'), {
    timeout: 3000,
  })
  await waitFor(() => expect(selectedOperator()).toMatch(/Airtel/), { timeout: 3000 })
  expect(await screen.findByText(/AIRTEL · Punjab/)).toBeTruthy()
}, 20_000)

it('leaves a hand-picked operator alone when a detection arrives after it', async () => {
  /**
   * The customer has the last word (round
   * `recharge-plans-and-operator-detect-2026-12-17` Q2). Number portability
   * means detection is occasionally wrong, and a wrong operator is a
   * recharge delivered to the wrong network with no error from anyone.
   */
  mount()
  const user = userEvent.setup()

  await user.click(await screen.findByRole('button', { name: /select operator/i }))
  await user.click(await screen.findByRole('button', { name: /^BSNL Top-up$/ }))

  await user.type(screen.getByLabelText(/Mobile number/i), '9876543210')
  await waitFor(() => expect(mockDetect).toHaveBeenCalled(), { timeout: 3000 })

  // The detection still shows, as information. It does not move the picker.
  expect(await screen.findByText(/AIRTEL · Punjab/)).toBeTruthy()
  expect(selectedOperator()).toMatch(/BSNL Top-up/)
}, 20_000)

it('names an operator it cannot pre-select, and says to pick the product', async () => {
  // BSNL: the vendor detects one brand where our table has two products.
  mockDetect.mockResolvedValue({
    operatorCode: null,
    operatorName: 'BSNL',
    planCircleCode: '95',
    circleName: 'Kerala',
  })
  mount()
  await typeNumber('9400000000')

  expect(await screen.findByText(/pick the product below/)).toBeTruthy()
  // Asking the customer to pick while a product is already selected for them
  // is a contradiction -- and the one selected would have been Jio, a brand
  // the detection just said this number does not belong to.
  expect(selectedOperator()).toMatch(/Choose your operator/i)
}, 20_000)

it('says nothing at all when the lookup is down', async () => {
  // 503. The picker and the amount box are the fallback and always were, so
  // there is nothing here for the customer to act on.
  mockDetect.mockRejectedValue(new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'Operator lookup is unavailable right now.'))
  mount()
  const user = await typeNumber('9876543210')

  await waitFor(() => expect(mockDetect).toHaveBeenCalled(), { timeout: 3000 })
  expect(screen.queryByText(/unavailable/i)).toBeNull()

  // And the screen still works: a plan list never arrives, the box is typed in.
  await user.type(screen.getByLabelText(/Amount/i), '299')
  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('299'))
}, 20_000)

it('does not spend a vendor hit on a half-typed number', async () => {
  mount()
  await typeNumber('98765')

  await new Promise((r) => setTimeout(r, 900))
  expect(mockDetect).not.toHaveBeenCalled()
}, 20_000)

it('shows the plans the operator sells in that circle, and fills the amount', async () => {
  mount()
  const user = await typeNumber('9876543210')

  // The circle comes from the number; the operator from the picker.
  await waitFor(() => expect(mockPlans).toHaveBeenCalledWith('A', '02'), { timeout: 3000 })

  // The vendor's own headings, carried through rather than mapped -- now as
  // the tabs a customer browses with.
  expect(await screen.findByRole('tab', { name: 'Recommended Packs' })).toBeTruthy()
  expect(screen.getByRole('tab', { name: 'Truly Unlimited' })).toBeTruthy()

  // The 349 pack is filed under the second heading, so get there the way a
  // customer would. By its description, not its price: 349 is also one of the
  // quick-amount presets, and the point of this test is the plan row.
  await user.click(screen.getByRole('tab', { name: 'Truly Unlimited' }))
  await user.click(await screen.findByRole('button', { name: /Unlimited 5G/ }))
  await waitFor(() =>
    expect((screen.getByLabelText(/Amount/i) as HTMLInputElement).value).toBe('349'),
  )
  // Tapping a plan is a selection aid, not a second money path: the quote
  // route still prices it.
  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('349'))
}, 20_000)

it('re-asks for the plans of an operator the customer overrules', async () => {
  mount()
  const user = await typeNumber('9876543210')
  await waitFor(() => expect(mockPlans).toHaveBeenCalledWith('A', '02'), { timeout: 3000 })

  await user.click(screen.getByRole('button', { name: /select operator/i }))
  await user.click(await screen.findByRole('button', { name: /^Vi \(Vodafone\)$/ }))

  await waitFor(() => expect(mockPlans).toHaveBeenCalledWith('V', '02'), { timeout: 3000 })
}, 20_000)

it('shows no plan list when the vendor will not serve one', async () => {
  mockPlans.mockRejectedValue(new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'Operator lookup is unavailable right now.'))
  mount()
  await typeNumber('9876543210')

  await waitFor(() => expect(mockPlans).toHaveBeenCalled(), { timeout: 3000 })
  expect(screen.queryByText('Recommended Packs')).toBeNull()
  // The amount box is untouched by any of it.
  expect(screen.getByLabelText(/Amount/i)).toBeTruthy()
}, 20_000)

it('shows the DTH subscriber and their standing balance above the amount box', async () => {
  mockDetect.mockResolvedValue(DETECTED_DTH)
  mount('DTH')
  await typeNumber('3012763522', /Viewing card number|Subscriber ID/i)

  await waitFor(() => expect(mockDetect).toHaveBeenCalledWith('3012763522', 'DTH'), {
    timeout: 3000,
  })
  expect(await screen.findByText('MR Milind .')).toBeTruthy()
  expect(screen.getByText('₹278.25')).toBeTruthy()
  expect(screen.getByText(/With operator/i)).toBeTruthy()
}, 20_000)

it('asks for no DTH plans, because the vendor prices none', async () => {
  // `dthPlanFetch` answers a language-and-pack-count summary with no rupee
  // figure in it, so DTH keeps the amount box (round Q3).
  mockDetect.mockResolvedValue(DETECTED_DTH)
  mount('DTH')
  await typeNumber('3012763522', /Viewing card number|Subscriber ID/i)

  await waitFor(() => expect(mockDetect).toHaveBeenCalled(), { timeout: 3000 })
  await new Promise((r) => setTimeout(r, 300))
  expect(mockPlans).not.toHaveBeenCalled()
}, 20_000)

it('shows no operator until the number says which one it is', async () => {
  // Starting on whichever operator happens to be first in the table is a
  // guess presented as an answer: the customer reads "Jio" before they have
  // typed anything, and a wrong network is a recharge nobody errors on. The
  // design is explicit that detection fills the operator in and never decides
  // it (`2026-12-24-recharge-plan-api-design.md`), so there is nothing to
  // show until the number arrives.
  const user = userEvent.setup()
  mount()

  // Wait for the operator table to actually arrive before judging the picker.
  // Asserting straight after mount passes on the pre-load render, when nothing
  // is selected yet for an entirely different reason.
  await user.click(screen.getByRole('button', { name: /select operator/i }))
  expect(await screen.findByRole('button', { name: /^Jio$/ })).toBeTruthy()
  await user.keyboard('{Escape}')

  expect(selectedOperator()).toMatch(/Choose your operator/i)
  expect(selectedOperator()).not.toMatch(/Jio/)

  await typeNumber('9876543210')
  await waitFor(() => expect(selectedOperator()).toMatch(/Airtel/), { timeout: 3000 })
}, 20_000)
