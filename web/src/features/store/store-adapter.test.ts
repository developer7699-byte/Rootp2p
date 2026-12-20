import { beforeEach, expect, it, vi } from 'vitest'
import {
  buyGiftCard,
  maxDiscountPercent,
  packDiscountPercent,
  PriceChangedError,
} from './store-adapter'

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

it('sends the Idempotency-Key the caller owns, never one of its own', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { id: 'ord-1' } }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await buyGiftCard(
    { optionId: 'google-play:500.00', shownPriceInr: '495.00', shownUsdt: '5.103092783505154639' },
    'key-held-by-the-screen',
  )

  const headers = new Headers(fetchMock.mock.calls[0][1].headers)
  expect(headers.get('Idempotency-Key')).toBe('key-held-by-the-screen')
})

it('sends back the exact rupee price and USDT figures the screen showed, untouched', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: { id: 'ord-1' } }),
  })
  vi.stubGlobal('fetch', fetchMock)

  await buyGiftCard(
    { optionId: 'google-play:500.00', shownPriceInr: '495.00', shownUsdt: '5.103092783505154639' },
    'k1',
  )

  const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
  expect(body).toEqual({
    optionId: 'google-play:500.00',
    shownPriceInr: '495.00',
    shownUsdt: '5.103092783505154639',
  })
})

it('surfaces a moved price as a catchable PriceChangedError carrying the new figures', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({
      statusCode: 409,
      error: 'Conflict',
      code: 'PRICE_CHANGED',
      message:
        'The price changed while you were looking at it: this card is now ₹523.00, not ₹495.00. Nothing has been charged.',
      priceInr: '523.00',
    }),
  })
  vi.stubGlobal('fetch', fetchMock)

  expect.assertions(3)
  try {
    await buyGiftCard(
      { optionId: 'google-play:500.00', shownPriceInr: '495.00', shownUsdt: '5.103092783505154639' },
      'k1',
    )
  } catch (err) {
    expect(err).toBeInstanceOf(PriceChangedError)
    expect((err as PriceChangedError).newPriceInr).toBe('523.00')
    expect((err as PriceChangedError).newUsdt).toBeNull()
  }
})

it('computes floored customer discount % and hides zero or negative discounts', () => {
  expect(packDiscountPercent({ faceValueInr: '2500.00', priceInr: '2373.50' })).toBe(5)
  expect(packDiscountPercent({ faceValueInr: '100.00', priceInr: '71.00' })).toBe(29)
  expect(packDiscountPercent({ faceValueInr: '10.00', priceInr: '10.05' })).toBeNull()
  expect(packDiscountPercent({ faceValueInr: '100.00', priceInr: '100.00' })).toBeNull()
  expect(packDiscountPercent({ faceValueInr: '100.00', priceInr: '99.50' })).toBeNull()
  expect(packDiscountPercent({ faceValueInr: '0.00', priceInr: '0.00' })).toBeNull()
})

it('picks the highest positive discount across in-stock packs only', () => {
  expect(
    maxDiscountPercent([
      { faceValueInr: '500.00', priceInr: '450.00', inStock: false },
      { faceValueInr: '1000.00', priceInr: '950.00', inStock: true },
      { faceValueInr: '2500.00', priceInr: '2373.50', inStock: true },
      { faceValueInr: '10.00', priceInr: '10.05', inStock: true },
    ]),
  ).toBe(5)
  expect(
    maxDiscountPercent([
      { faceValueInr: '10.00', priceInr: '10.05', inStock: true },
    ]),
  ).toBeNull()
})
