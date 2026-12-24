import {
  CIRCLES,
  findOperator,
  isKnownCircle,
  MIN_RECHARGE_INR,
  numberRule,
  OPERATORS,
  usesCircle,
} from './operators';

/**
 * The code table is served to a browser and sent to a vendor who will act on
 * whatever it is given. A wrong code does not error — it recharges the wrong
 * product — so the table checks itself.
 */
describe('the operator table', () => {
  it('carries mobile prepaid and DTH, and nothing else', () => {
    // Q3 was answered "every tile" and revised to mobile + DTH the same day.
    // If someone adds an electricity code without reading the design doc,
    // this is what tells them.
    expect(new Set(OPERATORS.map((o) => o.service))).toEqual(
      new Set(['MOBILE', 'DTH']),
    );
  });

  it('has no duplicate codes', () => {
    const codes = OPERATORS.map((o) => o.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('gives every operator a customer-facing label for its number', () => {
    // The five DTH brands call their identifier five different things, and a
    // screen that says "Mobile number" above a viewing card field is how a
    // customer types the wrong one.
    for (const o of OPERATORS) {
      expect(o.numberLabel.trim()).not.toBe('');
      expect(o.name.trim()).not.toBe('');
    }
    const dthLabels = OPERATORS.filter((o) => o.service === 'DTH').map(
      (o) => o.numberLabel,
    );
    expect(new Set(dthLabels).size).toBeGreaterThan(1);
  });

  it('keeps BSNL as two codes, because they are two products', () => {
    // `BT` is a talk-time top-up and `BR` a special tariff voucher. A single
    // "BSNL" button cannot say which was meant, which is why the list is
    // served rather than hardcoded.
    expect(findOperator('BT')?.name).toMatch(/BSNL/);
    expect(findOperator('BR')?.name).toMatch(/BSNL/);
    expect(findOperator('BT')?.code).not.toBe(findOperator('BR')?.code);
  });

  it('keeps Vodafone and Idea apart, years after the merger into Vi', () => {
    expect(findOperator('V')?.name).toMatch(/Vi/);
    expect(findOperator('I')?.name).toMatch(/Vi/);
  });

  it('matches a code case-insensitively but refuses one it does not sell', () => {
    expect(findOperator('rc')?.code).toBe('RC');
    // Electricity codes are not in this table. `RechargeService` accepts one
    // only when it is on the vendor's live biller list.
    expect(findOperator('BESCOM')).toBeNull();
    expect(findOperator('')).toBeNull();
  });
});

describe('circles', () => {
  it('offers 0 first and means "let the operator decide" by it', () => {
    expect(CIRCLES[0].code).toBe('0');
    expect(isKnownCircle('0')).toBe(true);
  });

  it('has no duplicate codes', () => {
    const codes = CIRCLES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('is a telecom idea only', () => {
    // Asking a customer to pick their dish's "circle" would be nonsense.
    expect(usesCircle('MOBILE')).toBe(true);
    expect(usesCircle('DTH')).toBe(false);
  });

  it('rejects a circle the vendor does not publish', () => {
    expect(isKnownCircle('15')).toBe(false);
    expect(isKnownCircle('99')).toBe(false);
  });
});

describe('number rules', () => {
  it('is strict about a mobile number, which has one shape nationwide', () => {
    const { pattern } = numberRule('MOBILE');
    expect(pattern.test('9876543210')).toBe(true);
    expect(pattern.test('6000000000')).toBe(true);
    // Landline-style prefixes, a country code, and the wrong length.
    expect(pattern.test('5876543210')).toBe(false);
    expect(pattern.test('919876543210')).toBe(false);
    expect(pattern.test('987654321')).toBe(false);
  });

  it('is loose about a DTH identifier, because five brands issue five shapes', () => {
    const { pattern } = numberRule('DTH');
    expect(pattern.test('12345678')).toBe(true);
    expect(pattern.test('1234567890123456')).toBe(true);
    expect(pattern.test('1234567')).toBe(false);
  });
});

it("holds the vendor's own floor", () => {
  expect(MIN_RECHARGE_INR).toBe('10');
});
