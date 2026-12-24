import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ApiError } from '@/lib/api'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/features/recharge/recharge-adapter', async () => {
  const actual = await vi.importActual<
    typeof import('@/features/recharge/recharge-adapter')
  >('@/features/recharge/recharge-adapter')
  return {
    ...actual,
    fetchOperators: vi.fn(),
    fetchQuote: vi.fn(),
    fetchPlans: vi.fn(),
    detectOperator: vi.fn(),
    buyRecharge: vi.fn(),
    fetchRecharge: vi.fn(),
    fetchPlanCircles: vi.fn(async () => []),
    fetchRoffers: vi.fn(async () => []),
    fetchDthPlans: vi.fn(async () => ({ operatorName: 'AIRTEL DTH', packs: [] })),
  }
})

import { RechargePage } from './RechargePage'
import {
  fetchOperators,
  fetchQuote,
  fetchPlans,
  detectOperator,
  buyRecharge,
  fetchRecharge,
} from '@/features/recharge/recharge-adapter'

const mockFetchOperators = vi.mocked(fetchOperators)
const mockFetchQuote = vi.mocked(fetchQuote)
const mockFetchPlans = vi.mocked(fetchPlans)
const mockDetect = vi.mocked(detectOperator)
const mockBuyRecharge = vi.mocked(buyRecharge)
const mockFetchRecharge = vi.mocked(fetchRecharge)

/**
 * The real table from `api/src/recharge/operators.ts`, re-verified
 * byte-for-byte against the vendor's published codes on 2026-12-17.
 *
 * Six mobile codes, not four: BSNL sells two different products and Vi is
 * still two separate networks. The four hardcoded buttons this screen
 * replaces could express neither, and the failure was silent — a recharge
 * delivered to the wrong product with no error anyone sees.
 */
const MOBILE_OPERATORS = [
  { code: 'RC', name: 'Jio', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'A', name: 'Airtel', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'V', name: 'Vi (Vodafone)', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'I', name: 'Vi (Idea)', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'BT', name: 'BSNL Top-up', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
  { code: 'BR', name: 'BSNL Special Tariff', service: 'MOBILE' as const, numberLabel: 'Mobile number' },
]

const DTH_OPERATORS = [
  { code: 'ATV', name: 'Airtel Digital TV', service: 'DTH' as const, numberLabel: 'Viewing card number' },
  { code: 'STV', name: 'Sun Direct', service: 'DTH' as const, numberLabel: 'Smart card number' },
  { code: 'TTV', name: 'Tata Play', service: 'DTH' as const, numberLabel: 'Subscriber ID' },
  { code: 'VTV', name: 'Videocon d2h', service: 'DTH' as const, numberLabel: 'Customer ID' },
  { code: 'DTV', name: 'Dish TV', service: 'DTH' as const, numberLabel: 'Viewing card number' },
]

const QUOTE_299 = {
  amountInr: '299.00',
  rateInr: '91.50',
  usdtAmount: '3.267759562841530054',
  minAmountInr: '10',
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rch-1',
    serviceType: 'MOBILE' as const,
    operatorCode: 'RC',
    operatorName: 'Jio',
    circleCode: '0',
    number: '9876543210',
    amountInr: '299.00',
    rateInr: '91.50',
    usdtAmount: '3.267759562841530054',
    status: 'PENDING' as const,
    operatorRef: null,
    errorCode: null,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  }
}

beforeEach(() => {
  mockFetchOperators.mockResolvedValue({
    operators: [...MOBILE_OPERATORS, ...DTH_OPERATORS],
    circles: [{ code: '0', name: 'Unknown' }],
    minAmountInr: '10',
  })
  mockFetchQuote.mockResolvedValue(QUOTE_299)
  // Detection succeeding is the ordinary path, and the plan list needs it:
  // the operator comes from the picker but the circle comes from the number.
  mockDetect.mockResolvedValue({
    operatorCode: 'RC',
    operatorName: 'Jio',
    planCircleCode: '02',
    circleName: 'West Bengal',
  })
  mockFetchPlans.mockResolvedValue([
    {
      name: 'Recommended Packs',
      plans: [{ amountInr: '299.00', validity: '28 days', description: 'DATA : 1.5 GB/day' }],
    },
  ])
  mockBuyRecharge.mockResolvedValue(order())
  mockFetchRecharge.mockResolvedValue(order())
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

/** A number the screen accepts, so the rest of the form appears at all. */
async function enterNumber(
  user: ReturnType<typeof userEvent.setup>,
  value = '9876543210',
) {
  const field = await screen.findByLabelText(/mobile number|subscriber id|card number|customer id/i)
  if ((field as HTMLInputElement).value === value) return
  await user.clear(field)
  await user.type(field, value)
}

/**
 * The picker is a dropdown, and it only exists once the screen has a number:
 * nothing but the number field is on screen before that.
 */
async function openOperators(user: ReturnType<typeof userEvent.setup>) {
  await enterNumber(user)
  // "Change" opens the list itself. Clicking the trigger afterwards would
  // toggle it shut again.
  const change = screen.queryByRole('button', { name: /^Change$/ })
  if (change) {
    await user.click(change)
    return
  }
  await user.click(await screen.findByRole('button', { name: /select operator/i }))
}

/** Open the picker and choose one. */
async function chooseOperator(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp,
) {
  await openOperators(user)
  await user.click(await screen.findByRole('button', { name }))
}

/** Fill in a valid recharge and submit it. */
async function payFor(number: string) {
  const user = userEvent.setup()
  await enterNumber(user, number)
  await chooseOperator(user, /^Jio$/)
  // Mobile has no amount box any more: the plan is the amount.
  await user.click(await screen.findByRole('button', { name: /^\u20b9299/ }))
  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalled())
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Pay$/i })).toBeEnabled(),
  )
  await user.click(screen.getByRole('button', { name: /^Pay$/i }))
}

it('builds the operator picker from the server, not a hardcoded list', async () => {
  const user = userEvent.setup()
  mount('MOBILE')
  await openOperators(user)

  // All six mobile codes, including the two pairs a four-button picker cannot
  // express.
  expect(await screen.findByRole('button', { name: /^Jio$/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^Airtel$/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Vi \(Vodafone\)/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Vi \(Idea\)/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /BSNL Top-up/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /BSNL Special Tariff/ })).toBeInTheDocument()
})

it('shows only DTH operators on the DTH route', async () => {
  const user = userEvent.setup()
  mount('DTH')
  await openOperators(user)

  expect(await screen.findByRole('button', { name: /Tata Play/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Dish TV/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Jio$/ })).not.toBeInTheDocument()
})

it('labels the number field from the selected operator, never a word of its own', async () => {
  // Every DTH brand names its identifier differently. "DTH number" is wrong
  // for all five.
  const user = userEvent.setup()
  mount('DTH')

  await chooseOperator(user, /Tata Play/)
  expect(screen.getByLabelText(/Subscriber ID/i)).toBeInTheDocument()

  await chooseOperator(user, /Sun Direct/)
  expect(screen.getByLabelText(/Smart card number/i)).toBeInTheDocument()

  await chooseOperator(user, /Videocon d2h/)
  expect(screen.getByLabelText(/Customer ID/i)).toBeInTheDocument()
})

it('prints the USDT figure the server computed, without recomputing it', async () => {
  const user = userEvent.setup()
  mount('MOBILE')

  await enterNumber(user)
  await user.click(await screen.findByRole('button', { name: /^\u20b9299/ }))

  // The amount is debounced before it is quoted; wait on the call rather
  // than on a clock.
  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('299'))

  // 3.26, not 3.27: `dp2` truncates the server's 18-dp string by slicing
  // characters off it, which is the only way to shorten a money string
  // without parsing it into a number. Rounding would mean arithmetic, and
  // every other screen in this app truncates the same way.
  expect(await screen.findByText(/3\.26/)).toBeInTheDocument()
  expect(screen.getByText(/91\.50/)).toBeInTheDocument()
})

it('asks the server for the quote rather than dividing the amount itself', async () => {
  const user = userEvent.setup()
  mount('MOBILE')

  await enterNumber(user)
  await user.click(await screen.findByRole('button', { name: /^\u20b9299/ }))

  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('299'))
})

it('disables pay and says why when pricing is unavailable', async () => {
  const user = userEvent.setup()
  mockFetchQuote.mockRejectedValue(new Error('Pricing is unavailable'))
  mount('MOBILE')

  await enterNumber(user)
  await user.click(await screen.findByRole('button', { name: /^\u20b9299/ }))

  await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledWith('299'))

  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Pay$/i })).toBeDisabled(),
  )
  expect(await screen.findByText(/pricing is unavailable/i)).toBeInTheDocument()
})

it('refuses an amount below the vendor floor before anything is sent', async () => {
  // DTH, because that is where a free-text amount still exists: mobile pays
  // by plan, and the vendor's catalogue cannot offer a sub-floor price.
  const user = userEvent.setup()
  mount('DTH')

  await enterNumber(user, '1234567890')
  await chooseOperator(user, /Sun Direct/)
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), '5')

  expect(screen.getByRole('button', { name: /^Pay$/i })).toBeDisabled()
  expect(mockBuyRecharge).not.toHaveBeenCalled()
})

it('refuses a mobile number that is not ten digits', async () => {
  const user = userEvent.setup()
  mount('MOBILE')

  await user.type(await screen.findByLabelText(/Mobile number/i), '98765')

  // A half-typed number buys nothing because there is nothing to buy with:
  // the screen holds the operator, the plans and Pay back until the number
  // is one the vendor could actually accept.
  expect(await screen.findByText(/valid 10-digit/i)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /select operator/i })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Pay$/i })).toBeNull()
  expect(mockBuyRecharge).not.toHaveBeenCalled()
})

it('accepts a DTH identifier the brand issues in its own length', async () => {
  // Loose on purpose: the five brands issue different lengths and the brand
  // is the authority, not us.
  const user = userEvent.setup()
  mount('DTH')

  await chooseOperator(user, /Tata Play/)
  await user.clear(screen.getByLabelText(/Subscriber ID/i))
  await user.type(screen.getByLabelText(/Subscriber ID/i), '30001234')
  await user.clear(screen.getByLabelText(/Amount/i))
  await user.type(screen.getByLabelText(/Amount/i), '299')

  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Pay/i })).toBeEnabled(),
  )
})

it('sends the server figure back untouched, and no circle code', async () => {
  mount('MOBILE')
  await payFor('9876543210')

  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalled())
  const [input] = mockBuyRecharge.mock.calls[0]
  expect(input.shownUsdt).toBe(QUOTE_299.usdtAmount)
  expect(input.operatorCode).toBe('RC')
  expect(input).not.toHaveProperty('circleCode')
})

it('rotates the idempotency key when the number is corrected', async () => {
  // The one that matters. A customer who mistypes a number, pays, then
  // corrects it must not replay the first intent — that would debit again for
  // a recharge sent to the wrong phone.
  const user = userEvent.setup()
  mount('MOBILE')

  await payFor('9876543210')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(1))
  const firstKey = mockBuyRecharge.mock.calls[0][1]

  // Back to the form, correct the number, pay again.
  await user.click(await screen.findByRole('button', { name: /another recharge/i }))
  await payFor('9876543299')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(2))

  expect(mockBuyRecharge.mock.calls[1][1]).not.toBe(firstKey)
})

it('reuses the key when the identical intent is retried after a failure', async () => {
  // The mirror of the above: a POST that timed out in flight may already have
  // locked the customer's USDT, so the retry must carry the same key or it
  // becomes a second recharge.
  const user = userEvent.setup()
  mockBuyRecharge.mockRejectedValueOnce(new Error('network died'))
  mount('MOBILE')

  await payFor('9876543210')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(1))
  const firstKey = mockBuyRecharge.mock.calls[0][1]

  await user.click(await screen.findByRole('button', { name: /Pay/i }))
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(2))

  expect(mockBuyRecharge.mock.calls[1][1]).toBe(firstKey)
})

/**
 * The receipt — what a customer looks at while the operator decides.
 *
 * `RechargeReceipt` was implemented alongside the form, because the form's own
 * idempotency-key test needs the form→receipt→"make another recharge" path to
 * exist. These tests therefore pin behaviour that already works rather than
 * driving it into being; each one names the production change that would make
 * it fail, so none of them is merely describing whatever the code happens to
 * do.
 */

/** Place a recharge and land on the receipt, with the server reporting
 *  `status` on read-back. */
async function receiptFor(status: string, overrides: Record<string, unknown> = {}) {
  mockBuyRecharge.mockResolvedValue(order({ status: 'PENDING' }))
  mockFetchRecharge.mockResolvedValue(order({ status, ...overrides }))
  mount('MOBILE')
  await payFor('9876543210')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalled())
}

it('names the held funds while the recharge is pending', async () => {
  // Fails if the receipt stops saying the money is held — which is the whole
  // point of this screen. The USDT has left the spendable balance and has not
  // been spent; a receipt silent about that reads as money gone missing.
  await receiptFor('PENDING')

  expect(await screen.findByText(/3\.26 USDT is held/i)).toBeInTheDocument()
  expect(screen.getByText(/few minutes/i)).toBeInTheDocument()
})

it('lets the customer leave while it is still pending', async () => {
  // Fails if the receipt ever becomes a blocking modal. The wait runs to
  // minutes and the worst available outcome is a customer who believes it
  // broke and recharges a second time.
  await receiptFor('PENDING')

  expect(
    await screen.findByRole('link', { name: /view my recharges/i }),
  ).toBeInTheDocument()
  expect(screen.getByText(/can leave this screen/i)).toBeInTheDocument()
})

it('shows the operator reference once the recharge lands', async () => {
  // Fails if `operatorRef` stops being rendered on success — the only proof a
  // customer has that the operator accepted it.
  await receiptFor('COMPLETED', { operatorRef: 'SBXAD53910259' })

  expect(await screen.findByText(/successful/i)).toBeInTheDocument()
  expect(screen.getByText(/SBXAD53910259/)).toBeInTheDocument()
})

it('states the refund on failure, and never the vendor reason', async () => {
  // Fails if the screen starts rendering `operatorRef` on a failure. The
  // vendor overloads that field with its own reasons — `Low Balance`,
  // `Invalid IP` — which name our float and our infrastructure. The server
  // withholds it; this asserts the screen does not reintroduce it.
  await receiptFor('FAILED', {
    errorCode: 'OPERATOR_REJECTED',
    operatorRef: 'Low Balance',
  })

  expect(await screen.findByText(/refunded/i)).toBeInTheDocument()
  expect(screen.getByText(/OPERATOR_REJECTED/)).toBeInTheDocument()
  expect(screen.queryByText(/Low Balance/)).not.toBeInTheDocument()
})

it('holds, rather than refunds, when an order is under manual review', async () => {
  // Fails if MANUAL_REVIEW starts claiming a refund. The funds stay locked
  // pending a human, and telling the customer they have their money back
  // would be false.
  await receiptFor('MANUAL_REVIEW')

  expect(await screen.findByText(/being checked/i)).toBeInTheDocument()
  expect(screen.getByText(/stays held/i)).toBeInTheDocument()
  expect(screen.queryByText(/refunded/i)).not.toBeInTheDocument()
})

it('stops polling once the order is settled', async () => {
  // Fails if `refetchInterval` stops returning false on a terminal status —
  // an unbounded 3-second poll against a row that can no longer change.
  await receiptFor('COMPLETED', { operatorRef: 'SBX1' })
  await screen.findByText(/successful/i)

  const callsOnceSettled = mockFetchRecharge.mock.calls.length
  await new Promise((r) => setTimeout(r, 3500))

  expect(mockFetchRecharge.mock.calls.length).toBe(callsOnceSettled)
}, 10000)

it('shows a not-found state rather than polling an order it cannot read', async () => {
  // Fails if a 404 leaves the receipt spinning. Someone else's id answers 404
  // by design — the row carries a phone number, so a 403 would confirm the id
  // exists — and the screen has to render that rather than retry forever.
  // A real 404, which is what the route answers — a bare Error would not
  // distinguish "gone" from "the read failed", and the screen now does.
  mockBuyRecharge.mockResolvedValue(order({ status: 'PENDING' }))
  mockFetchRecharge.mockRejectedValue(
    new ApiError(404, 'NOT_FOUND', 'That recharge does not exist.'),
  )
  mount('MOBILE')
  await payFor('9876543210')

  expect(await screen.findByText(/does not exist/i)).toBeInTheDocument()
})

it('rotates the idempotency key after a purchase resolves, so an identical repeat is a new recharge', async () => {
  // The flow a customer actually has: top up ₹299 on a number, then top up
  // the SAME number by the SAME amount again — a second month's credit, a
  // second person's phone. Rotating only on a changed intent sends the first
  // key again, `RechargeService.buy` replays it, and the receipt renders the
  // FIRST order as a fresh success. No second recharge is placed, no second
  // debit happens, and nothing tells the customer.
  const user = userEvent.setup()
  mount('MOBILE')

  await payFor('9876543210')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(1))
  const firstKey = mockBuyRecharge.mock.calls[0][1]

  await user.click(await screen.findByRole('button', { name: /another recharge/i }))
  await payFor('9876543210')
  await waitFor(() => expect(mockBuyRecharge).toHaveBeenCalledTimes(2))

  expect(mockBuyRecharge.mock.calls[1][1]).not.toBe(firstKey)
})

it('does not call a transient failure a missing recharge', async () => {
  // The worst sentence this screen can show. A 503 or a dropped connection
  // seconds after the customer's USDT was locked must not tell them the
  // recharge they just paid for does not exist — their money is held and the
  // order is fine; it is the read that failed.
  mockBuyRecharge.mockResolvedValue(order({ status: 'PENDING' }))
  mockFetchRecharge.mockRejectedValue(
    new ApiError(503, 'SERVICE_UNAVAILABLE', 'Pricing is unavailable'),
  )
  mount('MOBILE')
  await payFor('9876543210')

  expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument()
  expect(screen.queryByText(/does not exist/i)).not.toBeInTheDocument()
})

it('stops polling an order it cannot read', async () => {
  // react-query keeps the last good `data` on error, and `initialData` is the
  // PENDING order — so a status-driven interval keeps firing against a failing
  // read forever. The interval has to consider the error state, not just the
  // retained status.
  mockBuyRecharge.mockResolvedValue(order({ status: 'PENDING' }))
  mockFetchRecharge.mockRejectedValue(
    new ApiError(404, 'NOT_FOUND', 'That recharge does not exist.'),
  )
  mount('MOBILE')
  await payFor('9876543210')
  await screen.findByText(/does not exist/i)

  const callsAtError = mockFetchRecharge.mock.calls.length
  await new Promise((r) => setTimeout(r, 7000))

  expect(mockFetchRecharge.mock.calls.length).toBe(callsAtError)
}, 15000)
