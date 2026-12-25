import { parseUpiQr } from './upi-qr';

/**
 * A UPI QR is a URI. No vendor, no network, no credential — so the parser is
 * ordinary code and this is an ordinary unit test.
 */
describe('parseUpiQr', () => {
  it('reads the payee, the name and a fixed amount', () => {
    expect(
      parseUpiQr('upi://pay?pa=shop@okaxis&pn=Chai%20Point&am=120.50&cu=INR'),
    ).toEqual({
      vpa: 'shop@okaxis',
      payeeName: 'Chai Point',
      amountInr: '120.50',
    });
  });

  /** Most shop QRs are static: no amount, the customer types it. */
  it('accepts a QR with no amount', () => {
    expect(parseUpiQr('upi://pay?pa=shop@okaxis&pn=Chai%20Point')).toEqual({
      vpa: 'shop@okaxis',
      payeeName: 'Chai Point',
      amountInr: null,
    });
  });

  it('lower-cases the VPA, which is case-insensitive', () => {
    expect(parseUpiQr('upi://pay?pa=SHOP@OkAxis').vpa).toBe('shop@okaxis');
  });

  /** The spec has a dozen optional fields; an unknown one is still payable. */
  it('ignores parameters it does not read', () => {
    const parsed = parseUpiQr(
      'upi://pay?pa=shop@okaxis&mc=5411&tr=TXN123&sign=abc&mode=02',
    );
    expect(parsed.vpa).toBe('shop@okaxis');
  });

  it('refuses anything that is not a UPI QR', () => {
    expect(() => parseUpiQr('https://example.com/pay')).toThrow(/not a UPI QR/);
    expect(() => parseUpiQr('')).toThrow(/not a UPI QR/);
    expect(() => parseUpiQr('some random text')).toThrow(/not a UPI QR/);
  });

  it('refuses a UPI QR with no usable VPA', () => {
    expect(() => parseUpiQr('upi://pay?pn=Chai%20Point')).toThrow(
      /no usable UPI ID/,
    );
    expect(() => parseUpiQr('upi://pay?pa=not-a-vpa')).toThrow(
      /no usable UPI ID/,
    );
  });

  /**
   * A malformed amount is dropped, not refused: the customer types it
   * anyway, and rejecting a payable QR over a field they were going to
   * overwrite helps nobody.
   */
  it('drops an unusable amount rather than refusing the QR', () => {
    expect(parseUpiQr('upi://pay?pa=shop@okaxis&am=12.345').amountInr).toBeNull();
    expect(parseUpiQr('upi://pay?pa=shop@okaxis&am=abc').amountInr).toBeNull();
  });

  /** The name is a claim printed on a sticker, so it is length-capped. */
  it('caps a name long enough to be an attack', () => {
    const parsed = parseUpiQr(`upi://pay?pa=shop@okaxis&pn=${'A'.repeat(500)}`);
    expect(parsed.payeeName).toHaveLength(120);
  });
});
