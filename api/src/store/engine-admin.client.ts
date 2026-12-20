import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

/**
 * The ordinary bound. Every admin call is a database read or a small write on
 * the engine's side and answers immediately; a dead TCP connection, left
 * unbounded, would hang an admin's request for as long as the process lives.
 * Matches `DEFAULT_REQUEST_TIMEOUT_MS` in `rooter.adapter.ts` for the same
 * reason.
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Nest cannot inject a class that may be `null`, and this one may be: there
 * is no engine to administer when `ROOTER_BASE_URL` is unset. The token makes
 * the absence explicit at every injection site instead of hiding it behind an
 * instance that would throw on first use.
 */
export const ENGINE_ADMIN = Symbol('ENGINE_ADMIN');

/**
 * The bound for a full catalogue sync, which is a different kind of
 * operation: `sync_all_products` drives Playwright Chromium across every
 * product in the catalogue and takes minutes. On the ordinary bound it would
 * abort every single time, look exactly like a dead engine, and invite the
 * admin to press the button again — starting a second sync behind the first,
 * against a browser pool that must stay single-process.
 */
const SYNC_TIMEOUT_MS = 300_000;

/**
 * The bound for the two account calls that drive a browser: a cookie import
 * and a live health check. Both end in `check_account_session`
 * (`rooter_client.py:674`), which opens Chromium against Rooter with a
 * 45-second navigation timeout of its own. Measured at eleven seconds and
 * over on this machine, so the ordinary ten-second bound aborted every time.
 *
 * Aborting here is worse than a slow request. The engine does not stop when we
 * give up: it finishes the import and marks the account healthy, so the admin
 * reads "the engine could not be reached", presses the button again, and is
 * signing in an account that is already signed in. Shorter than the sync
 * bound because this is one page load, not the whole catalogue.
 */
const BROWSER_CALL_TIMEOUT_MS = 120_000;

export interface EngineAdminClientOptions {
  baseUrl: string;
  adminSecret: string;
  /** Injected for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Overridable so a test can prove the bound without waiting ten seconds. */
  timeoutMs?: number;
  /** Overridable for browser-driven single-page calls (see {@link BROWSER_CALL_TIMEOUT_MS}). */
  browserTimeoutMs?: number;
  /** Overridable for the same reason, separately — see {@link SYNC_TIMEOUT_MS}. */
  syncTimeoutMs?: number;
}

export interface ResolveOrderBody {
  status: 'COMPLETED' | 'FAILED';
  code?: string;
  pin?: string;
  note: string;
}

export interface SetMarginBody {
  /** `null` clears a per-product override. 0 to 50, the engine's own bound. */
  marginPercent: number | null;
  /** Absent sets the global margin; present sets that product's override. */
  productKeyword?: string;
}

/**
 * The engine's admin API, as seen from our server.
 *
 * **This is the only thing in the system that holds the engine's admin
 * secret.** `RooterAdapter` holds the website secret and the two never meet:
 * the engine reads `X-Admin-Secret` for these routes and `X-Api-Secret` for
 * the storefront ones (`api_server.py:91-113`), so one credential cannot
 * reach the other's surface even by accident.
 *
 * Every method answers `unknown`. The engine's admin payloads are its own
 * operational detail — account summaries, stock reports, profit statistics —
 * and typing them here would be a second schema to keep in step with a
 * service on its own release cadence, for no benefit: the controller above
 * forwards them to a screen, and the one thing that must never happen (a cost
 * figure reaching a customer) is prevented by these routes being
 * `SUPER_ADMIN`-only, not by their shape.
 *
 * Failures are sorted into three answers, because an admin staring at a
 * screen needs to know which of three different things went wrong:
 * unreachable or broken engine (503), acting on something that is no longer
 * there (404), and a request the engine refused (400, carrying its own
 * reason). A single 500 for all three would be a screen that says "something
 * broke" and nothing else.
 */
export class EngineAdminClient {
  private readonly baseUrl: string;
  private readonly adminSecret: string;
  private readonly doFetch: typeof fetch;
  private readonly timeoutMs: number;
  private readonly browserTimeoutMs: number;
  private readonly syncTimeoutMs: number;

  constructor(opts: EngineAdminClientOptions) {
    if (!opts.adminSecret?.trim()) {
      // At construction, not on the first click. Nest builds this while the
      // application is still wiring itself, so a deployment that forgot the
      // credential fails to start rather than serving an admin a panel whose
      // every engine control answers 403 with nothing to explain why. Same
      // rule `SecretBox` follows.
      throw new Error(
        'EngineAdminClient needs ROOTER_ADMIN_SECRET. Without it every engine ' +
          'admin control answers 403 and no screen can say why.',
      );
    }
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.adminSecret = opts.adminSecret;
    this.doFetch = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.browserTimeoutMs = opts.browserTimeoutMs ?? BROWSER_CALL_TIMEOUT_MS;
    this.syncTimeoutMs = opts.syncTimeoutMs ?? SYNC_TIMEOUT_MS;
  }

  /**
   * The engine's own health, read from the **storefront** route: it is
   * unauthenticated (`api_server.py:120`) and there is no admin equivalent.
   * The admin header is sent anyway and harmlessly ignored — one code path
   * for every call is worth more than saving a header.
   */
  health(): Promise<unknown> {
    return this.call('GET', '/api/v1/health');
  }

  /**
   * Resolves an order the engine is holding in MANUAL_REVIEW.
   *
   * This moves no money of ours. The engine fires its signed callback on the
   * resolution, and `settleFrom` is what posts our journal — so a resolve
   * here and a refund here would be a double posting. See the controller.
   */
  resolveOrder(
    providerOrderId: string,
    body: ResolveOrderBody,
  ): Promise<unknown> {
    return this.call(
      'POST',
      `/api/v1/admin/orders/${encodeURIComponent(providerOrderId)}/resolve`,
      {
        status: body.status,
        code: body.code,
        pin: body.pin,
        note: body.note,
      },
    );
  }

  /** Stops the engine taking new orders. Queued orders hold customer money. */
  pause(reason: string): Promise<unknown> {
    return this.call('POST', '/api/v1/admin/pause', { reason });
  }

  /** Resumes, and the engine works through everything it queued while paused. */
  resume(): Promise<unknown> {
    return this.call('POST', '/api/v1/admin/resume');
  }

  alerts(unacknowledgedOnly: boolean): Promise<unknown> {
    return this.call(
      'GET',
      `/api/v1/admin/alerts?unacknowledged_only=${String(unacknowledgedOnly)}`,
    );
  }

  ackAlert(alertId: number): Promise<unknown> {
    return this.call(
      'POST',
      `/api/v1/admin/alerts/${encodeURIComponent(String(alertId))}/ack`,
    );
  }

  /**
   * Re-reads the provider's prices. With a keyword, one product — which still
   * drives Chromium for a full Rooter page load, so it needs the browser
   * timeout rather than the 10-second ordinary bound; without one, every
   * product, which drives Chromium for minutes — hence the sync bound.
   *
   * `keyword` is a query parameter, not a body: that is how
   * `admin_trigger_sync` declares it (`api_server.py:312`), and a body would
   * be ignored, silently turning a one-product sync into a full one.
   */
  sync(keyword?: string): Promise<unknown> {
    const path = keyword
      ? `/api/v1/admin/sync?keyword=${encodeURIComponent(keyword)}`
      : '/api/v1/admin/sync';
    return this.call('POST', path, undefined, {
      timeoutMs: keyword ? this.browserTimeoutMs : this.syncTimeoutMs,
    });
  }

  stock(): Promise<unknown> {
    return this.call('GET', '/api/v1/admin/stock');
  }

  /** Re-enabling a product is also what clears an auto-pause from UI drift. */
  setProductActive(keyword: string, isActive: boolean): Promise<unknown> {
    return this.call(
      'PATCH',
      `/api/v1/admin/products/${encodeURIComponent(keyword)}`,
      { is_active: isActive },
    );
  }

  margin(): Promise<unknown> {
    return this.call('GET', '/api/v1/admin/margin');
  }

  /**
   * Every Rooter account the engine holds, with its health, its notional
   * budget and whether a session file is on disk
   * (`admin_list_accounts`, `api_server.py:208`). Carries no credential: the
   * engine's summary reports *whether* a session exists, never its contents.
   */
  accounts(): Promise<unknown> {
    return this.call('GET', '/api/v1/admin/accounts');
  }

  /**
   * Hands one Rooter account a fresh `user_auth` token or cookie JSON.
   *
   * The engine does more here than store the string: `import_cookie_detailed`
   * builds a fresh storage_state, drives a live verification against Rooter,
   * and only then flips the account healthy and clears its failure counter
   * and cooldown (`account_manager.py:118`). That is why re-importing an
   * unchanged token still revives an account the circuit breaker shut off —
   * nothing else ever re-checks a session marked unhealthy.
   *
   * `cookieOrToken` is a live credential. It goes engine-ward and nowhere
   * else: never logged, never echoed to a response, never written to the
   * audit row.
   *
   * A success here is weaker than it reads. The engine's verification answered
   * `logged_in: true, "Session Active!"` for the literal string
   * `not-a-real-token-probe` (measured 2026-12-13), so it confirms the paste
   * was accepted, not that Rooter honoured it. Callers must not present this
   * as proof the account can buy — only a purchase proves that.
   */
  importAccountCookie(
    accountId: number,
    cookieOrToken: string,
  ): Promise<unknown> {
    return this.call(
      'POST',
      `/api/v1/admin/accounts/${encodeURIComponent(String(accountId))}/cookie`,
      { cookie_or_token: cookieOrToken },
      { timeoutMs: this.browserTimeoutMs },
    );
  }

  /**
   * Reads one account's **live** Rooter wallet balance and session state.
   *
   * This is the only call that produces a real figure. `account_manager`'s
   * stored `balance` is whatever was last written — a number an operator
   * typed through `set_account_balance`, or the reading from the last check —
   * and it drifts as orders spend against it. `refresh_account_health` opens
   * Chromium on shop.rooter.gg, scrapes the wallet out of the header
   * (`_extract_wallet_and_auth_state`) and writes it back
   * (`account_manager.py:218`), so after this the stored figure is the real
   * one as of now.
   *
   * It is a read of Rooter but a write of ours: a healthy result also clears
   * the account's consecutive failures and its cooldown. That makes it the
   * second way to revive an account the circuit breaker shut off, and the one
   * that needs no credential to hand.
   */
  refreshAccountHealth(accountId: number): Promise<unknown> {
    return this.call(
      'POST',
      `/api/v1/admin/accounts/${encodeURIComponent(String(accountId))}/health-check`,
      undefined,
      { timeoutMs: this.browserTimeoutMs },
    );
  }

  setMargin(body: SetMarginBody): Promise<unknown> {
    // Field by field, and `product_keyword` omitted rather than sent null:
    // the engine branches on its presence to decide between a per-product
    // override and the global margin (`admin_set_margin`), and a null would
    // be present.
    const payload: Record<string, unknown> = {
      margin_percent: body.marginPercent,
    };
    if (body.productKeyword !== undefined) {
      payload.product_keyword = body.productKeyword;
    }
    return this.call('POST', '/api/v1/admin/margin', payload);
  }

  private async call(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
    over: { timeoutMs?: number } = {},
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      'x-admin-secret': this.adminSecret,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';

    let res: Response;
    try {
      res = await this.doFetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(over.timeoutMs ?? this.timeoutMs),
      });
    } catch (err) {
      // A timeout and a refused connection arrive here identically, and both
      // mean the same thing to the screen: the engine could not be reached.
      // Never the error's message — it can carry the URL and, on some
      // runtimes, the request headers with it.
      throw new ServiceUnavailableException(
        `The fulfilment engine could not be reached (${errName(err)}).`,
      );
    }

    if (!res.ok) throw await this.failure(method, path, res);
    return (await res.json()) as unknown;
  }

  private async failure(
    method: string,
    path: string,
    res: Response,
  ): Promise<Error> {
    let detail: string | null = null;
    try {
      const parsed = (await res.json()) as { detail?: unknown };
      if (typeof parsed.detail === 'string') detail = parsed.detail;
    } catch {
      // A non-JSON error body — a proxy's HTML 502, say. The status is what
      // classifies the failure.
    }

    if (res.status === 404) {
      return new NotFoundException(
        detail ?? 'The fulfilment engine has no such record.',
      );
    }
    if (res.status >= 400 && res.status < 500) {
      // The engine's own `detail` is prose written for an operator, and it is
      // the only explanation there is. 401 and 403 land here too: they mean
      // ROOTER_ADMIN_SECRET is wrong, which is a configuration fault an admin
      // needs told plainly rather than dressed up as a dead engine.
      return new BadRequestException(
        detail ?? `The fulfilment engine refused ${method} ${path}.`,
      );
    }
    return new ServiceUnavailableException(
      detail ?? `The fulfilment engine failed ${method} ${path}.`,
    );
  }
}

/** The error's name, never its message. Mirrors `errorName` in settlement.service.ts. */
function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown error';
}
