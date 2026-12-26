import { MockRateProvider } from './rate.provider';
import { fixedSettings } from '../settings/platform-settings';
import { RateService } from './rate.service';

let provider: MockRateProvider;
let rates: RateService;

const change = { actorId: null, reason: 'test' };

beforeEach(() => {
  provider = new MockRateProvider();
  rates = new RateService(provider);
});

describe('markup (PRD §7)', () => {
  it('a sell rate is below mid — the customer receives less than mid', async () => {
    const q = await rates.quote('SELL');
    expect(Number(q.customerRate)).toBeLessThan(Number(q.referenceRate));
  });

  it('a buy rate is above mid — the customer pays more than mid', async () => {
    const q = await rates.quote('BUY');
    expect(Number(q.customerRate)).toBeGreaterThan(Number(q.referenceRate));
  });

  it('records the reference rate alongside the customer rate', async () => {
    const q = await rates.quote('SELL');
    expect(q.referenceRate).toBe('97.00');
    expect(q.markupBps).toBeGreaterThan(0);
  });

  it('applies the configured markup exactly', async () => {
    rates = new RateService(provider, fixedSettings({ 'rate.markupBps': 300 }));
    const q = await rates.quote('SELL');
    expect(q.customerRate).toBe('94.09'); // 97.00 * (1 - 0.03)
  });
});

// The bound is what stops a bad feed tick becoming a payout. Without it a
// spike to ₹1,000 promises ₹97,000 on a 100 USDT sell.
describe('deviation bound (PRD §7)', () => {
  it('accepts a tick inside the bound', async () => {
    await rates.quote('SELL');
    provider.next('98.00');
    await expect(rates.quote('SELL')).resolves.toBeDefined();
  });

  it('rejects a tick beyond the bound', async () => {
    await rates.quote('SELL');
    provider.next('1000.00');
    await expect(rates.quote('SELL')).rejects.toThrow(/deviation|unavailable/i);
  });

  it('rejects a collapse as well as a spike', async () => {
    await rates.quote('SELL');
    provider.next('1.00');
    await expect(rates.quote('SELL')).rejects.toThrow(/deviation|unavailable/i);
  });

  it('fails closed — reports pricing unavailable rather than guessing', async () => {
    await rates.quote('SELL');
    provider.next('1000.00');
    await expect(rates.quote('SELL')).rejects.toThrow(/unavailable/i);
  });

  it('the same bound applies to an admin-typed price', async () => {
    await rates.quote('SELL');
    await expect(
      rates.setManualPricing('1000.00', '990.00', change),
    ).rejects.toThrow(/too far from the market/i);
  });

  it('an admin-typed band inside the bound is accepted', async () => {
    await rates.quote('SELL');
    await rates.setManualPricing('98.50', '95.50', change);
    const q = await rates.quote('SELL');
    expect(q.customerRate).toBe('95.50');
  });

  it('the first tick has nothing to deviate from and is accepted', async () => {
    provider.next('500.00');
    await expect(rates.quote('SELL')).resolves.toBeDefined();
  });

  it('a non-numeric tick is refused', async () => {
    provider.next('not-a-rate');
    await expect(rates.quote('SELL')).rejects.toThrow();
  });
});

// Indicative is a display read (PRD §13.5). It must return a usable mid rate
// without touching the deviation baseline that quote() maintains, because the
// same singleton prices real P2P trades.
describe('indicative read (PRD §13.5)', () => {
  it('returns the mid rate as a string', async () => {
    expect(await rates.indicative()).toBe('97.00');
  });

  it('honours an admin-typed band, reporting its midpoint', async () => {
    await rates.setManualPricing('92.00', '88.00', change);
    expect(await rates.indicative()).toBe('90.00');
  });

  it('never moves the deviation baseline real quotes depend on', async () => {
    provider.next('97.00');
    expect(await rates.indicative()).toBe('97.00');
    provider.next('1000.00');
    // Had indicative stored 97 as lastGood, this would breach the bound and
    // throw. It must not: a display read records nothing.
    await expect(rates.indicative()).resolves.toBe('1000.00');
  });

  it('still refuses a non-positive tick', async () => {
    provider.next('0');
    await expect(rates.indicative()).rejects.toThrow(/unavailable/i);
  });
});

// What a customer screen shows before any order exists. A price of ₹0.00 is
// not a price, so a dead feed with manual pricing off reports nothing.
describe('the quoted band (PRD §7)', () => {
  it('derives the band from the feed when manual pricing is off', async () => {
    const state = await rates.pricingState();
    expect(state.manualPricingEnabled).toBe(false);
    expect(Number(state.effectiveBuyRate)).toBeGreaterThan(97);
    expect(Number(state.effectiveSellRate)).toBeLessThan(97);
  });

  it('reports the admin-typed band once manual pricing is on', async () => {
    await rates.setManualPricing('92.00', '88.00', change);
    const state = await rates.pricingState();
    expect(state.effectiveBuyRate).toBe('92.00');
    expect(state.effectiveSellRate).toBe('88.00');
  });

  it('reports no band at all when the feed is down and nothing is typed', async () => {
    const dead = new RateService({
      name: 'dead',
      midRate: () => Promise.reject(new Error('feed down')),
    });
    const state = await dead.pricingState();
    expect(state.effectiveBuyRate).toBeNull();
    expect(state.effectiveSellRate).toBeNull();
  });
});
