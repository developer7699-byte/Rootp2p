import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

// Spread the real module so `ApiError` stays the real class — only `api`
// itself is a mock, same pattern as merchant-feed.test.tsx.
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  api: vi.fn(),
}))

/**
 * The camera is the primary flow now (round `qr-scan-primary-2026-12-26`),
 * so every render of the scan page starts one. jsdom has no camera, so the
 * reader is a stub here: `decode` stands in for `decodeFromVideoDevice`,
 * and a test drives a scan by calling the callback it was handed.
 */
const camera = vi.hoisted(() => ({
  decode: vi.fn(),
  stop: vi.fn(),
}))

vi.mock('@zxing/browser', () => ({
  BrowserQRCodeReader: class {
    decodeFromVideoDevice = camera.decode
  },
}))

import { QrPayScanPage } from './QrPayScanPage'
import { QrPayConfirmPage } from './QrPayConfirmPage'
import { api, ApiError } from '@/lib/api'
import type { ResolvedPayee } from './pay-adapter'

const mockApi = vi.mocked(api)

const FORBIDDEN = /sell|escrow|merchant|order book/i

const resolved: ResolvedPayee = {
  vpa: 'shop@okaxis',
  payeeName: 'Chai Point',
  verifiedName: 'CHAI POINT PRIVATE LIMITED',
  amountInr: null,
}

function renderFlow(initialEntries: unknown[] = ['/customer/pay/scan']) {
  return render(
    <MemoryRouter initialEntries={initialEntries as never}>
      <Routes>
        <Route path="/customer/pay/scan" element={<QrPayScanPage />} />
        <Route path="/customer/pay/confirm" element={<QrPayConfirmPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

const payeeCalls = () => mockApi.mock.calls.filter(([p]) => p === '/pay/payee')
const paymentCalls = () => mockApi.mock.calls.filter(([p]) => p === '/pay/payments')

/** The paste field lives behind the header icon now — open it first. */
async function openPasteSheet() {
  await userEvent.click(screen.getByRole('button', { name: /enter upi id manually/i }))
}

/** Hand the page a decoded QR, the way a real reader would. */
function scan(payload: string) {
  const onResult = camera.decode.mock.calls[0][2] as (r: { getText: () => string }) => void
  onResult({ getText: () => payload })
}

beforeEach(() => {
  vi.clearAllMocks()
  // A camera that starts and then waits for something to come into frame.
  camera.decode.mockResolvedValue({ stop: camera.stop })
})
afterEach(cleanup)

it('posts a scanned payload to /pay/payee and renders the VERIFIED name, never the QR sticker claim alone', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/pay/payee') return resolved as never
    throw new Error(`unexpected call ${path}`)
  })
  renderFlow()

  await openPasteSheet()
  await userEvent.type(
    screen.getByLabelText(/paste the qr text/i),
    'upi://pay?pa=shop@okaxis&pn=Chai%20Point',
  )
  await userEvent.click(screen.getByRole('button', { name: /continue/i }))

  await waitFor(() => expect(payeeCalls()).toHaveLength(1))
  const [path, init] = payeeCalls()[0]
  expect(path).toBe('/pay/payee')
  expect(JSON.parse((init as RequestInit).body as string)).toEqual({
    payload: 'upi://pay?pa=shop@okaxis&pn=Chai%20Point',
  })

  // The bank's verified name, not the QR's own claim, is what lands on the
  // confirm screen.
  expect(await screen.findByText('CHAI POINT PRIVATE LIMITED')).toBeInTheDocument()
  expect(document.body.textContent).not.toMatch(FORBIDDEN)
})

it('a verifier outage renders the block message and offers no way to continue', async () => {
  mockApi.mockImplementation(async () => {
    throw new ApiError(503, 'VERIFIER_UNAVAILABLE', "We can't verify this UPI ID right now. Please try again shortly.")
  })
  renderFlow()

  await openPasteSheet()
  await userEvent.type(screen.getByLabelText(/paste the qr text/i), 'upi://pay?pa=shop@okaxis')
  await userEvent.click(screen.getByRole('button', { name: /continue/i }))

  expect(await screen.findByRole('alert')).toHaveTextContent(/can't verify this upi id right now/i)
  // The 503-specific block copy — this is what makes an outage different
  // from an ordinary refusal, not just the absence of a bypass button.
  expect(screen.getByText(/try again in a little while/i)).toBeInTheDocument()
  // Blocked means blocked: nothing on screen lets the customer proceed to
  // pay without a successful verification.
  expect(screen.queryByLabelText(/amount \(inr\)/i)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^pay /i })).not.toBeInTheDocument()
  expect(document.body.textContent).not.toMatch(FORBIDDEN)
})

it('an ordinary (non-outage) refusal from the payee check does not show the outage-specific block copy', async () => {
  mockApi.mockImplementation(async () => {
    throw new ApiError(400, 'BAD_REQUEST', 'That UPI ID could not be verified.')
  })
  renderFlow()

  await openPasteSheet()
  await userEvent.type(screen.getByLabelText(/paste the qr text/i), 'upi://pay?pa=not-a-vpa')
  await userEvent.click(screen.getByRole('button', { name: /continue/i }))

  expect(await screen.findByRole('alert')).toHaveTextContent(/could not be verified/i)
  expect(screen.queryByText(/try again in a little while/i)).not.toBeInTheDocument()
})

it('below the floor, the refusal renders in the server\'s words and no payment is created', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/pay/payments') {
      throw new ApiError(400, 'BAD_REQUEST', 'Pay at least ₹100 to use this.')
    }
    throw new Error(`unexpected call ${path}`)
  })
  renderFlow([{ pathname: '/customer/pay/confirm', state: { resolved } }])

  await userEvent.type(screen.getByLabelText(/amount \(inr\)/i), '50')
  await userEvent.click(screen.getByRole('button', { name: /^pay /i }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Pay at least ₹100 to use this.')
  expect(paymentCalls()).toHaveLength(1)
  expect(screen.queryByText(/^paid$/i)).not.toBeInTheDocument()
  expect(document.body.textContent).not.toMatch(FORBIDDEN)
})

it('confirming posts to /pay/payments with an Idempotency-Key and sends the evidence tick', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/pay/payments') {
      return {
        id: 'pay-1',
        displayId: 'QR-1',
        status: 'AWAITING_MERCHANT',
        payeeName: resolved.verifiedName,
        vpa: resolved.vpa,
        amountInr: '500',
        usdtAmount: '5.5',
      } as never
    }
    throw new Error(`unexpected call ${path}`)
  })
  renderFlow([{ pathname: '/customer/pay/confirm', state: { resolved } }])

  await userEvent.type(screen.getByLabelText(/amount \(inr\)/i), '500')
  await userEvent.click(screen.getByLabelText(/i need proof of payment/i))
  await userEvent.click(screen.getByRole('button', { name: /^pay /i }))

  await waitFor(() => expect(paymentCalls()).toHaveLength(1))
  const [, init] = paymentCalls()[0]
  const req = init as RequestInit
  expect((req.headers as Record<string, string>)['Idempotency-Key']).toEqual(expect.any(String))
  expect(JSON.parse(req.body as string)).toEqual({
    vpa: resolved.vpa,
    amountInr: '500',
    evidenceRequired: true,
  })
  expect(await screen.findByText('₹500')).toBeInTheDocument()
  expect(document.body.textContent).not.toMatch(FORBIDDEN)
})

it('without a scanned payee, the confirm screen sends the customer back to scan rather than guessing', () => {
  renderFlow([{ pathname: '/customer/pay/confirm', state: null }])
  expect(screen.getByText(/scan a qr to continue/i)).toBeInTheDocument()
  expect(document.body.textContent).not.toMatch(FORBIDDEN)
})

/* -------------------------------------------------------------------------
 * Round `qr-scan-primary-2026-12-26`: scan is the primary flow. The page IS
 * the scanner — the camera starts on open, the paste field hides behind an
 * icon, and a camera that cannot start never leaves the customer stuck.
 * ---------------------------------------------------------------------- */

it('opens straight into a live camera, with no field to paste into on screen', async () => {
  mockApi.mockResolvedValue(resolved as never)
  renderFlow()

  await waitFor(() => expect(camera.decode).toHaveBeenCalledTimes(1))
  expect(screen.queryByLabelText(/paste the qr text/i)).not.toBeInTheDocument()
})

it('a scanned QR resolves the shop without anyone typing anything', async () => {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/pay/payee') return resolved as never
    throw new Error(`unexpected call ${path}`)
  })
  renderFlow()
  await waitFor(() => expect(camera.decode).toHaveBeenCalled())

  scan('upi://pay?pa=shop@okaxis&pn=Chai%20Point&mc=5411')

  await waitFor(() => expect(payeeCalls()).toHaveLength(1))
  expect(JSON.parse((payeeCalls()[0][1] as RequestInit).body as string)).toEqual({
    payload: 'upi://pay?pa=shop@okaxis&pn=Chai%20Point&mc=5411',
  })
  expect(await screen.findByText('CHAI POINT PRIVATE LIMITED')).toBeInTheDocument()
})

it('when the camera cannot start, the error itself offers the way to type the UPI ID', async () => {
  camera.decode.mockRejectedValue(new Error('NotAllowedError'))
  mockApi.mockResolvedValue(resolved as never)
  renderFlow()

  expect(await screen.findByText(/camera access is not available/i)).toBeInTheDocument()
  // Not a dead end: the error carries its own way forward, and it opens the
  // same sheet the header icon opens.
  await userEvent.click(screen.getByRole('button', { name: /enter upi id instead/i }))
  expect(screen.getByLabelText(/paste the qr text/i)).toBeInTheDocument()
})

it('carries the scanned payload through to the payment, so the merchant can be shown the shop’s own QR', async () => {
  const payload = 'upi://pay?pa=shop@okaxis&pn=Chai%20Point&mc=5411&tr=TR1&sign=S'
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/pay/payee') return resolved as never
    if (path === '/pay/payments') {
      return {
        id: 'pay-1',
        displayId: 'QR-1',
        status: 'AWAITING_MERCHANT',
        payeeName: resolved.verifiedName,
        vpa: resolved.vpa,
        amountInr: '500',
        usdtAmount: '5.5',
      } as never
    }
    throw new Error(`unexpected call ${path}`)
  })
  renderFlow()
  await waitFor(() => expect(camera.decode).toHaveBeenCalled())

  scan(payload)
  await userEvent.type(await screen.findByLabelText(/amount \(inr\)/i), '500')
  await userEvent.click(screen.getByRole('button', { name: /^pay /i }))

  await waitFor(() => expect(paymentCalls()).toHaveLength(1))
  expect(JSON.parse((paymentCalls()[0][1] as RequestInit).body as string)).toEqual({
    vpa: resolved.vpa,
    amountInr: '500',
    evidenceRequired: false,
    payload,
  })
})

it('a pasted QR text travels as the payload too — it is the same bytes', async () => {
  const pasted = 'upi://pay?pa=shop@okaxis&pn=Chai%20Point&mc=5411'
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/pay/payee') return resolved as never
    if (path === '/pay/payments') {
      return {
        id: 'pay-2',
        displayId: 'QR-2',
        status: 'AWAITING_MERCHANT',
        payeeName: resolved.verifiedName,
        vpa: resolved.vpa,
        amountInr: '300',
        usdtAmount: '3.3',
      } as never
    }
    throw new Error(`unexpected call ${path}`)
  })
  renderFlow()
  await waitFor(() => expect(camera.decode).toHaveBeenCalled())

  await openPasteSheet()
  await userEvent.type(screen.getByLabelText(/paste the qr text/i), pasted)
  await userEvent.click(screen.getByRole('button', { name: /continue/i }))

  await userEvent.type(await screen.findByLabelText(/amount \(inr\)/i), '300')
  await userEvent.click(screen.getByRole('button', { name: /^pay /i }))

  await waitFor(() => expect(paymentCalls()).toHaveLength(1))
  expect(JSON.parse((paymentCalls()[0][1] as RequestInit).body as string)).toEqual({
    vpa: resolved.vpa,
    amountInr: '300',
    evidenceRequired: false,
    payload: pasted,
  })
})
