import { inr } from '../money/money';
import type {
  Catalogue,
  CreateOrderRequest,
  FulfilmentProvider,
  Pack,
  PackForOrder,
  Product,
  ProviderOrder,
  ProviderOrderState,
} from './fulfilment.port';

/**
 * A pack reserved, in every environment that loads this adapter, to always
 * land in MANUAL_REVIEW. Demos and later tasks' tests reach that path by
 * ordering this packId on purpose rather than by racing a real provider into
 * a hold.
 */
export const MOCK_HELD_PACK_ID = 998;

/** Same idea as {@link MOCK_HELD_PACK_ID}, but for the FAILED/INVALID_UID path. */
export const MOCK_FAIL_PACK_ID = 999;

/**
 * The product both reserved packs hang off, and its own brand rather than a
 * borrowed one.
 *
 * They used to borrow Amazon Pay's and Free Fire's identity and stay out of
 * the catalogue entirely, which worked while a purchase named a bare pack
 * id. A purchase now names `<brandSlug>:<faceValueInr>`, so a pack with no
 * catalogue product has no address at all — and borrowing a real brand's
 * would have collided with that brand's own denominations (Free Fire already
 * sells a ₹100). Giving them a product of their own makes them addressable
 * and says plainly, on any screen that renders the mock, what they are.
 */
export const MOCK_TERMINAL_PRODUCT_ID = 998;
export const MOCK_TERMINAL_KEYWORD = 'mock-terminal';

/**
 * The provider's own catalogue rows carry what we pay for the card — the
 * Rooter adapter in Task 4 will read it off fields like
 * `rooter_payable_price` and `margin_percent`. This mock plays the same part
 * with plain numbers: `costInr` is what the frozen data says we paid,
 * `priceInr` is what a buyer pays, and the difference is the margin that
 * lands on the REVENUE leg when the order settles (Task 7).
 */
interface PackSpec {
  packId: number;
  faceValueInr: string;
  priceInr: string;
  costInr: string;
  inStock: boolean;
}

interface ProductSpec {
  productId: number;
  keyword: string;
  name: string;
  category: string;
  requiresUid: boolean;
  uidLabel: string | null;
  packs: PackSpec[];
}

/**
 * Our own display string, built from the face value — never the provider's
 * label. Rooter's own strings carry our cost right in them (a Flipkart pack's
 * label reads `"10 ₹9.75 ₹10 -2.5%"`), so nothing from the provider's label
 * field is ever passed through a browser-facing type.
 */
function buildLabel(faceValueInr: string): string {
  const faceValue = inr(faceValueInr);
  const display = faceValue.isInteger()
    ? faceValue.toFixed(0)
    : faceValue.toFixed(2);
  return `₹${display}`;
}

/**
 * Four products across four categories, one of them UID-gated, so slice 1's
 * "drop requiresUid products" filter (Task 5) has something real to drop.
 * Frozen and in-memory: no network, no clock, no randomness — the real
 * provider's deployment is down, so for several tasks this mock is the only
 * fulfilment path anything runs against.
 */
const PRODUCT_SPECS: ProductSpec[] = [
  {
    productId: 1,
    keyword: 'google-play',
    name: 'Google Play Gift Card',
    category: 'Entertainment',
    requiresUid: false,
    uidLabel: null,
    packs: [
      {
        packId: 1,
        faceValueInr: '500.00',
        priceInr: '495.00',
        costInr: '487.50',
        inStock: true,
      },
      {
        packId: 2,
        faceValueInr: '1000.00',
        priceInr: '985.00',
        costInr: '970.00',
        inStock: true,
      },
    ],
  },
  {
    productId: 2,
    keyword: 'swiggy',
    name: 'Swiggy Gift Card',
    category: 'Food & Dining',
    requiresUid: false,
    uidLabel: null,
    packs: [
      {
        packId: 3,
        faceValueInr: '250.00',
        priceInr: '248.00',
        costInr: '244.00',
        inStock: true,
      },
      {
        packId: 4,
        faceValueInr: '500.00',
        priceInr: '493.00',
        costInr: '485.00',
        inStock: true,
      },
    ],
  },
  {
    productId: 3,
    keyword: 'free-fire',
    name: 'Free Fire Diamonds',
    category: 'Gaming',
    requiresUid: true,
    uidLabel: 'Free Fire Player UID',
    packs: [
      {
        packId: 5,
        faceValueInr: '100.00',
        priceInr: '99.00',
        costInr: '96.00',
        inStock: true,
      },
    ],
  },
  {
    productId: 4,
    keyword: 'amazon-pay',
    name: 'Amazon Pay Gift Card',
    category: 'Shopping',
    requiresUid: false,
    uidLabel: null,
    packs: [
      {
        packId: 6,
        faceValueInr: '1000.00',
        priceInr: '985.00',
        costInr: '970.00',
        inStock: true,
      },
    ],
  },
];

/**
 * The two reserved packs live outside every product's browsable `packs`
 * list: they are a programmatic back door for reaching MANUAL_REVIEW and
 * FAILED on purpose, not something a shopper should stumble into while
 * browsing. They still need a product to hang off, since `PackForOrder`
 * carries `productId`/`productName` through to the ledger memo.
 */
const RESERVED_PACKS: Array<{
  productId: number;
  productName: string;
  /** This product's keyword — what the engine's create call addresses. */
  keyword: string;
  /**
   * Always false, even for the one hanging off Free Fire Diamonds: these are
   * a back door for reaching a terminal state on purpose, not UID products.
   * They borrow a product only for its name on the ledger memo, and a
   * `requiresUid` pack is refused on the purchase path by design.
   */
  requiresUid: boolean;
  /** Null for the same reason: these are not UID products. */
  uidLabel: string | null;
  spec: PackSpec;
}> = [
  {
    productId: MOCK_TERMINAL_PRODUCT_ID,
    productName: 'Mock Terminal States',
    keyword: MOCK_TERMINAL_KEYWORD,
    requiresUid: false,
    uidLabel: null,
    spec: {
      packId: MOCK_HELD_PACK_ID,
      faceValueInr: '5000.00',
      priceInr: '4900.00',
      costInr: '4820.00',
      inStock: true,
    },
  },
  {
    productId: MOCK_TERMINAL_PRODUCT_ID,
    productName: 'Mock Terminal States',
    keyword: MOCK_TERMINAL_KEYWORD,
    requiresUid: false,
    uidLabel: null,
    spec: {
      packId: MOCK_FAIL_PACK_ID,
      faceValueInr: '999.00',
      priceInr: '989.00',
      costInr: '960.00',
      inStock: true,
    },
  },
];

function toPack(spec: PackSpec): Pack {
  return {
    packId: spec.packId,
    label: buildLabel(spec.faceValueInr),
    faceValueInr: spec.faceValueInr,
    priceInr: spec.priceInr,
    inStock: spec.inStock,
  };
}

/** PENDING snapshot of an order this mock has created, keyed by providerOrderId. */
interface MockOrderRecord {
  providerOrderId: string;
  packId: number;
}

/**
 * In-memory stand-in for {@link FulfilmentProvider}. No network, no
 * randomness, and the only notion of time it takes is the `now` passed into
 * the constructor — the same shape `WithdrawalService.request` uses — so a
 * test can hold the clock still instead of trusting `Date.now()`.
 *
 * `createOrder` always answers PENDING, the way a real provider's create
 * call would before the card is actually issued; `readOrder` is where this
 * mock decides the outcome, deterministically, from the packId alone.
 */
export class MockFulfilmentAdapter implements FulfilmentProvider {
  private readonly packIndex = new Map<
    number,
    {
      pack: PackSpec;
      productId: number;
      productName: string;
      keyword: string;
      requiresUid: boolean;
      uidLabel: string | null;
    }
  >();
  private readonly orders = new Map<string, MockOrderRecord>();
  private readonly idempotencyKeys = new Map<string, string>();
  private sequence = 0;

  constructor(private readonly now: () => number = Date.now) {
    for (const product of PRODUCT_SPECS) {
      for (const pack of product.packs) {
        this.packIndex.set(pack.packId, {
          pack,
          productId: product.productId,
          productName: product.name,
          keyword: product.keyword,
          requiresUid: product.requiresUid,
          uidLabel: product.uidLabel,
        });
      }
    }
    for (const reserved of RESERVED_PACKS) {
      this.packIndex.set(reserved.spec.packId, {
        pack: reserved.spec,
        productId: reserved.productId,
        productName: reserved.productName,
        keyword: reserved.keyword,
        requiresUid: reserved.requiresUid,
        uidLabel: reserved.uidLabel,
      });
    }
  }

  // This mock implements `FulfilmentProvider`'s Promise-returning contract
  // with no network and no clock of its own beyond `this.now()`, so every
  // method below is legitimately synchronous inside an `async` signature —
  // the signature is what the interface requires, not a forgotten await.
  // eslint-disable-next-line @typescript-eslint/require-await
  async catalogue(): Promise<Catalogue> {
    const products: Product[] = PRODUCT_SPECS.map((spec) => ({
      productId: spec.productId,
      keyword: spec.keyword,
      name: spec.name,
      category: spec.category,
      requiresUid: spec.requiresUid,
      uidLabel: spec.uidLabel,
      packs: spec.packs.map(toPack),
    }));
    // The reserved packs are listed too, as one product of their own. A
    // purchase is addressed by brand and face value now, so a pack absent
    // from the catalogue cannot be bought at all — and reaching a terminal
    // state on purpose is the entire reason these exist.
    products.push({
      productId: MOCK_TERMINAL_PRODUCT_ID,
      keyword: MOCK_TERMINAL_KEYWORD,
      name: 'Mock Terminal States',
      category: 'Mock',
      requiresUid: false,
      uidLabel: null,
      packs: RESERVED_PACKS.map((reserved) => toPack(reserved.spec)),
    });
    return { products, isStale: false, syncedAt: new Date(this.now()) };
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- see above
  async packForOrder(packId: number): Promise<PackForOrder | null> {
    const entry = this.packIndex.get(packId);
    if (!entry) return null;
    return {
      ...toPack(entry.pack),
      productId: entry.productId,
      productName: entry.productName,
      keyword: entry.keyword,
      costInr: entry.pack.costInr,
      requiresUid: entry.requiresUid,
      uidLabel: entry.uidLabel,
    };
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- see above
  async createOrder(req: CreateOrderRequest): Promise<ProviderOrder> {
    const replay = this.idempotencyKeys.get(req.idempotencyKey);
    if (replay) {
      const existing = this.orders.get(replay);
      if (existing) return this.pendingSnapshot(existing.providerOrderId);
    }

    if (req.packId === null || !this.packIndex.has(req.packId)) {
      throw new Error(
        `MockFulfilmentAdapter has no pack ${req.packId} to order.`,
      );
    }

    const providerOrderId = `mock-order-${++this.sequence}`;
    this.orders.set(providerOrderId, { providerOrderId, packId: req.packId });
    this.idempotencyKeys.set(req.idempotencyKey, providerOrderId);
    return this.pendingSnapshot(providerOrderId);
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- see above
  async readOrder(providerOrderId: string): Promise<ProviderOrder> {
    const record = this.orders.get(providerOrderId);
    if (!record) {
      throw new Error(`MockFulfilmentAdapter has no order ${providerOrderId}.`);
    }

    if (record.packId === MOCK_HELD_PACK_ID) {
      return this.snapshot(providerOrderId, 'MANUAL_REVIEW');
    }
    if (record.packId === MOCK_FAIL_PACK_ID) {
      return this.snapshot(providerOrderId, 'FAILED', 'INVALID_UID');
    }
    return this.snapshot(providerOrderId, 'COMPLETED', null, record.packId);
  }

  private pendingSnapshot(providerOrderId: string): ProviderOrder {
    return this.snapshot(providerOrderId, 'PENDING');
  }

  /**
   * `packId` decides whether a COMPLETED order carries a code. A game top-up
   * never does: the engine credits the player's account and answers
   * `delivery_type: "DIRECT_TOPUP"` with `code: None`
   * (`rooter_client.py:1941`). A mock that handed one back would leave
   * settlement's codeless path untested for everyone running without an
   * engine, which is every developer by default (`ROOTER_BASE_URL` unset).
   */
  private snapshot(
    providerOrderId: string,
    state: ProviderOrderState,
    errorCode: string | null = null,
    packId?: number,
  ): ProviderOrder {
    const entry = packId === undefined ? undefined : this.packIndex.get(packId);
    const delivered = state === 'COMPLETED' && !entry?.requiresUid;
    return {
      providerOrderId,
      state,
      // Reported, never inferred downstream — and reported to match what this
      // snapshot actually carries, so the mock can never hand back a code
      // while claiming to have topped up an account.
      //
      // Note this mock's `requiresUid` → top-up shortcut is narrower than the
      // real provider: Rooter returns `VOUCHER` *with* a code for UID-bearing
      // packs like `free-fire-diamonds`, which is sold as a Google Play
      // redeem code. That case is covered directly in the settlement and
      // reveal specs, which build a `ProviderOrder` rather than going through
      // here.
      deliveryType:
        state !== 'COMPLETED' ? null : delivered ? 'VOUCHER' : 'DIRECT_TOPUP',
      code: delivered ? `MOCK-${providerOrderId}` : null,
      pin: delivered ? `PIN-${providerOrderId}` : null,
      errorCode,
    };
  }
}
