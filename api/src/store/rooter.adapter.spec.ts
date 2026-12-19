import { ProviderRejection, RooterAdapter } from './rooter.adapter';

const BASE_URL = 'https://rooter.example.test';
const SECRET = 'website-secret-xyz';

/**
 * One pack, reused across tests, built from the real Flipkart-shaped trap
 * documented in rooter-observed-api.md: label AND denomination both carry our
 * cost, and the catalogue repeats rooter_payable_price / margin_percent /
 * net_profit. Numbers are simplified so the face value rounds to a clean
 * "₹10" label while keeping cost and price distinct and round-trippable.
 */
const PACK_JSON = {
  pack_id: 14894,
  label: '10 ₹9.75 ₹10 -2.5%',
  denomination: '10 ₹9.75 ₹10 -2.5%',
  face_value: 10,
  rooter_payable_price: 9.75,
  rooter_discount_percent: 2.5,
  margin_percent: 1.0,
  customer_price: 9.85,
  in_stock: true,
  updated_at: '2026-12-08T18:02:34.280968',
};

function catalogJsonWithPacks(packs: unknown[]) {
  return {
    global_margin_percent: 1.0,
    sync_status: {
      is_running: false,
      interval_minutes: 10,
      is_stale: false,
      last_successful_sync_at: '2026-12-08T18:02:46.953694+00:00',
      last_run: null,
    },
    products: [
      {
        product_id: 7,
        keyword: 'flipkart',
        name: 'Flipkart Gift Card',
        category: 'Shopping',
        stock_status: 'in_stock',
        is_out_of_stock: false,
        in_stock_pack_count: packs.length,
        out_of_stock_pack_count: 0,
        allow_custom: false,
        min_custom: null,
        max_custom: null,
        requires_uid: false,
        uid_label: null,
        is_topup_mode: false,
        margin_percent: 1.0,
        margin_is_custom_override: false,
        last_synced_at: '2026-12-08T18:02:34.280968',
        packs,
      },
    ],
  };
}

const ORDER_JSON = {
  order_id: 'ord-14894',
  status: 'COMPLETED',
  code: 'CODE123',
  pin: 'PIN456',
  error_code: null,
  rooter_payable_price: 9.75,
  margin_percent: 1.0,
  net_profit: 0.1,
};

/**
 * What `POST /api/v1/orders` actually answers (`api_server.py:183-187`): the
 * order wrapped in an acceptance envelope. `GET /api/v1/orders/{id}` answers
 * the bare order instead (`api_server.py:202`), which is why the two shapes
 * are separate constants rather than one.
 */
function createEnvelope(order: unknown, duplicate = false) {
  return { accepted: true, duplicate, order };
}

/** Records every call and answers canned JSON keyed by method + path. */
function makeStubFetch(responses: {
  catalog?: unknown;
  order?: unknown;
  createOrder?: unknown;
  /** Answer every call with this status and body instead of a 200. */
  failWith?: { status: number; body: unknown };
}) {
  const calls: Array<{
    url: string;
    method: string;
    headers: Record<string, string>;
    body: unknown;
  }> = [];

  // This stub matches `typeof fetch`'s async signature so it can stand in
  // for it, but every response below is already in memory — there is
  // nothing to await.
  // eslint-disable-next-line @typescript-eslint/require-await
  const stub = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (init?.headers) {
      for (const [k, v] of Object.entries(
        init.headers as Record<string, string>,
      )) {
        headers[k.toLowerCase()] = v;
      }
    }
    // Recorded for assertions only, never typed against a real shape — cast
    // away `JSON.parse`'s `any` rather than leave it to flow unsafely into
    // `calls`, which already declares this field `unknown`.
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as unknown)
        : undefined;
    calls.push({ url, method, headers, body });

    const path = new URL(url).pathname;

    if (responses.failWith) {
      return errorResponse(responses.failWith.status, responses.failWith.body);
    }

    if (method === 'GET' && path === '/api/v1/catalog') {
      return jsonResponse(
        responses.catalog ?? catalogJsonWithPacks([PACK_JSON]),
      );
    }
    if (method === 'GET' && /^\/api\/v1\/orders\/.+/.test(path)) {
      return jsonResponse(responses.order ?? ORDER_JSON);
    }
    if (method === 'POST' && path === '/api/v1/orders') {
      return jsonResponse(responses.createOrder ?? createEnvelope(ORDER_JSON));
    }
    throw new Error(`stub fetch: no canned response for ${method} ${path}`);
  });

  return { stub: stub as unknown as typeof fetch, calls };
}

function errorResponse(status: number, body: unknown) {
  return {
    ok: false,
    status,
    // eslint-disable-next-line @typescript-eslint/require-await
    json: async () => body,
  } as Response;
}

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    // `Response.json()` is async; this stub's body is already in memory,
    // so there is nothing to await.
    // eslint-disable-next-line @typescript-eslint/require-await
    json: async () => body,
  } as Response;
}

describe('RooterAdapter', () => {
  it('strips every cost field and the provider label from the catalogue', async () => {
    const { stub } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const c = await adapter.catalogue();
    const json = JSON.stringify(c);
    expect(json).not.toContain('9.75');
    expect(json).not.toContain('margin');
    expect(c.products[0].packs[0].label).toBe('₹10');
    expect(c.products[0].packs[0].priceInr).toBe('9.85');
  });

  it('preserves clean plan names while stripping cost, discount, GPRC, and promo noise', async () => {
    const { stub } = makeStubFetch({
      catalog: catalogJsonWithPacks([
        {
          ...PACK_JSON,
          pack_id: 7199,
          face_value: 89,
          customer_price: 86.29,
          rooter_payable_price: 85.44,
          label: 'Student - 1 Month ~ 89 GPRC ₹85.44 ₹89 -4%',
        },
        {
          ...PACK_JSON,
          pack_id: 7200,
          face_value: 89,
          customer_price: 86.29,
          rooter_payable_price: 85.44,
          label: 'Premium Lite - 1 Month ~ 89 GPRC ₹85.44 ₹89 -4%',
        },
        {
          ...PACK_JSON,
          pack_id: 7175,
          face_value: 1089,
          customer_price: 1017.4,
          rooter_payable_price: 1007.33,
          label: '1 Month Ultimate Fast Selling ₹1,007.33 ₹1,089 -7.5%',
        },
        {
          ...PACK_JSON,
          pack_id: 7025,
          face_value: 75,
          customer_price: 75.75,
          rooter_payable_price: 75,
          label: '60 UC ₹75 (₹1.25/UC)',
        },
        {
          ...PACK_JSON,
          pack_id: 7036,
          face_value: 159,
          customer_price: 157.38,
          rooter_payable_price: 155.82,
          label: 'Weekly Membership ~ 159 GPRC Hot ₹155.82 ₹159 -2%',
        },
        {
          ...PACK_JSON,
          pack_id: 7217,
          face_value: 549,
          customer_price: 354.87,
          rooter_payable_price: 351.36,
          label: '549 ₹351.36 ₹549 -36%',
        },
      ]),
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const c = await adapter.catalogue();
    const labels = c.products[0].packs.map((p) => p.label);
    expect(labels).toEqual([
      'Student - 1 Month',
      'Premium Lite - 1 Month',
      '1 Month Ultimate',
      '60 UC',
      'Weekly Membership',
      '₹549',
    ]);
    const json = JSON.stringify(c);
    expect(json).not.toMatch(/85\.44|1,007\.33|1\.25\/UC|351\.36|GPRC|-7\.5%|-36%|Fast Selling|Hot/);
  });

  it('maps allow_custom bounds, prices customPackForOrder with ROUND_HALF_UP, and sends is_custom without pack_id', async () => {
    const base = catalogJsonWithPacks([PACK_JSON]);
    base.products[0].keyword = 'bigbasket-gift-cards';
    base.products[0].allow_custom = true;
    (base.products[0] as Record<string, unknown>).min_custom = 10;
    (base.products[0] as Record<string, unknown>).max_custom = 10000;
    base.products[0].margin_percent = 1.0;

    const { stub, calls } = makeStubFetch({ catalog: base });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const c = await adapter.catalogue();
    expect(c.products[0]).toMatchObject({
      allowCustom: true,
      minCustomInr: '10.00',
      maxCustomInr: '10000.00',
    });

    await expect(
      adapter.customPackForOrder('bigbasket-gift-cards', '5'),
    ).resolves.toBeNull();
    await expect(
      adapter.customPackForOrder('bigbasket-gift-cards', '250.50'),
    ).resolves.toBeNull();
    await expect(
      adapter.customPackForOrder('bigbasket-gift-cards', '250'),
    ).resolves.toMatchObject({
      packId: null,
      isCustom: true,
      label: 'Custom ₹250',
      faceValueInr: '250.00',
      costInr: '250.00',
      priceInr: '252.50',
      inStock: true,
    });

    await adapter.createOrder({
      packId: null,
      isCustom: true,
      productKeyword: 'bigbasket-gift-cards',
      amountInr: '250',
      externalOrderId: 'ord-custom-1',
      idempotencyKey: 'idem-custom-1',
    });
    const post = calls.find((x) => x.method === 'POST' && x.url.endsWith('/api/v1/orders'));
    expect(post?.body).toMatchObject({
      product_keyword: 'bigbasket-gift-cards',
      amount: '250',
      is_custom: true,
      external_order_id: 'ord-custom-1',
      payment_verified: true,
    });
    expect((post?.body as Record<string, unknown>).pack_id).toBeUndefined();
  });

  it('keeps the cost only on packForOrder', async () => {
    const { stub } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await expect(adapter.packForOrder(14894)).resolves.toMatchObject({
      costInr: '9.75',
      priceInr: '9.85',
    });
  });

  it('sends the website secret as x-api-secret and never as x-admin-secret', async () => {
    const { stub, calls } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await adapter.catalogue();
    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });
    await adapter.readOrder('ord-14894');

    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.headers['x-api-secret']).toBe(SECRET);
      expect(call.headers['x-admin-secret']).toBeUndefined();
    }
  });

  it('never calls a path under /api/v1/admin', async () => {
    const { stub, calls } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await adapter.catalogue();
    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });
    await adapter.readOrder('ord-14894');

    for (const call of calls) {
      expect(new URL(call.url).pathname).not.toMatch(/^\/api\/v1\/admin/);
    }
  });

  it('maps the provider states onto ProviderOrderState unchanged', async () => {
    const states = [
      'PENDING',
      'PROCESSING',
      'COMPLETED',
      'FAILED',
      'MANUAL_REVIEW',
    ] as const;
    for (const status of states) {
      const { stub } = makeStubFetch({ order: { ...ORDER_JSON, status } });
      const adapter = new RooterAdapter({
        baseUrl: BASE_URL,
        secret: SECRET,
        fetch: stub,
      });
      const order = await adapter.readOrder('ord-14894');
      expect(order.state).toBe(status);
    }
  });

  it('throws on an order status it does not recognise, rather than passing it through', async () => {
    const { stub } = makeStubFetch({
      order: { ...ORDER_JSON, status: 'SOMETHING_NEW' },
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await expect(adapter.readOrder('ord-14894')).rejects.toThrow(/status/i);
  });

  it('always sends payment_verified: true on createOrder — the port has no field to say otherwise', async () => {
    const { stub, calls } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });

    const createCall = calls.find(
      (c) => c.method === 'POST' && c.url.includes('/api/v1/orders'),
    );
    expect(createCall?.body).toMatchObject({ payment_verified: true });
  });

  it('strips rooter_payable_price, margin_percent and net_profit from an order read', async () => {
    const { stub } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const o = await adapter.readOrder('ord-14894');
    expect(JSON.stringify(o)).not.toMatch(/payable|margin|profit/i);
  });

  it('throws rather than returning a partial catalogue when a pack price will not round-trip', async () => {
    const badPack = {
      ...PACK_JSON,
      pack_id: 1,
      customer_price: 858.0600000000001,
    };
    const { stub } = makeStubFetch({
      catalog: catalogJsonWithPacks([PACK_JSON, badPack]),
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await expect(adapter.catalogue()).rejects.toThrow(/round-trip/i);
  });

  it('rejects rather than hanging forever when the provider never answers', async () => {
    // A real dead connection never resolves and never rejects on its own —
    // only the timeout does that. This stub mirrors exactly that: it settles
    // only if the signal passed to `fetch` aborts, same as real `fetch` would.
    const neverResolves: typeof fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      })) as unknown as typeof fetch;

    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: neverResolves,
      timeoutMs: 10,
    });

    await expect(adapter.readOrder('ord-14894')).rejects.toThrow();
  });

  it('sends the keyword, the cost and the pack id on create', async () => {
    const { stub, calls } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });

    const create = calls.find((c) => c.method === 'POST')!;
    // `product_keyword` and `amount` are required by the engine's own
    // pydantic model (`api_server.py:22-38`); without either it answers 422
    // and the order can never be placed at all.
    expect(create.body).toMatchObject({
      product_keyword: 'flipkart',
      amount: '735.00',
      pack_id: 14894,
      external_order_id: 'e1',
      payment_verified: true,
    });
    expect(create.headers['idempotency-key']).toBe('k1');
  });

  it('sends callback_url only when one is given', async () => {
    const { stub, calls } = makeStubFetch({});
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e1',
      idempotencyKey: 'k1',
    });
    expect(calls[0].body).not.toHaveProperty('callback_url');

    await adapter.createOrder({
      packId: 14894,
      productKeyword: 'flipkart',
      amountInr: '735.00',
      externalOrderId: 'e2',
      idempotencyKey: 'k2',
      callbackUrl: 'http://api.internal/internal/fulfillment/order-callback',
    });
    expect(calls[1].body).toMatchObject({
      callback_url: 'http://api.internal/internal/fulfillment/order-callback',
    });
  });

  it('reads the order out of the create envelope', async () => {
    const { stub } = makeStubFetch({
      createOrder: createEnvelope({
        order_id: 'ORD_AB12',
        status: 'PENDING',
        code: null,
        pin: null,
        error_code: null,
      }),
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await expect(
      adapter.createOrder({
        packId: 14894,
        productKeyword: 'flipkart',
        amountInr: '735.00',
        externalOrderId: 'e1',
        idempotencyKey: 'k1',
      }),
    ).resolves.toMatchObject({ providerOrderId: 'ORD_AB12', state: 'PENDING' });
  });

  it('maps a replayed create the same way', async () => {
    // The engine answers `duplicate: true` with the original order when it
    // recognises the idempotency key. Our caller must not be able to tell
    // the two apart — a retry of a submission is the same submission.
    const { stub } = makeStubFetch({
      createOrder: createEnvelope(
        {
          order_id: 'ORD_AB12',
          status: 'PENDING',
          code: null,
          pin: null,
          error_code: null,
        },
        true,
      ),
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    await expect(
      adapter.createOrder({
        packId: 14894,
        productKeyword: 'flipkart',
        amountInr: '735.00',
        externalOrderId: 'e1',
        idempotencyKey: 'k1',
      }),
    ).resolves.toMatchObject({ providerOrderId: 'ORD_AB12', state: 'PENDING' });
  });

  it('maps ALLOCATED to PROCESSING and QUEUED_PAUSED to PENDING', async () => {
    // Two states the engine has that our union does not: an order with an
    // account allocated to it is working, and one queued behind a pause has
    // not started. Neither is terminal, so neither may move money.
    for (const [status, expected] of [
      ['ALLOCATED', 'PROCESSING'],
      ['QUEUED_PAUSED', 'PENDING'],
    ] as const) {
      const { stub } = makeStubFetch({ order: { ...ORDER_JSON, status } });
      const adapter = new RooterAdapter({
        baseUrl: BASE_URL,
        secret: SECRET,
        fetch: stub,
      });
      await expect(adapter.readOrder('ord-14894')).resolves.toMatchObject({
        state: expected,
      });
    }
  });

  it('throws ProviderRejection with the error code on a 400', async () => {
    const { stub } = makeStubFetch({
      failWith: {
        status: 400,
        body: { detail: 'Price drifted beyond tolerance for flipkart.' },
      },
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const err = await adapter
      .createOrder({
        packId: 14894,
        productKeyword: 'flipkart',
        amountInr: '735.00',
        externalOrderId: 'e1',
        idempotencyKey: 'k1',
      })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ProviderRejection);
    expect((err as ProviderRejection).status).toBe(400);
    expect((err as ProviderRejection).errorCode).toBe(
      'Price drifted beyond tolerance for flipkart.',
    );
  });

  it('throws an ordinary error on a 503', async () => {
    const { stub } = makeStubFetch({
      failWith: { status: 503, body: { detail: 'No healthy accounts.' } },
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const err = await adapter
      .createOrder({
        packId: 14894,
        productKeyword: 'flipkart',
        amountInr: '735.00',
        externalOrderId: 'e1',
        idempotencyKey: 'k1',
      })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ProviderRejection);
  });

  it('throws an ordinary error on a 429', async () => {
    // A rate limit is the provider asking us to come back, not refusing the
    // order. Treating it as a refusal would refund a customer whose card the
    // provider never declined to sell.
    const { stub } = makeStubFetch({
      failWith: { status: 429, body: { detail: 'Too many requests.' } },
    });
    const adapter = new RooterAdapter({
      baseUrl: BASE_URL,
      secret: SECRET,
      fetch: stub,
    });

    const err = await adapter
      .createOrder({
        packId: 14894,
        productKeyword: 'flipkart',
        amountInr: '735.00',
        externalOrderId: 'e1',
        idempotencyKey: 'k1',
      })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ProviderRejection);
  });

  it('throws an ordinary error on a 403, because a bad secret is our fault', async () => {
    // The engine answers 403 for a wrong or missing `X-Api-Secret`
    // (`api_server.py:101`) and 503 when it has none configured. Neither is
    // the provider declining to sell the card: treating 403 as a refusal
    // would refund every in-flight order the moment a secret was rotated,
    // when the right answer is to leave them PENDING until it is fixed.
    for (const status of [401, 403]) {
      const { stub } = makeStubFetch({
        failWith: { status, body: { detail: 'Invalid website API secret.' } },
      });
      const adapter = new RooterAdapter({
        baseUrl: BASE_URL,
        secret: SECRET,
        fetch: stub,
      });

      const err = await adapter
        .createOrder({
          packId: 14894,
          productKeyword: 'flipkart',
          amountInr: '735.00',
          externalOrderId: 'e1',
          idempotencyKey: 'k1',
        })
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(ProviderRejection);
    }
  });
});
