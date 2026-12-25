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
    fetchPlanCircles: vi.fn(async () => []),
    fetchRoffers: vi.fn(async () => []),
    fetchDthPlans: vi.fn(async () => ({ operatorName: 'AIRTEL DTH', packs: [] })),
  }
})

import { RechargePage } from './RechargePage'
import {
  detectOperator,
  fetchDthPlans,
  fetchOperators,
  fetchPlanCircles,
  fetchPlans,
  fetchQuote,
  fetchRoffers,
} from '@/features/recharge/recharge-adapter'

const mockFetchOperators = vi.mocked(fetchOperators)
const mockFetchQuote = vi.mocked(fetchQuote)
const mockDetect = vi.mocked(detectOperator)
const mockPlans = vi.mocked(fetchPlans)
const mockCircles = vi.mocked(fetchPlanCircles)
const mockOffers = vi.mocked(fetchRoffers)
const mockDthPlans = vi.mocked(fetchDthPlans)

const MOBILE_OPERATORS = [
  { code: 'RC', name: 'Jio', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { supportsROffer: true, code: 'A', name: 'Airtel', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { supportsROffer: true, code: 'V', name: 'Vi (Vodafone)', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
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
  // Masked by the API at the vendor boundary — see `api/src/recharge/pii.ts`.
  subscriberName: 'Milind',
  balanceInr: '278.25',
  registeredMobile: 'XXXXXXX514',
  monthlyRentInr: '168.00',
  nextRechargeDate: '2026-10-26',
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
  mockCircles.mockResolvedValue([{ code: '02', name: 'PUNJAB' }])
  mockOffers.mockResolvedValue([{ priceInr: '29.00', text: '2GB data' }])
  mockDthPlans.mockResolvedValue({
    operatorName: 'AIRTEL DTH',
    packs: [
      {
        language: 'Hindi',
        packCount: '1',
        packs: [
          {
            name: 'Hindi Family Kids Sports HD',
            channels: '100 Channels',
            hdChannels: '1 HD Channels',
            pricing: [
              { amountInr: '449.00', duration: '1 Months' },
              { amountInr: '2449.00', duration: '6 Months' },
            ],
          },
        ],
      },
    ],
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function mount(service: 'MOBILE' | 'DTH' = 'MOBILE') {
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
  await user.type(await screen.findByLabelText(label), value)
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
  expect(screen.queryByRole('group', { name: /selected operator/i })).toBeNull()

  await typeNumber('9876543210')

  await waitFor(() => expect(mockDetect).toHaveBeenCalledWith('9876543210', 'MOBILE'), {
    timeout: 3000,
  })
  await waitFor(() => expect(selectedOperator()).toMatch(/Airtel/), { timeout: 3000 })
  // The brand, the number and the circle live on the operator card now, with
  // a tick marking that the vendor named the brand rather than the customer.
  expect(await screen.findByText(/9876543210 · Punjab/)).toBeTruthy()
  expect(screen.getByLabelText(/Detected from this number/i)).toBeTruthy()
}, 20_000)

it('leaves a hand-picked operator alone when a detection arrives after it', async () => {
  /**
   * The customer has the last word (round
   * `recharge-plans-and-operator-detect-2026-12-17` Q2). Number portability
   * means detection is occasionally wrong, and a wrong operator is a
   * recharge delivered to the wrong network with no error from anyone.
   */
  let finishDetect: (value: typeof DETECTED_AIRTEL) => void = () => {}
  mockDetect.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishDetect = resolve
      }),
  )
  mount()
  const user = userEvent.setup()

  await user.type(await screen.findByLabelText(/Mobile number/i), '9876543210')
  await user.click(await screen.findByRole('button', { name: /select operator/i }))
  await user.click(await screen.findByRole('button', { name: /^BSNL Top-up$/ }))

  await waitFor(() => expect(mockDetect).toHaveBeenCalled(), { timeout: 3000 })
  finishDetect(DETECTED_AIRTEL)

  // The detection still shows, as information. It does not move the picker.
  expect((await screen.findAllByText(/Punjab/)).length).toBeGreaterThan(0)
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
  await user.click(await screen.findByRole('button', { name: /select operator/i }))
  await user.click(await screen.findByRole('button', { name: /^Airtel$/ }))
  await user.type(await screen.findByLabelText(/Amount/i), '299')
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
  expect(await screen.findByRole('heading', { name: /Confirm recharge/i })).toBeTruthy()
  expect(screen.getAllByText('₹349').length).toBeGreaterThan(0)
  // Tapping a plan is a selection aid, not a second money path: the quote
  // route still prices it.
  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('349'))
}, 20_000)

it('re-asks for the plans of an operator the customer overrules', async () => {
  mount()
  const user = await typeNumber('9876543210')
  await waitFor(() => expect(mockPlans).toHaveBeenCalledWith('A', '02'), { timeout: 3000 })

  await user.click(await screen.findByRole('button', { name: /^Change$/ }))
  await user.click(await screen.findByRole('button', { name: /^Vi \(Vodafone\)$/ }))

  await waitFor(() => expect(mockPlans).toHaveBeenCalledWith('V', '02'), { timeout: 3000 })
}, 20_000)

it('shows no plan list when the vendor will not serve one', async () => {
  mockPlans.mockRejectedValue(new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'Operator lookup is unavailable right now.'))
  mount()
  await typeNumber('9876543210')

  await waitFor(() => expect(mockPlans).toHaveBeenCalled(), { timeout: 3000 })
  expect(screen.queryByText('Recommended Packs')).toBeNull()
  // The amount box comes back when the list does not, so the recharge can
  // still be paid.
  expect(await screen.findByLabelText(/Amount/i)).toBeTruthy()
}, 20_000)

it('shows the DTH subscriber and their standing balance above the amount box', async () => {
  mockDetect.mockResolvedValue(DETECTED_DTH)
  mount('DTH')
  await typeNumber('3012763522', /Viewing card number|Subscriber ID/i)

  await waitFor(() => expect(mockDetect).toHaveBeenCalledWith('3012763522', 'DTH'), {
    timeout: 3000,
  })
  expect(await screen.findByText('Milind')).toBeTruthy()
  expect(screen.getByText('₹278.25')).toBeTruthy()
  expect(screen.getByText(/With operator/i)).toBeTruthy()
}, 20_000)

it('offers DTH packs at the prices the live host returns', async () => {
  // Round Q3 recorded that `dthPlanFetch` prices nothing. That was read off
  // the sandbox; probed live on 2026-12-25 it carries a `PricingList`, so the
  // DTH screen gets a priced catalogue and keeps the amount box beside it.
  mockDetect.mockResolvedValue(DETECTED_DTH)
  mount('DTH')
  await typeNumber('3012763522', /Viewing card number|Subscriber ID/i)

  await waitFor(() => expect(mockDetect).toHaveBeenCalled(), { timeout: 3000 })
  expect(await screen.findByText(/Hindi Family Kids Sports HD/)).toBeTruthy()
  // Anchored: a bare /449/ also matches the 2449 six-month price.
  expect(screen.getByRole('button', { name: /^\u20B9449\.00/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /^\u20B92449\.00/ })).toBeTruthy()
  expect(screen.getByLabelText(/Recharge Amount/i)).toBeTruthy()
  // The prepaid plan endpoint is still mobile-only.
  expect(mockPlans).not.toHaveBeenCalled()
  expect(mockDthPlans).toHaveBeenCalledWith('ATV')
}, 20_000)

it('checks special offers only when its tab is opened', async () => {
  // The lookup is billed per number and cannot be cached across customers, so
  // it must not fire on render. The tab exists from the start; opening it is
  // what asks (round `a1plan-full-surface-2026-12-25` Q2).
  mount()
  const user = await typeNumber('9876543210')
  await waitFor(() => expect(selectedOperator()).toMatch(/Airtel/), { timeout: 3000 })

  const tab = await screen.findByRole('tab', { name: /Special for you/i })
  expect(mockOffers).not.toHaveBeenCalled()

  // The list opens on the vendor's first heading, not on the billed tab.
  expect(tab.getAttribute('aria-selected')).toBe('false')

  await user.click(tab)
  await waitFor(() => expect(mockOffers).toHaveBeenCalledWith('A', '9876543210'))
  // The offer renders through the same card as a vendor plan, so the price
  // is the dependable assertion: the description is parsed into facts.
  expect(await screen.findByText(/\u20B929\b/)).toBeTruthy()
  expect(mockOffers).toHaveBeenCalledTimes(1)
}, 20_000)

it('keeps the special tab away from a brand the vendor will not check', async () => {
  mockDetect.mockResolvedValue({
    operatorCode: 'RC',
    operatorName: 'Reliance Jio Infocomm Limited',
    planCircleCode: '96',
    circleName: 'Haryana',
  })
  mount()
  await typeNumber('9000000001')
  await waitFor(() => expect(selectedOperator()).toMatch(/Jio/), { timeout: 3000 })

  expect(screen.queryByRole('tab', { name: /Special for you/i })).toBeNull()
  expect(mockOffers).not.toHaveBeenCalled()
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
  expect(screen.queryByRole('button', { name: /select operator/i })).toBeNull()
  expect(screen.queryByRole('group', { name: /selected operator/i })).toBeNull()

  await typeNumber('9876543210')
  await waitFor(() => expect(selectedOperator()).toMatch(/Airtel/), { timeout: 3000 })
}, 20_000)
