/**
 * Every commercially tunable number in the engine, in one place.
 *
 * Two rules govern this registry.
 *
 * **Bounds are not optional.** PRD §7 already insists that an admin's typed
 * rate is checked against the same deviation bound as a feed tick — a typed
 * input is no more trustworthy than a bad one. The same reasoning applies to
 * every number here: a markup of 90% or a buffer of 0% is a typo that reaches
 * real customers, and the moment to catch it is before it is stored.
 *
 * **Secrets are not settings.** No custody key, seed phrase, signer credential
 * or provider key ever appears in this registry or in `system_setting`. Those
 * live in the environment or a secret manager, outside the database and
 * outside anything an admin screen can read. A key that an admin can read is
 * a key that leaks with an admin account.
 */
export type SettingKind = 'INTEGER' | 'MONEY_USDT' | 'MONEY_INR';

export interface SettingDefinition {
  kind: SettingKind;
  /** The value used until an admin sets one. */
  default: string | number;
  min: string | number;
  max: string | number;
  description: string;
}

export const PLATFORM_SETTINGS = {
  'rate.markupBps': {
    kind: 'INTEGER',
    default: 300,
    min: 0,
    max: 2000,
    description:
      'Admin-configured markup per side, in basis points (PRD §7). 300 = 3%.',
  },
  'rate.maxDeviationBps': {
    kind: 'INTEGER',
    default: 2000,
    min: 100,
    max: 10_000,
    description:
      'How far a feed tick or a typed override may move from the last known good rate before pricing fails closed (PRD §7).',
  },
  /**
   * Manual pricing (PRD §7's "an admin may override manually").
   *
   * These three are written together, through `PUT /v1/admin/rates/manual` on
   * the rate engine, never one at a time: the engine owns the invariant that a
   * typed price sits within `rate.maxDeviationBps` of the market, and only it
   * can see the feed. The generic `PUT /admin/settings/:key` route still
   * reaches them, which is why the crossed-spread rule lives in
   * `assertAgreesWithNeighbours` rather than in the endpoint — a price band
   * cannot be crossed by either path.
   *
   * While `rate.manualPricingEnabled` is 0 the two prices are inert and
   * pricing comes from the feed plus `rate.markupBps`. They keep their last
   * values when it is switched off, so coming back to manual pricing does not
   * mean retyping them.
   */
  'rate.manualPricingEnabled': {
    kind: 'INTEGER',
    default: 0,
    min: 0,
    max: 1,
    description:
      'When 1, P2P quotes at the admin-typed buy and sell prices instead of the feed mid plus markup (PRD §7).',
  },
  'rate.buyPriceInr': {
    kind: 'MONEY_INR',
    default: '0',
    min: '0',
    max: '100000',
    description:
      'What a customer pays per USDT while manual pricing is on. The higher of the pair.',
  },
  'rate.sellPriceInr': {
    kind: 'MONEY_INR',
    default: '0',
    min: '0',
    max: '100000',
    description:
      'What a customer receives per USDT while manual pricing is on. The lower of the pair.',
  },
  'quote.ttlSeconds': {
    kind: 'INTEGER',
    default: 90,
    min: 15,
    max: 600,
    description:
      'How long a quote may be confirmed at. Too long writes merchants a free option; too short kills conversion (PRD §6.9).',
  },
  'quote.buyFeeBps': {
    kind: 'INTEGER',
    default: 0,
    min: 0,
    max: 1000,
    description:
      'The buy-side fee charged to the merchant in USDT (PRD §6.4). Zero until the business sets it.',
  },
  'order.minUsdt': {
    kind: 'MONEY_USDT',
    default: '1',
    min: '0.000001',
    max: '1000000',
    description: 'Smallest order the engine will quote.',
  },
  'order.maxUsdt': {
    kind: 'MONEY_USDT',
    default: '10000',
    min: '0.000001',
    max: '1000000',
    description: 'Largest order the engine will quote.',
  },
  'upiPay.minInr': {
    kind: 'MONEY_INR',
    default: '100',
    min: '1',
    max: '100000',
    description: 'Smallest QR payment a customer may make.',
  },
  'eligibility.bufferBps': {
    kind: 'INTEGER',
    default: 1000,
    min: 500,
    max: 1000,
    description:
      'Collateral buffer above the obligation a merchant must hold to be eligible. PRD §6.5 fixes this between 5% and 10%.',
  },
  'order.searchWindowSeconds': {
    kind: 'INTEGER',
    default: 120,
    min: 30,
    max: 900,
    description: 'How long an order stays open to merchants (PRD §6.9).',
  },
  'order.payerWindowSeconds': {
    kind: 'INTEGER',
    default: 900,
    min: 300,
    max: 7200,
    description:
      'How long the payer has to send the rupees and submit a UTR. PRD §6.9 expects this to need widening — UPI limits and bank transfers do not always cooperate inside 15 minutes.',
  },
  'order.receiverWindowSeconds': {
    kind: 'INTEGER',
    default: 900,
    min: 300,
    max: 7200,
    description:
      'How long the receiver has to confirm the rupees arrived before the order escalates to DISPUTED (PRD §6.9).',
  },
  'abandonment.concurrentBuyOrderCap': {
    kind: 'INTEGER',
    default: 2,
    min: 1,
    max: 2,
    description:
      'Open buy orders one customer may hold at once. PRD §6.11 fixes this at one to two.',
  },
  'abandonment.cooldownBaseSeconds': {
    kind: 'INTEGER',
    default: 300,
    min: 60,
    max: 86_400,
    description:
      'First cooldown after a customer abandons once too often. It doubles with each further abandonment (PRD §6.11).',
  },
  'abandonment.forgiven': {
    kind: 'INTEGER',
    default: 1,
    min: 0,
    max: 5,
    description:
      'Abandonments that carry no cooldown. A first-time buyer whose bank app failed is not an attacker.',
  },
  'wallet.sweepThresholdUsdt': {
    kind: 'MONEY_USDT',
    default: '10',
    min: '0.000001',
    max: '1000000',
    description:
      'A deposit address is swept once it holds at least this much. Below it the BNB spent on the sweep costs more than the sweep moves (PRD §8.3).',
  },
  'wallet.gasTopUpBnb': {
    kind: 'MONEY_USDT',
    default: '0.002',
    min: '0.0001',
    max: '1',
    description:
      'BNB sent to a deposit address so it can pay for its own sweep. A freshly derived address has none — that is the BEP-20 gas trap (PRD §8.3).',
  },
  'wallet.gasFloorBnb': {
    kind: 'MONEY_USDT',
    default: '0.05',
    min: '0.001',
    max: '100',
    description:
      'Sweeping stops when the gas wallet falls below this. Running it dry halts every sweep while nothing errors and every dashboard stays green (PRD §13.3).',
  },
  'withdrawal.minUsdt': {
    kind: 'MONEY_USDT',
    default: '10',
    min: '0.000001',
    max: '100000',
    description:
      'The smallest withdrawal accepted. Below this the network fee is most of what moves.',
  },
  'withdrawal.feeUsdt': {
    kind: 'MONEY_USDT',
    default: '0',
    min: '0',
    max: '100',
    description:
      'A flat fee charged on top of the amount withdrawn, in USDT. Zero until the business sets it.',
  },
  'withdrawal.autoApproveUsdt': {
    kind: 'MONEY_USDT',
    default: '100',
    min: '0',
    max: '1000000',
    description:
      'Withdrawals at or below this auto-approve; anything above queues for manual review (PRD §8.4).',
  },
  'withdrawal.dailyCapUsdt': {
    kind: 'MONEY_USDT',
    default: '1000',
    min: '0.000001',
    max: '10000000',
    description:
      'How much one user may withdraw in a rolling 24 hours. The control that defeats the patient attacker withdrawing just under the threshold (PRD §8.4).',
  },
  'withdrawal.weeklyCapUsdt': {
    kind: 'MONEY_USDT',
    default: '5000',
    min: '0.000001',
    max: '10000000',
    description:
      'How much one user may withdraw in a rolling 7 days (PRD §8.4).',
  },
  'withdrawal.addressCooldownHours': {
    kind: 'INTEGER',
    default: 24,
    min: 0,
    max: 168,
    description:
      'How long a newly allowlisted address waits before it may be withdrawn to. The window in which the real owner sees the security email and intervenes (PRD §8.4).',
  },
  'dispute.penaltyBps': {
    kind: 'INTEGER',
    default: 1000,
    min: 0,
    max: 5000,
    description:
      "Compensation drawn from a defaulting merchant's bond, in basis points of the order (PRD §6.10). Capped well below the bond on purpose: full forfeiture over a genuine bank outage would dry up merchant supply.",
  },
  'dispute.defaultsBeforePause': {
    kind: 'INTEGER',
    default: 3,
    min: 1,
    max: 20,
    description:
      'How many disputes resolved against a merchant pause their desk (PRD §6.10).',
  },
  'giftcard.markupBps': {
    kind: 'INTEGER',
    default: 0,
    min: 0,
    max: 1000,
    description:
      "An override of last resort, and zero by default. THE FULFILMENT ENGINE OWNS THE GIFT CARD MARGIN: it computes each customer price from cost plus its own margin, global or per product, edited from the admin panel's engine controls. A non-zero figure here applies a second margin on top of that one and the two compound, which is why it is not where a price is normally set. Separate from rate.markupBps for the same reason — a gift card price already carries its margin, so P2P's rate markup on top would charge twice.",
  },
  'giftcard.topupsEnabled': {
    kind: 'INTEGER',
    default: 0,
    min: 0,
    max: 1,
    description:
      "Whether game top-ups — the catalogue's `requires_uid` products, Free Fire diamonds and BGMI UC — are sold at all. Zero hides them from the catalogue entirely and refuses a purchase of one even by pack id, so it is impossible for a customer to meet a tile no screen can complete. Off by default because no real player ID has yet verified a top-up reaching COMPLETED (DEPENDENCIES.md §5.4.2), and the only proof is a real order: the provider has no endpoint that validates an ID, and a top-up sent to the wrong account cannot be refunded. One switch for visibility and buying together, by decision (round store-slice2-topups-r3 Q2).",
  },
  'giftcard.priceToleranceBps': {
    kind: 'INTEGER',
    default: 50,
    min: 0,
    max: 500,
    description:
      'How far the USDT figure the customer was shown may drift from the figure computed at submit before the purchase is refused, in basis points. The rupee price must match exactly; the USDT figure cannot because the rate moves between screen rendering and the tap.',
  },
  'giftcard.expiryFloorDays': {
    kind: 'INTEGER',
    default: 30,
    min: 1,
    max: 365,
    description:
      "Rule 20's floor: nothing within this many days of its expiry sells, " +
      'checked by the claim query itself so a card crossing the floor ' +
      'stops selling the instant it does, not only once a day when the ' +
      'housekeeping job next runs. Stock that crosses the floor is marked, ' +
      'not destroyed — it stays in the vault for an operator to void or ' +
      'report on, the same soft-delete rule 19 already applies everywhere ' +
      'else in the vault.',
  },
  'giftcard.tier3Enabled': {
    kind: 'INTEGER',
    default: 0,
    min: 0,
    max: 1,
    description:
      'Tier 3: when neither our own vault nor the provider has a card, offer ' +
      'to source it from merchant desks instead of refusing the sale. Ships ' +
      'OFF. Turning it on starts locking customer money against a promise ' +
      'from a desk, so turn it on only once desks you trust hold ' +
      'GIFT_CARD_SOURCE. Off, an out-of-stock card is refused exactly as it ' +
      'always was and nothing is charged.',
  },
  'giftcard.tier3AcceptWindowSec': {
    kind: 'INTEGER',
    default: 300,
    min: 30,
    max: 1800,
    description:
      'How long every eligible desk has to take a sourcing order before it ' +
      'is cancelled and the customer refunded in full. Five minutes. The ' +
      'customer is watching a clock for this long plus the delivery ' +
      'window, and was shown the total before agreeing, so raising it ' +
      'makes a promise somebody already accepted longer.',
  },
  'giftcard.tier3DeliverWindowSec': {
    kind: 'INTEGER',
    default: 600,
    min: 60,
    max: 3600,
    description:
      'How long the desk that took an order has to go and buy the card and ' +
      'hand over its code. Ten minutes. Running out cancels the order, ' +
      'refunds the customer in full and returns the desk its bond ' +
      'untouched — a missed clock is not a penalty.',
  },
  'giftcard.tier3ComplaintWindowHours': {
    kind: 'INTEGER',
    default: 24,
    min: 1,
    max: 168,
    description:
      'How long after delivery a sourced code stays the supplying desk’s ' +
      'problem. Their bond is held for this window; a customer complaint ' +
      'inside it freezes the bond for an admin to decide, and silence past ' +
      'it releases the bond automatically. Shorten this and a dead code ' +
      'discovered late is paid for by the platform instead.',
  },
  'giftcard.tier3CommissionBps': {
    kind: 'INTEGER',
    default: 0,
    min: 0,
    max: 1000,
    description:
      'What the platform keeps from a tier 3 sale, in basis points; the ' +
      'desk receives the rest. Deliberately ZERO until the client settles ' +
      'the fee — at zero the desk receives the whole price the customer ' +
      'paid and the platform books no revenue on tier 3 at all. The ' +
      'settlement journal already splits on this, so setting it is one ' +
      'number rather than a change to how the money moves.',
  },
  'reconciliation.dustToleranceUsdt': {
    kind: 'MONEY_USDT',
    default: '0.01',
    min: '0',
    max: '100',
    description:
      'How far total ledger USDT may sit from on-chain custody before reconciliation alerts (PRD §13.1). Covers rounding dust, not a missing deposit.',
  },
} as const satisfies Record<string, SettingDefinition>;

export type SettingKey = keyof typeof PLATFORM_SETTINGS;

export const SETTING_KEYS = Object.keys(PLATFORM_SETTINGS) as SettingKey[];

/**
 * What the engine needs from the registry.
 *
 * Services depend on this rather than on the service that implements it, so a
 * unit test can supply the two or three numbers it cares about without a
 * database, while production reads every one of them from the same place an
 * admin edits.
 */
export interface SettingsReader {
  integer(key: SettingKey): Promise<number>;
  money(key: SettingKey): Promise<string>;
}

/** PRD §9.4: a privileged action with no reason explains nothing later. */
export interface SettingChange {
  actorId: string | null;
  reason: string;
}

/**
 * The write half, needed only by services that own an invariant the registry
 * cannot check for itself — the rate engine is the one, because only it can
 * see the feed a typed price has to sit near.
 */
export interface SettingsWriter {
  setMany(
    values: Partial<Record<SettingKey, string | number>>,
    change: SettingChange,
  ): Promise<void>;
}

/**
 * The documented defaults, for tests that care about one number.
 *
 * Writable, because the numbers a test writes are usually the point: a test of
 * manual pricing sets the prices and then reads them back through the same
 * interface production uses. Writes land in memory and are not validated —
 * bounds and neighbour rules belong to `PlatformSettingsService`, and the
 * tests that care about those exercise the real one.
 */
export function fixedSettings(
  overrides: Partial<Record<SettingKey, string | number>> = {},
): SettingsReader & SettingsWriter {
  const stored = { ...overrides };
  const value = (key: SettingKey) =>
    stored[key] ?? PLATFORM_SETTINGS[key].default;
  return {
    integer: (key) => Promise.resolve(Number(value(key))),
    money: (key) => Promise.resolve(String(value(key))),
    setMany: (values) => {
      Object.assign(stored, values);
      return Promise.resolve();
    },
  };
}
