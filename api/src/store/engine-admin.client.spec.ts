import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { EngineAdminClient } from './engine-admin.client';

const BASE_URL = 'https://engine.example.test';
const ADMIN_SECRET = 'admin-secret-not-a-real-one';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  signal?: AbortSignal | null;
}

function makeStubFetch(answer: { status?: number; body?: unknown } = {}): {
  stub: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  // Every answer is already in memory; the async signature is `typeof fetch`'s.
  // eslint-disable-next-line @typescript-eslint/require-await
  const stub = jest.fn(async (url: string, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(
      (init?.headers ?? {}) as Record<string, string>,
    )) {
      headers[k.toLowerCase()] = v;
    }
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers,
      body:
        typeof init?.body === 'string'
          ? (JSON.parse(init.body) as unknown)
          : undefined,
      signal: init?.signal,
    });
    const status = answer.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      // eslint-disable-next-line @typescript-eslint/require-await
      json: async () => answer.body ?? { ok: true },
    } as Response;
  });
  return { stub: stub as typeof fetch, calls };
}

/** Settles only when the signal it was given aborts — a dead connection. */
const neverAnswers: typeof fetch = ((_url: string, init?: RequestInit) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    });
  })) as unknown as typeof fetch;

function settles(ms: number): Promise<'pending'> {
  return new Promise((resolve) => setTimeout(() => resolve('pending'), ms));
}

/**
 * The admin half of the engine's API, behind our own guard.
 *
 * This is the only thing in the system that holds the engine's admin secret.
 * `RooterAdapter` holds the website secret and the two never swap: an admin
 * credential sent on a storefront call would be handed to a path that does
 * not need it, and a storefront credential on an admin call simply fails.
 */
describe('EngineAdminClient', () => {
  it('sends the admin secret under x-admin-secret', async () => {
    const { stub, calls } = makeStubFetch();
    const engine = new EngineAdminClient({
      baseUrl: BASE_URL,
      adminSecret: ADMIN_SECRET,
      fetch: stub,
    });

    await engine.stock();

    expect(calls[0].headers['x-admin-secret']).toBe(ADMIN_SECRET);
    // The engine reads a different header for the storefront routes
    // (`api_server.py:91-113`). Sending both would hand the admin credential
    // to a path that has no business with it.
    expect(calls[0].headers['x-api-secret']).toBeUndefined();
  });

  it('bounds a call with a timeout', async () => {
    const engine = new EngineAdminClient({
      baseUrl: BASE_URL,
      adminSecret: ADMIN_SECRET,
      fetch: neverAnswers,
      timeoutMs: 10,
    });

    await expect(engine.stock()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('gives single-product and full syncs longer bounds than ordinary calls', async () => {
    // A single-product sync opens Chromium against Rooter (often >10s), and a
    // full sync walks every product for minutes. On the ordinary bound either
    // would abort and look like a dead engine, inviting a retry behind a run
    // that is still going against a single-process browser pool.
    const engine = new EngineAdminClient({
      baseUrl: BASE_URL,
      adminSecret: ADMIN_SECRET,
      fetch: neverAnswers,
      timeoutMs: 10,
      browserTimeoutMs: 5_000,
      syncTimeoutMs: 5_000,
    });

    await expect(engine.stock()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(
      Promise.race([engine.sync('flipkart').catch(() => 'aborted'), settles(150)]),
    ).resolves.toBe('pending');
    await expect(
      Promise.race([engine.sync().catch(() => 'aborted'), settles(150)]),
    ).resolves.toBe('pending');
  });

  it('throws ServiceUnavailableException when the engine is unreachable', async () => {
    const dead: typeof fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    const engine = new EngineAdminClient({
      baseUrl: BASE_URL,
      adminSecret: ADMIN_SECRET,
      fetch: dead,
    });

    // 503, never 500: a dead engine is not our fault, and the screen must be
    // able to say "the engine is unreachable" rather than "something broke".
    await expect(engine.stock()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('throws ServiceUnavailableException on a 5xx from the engine', async () => {
    const { stub } = makeStubFetch({
      status: 503,
      body: { detail: 'WEBSITE_API_SECRET is not configured on server.' },
    });
    const engine = new EngineAdminClient({
      baseUrl: BASE_URL,
      adminSecret: ADMIN_SECRET,
      fetch: stub,
    });

    await expect(engine.alerts(true)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('turns a 404 into a NotFoundException', async () => {
    // The engine answers 404 for an alert or an order it does not have. An
    // admin acting on a stale screen must be told that, not told the engine
    // is down.
    const { stub } = makeStubFetch({
      status: 404,
      body: { detail: 'Alert not found' },
    });
    const engine = new EngineAdminClient({
      baseUrl: BASE_URL,
      adminSecret: ADMIN_SECRET,
      fetch: stub,
    });

    await expect(engine.ackAlert(42)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('turns another 4xx into a BadRequestException carrying the engine’s reason', async () => {
    const { stub } = makeStubFetch({
      status: 400,
      body: { detail: 'margin_percent is required for global margin' },
    });
    const engine = new EngineAdminClient({
      baseUrl: BASE_URL,
      adminSecret: ADMIN_SECRET,
      fetch: stub,
    });

    await expect(engine.setMargin({ marginPercent: null })).rejects.toThrow(
      /margin_percent is required/,
    );
  });

  it('refuses to be built without an admin secret', () => {
    // Fails at construction, not on the first click: an admin proxy with no
    // credential is a screen full of 403s nobody can explain.
    expect(
      () =>
        new EngineAdminClient({
          baseUrl: BASE_URL,
          adminSecret: '',
          fetch: makeStubFetch().stub,
        }),
    ).toThrow(/ROOTER_ADMIN_SECRET/);
  });

  describe('the routes it calls', () => {
    it('reads health from the unauthenticated storefront route', async () => {
      const { stub, calls } = makeStubFetch({
        body: { status: 'ok', mode: 'DRY_RUN' },
      });
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await expect(engine.health()).resolves.toMatchObject({ mode: 'DRY_RUN' });
      expect(calls[0].url).toBe(`${BASE_URL}/api/v1/health`);
    });

    it('resolves a held order', async () => {
      const { stub, calls } = makeStubFetch();
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.resolveOrder('ORD_AB12', {
        status: 'COMPLETED',
        code: 'CODE-1',
        pin: 'PIN-1',
        note: 'delivered by hand',
      });

      expect(calls[0].method).toBe('POST');
      expect(calls[0].url).toBe(
        `${BASE_URL}/api/v1/admin/orders/ORD_AB12/resolve`,
      );
      expect(calls[0].body).toMatchObject({
        status: 'COMPLETED',
        code: 'CODE-1',
        pin: 'PIN-1',
        note: 'delivered by hand',
      });
    });

    it('pauses with a reason and resumes without one', async () => {
      const { stub, calls } = makeStubFetch();
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.pause('provider price feed is wrong');
      await engine.resume();

      expect(calls[0].url).toBe(`${BASE_URL}/api/v1/admin/pause`);
      expect(calls[0].body).toMatchObject({
        reason: 'provider price feed is wrong',
      });
      expect(calls[1].url).toBe(`${BASE_URL}/api/v1/admin/resume`);
      expect(calls[1].method).toBe('POST');
    });

    it('asks for alerts with the unacknowledged filter in the query', async () => {
      const { stub, calls } = makeStubFetch({ body: { alerts: [], count: 0 } });
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.alerts(true);
      await engine.alerts(false);

      expect(calls[0].url).toContain('unacknowledged_only=true');
      expect(calls[1].url).toContain('unacknowledged_only=false');
    });

    it('acknowledges one alert by id', async () => {
      const { stub, calls } = makeStubFetch();
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.ackAlert(7);

      expect(calls[0].method).toBe('POST');
      expect(calls[0].url).toBe(`${BASE_URL}/api/v1/admin/alerts/7/ack`);
    });

    it('passes a sync keyword as a query parameter, not a body', async () => {
      // `admin_trigger_sync` takes `keyword` as `Query(None)`
      // (`api_server.py:312`); sent in a body it would be ignored and the
      // single-product sync would silently become a full one.
      const { stub, calls } = makeStubFetch();
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.sync('flipkart');
      await engine.sync();

      expect(calls[0].url).toBe(
        `${BASE_URL}/api/v1/admin/sync?keyword=flipkart`,
      );
      expect(calls[0].body).toBeUndefined();
      expect(calls[1].url).toBe(`${BASE_URL}/api/v1/admin/sync`);
    });

    it('toggles a product with PATCH', async () => {
      const { stub, calls } = makeStubFetch();
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.setProductActive('free-fire', true);

      expect(calls[0].method).toBe('PATCH');
      expect(calls[0].url).toBe(`${BASE_URL}/api/v1/admin/products/free-fire`);
      expect(calls[0].body).toMatchObject({ is_active: true });
    });

    it('escapes a keyword that would otherwise change the path', async () => {
      const { stub, calls } = makeStubFetch();
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.setProductActive('../alerts/1/ack', false);

      expect(calls[0].url).toBe(
        `${BASE_URL}/api/v1/admin/products/..%2Falerts%2F1%2Fack`,
      );
    });

    it('reads and writes the margin, global and per product', async () => {
      const { stub, calls } = makeStubFetch({
        body: { global_margin_percent: 1.0 },
      });
      const engine = new EngineAdminClient({
        baseUrl: BASE_URL,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.margin();
      await engine.setMargin({ marginPercent: 2.5 });
      await engine.setMargin({ marginPercent: 3, productKeyword: 'swiggy' });

      expect(calls[0].method).toBe('GET');
      expect(calls[0].url).toBe(`${BASE_URL}/api/v1/admin/margin`);
      expect(calls[1].body).toEqual({ margin_percent: 2.5 });
      expect(calls[2].body).toEqual({
        margin_percent: 3,
        product_keyword: 'swiggy',
      });
    });

    it('never calls a path with a doubled or missing slash', async () => {
      const { stub, calls } = makeStubFetch({ body: { ok: true } });
      const engine = new EngineAdminClient({
        baseUrl: `${BASE_URL}/`,
        adminSecret: ADMIN_SECRET,
        fetch: stub,
      });

      await engine.stock();

      expect(calls[0].url).toBe(`${BASE_URL}/api/v1/admin/stock`);
    });
  });
});
