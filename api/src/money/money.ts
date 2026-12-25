import { Decimal as BaseDecimal } from 'decimal.js';

/**
 * v1 money primitives (PRD §5.1).
 *
 * A private Decimal constructor, so configuring it cannot disturb the global
 * one. Precision is deliberately far above the column scale: intermediate
 * products (a rate multiplied by a quantity) need headroom, and only the
 * boundary rounds.
 */
export const Decimal = BaseDecimal.clone({
  precision: 60,
  toExpNeg: -40,
  toExpPos: 40,
});
export type Decimal = InstanceType<typeof Decimal>;

/** NUMERIC(38,18): 18 fractional digits, leaving 20 for the integer part. */
const USDT_SCALE = 18;
const USDT_INTEGER_DIGITS = 20;

/** NUMERIC(20,2): 2 fractional digits, leaving 18 for the integer part. */
const INR_SCALE = 2;
const INR_INTEGER_DIGITS = 18;

function parse(
  value: string | Decimal,
  scale: number,
  integerDigits: number,
  label: string,
): Decimal {
  const dec =
    value instanceof BaseDecimal
      ? new Decimal(value.toFixed())
      : new Decimal(value);

  if (!dec.isFinite()) {
    throw new RangeError(
      `${label} must be a finite amount, received "${String(value)}".`,
    );
  }
  if (dec.decimalPlaces() > scale) {
    throw new RangeError(
      `${label} carries more precision than NUMERIC(${integerDigits + scale},${scale}) can hold: ` +
        `"${dec.toFixed()}" has ${dec.decimalPlaces()} decimal places, the limit is ${scale}.`,
    );
  }
  if (dec.abs().truncated().precision(true) > integerDigits) {
    throw new RangeError(
      `${label} is out of range for NUMERIC(${integerDigits + scale},${scale}): ` +
        `"${dec.toFixed()}" exceeds ${integerDigits} integer digits.`,
    );
  }
  return dec;
}

/** Parse a USDT amount, rejecting anything NUMERIC(38,18) cannot hold exactly. */
export function usdt(value: string | Decimal): Decimal {
  return parse(value, USDT_SCALE, USDT_INTEGER_DIGITS, 'USDT amount');
}

/** Parse an INR amount, rejecting anything NUMERIC(20,2) cannot hold exactly. */
export function inr(value: string | Decimal): Decimal {
  return parse(value, INR_SCALE, INR_INTEGER_DIGITS, 'INR amount');
}

/** Money crosses the application boundary as a string, never a number. */
export function usdtString(value: Decimal): string {
  return value.toFixed(USDT_SCALE);
}

export function inrString(value: Decimal): string {
  return value.toFixed(INR_SCALE);
}

/**
 * A USDT figure for a shortfall sentence, at two decimal places.
 *
 * Eighteen decimals is what the ledger stores and what NUMERIC(38,18)
 * requires; it is not something to put in front of a person. `have
 * 0.032948902865925817, need 3.064466536845341805` is a true statement
 * nobody can read.
 *
 * **The rounding direction is the point.** A balance rounds *down* and a
 * requirement rounds *up*, so the sentence can never overstate what someone
 * holds or understate what the operation costs. Rounding both to nearest
 * would let "need 3.06" print for a 3.064 requirement, and a customer who
 * topped up to exactly 3.06 would be refused again with no idea why.
 *
 * Display only. Every comparison upstream is still full precision.
 */
export function usdtShortfall(
  value: Decimal,
  side: 'have' | 'need',
): string {
  const rounding = side === 'need' ? Decimal.ROUND_UP : Decimal.ROUND_DOWN;
  return value.toDecimalPlaces(2, rounding).toFixed(2);
}

export interface MoneyDisplayConfig {
  /** Minimum decimal places to keep (e.g. 2 → "1.00"). */
  minDecimals: number;
  /** Maximum decimal places to keep when non-zero digits exist (e.g. 6 → "0.0952"). */
  maxDecimals: number;
}

/**
 * Single configurable place controlling how high-precision ledger amounts are
 * formatted for human-readable surfaces (emails, notifications, messages).
 * Change `minDecimals` / `maxDecimals` here to update formatting globally.
 */
export const DEFAULT_MONEY_DISPLAY_CONFIG: MoneyDisplayConfig = {
  minDecimals: 2,
  maxDecimals: 6,
};

/**
 * Pure string formatter (no JS `number` math — PRD §5.1).
 * Trims unnecessary trailing zeros while keeping between `minDecimals` and
 * `maxDecimals` fractional digits:
 *   - "1.000000000000000000"    → "1.00"
 *   - "0.100000000000000000"    → "0.10"
 *   - "0.095200000000000000"    → "0.0952"
 *   - "12.345678900000000000"   → "12.345678"
 */
export function formatMoneyDisplay(
  raw: string,
  config: MoneyDisplayConfig = DEFAULT_MONEY_DISPLAY_CONFIG,
): string {
  const match = raw.match(/^(-?\d+)\.(\d+)$/);
  if (!match) return raw;

  const [, whole, frac] = match;
  const minDec = Math.max(0, config.minDecimals);
  const maxDec = Math.max(minDec, config.maxDecimals);

  const capped = frac.slice(0, maxDec);
  const trimmed = capped.replace(/0+$/, '');
  const finalFrac =
    trimmed.length >= minDec ? trimmed : trimmed.padEnd(minDec, '0');

  return finalFrac.length > 0 ? `${whole}.${finalFrac}` : whole;
}

/**
 * Cleans all high-precision decimal strings (3+ fractional digits) inside
 * notification titles/bodies and email text, leaving OTPs, IDs, dates, and
 * normal 2-dp prices untouched.
 */
export function formatNotificationAmounts(
  text: string,
  config: MoneyDisplayConfig = DEFAULT_MONEY_DISPLAY_CONFIG,
): string {
  return text.replace(/(?<!\w)(-?\d+\.\d{3,})(?!\w)/g, (amount) =>
    formatMoneyDisplay(amount, config),
  );
}

/**
 * An indicative INR value for a USDT amount, for display only (PRD §13.5).
 *
 * Not a money operation: no journal settles against it, and it never rounds in
 * the platform's favour, so it rounds half-up to the 2dp INR scale. It exists
 * so a screen can show "≈ ₹X" beside a USDT figure without the client ever
 * multiplying money in a JavaScript number (PRD §5.1). Both inputs are strings
 * and the result is a string.
 */
export function approxInr(usdtValue: string, rate: string): string {
  const product = new Decimal(usdtValue)
    .times(new Decimal(rate))
    .toDecimalPlaces(INR_SCALE, BaseDecimal.ROUND_HALF_UP);
  return inrString(inr(product));
}

export interface Rounded {
  value: Decimal;
  /** original - value. Posts to the ROUNDING account so the journal balances. */
  residue: Decimal;
}

/**
 * Customer payouts round DOWN, so the platform is never short by construction
 * (PRD §5.1). The residue is what the customer did not receive.
 */
export function payoutDown(value: Decimal, decimalPlaces: number): Rounded {
  const rounded = value.toDecimalPlaces(decimalPlaces, BaseDecimal.ROUND_DOWN);
  return { value: rounded, residue: value.minus(rounded) };
}

/**
 * Customer payables round UP, for the same reason. The residue is negative:
 * the customer paid marginally more than the exact figure.
 */
export function payableUp(value: Decimal, decimalPlaces: number): Rounded {
  const rounded = value.toDecimalPlaces(decimalPlaces, BaseDecimal.ROUND_UP);
  return { value: rounded, residue: value.minus(rounded) };
}
