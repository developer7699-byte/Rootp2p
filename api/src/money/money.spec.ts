import {
  approxInr,
  Decimal,
  inr,
  inrString,
  payableUp,
  payoutDown,
  usdt,
  usdtShortfall,
  usdtString,
} from './money';

describe('approxInr (PRD §13.5 — indicative display only)', () => {
  it('multiplies a full-scale USDT string by a rate and returns 2dp INR', () => {
    expect(approxInr('1359.500000000000000000', '84.25')).toBe('114537.88');
  });

  it('returns a string, never a JavaScript number', () => {
    expect(typeof approxInr('1', '84.25')).toBe('string');
  });

  it('rounds half-up to the INR scale', () => {
    expect(approxInr('0.001', '84.25')).toBe('0.08'); // 0.08425 -> 0.08
  });

  it('is zero for a zero balance', () => {
    expect(approxInr('0.000000000000000000', '84.25')).toBe('0.00');
  });
});

describe('usdt (PRD §5.1 — NUMERIC(38,18))', () => {
  it('keeps 18 decimal places exactly', () => {
    expect(usdtString(usdt('0.123456789012345678'))).toBe(
      '0.123456789012345678',
    );
  });

  // A value the column cannot hold must fail loudly at the boundary. Arriving
  // truncated is what makes a journal stop summing to zero.
  it('rejects more than 18 decimal places rather than truncating', () => {
    expect(() => usdt('0.1234567890123456789')).toThrow(/precision/i);
  });

  it('rejects a value that does not fit NUMERIC(38,18)', () => {
    expect(() => usdt('1'.repeat(21))).toThrow(/range/i);
  });

  it('always returns a string, never a JavaScript number', () => {
    expect(typeof usdtString(usdt('1'))).toBe('string');
  });

  it('accepts the largest value the column can hold', () => {
    const max = '9'.repeat(20) + '.' + '9'.repeat(18);
    expect(usdtString(usdt(max))).toBe(max);
  });
});

describe('inr (PRD §5.1 — NUMERIC(20,2))', () => {
  it('keeps 2 decimal places exactly', () => {
    expect(inrString(inr('9700.45'))).toBe('9700.45');
  });

  it('rejects more than 2 decimal places rather than truncating', () => {
    expect(() => inr('9700.456')).toThrow(/precision/i);
  });

  it('rejects a value that does not fit NUMERIC(20,2)', () => {
    expect(() => inr('1'.repeat(19))).toThrow(/range/i);
  });
});

describe('conservative rounding (PRD §5.1)', () => {
  it('rounds a customer payout down', () => {
    const r = payoutDown(new Decimal('9700.005'), 2);
    expect([r.value.toFixed(2), r.residue.toFixed(3)]).toEqual([
      '9700.00',
      '0.005',
    ]);
  });

  it('rounds a customer payable up', () => {
    const r = payableUp(new Decimal('9700.001'), 2);
    expect([r.value.toFixed(2), r.residue.toFixed(3)]).toEqual([
      '9700.01',
      '-0.009',
    ]);
  });

  it('reports a zero residue when the value is already exact', () => {
    expect(payoutDown(new Decimal('10.00'), 2).residue.isZero()).toBe(true);
  });

  it('residue plus rounded value reconstructs the original exactly', () => {
    const r = payoutDown(new Decimal('1.239'), 2);
    expect(r.value.plus(r.residue).toFixed(3)).toBe('1.239');
  });

  it('a payable residue also reconstructs the original', () => {
    const r = payableUp(new Decimal('1.231'), 2);
    expect(r.value.plus(r.residue).toFixed(3)).toBe('1.231');
  });

  it('the platform is never short — payout <= original <= payable', () => {
    const v = new Decimal('55.555');
    expect(payoutDown(v, 2).value.lte(v)).toBe(true);
    expect(payableUp(v, 2).value.gte(v)).toBe(true);
  });
});

describe('usdtShortfall', () => {
  it('cuts eighteen ledger decimals down to two', () => {
    // The figures a customer was actually shown on 2026-12-25.
    expect(usdtShortfall(new Decimal('0.032948902865925817'), 'have')).toBe(
      '0.03',
    );
    expect(usdtShortfall(new Decimal('3.064466536845341805'), 'need')).toBe(
      '3.07',
    );
  });

  it('rounds a balance down, so it never claims more than is there', () => {
    expect(usdtShortfall(new Decimal('5.999999999999999999'), 'have')).toBe(
      '5.99',
    );
  });

  it('rounds a requirement up, so topping up to the printed figure is enough', () => {
    // 3.064… printed as "3.06" would refuse a customer who funded exactly
    // 3.06, with nothing on screen explaining why.
    expect(usdtShortfall(new Decimal('3.061'), 'need')).toBe('3.07');
  });

  it('keeps two decimals on a whole figure', () => {
    expect(usdtShortfall(new Decimal('12'), 'have')).toBe('12.00');
    expect(usdtShortfall(new Decimal('0'), 'have')).toBe('0.00');
  });

  it('shows a dust balance as 0.00 rather than a wall of digits', () => {
    expect(usdtShortfall(new Decimal('0.000000000000000001'), 'have')).toBe(
      '0.00',
    );
  });
});
