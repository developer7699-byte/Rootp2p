import { expect, it } from 'vitest'
import { clampStoreQty, multiplyInr, multiplyUsdt } from './quantity-price'

it('multiplies rupee and USDT figures without dropping catalogue precision', () => {
  expect(multiplyInr('9.85', 4)).toBe('39.40')
  expect(multiplyUsdt('0.100000000000000000', 5)).toBe('0.500000000000000000')
  expect(multiplyInr('495.00', 1)).toBe('495.00')
})

it('keeps quantity inside 1 and 10', () => {
  expect(clampStoreQty(0)).toBe(1)
  expect(clampStoreQty(11)).toBe(10)
  expect(clampStoreQty(4.8)).toBe(4)
})
