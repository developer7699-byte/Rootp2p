import { MockRateProvider } from '../rates/rate.provider';
import { RateService } from '../rates/rate.service';
import { fixedSettings } from '../settings/platform-settings';
import { CatalogueService } from './catalogue.service';
import type {
  Catalogue,
  FulfilmentProvider,
  PackForOrder,
  Product,
  ProviderOrder,
} from './fulfilment.port';
import { StorefrontService } from './storefront.service';
import type { VaultOption, VaultStockReader } from './vault.port';

/**
 * The merge is pure logic over two readers, so this suite needs no database:
 * the vault's half arrives as a `VaultStockReader`, which is the whole reason
 * that interface exists. `vault.service.spec.ts` is where the query behind it
 * is proven against real PostgreSQL.
 */

const t0 = 1_700_000_000_000;

class StubProvider implements FulfilmentProvider {
  products: Product[] = [];
  reachable = true;

  catalogue(): Promise<Catalogue> {
    if (!this.reachable) return Promise.reject(new Error('provider is down'));
    return Promise.resolve({
      products: this.products,
      isStale: false,
      syncedAt: new Date(t0),
    });
  }

  packForOrder(packId: number): Promise<PackForOrder | null> {
    const found = this.products
      .flatMap((p) => p.packs.map((pack) => ({ p, pack })))
      .find(({ pack }) => pack.packId === packId);
    if (!found) return Promise.resolve(null);
    return Promise.resolve({
      ...found.pack,
      productId: found.p.productId!,
      productName: found.p.name,
      keyword: found.p.keyword,
      requiresUid: found.p.requiresUid,
      uidLabel: found.p.uidLabel,
      costInr: '90.00',
    });
  }

  createOrder(): Promise<ProviderOrder> {
    throw new Error('not used');
  }
  readOrder(): Promise<ProviderOrder> {
    throw new Error('not used');
  }
}

class StubVault implements VaultStockReader {
  options: VaultOption[] = [];
  stockFor(): Promise<VaultOption[]> {
    return Promise.resolve(this.options);
  }
}

const AMAZON: Product = {
  productId: 11,
  keyword: 'amazon',
  name: 'Amazon Gift Card',
  category: 'Shopping',
  requiresUid: false,
  uidLabel: null,
  packs: [
    {
      packId: 1,
      label: '₹500',
      faceValueInr: '500.00',
      priceInr: '490.00',
      inStock: true,
    },
  ],
};

function vaultOption(over: Partial<VaultOption> = {}): VaultOption {
  return {
    brandId: '00000000-0000-4000-8000-000000000001',
    brandSlug: 'amazon',
    brandName: 'Amazon Gift Card',
    category: 'Shopping',
    faceValueInr: '500.00',
    priceInr: '480.00',
    available: 3,
    ...over,
  };
}

let provider: StubProvider;
let vault: StubVault;
let storefront: StorefrontService;

beforeEach(() => {
  provider = new StubProvider();
  provider.products = [structuredClone(AMAZON)];
  vault = new StubVault();

  const rates = new RateService(
    (() => {
      const p = new MockRateProvider();
      p.next('90.00');
      return p;
    })(),
    fixedSettings(),
  );
  storefront = new StorefrontService(
    new CatalogueService(
      provider,
      rates,
      fixedSettings({ 'giftcard.markupBps': 0 }),
    ),
    vault,
  );
});

function packsOf(products: Product[], keyword: string) {
  return products.find((p) => p.keyword === keyword)!.packs;
}

describe('browse', () => {
  it('shows one tile per brand with the union of both sources’ denominations', async () => {
    vault.options = [
      vaultOption(),
      vaultOption({ faceValueInr: '1000.00', priceInr: '960.00' }),
    ];

    const { products } = await storefront.browse(t0);

    // One tile, not two: the brand is shared, so the vault's extra ₹1000
    // joins Amazon's own pack list rather than opening a second Amazon.
    expect(products).toHaveLength(1);
    expect(packsOf(products, 'amazon').map((p) => p.faceValueInr)).toEqual([
      '500.00',
      '1000.00',
    ]);
  });

  it('prices a shared denomination from the vault while the vault has stock', async () => {
    vault.options = [vaultOption({ priceInr: '480.00' })];

    const { products } = await storefront.browse(t0);

    expect(packsOf(products, 'amazon')[0].priceInr).toBe('480.00');
  });

  it('prices it from the provider once the vault is empty', async () => {
    vault.options = [];

    const { products } = await storefront.browse(t0);

    expect(packsOf(products, 'amazon')[0].priceInr).toBe('490.00');
  });

  it("caps a vault price that now sits above the provider's", async () => {
    // Rule 17 capped this at load time, but the provider has cut its price
    // since. The sale still comes from the vault; only the figure is capped.
    vault.options = [vaultOption({ priceInr: '495.00' })];

    const { products } = await storefront.browse(t0);

    expect(packsOf(products, 'amazon')[0].priceInr).toBe('490.00');
  });

  it('keeps serving vault brands while the provider is UNREACHABLE', async () => {
    provider.reachable = false;
    vault.options = [
      vaultOption({
        brandSlug: 'own-stock',
        brandName: 'Own Stock Brand',
        category: 'Vault',
      }),
    ];

    // Well past the 30-minute grace window, so the provider is gone rather
    // than merely quiet.
    const { products, reachability } = await storefront.browse(
      t0 + 60 * 60_000,
    );

    expect(reachability).toBe('UNREACHABLE');
    // The shelf is not empty, which is the outage this slice was argued from.
    expect(products.map((p) => p.keyword)).toEqual(['own-stock']);
    expect(products[0].productId).toBeNull();
    expect(products[0].packs[0].packId).toBeNull();
  });

  it('exposes nothing that says which source serves an option', async () => {
    vault.options = [vaultOption()];

    const { products } = await storefront.browse(t0);
    const pack = packsOf(products, 'amazon')[0];

    expect(Object.keys(pack).sort()).toEqual([
      'faceValueInr',
      'inStock',
      'label',
      'optionId',
      'packId',
      'priceInr',
      'usdtAmount',
    ]);
    expect(JSON.stringify(products)).not.toMatch(/vault|source|available/i);
  });

  it('marks a denomination in stock if either source has it', async () => {
    provider.products[0].packs[0].inStock = false;
    vault.options = [vaultOption({ available: 2 })];

    const { products } = await storefront.browse(t0);

    expect(packsOf(products, 'amazon')[0].inStock).toBe(true);
  });
});

describe('packForOption', () => {
  it('resolves an optionId back to its brand and face value', async () => {
    vault.options = [vaultOption()];

    const option = await storefront.packForOption('amazon:500.00', t0);

    expect(option).toMatchObject({
      brandSlug: 'amazon',
      faceValueInr: '500.00',
      priceInr: '480.00',
      vaultAvailable: 3,
    });
    // Both halves travel together so the router can pick between them.
    expect(option?.provider?.costInr).toBe('90.00');
  });

  it('resolves a denomination only the vault holds, with no provider half', async () => {
    vault.options = [
      vaultOption({
        brandSlug: 'own-stock',
        brandName: 'Own Stock Brand',
        category: 'Vault',
      }),
    ];

    const option = await storefront.packForOption('own-stock:500.00', t0);

    expect(option?.provider).toBeNull();
    expect(option?.productName).toBe('Own Stock Brand');
    expect(option?.requiresUid).toBe(false);
  });

  it('answers null for an optionId no source holds', async () => {
    await expect(
      storefront.packForOption('nobody:500.00', t0),
    ).resolves.toBeNull();
    await expect(storefront.packForOption('malformed', t0)).resolves.toBeNull();
  });

  it('pins colliding same-face-value provider packs to distinct packIds and resolves each exactly', async () => {
    provider.products.push({
      productId: 16,
      keyword: 'youtube-premium',
      name: 'YouTube Premium',
      category: 'OTT & Entertainment',
      requiresUid: false,
      uidLabel: null,
      packs: [
        {
          packId: 7199,
          label: 'Student - 1 Month',
          faceValueInr: '89.00',
          priceInr: '86.29',
          inStock: true,
        },
        {
          packId: 7200,
          label: 'Premium Lite - 1 Month',
          faceValueInr: '89.00',
          priceInr: '86.29',
          inStock: true,
        },
        {
          packId: 7201,
          label: 'Individual - 1 Month',
          faceValueInr: '149.00',
          priceInr: '144.47',
          inStock: true,
        },
      ],
    });
    vault.options = [
      vaultOption({
        brandSlug: 'youtube-premium',
        brandName: 'YouTube Premium',
        faceValueInr: '89.00',
        priceInr: '85.00',
      }),
    ];

    const { products } = await storefront.browse(t0);
    const ytPacks = packsOf(products, 'youtube-premium');
    expect(ytPacks.map((p) => p.optionId)).toEqual([
      'youtube-premium:89.00:7199',
      'youtube-premium:89.00:7200',
      'youtube-premium:149.00',
      'youtube-premium:89.00',
    ]);

    const student = await storefront.packForOption(
      'youtube-premium:89.00:7199',
      t0,
    );
    const lite = await storefront.packForOption(
      'youtube-premium:89.00:7200',
      t0,
    );
    expect(student?.provider?.packId).toBe(7199);
    expect(student?.label).toBe('Student - 1 Month');
    expect(student?.vaultAvailable).toBe(0);
    expect(lite?.provider?.packId).toBe(7200);
    expect(lite?.label).toBe('Premium Lite - 1 Month');
    expect(lite?.vaultAvailable).toBe(0);
  });
});
