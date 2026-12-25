import { maskRegisteredMobile, maskSubscriberName } from './pii';

/**
 * The inputs below are the shapes A1Plan actually answered with on
 * 2026-12-25, with the one real subscriber's details replaced. The point of
 * the suite is that nothing here ever returns a value a stranger could be
 * identified or contacted by.
 */
describe('masking a subscriber name', () => {
  it('keeps the first name and reduces every surname to an initial', () => {
    expect(maskSubscriberName('Raj Chenani')).toBe('Raj C.');
  });

  it('drops the honorific the vendor prefixes', () => {
    // Observed live as `MR <name>`. `MR R. C.` would be worse than useless.
    expect(maskSubscriberName('MR Raj Chenani')).toBe('Raj C.');
    expect(maskSubscriberName('Smt. Anita Devi Sharma')).toBe('Anita D. S.');
  });

  it('leaves a single-token name alone, having nothing to reduce', () => {
    expect(maskSubscriberName('Milind')).toBe('Milind');
  });

  it('answers null when there is no name, or only an honorific', () => {
    expect(maskSubscriberName(null)).toBeNull();
    expect(maskSubscriberName('   ')).toBeNull();
    expect(maskSubscriberName('MR')).toBeNull();
  });
});

describe('masking a registered mobile', () => {
  it('shows the last three digits and masks the rest', () => {
    expect(maskRegisteredMobile('9028163514')).toBe('XXXXXXX514');
  });

  it('preserves the digit count so it still reads as a mobile number', () => {
    expect(maskRegisteredMobile('9028163514')).toHaveLength(10);
  });

  it('strips separators before counting', () => {
    // `919028163514` is twelve characters once the separators go.
    expect(maskRegisteredMobile('+91 90281-63514')).toBe('XXXXXXXXX514');
  });

  it('drops a value too short to mask meaningfully', () => {
    // Three of three digits shown is not a mask.
    expect(maskRegisteredMobile('514')).toBeNull();
    expect(maskRegisteredMobile(null)).toBeNull();
  });

  it('never returns a string containing the leading digits', () => {
    const masked = maskRegisteredMobile('9028163514');
    expect(masked).not.toContain('9028163');
  });
});

describe('a mobile the vendor had already masked', () => {
  it('re-masks it from the other end rather than trusting it', () => {
    // `dthBasicInfo` answered `98XXXXXX10` live: leading digits exposed, which
    // is the opposite end from the one we show.
    expect(maskRegisteredMobile('98XXXXXX10')).toBe('XXXXXXXX10');
  });

  it('never leaks a digit the vendor left in the clear', () => {
    expect(maskRegisteredMobile('98XXXXXX10')).not.toMatch(/^9|8X/);
  });

  it('keeps the length honest instead of collapsing to the digits', () => {
    expect(maskRegisteredMobile('98XXXXXX10')).toHaveLength(10);
  });
});

describe('a name with no surname on file', () => {
  it('drops the punctuation the vendor pads it with', () => {
    // Live shape: `MR Milind .`
    expect(maskSubscriberName('MR Milind .')).toBe('Milind');
  });
});
