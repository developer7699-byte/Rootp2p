import { Decimal, inr, inrString } from '../money/money';
import { inrFromProvider } from './provider-money';
import { toDeliveryType } from './fulfilment.port';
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
 * The provider refused this order and will refuse it again. A `4xx` means the
 * request itself is wrong — a drifted price, an unknown keyword, a product
 * that no longer exists — so retrying it every fifteen seconds holds the
 * customer's money forever against an order that can never succeed.
 * `StoreSettlementService` fails and refunds on this, and retries on anything
 * else.
 *
 * {@link TRANSIENT_4XX} is the exception list, and the test for membership is
 * whose fault the status is. A rate limit is the provider asking us to come
 * back; a rejected secret is our own configuration, and refunding every
 * in-flight order because somebody rotated a key would be the wrong answer to
 * a problem a human fixes in a minute.
 */
export class ProviderRejection extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errorCode: string | null,
  ) {
    super(message);
    this.name = 'ProviderRejection';
  }
}

/**
 * `4xx` statuses that are nonetheless faults rather than refusals, so an
 * order that hits one is left PENDING for the next sweep instead of refunded.
 *
 * - `401`/`403` — the engine's answer to a wrong or missing `X-Api-Secret`
 *   (`api_server.py:101`). Our credential, not the customer's order.
 * - `408`/`429` — come back later, said two ways.
 */
const TRANSIENT_4XX: ReadonlySet<number> = new Set([401, 403, 408, 429]);

/**
 * Strips provider cost/discount metadata out of a raw Rooter pack label so
 * meaningful plan names (like "Student - 1 Month", "Premium Lite - 1 Month",
 * "1 Month Ultimate", "100 Pokecoins", "60 UC", "Weekly Membership") survive
 * safely onto browser-facing cards without ever leaking our cost, margin,
 * discount percentage, or per-unit rate.
 *
 * Anything at or after the first `₹`, `~`, `(`, or `%` is cut off, trailing
 * promo badges (`Hot`, `Fast Selling`, etc.) are stripped, and any label
 * containing forbidden cost tokens or no alphabetic plan words falls back to
 * `₹<faceValue>`.
 */
function sanitizePlanLabel(raw?: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const beforePrice = raw.split(/[₹~$%(]/)[0] ?? '';
  const cleaned = beforePrice
    .replace(/\b(fast\s+selling|best\s+seller|popular|hot|new)\b/gi, '')
    .replace(/[\s\-–—:|,]+$/g, '')
    .replace(/^[\s\-–—:|,]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 64) return null;
  if (!/[A-Za-z]/.test(cleaned)) return null;
  if (/\b(gprc|margin|profit|discount|payable|cost)\b/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Our own display string, built from the face value — and optionally a
 * sanitized plan name when the provider pack represents a subscription tier
 * or game currency bundle rather than a plain rupee voucher. Never lets
 * provider cost, margin, or discount strings pass through to the browser.
 */
function buildLabel(faceValueInr: string, rawLabel?: unknown): string {
  const plan = sanitizePlanLabel(rawLabel);
  if (plan) return plan;
  const faceValue = inr(faceValueInr);
  const display = faceValue.isInteger()
    ? faceValue.toFixed(0)
    : faceValue.toFixed(2);
  return `₹${display}`;
}

/**
 * Wire shapes, named exactly as the provider's JSON keys so the field-by-field
 * mapping below reads as a translation table, not a guess. Only the keys this
 * adapter actually uses are declared — `label`, `denomination`,
 * `margin_percent`, `rooter_discount_percent`, `net_profit` and friends exist
 * on the real payload (per rooter-observed-api.md) but are deliberately never
 * typed here, so there is nothing for a careless `...pack` spread to pick up.
 */
interface RooterPackJson {
  pack_id: number;
  /**
   * Read ONLY inside `sanitizePlanLabel` (which truncates before any `₹`, `~`,
   * `(`, or `%` and rejects cost keywords) to preserve plan names like
   * "Student - 1 Month" vs "Premium Lite - 1 Month". Never passed through raw.
   */
  label?: string | null;
  face_value: number;
  customer_price: number;
  rooter_payable_price: number;
  in_stock: boolean;
}

interface RooterProductJson {
  product_id: number;
  keyword: string;
  name: string;
  category: string;
  requires_uid: boolean;
  uid_label: string | null;
  allow_custom?: boolean;
  min_custom?: number | null;
  max_custom?: number | null;
  /** Server-only margin used solely to price `is_custom` orders identically to `engine/monitor_bot/core/pricing.py`. Never exposed to browsers. */
  margin_percent?: number | null;
  packs: RooterPackJson[];
}

interface RooterSyncStatusJson {
  is_stale: boolean;
  last_successful_sync_at: string | null;
}

interface RooterCatalogJson {
  global_margin_percent?: number | null;
  sync_status: RooterSyncStatusJson;
  products: RooterProductJson[];
}

/**
 * The order shape, read from the engine's own serializer
 * (`monitor_bot/core/order_engine.py:_serialize_order`) now that the engine
 * is vendored in this repository. `status` stays typed `string` and is
 * validated at runtime by {@link toProviderOrderState}: the engine is ours,
 * but it is a separate process on its own release cadence, and a status it
 * gains tomorrow must not arrive here disguised as a value TypeScript had
 * promised was one of five.
 *
 * `rooter_payable_price`, `margin_percent` and `net_profit` do repeat on this
 * response, and are intentionally left untyped for the same reason as on the
 * catalogue shape above: there is nothing for a careless spread to pick up.
 */
interface RooterOrderJson {
  order_id: string;
  status: string;
  /**
   * Typed `string` and narrowed at runtime by {@link toDeliveryType}, for the
   * same reason `status` is: the engine ships on its own cadence, and a
   * delivery type it gains tomorrow must not arrive disguised as one of ours.
   */
  delivery_type: string | null;
  code: string | null;
  pin: string | null;
  error_code: string | null;
}

/**
 * `POST /api/v1/orders` wraps the order in an acceptance envelope
 * (`api_server.py:183-187`); `GET /api/v1/orders/{id}` answers the bare order
 * (`api_server.py:202`). `duplicate` is the engine recognising the
 * idempotency key, and it is deliberately not surfaced on `ProviderOrder`: a
 * retry of a submission is the same submission, and a caller that could tell
 * them apart would be invited to treat them differently.
 */
interface RooterCreateOrderJson {
  accepted: boolean;
  duplicate: boolean;
  order: RooterOrderJson;
}

/**
 * The engine's order states, mapped onto our five. Everything it can report
 * is listed here by name — `monitor_bot/core/order_engine.py` writes PENDING,
 * QUEUED_PAUSED, ALLOCATED, PROCESSING, COMPLETED, FAILED and MANUAL_REVIEW —
 * so a status missing from this table is a status the engine gained after
 * this was written, which is exactly the case
 * {@link toProviderOrderState} must refuse rather than guess at.
 *
 * The two that are not one-to-one:
 * - `ALLOCATED` — an account has been picked and the browser is working the
 *   order. In flight, same as PROCESSING.
 * - `QUEUED_PAUSED` — accepted but queued behind an operator pause. Not
 *   started, same as PENDING.
 *
 * Neither is terminal, so neither moves money, which is the only property of
 * this mapping that the ledger depends on.
 */
const PROVIDER_ORDER_STATES: Readonly<Record<string, ProviderOrderState>> = {
  PENDING: 'PENDING',
  QUEUED_PAUSED: 'PENDING',
  ALLOCATED: 'PROCESSING',
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  MANUAL_REVIEW: 'MANUAL_REVIEW',
};

/**
 * Every money field in this file is validated at runtime
 * (`inrFromProvider`) rather than trusted at the type level; `status` gets
 * the same treatment. Throwing here on an unrecognised value is deliberately
 * louder than silently passing an unknown string through as if it were a
 * `ProviderOrderState` — code elsewhere in the system switches on this union
 * exhaustively, and a stray provider value would otherwise reach one of those
 * switches disguised as a value TypeScript had promised was one of five.
 */
function toProviderOrderState(status: string): ProviderOrderState {
  const mapped = PROVIDER_ORDER_STATES[status];
  if (!mapped) {
    throw new Error(
      `Rooter order status "${status}" is not a recognised ProviderOrderState ` +
        `(expected one of ${Object.keys(PROVIDER_ORDER_STATES).join(', ')}).`,
    );
  }
  return mapped;
}

/**
 * Node's `fetch` has no default timeout, and `StoreSettlementService.advance`
 * calls into this adapter from inside a transaction that holds the
 * `gift_card_order` row (`FOR UPDATE`) and a pooled database connection —
 * not the customer's wallet balance, which is only locked afterwards, inside
 * `postDebit`'s own nested savepoint, once the provider's response is
 * already known. An unreachable provider — a dead TCP connection hangs far
 * longer than an HTTP error takes to arrive — would otherwise pin that order
 * row and connection for as long as the process lives. One named constant
 * rather than a bare number on every call site, so the bound is visible and
 * changed in one place.
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export interface RooterAdapterOptions {
  baseUrl: string;
  secret: string;
  /** Injected for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Overridable so a test can prove the bound without waiting ten seconds. */
  timeoutMs?: number;
}

/**
 * HTTP adapter for the fulfilment engine's website API. Every wire shape
 * below is read off the engine's own source, vendored at `engine/` in this
 * repository — `monitor_bot/api_server.py` for the routes and request models,
 * `monitor_bot/core/order_engine.py` for the order serializer. The earlier
 * RECONCILE-WITH-LIVE-API list, written when the provider's deployment was a
 * 404, is answered by
 * `docs/superpowers/specs/2026-12-13-rooter-self-hosted-integration-design.md`.
 *
 * The one rule every method here obeys: a provider object is never spread
 * into one of ours. Every field lands by explicit assignment, because that is
 * what stops a cost field (or anything else the provider bolts on later) from
 * silently surviving onto a browser-facing type.
 */
export class RooterAdapter implements FulfilmentProvider {
  private readonly baseUrl: string;
  private readonly secret: string;
  private readonly doFetch: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: RooterAdapterOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.secret = opts.secret;
    this.doFetch = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    // The engine reads two different headers for two different secrets
    // (`api_server.py:91-113`): `X-Api-Secret` for the website routes this
    // adapter uses, and `X-Admin-Secret` for the admin surface. This adapter
    // holds only the website secret and never sends an admin header — the
    // admin credential belongs to `EngineAdminClient` and to nothing else.
    return { 'x-api-secret': this.secret, ...extra };
  }

  /**
   * A non-2xx, sorted into the two kinds that matter to the money: a refusal
   * the provider will repeat, and a fault that may clear on the next sweep.
   * Anything `4xx` except `429` is the request itself being wrong.
   *
   * The engine reports the reason in FastAPI's `detail`, which is prose, not
   * a code — it is carried through as `errorCode` because it is the only
   * machine-reachable explanation the engine gives, and a support screen with
   * the provider's own sentence beats one with nothing. It is never shown to
   * a customer.
   *
   * See {@link TRANSIENT_4XX} for the statuses that stay faults.
   */
  private async failure(
    method: string,
    path: string,
    res: Response,
  ): Promise<Error> {
    let detail: string | null = null;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      // A non-JSON error body is itself unremarkable — a proxy's HTML 502,
      // say. The status is what classifies the failure, not the body.
    }

    const message = `Rooter ${method} ${path} failed with status ${res.status}.`;
    const isRefusal =
      res.status >= 400 && res.status < 500 && !TRANSIENT_4XX.has(res.status);
    return isRefusal
      ? new ProviderRejection(message, res.status, detail)
      : new Error(message);
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.doFetch(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: this.authHeaders(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw await this.failure('GET', path, res);
    }
    return (await res.json()) as T;
  }

  private async postJson<T>(
    path: string,
    body: unknown,
    idempotencyKey: string,
  ): Promise<T> {
    const res = await this.doFetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: this.authHeaders({
        'content-type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw await this.failure('POST', path, res);
    }
    return (await res.json()) as T;
  }

  private toPack(json: RooterPackJson): Pack {
    // Field by field, on purpose: face_value and customer_price are the only
    // two provider money fields a browser-facing Pack is allowed to carry.
    // `json.label` is passed solely through `sanitizePlanLabel`, which cuts
    // off everything from the first currency/tilde/paren/percent symbol so
    // cost, discount, and margin strings can never survive into `label`.
    const faceValueInr = inrFromProvider(json.face_value);
    return {
      packId: json.pack_id,
      label: buildLabel(faceValueInr, json.label),
      faceValueInr,
      priceInr: inrFromProvider(json.customer_price),
      inStock: json.in_stock,
    };
  }

  private async fetchCatalogJson(): Promise<RooterCatalogJson> {
    return this.getJson<RooterCatalogJson>('/api/v1/catalog');
  }

  async catalogue(): Promise<Catalogue> {
    const data = await this.fetchCatalogJson();
    // .map over packs is intentionally not wrapped in a try/catch per pack:
    // one pack whose price will not round-trip through NUMERIC(20,2) throws
    // and aborts the whole catalogue read, rather than silently serving a
    // catalogue with that pack missing (brief step 2, last test).
    const products: Product[] = data.products.map((p) => {
      const allowCustom = Boolean(p.allow_custom);
      const minCustomInr = allowCustom
        ? inrFromProvider(p.min_custom ?? 10)
        : null;
      const maxCustomInr = allowCustom
        ? inrFromProvider(p.max_custom ?? 10000)
        : null;
      return {
        productId: p.product_id,
        keyword: p.keyword,
        name: p.name,
        category: p.category,
        requiresUid: p.requires_uid,
        uidLabel: p.uid_label,
        allowCustom,
        minCustomInr,
        maxCustomInr,
        packs: p.packs.map((pack) => this.toPack(pack)),
      };
    });

    return {
      products,
      isStale: data.sync_status.is_stale,
      syncedAt: data.sync_status.last_successful_sync_at
        ? new Date(data.sync_status.last_successful_sync_at)
        : null,
    };
  }

  async packForOrder(packId: number): Promise<PackForOrder | null> {
    // No documented per-pack lookup route beyond GET /api/v1/catalog/{id},
    // which needs a product id we don't have for a bare pack id. Reading the
    // whole catalogue and searching it is the same shape the in-memory mock
    // uses (its packIndex), and reuses the exact field mapping toPack already
    // validates.
    const data = await this.fetchCatalogJson();
    for (const product of data.products) {
      const pack = product.packs.find((p) => p.pack_id === packId);
      if (!pack) continue;
      return {
        ...this.toPack(pack),
        productId: product.product_id,
        productName: product.name,
        keyword: product.keyword,
        costInr: inrFromProvider(pack.rooter_payable_price),
        requiresUid: product.requires_uid,
        uidLabel: product.uid_label,
      };
    }
    return null;
  }

  async customPackForOrder(
    keyword: string,
    amountInr: string,
  ): Promise<PackForOrder | null> {
    const data = await this.fetchCatalogJson();
    const product = data.products.find(
      (p) => p.keyword.trim().toLowerCase() === keyword.trim().toLowerCase(),
    );
    if (!product || !product.allow_custom) return null;

    let amount: Decimal;
    try {
      amount = inr(amountInr);
    } catch {
      return null;
    }
    if (!amount.isInteger() || amount.lte(0)) return null;

    const minCustom = inr(inrFromProvider(product.min_custom ?? 10));
    const maxCustom = inr(inrFromProvider(product.max_custom ?? 10000));
    if (amount.lt(minCustom) || amount.gt(maxCustom)) return null;

    const effectiveMargin = new Decimal(
      String(product.margin_percent ?? data.global_margin_percent ?? 0),
    );
    // Exact mirror of `engine/monitor_bot/core/pricing.py:calculate_customer_price`
    // (ROUND_HALF_UP to 2 decimal places).
    const factor = new Decimal(1).plus(effectiveMargin.div(100));
    const customerPrice = amount
      .times(factor)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const faceValueInr = inrString(amount);

    return {
      packId: null,
      isCustom: true,
      label: `Custom ₹${amount.toFixed(0)}`,
      faceValueInr,
      priceInr: inrString(customerPrice),
      costInr: faceValueInr,
      inStock: true,
      productId: product.product_id,
      productName: product.name,
      keyword: product.keyword,
      requiresUid: product.requires_uid,
      uidLabel: product.uid_label,
    };
  }

  async createOrder(req: CreateOrderRequest): Promise<ProviderOrder> {
    // The engine's `CreateOrderRequest` (`api_server.py:22-38`) requires
    // external_order_id, product_keyword, amount and payment_verified, and
    // answers 422 without any of them. `pack_id` is sent for fixed packs;
    // for custom-amount orders (`is_custom: true`), `pack_id` is omitted so
    // the engine runs `resolve_order_pricing(is_custom=True)`.
    const body: Record<string, unknown> = {
      product_keyword: req.productKeyword,
      amount: req.amountInr,
      external_order_id: req.externalOrderId,
      payment_verified: true,
    };
    if (req.isCustom) {
      body.is_custom = true;
    } else if (req.packId !== null) {
      body.pack_id = req.packId;
    }
    if (req.gamingUid !== undefined) {
      body.gaming_uid = req.gamingUid;
    }
    // Omitted rather than sent null when there is none: the engine treats a
    // present-but-empty callback_url as a URL to post to, and its SSRF guard
    // would then alert on every order.
    if (req.callbackUrl !== undefined) {
      body.callback_url = req.callbackUrl;
    }

    const data = await this.postJson<RooterCreateOrderJson>(
      '/api/v1/orders',
      body,
      req.idempotencyKey,
    );
    return this.toProviderOrder(data.order);
  }

  async readOrder(providerOrderId: string): Promise<ProviderOrder> {
    const data = await this.getJson<RooterOrderJson>(
      `/api/v1/orders/${encodeURIComponent(providerOrderId)}`,
    );
    return this.toProviderOrder(data);
  }

  private toProviderOrder(data: RooterOrderJson): ProviderOrder {
    // Field by field again: rooter_payable_price, margin_percent and
    // net_profit are documented to repeat on this response, and ProviderOrder
    // simply has no field for them to land on.
    return {
      providerOrderId: data.order_id,
      state: toProviderOrderState(data.status),
      deliveryType: toDeliveryType(data.delivery_type),
      code: data.code ?? null,
      pin: data.pin ?? null,
      errorCode: data.error_code ?? null,
    };
  }
}
