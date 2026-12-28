/** Whole-card quantity for one checkout. The purchase route still buys one
 *  pack per request, so the screen places this many orders in a row. */
export const MAX_STORE_QTY = 10

export function clampStoreQty(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(MAX_STORE_QTY, Math.max(1, Math.trunc(value)))
}

function units(amount: string, scale: number): bigint {
  const neg = amount.startsWith('-')
  const raw = neg ? amount.slice(1) : amount
  const [whole = '0', frac = ''] = raw.split('.')
  const padded = (frac + '0'.repeat(scale)).slice(0, scale)
  const value =
    BigInt((whole || '0').replace(/\D/g, '') || '0') * 10n ** BigInt(scale) +
    BigInt(padded.replace(/\D/g, '') || '0')
  return neg ? -value : value
}

function fromUnits(value: bigint, scale: number): string {
  const neg = value < 0n
  const abs = neg ? -value : value
  const base = 10n ** BigInt(scale)
  const whole = abs / base
  const frac = (abs % base).toString().padStart(scale, '0')
  return `${neg ? '-' : ''}${whole}.${frac}`
}

/** INR × quantity, kept at 2 decimal places. String/BigInt only. */
export function multiplyInr(amount: string, qty: number): string {
  const count = BigInt(clampStoreQty(qty))
  return fromUnits(units(amount, 2) * count, 2)
}

/** USDT × quantity, kept at the 18 decimal places the catalogue returns. */
export function multiplyUsdt(amount: string, qty: number): string {
  const count = BigInt(clampStoreQty(qty))
  return fromUnits(units(amount, 18) * count, 18)
}
