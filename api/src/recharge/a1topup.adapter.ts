import { inrFromProviderString } from '../store/provider-money';
import {
  RechargeFault,
  RechargeRejection,
  type PlaceRechargeRequest,
  type ProviderRecharge,
  type RechargeProvider,
  type RechargeState,
} from './recharge.port';

/**
 * A1Topup, the recharge provider (docs/vendor/a1topup/OBSERVED-API.md).
 *
 * **Every response is HTTP 200.** A bad token, a missing parameter, an
 * un-whitelisted IP — all of them come back `200 OK` with a plain-text body
 * saying what went wrong. An adapter that branched on status code would read
 * success on every single failure, so nothing here looks at `res.ok` for
 * anything except a transport-level problem.
 *
 * The bodies are the contract, so the documented strings are matched as
 * literals, the vendor's own spelling included (`Paramenter is missing`).
 *
 * **Not probed against the live host.** Every adapter detail below comes from
 * the vendor's published guide rather than from watching the service answer,
 * because the token supplied on 2026-12-15 does not authenticate — see the
 * design doc's "Blocked" section. The Rooter integration found two wire-shape
 * assumptions wrong by probing; this one has not had that chance, and the
 * first thing to do with a working token is run the sandbox digit cases
 * against the real host.
 */

/**
 * The vendor asks for a 60-second timeout and says a timeout must be read as
 * pending rather than failed. We hold well under that: `advance` runs this
 * call inside a transaction holding the order row, and a minute per order is
 * a minute of a pooled connection. Thirty seconds is long enough for an
 * operator round trip and short enough that a wedged provider does not pin
 * the sweep.
 *
 * A timeout is never a failure here regardless of its length — it raises
 * `RechargeFault`, and `submittedAt` is what stops the retry from becoming a
 * second recharge.
 */
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/** The sandbox. Live is `/recharge`, and release gate 5.4.4 holds it shut. */
export const SANDBOX_BASE_URL = 'https://business.a1topup.com/sandbox';
export const LIVE_BASE_URL = 'https://business.a1topup.com/recharge';

/**
 * Bodies that mean "this request will never work" — our configuration or our
 * mistake, not the customer's recharge. Matched case-insensitively on a
 * normalised body because a plain-text contract is not a stable one.
 */
const REJECTION_BODIES: ReadonlyArray<{ match: string; reason: string }> = [
  { match: 'authentication fail', reason: 'INVALID_TOKEN' },
  // The vendor's own spelling. Kept verbatim: this is a wire literal, not prose.
  { match: 'paramenter is missing', reason: 'MISSING_PARAMETER' },
  { match: 'parameter is missing', reason: 'MISSING_PARAMETER' },
];

/**
 * Reasons the vendor reports as an ordinary `Failure`, with the reason in
 * `opid`, that are nonetheless **ours**. See `RechargeFault` for why these
 * must not refund the customer.
 */
const FAULT_REASONS: ReadonlyArray<{ match: string; reason: string }> = [
  { match: 'invalid ip', reason: 'INVALID_IP' },
  { match: 'low balance', reason: 'LOW_BALANCE' },
  { match: 'operator down', reason: 'OPERATOR_DOWN' },
  { match: 'service unavailable', reason: 'SERVICE_UNAVAILABLE' },
  /**
   * Observed 2026-12-17: `/status` for an `orderid` the vendor has no record
   * of answers `Failure` / `Transaction not found` / `txid` `"0"`.
   *
   * A fault rather than a rejection, and it is the most consequential entry in
   * this table. Taken as a refusal it refunds — correct when the submission
   * never arrived, and a double payout when it is merely in flight or not yet
   * recorded, because the recharge then lands on a customer who has their
   * money back. That is the single most expensive mistake this integration
   * can make.
   *
   * A fault alone would hold the funds forever, so `RechargeSettlementService`
   * time-boxes this one reason against `submitted_at` and refunds once an
   * order has stayed unknown past `NOT_FOUND_GRACE_MS`. The clock lives there
   * because the column does.
   */
  { match: 'transaction not found', reason: 'NOT_FOUND' },
];

/** The vendor's JSON, named exactly as their keys so the mapping reads as a table. */
interface A1TopupJson {
  txid?: unknown;
  status?: unknown;
  opid?: unknown;
  number?: unknown;
  amount?: unknown;
  orderid?: unknown;
  commission?: unknown;
  debited?: unknown;
  balance?: unknown;
}

export interface A1TopupAdapterOptions {
  baseUrl?: string;
  token: string;
  timeoutMs?: number;
}

export class A1TopupAdapter implements RechargeProvider {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;

  constructor(opts: A1TopupAdapterOptions) {
    const token = opts.token?.trim() ?? '';
    if (!token) {
      // Fails closed at construction, the way `SecretBox` does: an adapter
      // built without a credential starts fine and then answers
      // `Authentication fail!` to every recharge, and no screen can explain
      // why.
      throw new Error(
        'A1TopupAdapter needs a token. Set A1TOPUP_TOKEN, or leave it unset ' +
          'to select the mock adapter instead.',
      );
    }
    this.token = token;
    this.baseUrl = (opts.baseUrl?.trim() || SANDBOX_BASE_URL).replace(
      /\/+$/,
      '',
    );
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  async place(req: PlaceRechargeRequest): Promise<ProviderRecharge> {
    const body = await this.get('/api', {
      circlecode: req.circleCode,
      operatorcode: req.operatorCode,
      number: req.number,
      amount: req.amountInr,
      orderid: req.externalOrderId,
      ...(req.value1?.trim() ? { value1: req.value1.trim() } : {}),
      ...(req.value2?.trim() ? { value2: req.value2.trim() } : {}),
      format: 'json',
      // The only way to learn our own cost. Without it `debited` never
      // arrives and the COMPLETED journal has nothing to split on.
      commission: '1',
    });
    return this.toRecharge(body);
  }

  async read(externalOrderId: string): Promise<ProviderRecharge> {
    const body = await this.get('/status', {
      orderid: externalOrderId,
      format: 'json',
      commission: '1',
    });
    return this.toRecharge(body);
  }

  async balanceInr(): Promise<string> {
    const body = await this.get('/balance', {});
    // A bare number, e.g. `1542.50`. JSON is not offered on this endpoint.
    return inrFromProviderString(body.trim(), 'A1Topup');
  }

  /**
   * One request. Returns the raw body — parsing is the caller's, because
   * `/balance` answers a bare number and the others answer JSON.
   *
   * Refusals are raised here rather than returned, so no caller can forget to
   * check for them.
   */
  private async get(
    path: string,
    params: Record<string, string>,
  ): Promise<string> {
    const url = new URL(`${this.baseUrl}${path}`);
    // The token travels in the query string because that is the only way the
    // vendor accepts it. It therefore lands in access logs at every hop,
    // which is one more reason release gate 5.4.4 rotates it before live.
    url.searchParams.set('token', this.token);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      // A timeout or a dropped connection. We do not know whether the phone
      // was credited, so this can never be a failure — `RechargeFault` leaves
      // the order non-terminal and `submittedAt` stops the retry from
      // becoming a second recharge.
      throw new RechargeFault(
        `A1Topup could not be reached (${errName(err)}).`,
        'UNREACHABLE',
      );
    }

    const body = await res.text();

    // Only a transport-level problem reaches here as a status code; the
    // vendor's own errors are 200s with a plain-text body, handled below.
    if (!res.ok) {
      throw new RechargeFault(
        `A1Topup answered HTTP ${res.status}.`,
        `HTTP_${res.status}`,
      );
    }

    const normalised = body.trim().toLowerCase();
    for (const { match, reason } of REJECTION_BODIES) {
      if (normalised.includes(match)) {
        throw new RechargeRejection(
          `A1Topup refused the request: ${reason}.`,
          reason,
        );
      }
    }

    return body;
  }

  /** Their JSON into ours. The whole translation table. */
  private toRecharge(body: string): ProviderRecharge {
    let json: A1TopupJson;
    try {
      json = JSON.parse(body) as A1TopupJson;
    } catch {
      // `format=json` was asked for, so a body that is not JSON is a contract
      // break rather than a recharge outcome. Never a failure: we do not know
      // what happened to the money.
      throw new RechargeFault(
        'A1Topup answered something that is not JSON.',
        'UNPARSEABLE',
      );
    }

    const state = toRechargeState(json.status);
    const operatorRef =
      typeof json.opid === 'string' && json.opid.trim() !== ''
        ? json.opid.trim()
        : null;

    // The vendor dresses four of its own problems up as a customer-facing
    // `Failure`, with the reason in the field that otherwise carries the
    // operator's reference. Caught before the failure is believed.
    if (state === 'FAILURE' && operatorRef) {
      const lowered = operatorRef.toLowerCase();
      for (const { match, reason } of FAULT_REASONS) {
        if (lowered.includes(match)) {
          throw new RechargeFault(
            `A1Topup reported ${reason}; this is ours to fix, not the customer's recharge failing.`,
            reason,
          );
        }
      }
    }

    const txid = json.txid;
    const providerTxId =
      typeof txid === 'string'
        ? txid.trim()
        : typeof txid === 'number'
          ? String(txid)
          : '';
    if (!providerTxId) {
      throw new RechargeFault('A1Topup answered without a txid.', 'NO_TXID');
    }

    return {
      providerTxId,
      state,
      operatorRef,
      // Only present when the commission block came back, which it does not
      // on a Pending reply. Null is a real answer here, not a missing one.
      costInr:
        json.debited === undefined || json.debited === null
          ? null
          : inrFromProviderString(json.debited, 'A1Topup'),
    };
  }
}

/**
 * Their three words into ours, and nothing else.
 *
 * An unrecognised status refuses to map rather than defaulting — the same
 * rule `toProviderOrderState` follows in `rooter.adapter.ts`. A vendor that
 * gains a fourth status tomorrow must not have it arrive here disguised as a
 * failure, which would refund a customer whose recharge is still running.
 */
export function toRechargeState(status: unknown): RechargeState {
  if (typeof status !== 'string') {
    throw new RechargeFault(
      `A1Topup sent a non-string status: ${JSON.stringify(status)}.`,
      'UNKNOWN_STATUS',
    );
  }
  switch (status.trim().toLowerCase()) {
    case 'success':
      return 'SUCCESS';
    case 'failure':
      return 'FAILURE';
    case 'pending':
      return 'PENDING';
    default:
      throw new RechargeFault(
        `A1Topup sent a status this adapter does not know: ${status}.`,
        'UNKNOWN_STATUS',
      );
  }
}

/** A name, never a message — a message may carry anything the thrower chose. */
function errName(err: unknown): string {
  const name = (err as { name?: unknown })?.name;
  return typeof name === 'string' && name !== '' ? name : 'unknown error';
}
