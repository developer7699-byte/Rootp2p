/**
 * The seam between a recharge and whoever puts the value on the phone
 * (docs/superpowers/specs/2026-12-15-mobile-recharge-a1topup-design.md).
 *
 * A second port beside `FulfilmentProvider` rather than a second adapter
 * behind it, which is a deliberate departure from 2026-12-05 rule 1 and is
 * argued in the design doc. The short version: that rule was protecting two
 * properties — the browser never learns which provider is behind a purchase,
 * and a mock sits behind the same seam for every test and demo — and both
 * survive a second port. What does not survive is the interface itself.
 * `fulfilment.port.ts` addresses a pack by id out of a catalogue; A1Topup has
 * no catalogue endpoint and no packs, and a recharge is an operator, a circle,
 * a number and whatever amount the customer typed.
 */
export const RECHARGE_PROVIDER = Symbol('RECHARGE_PROVIDER');

/**
 * The provider's three words, and only those three. A1Topup answers
 * `Success`, `Failure` or `Pending`; anything else is a wire shape we do not
 * recognise and `toRechargeState` refuses it rather than guessing.
 */
export type RechargeState = 'PENDING' | 'SUCCESS' | 'FAILURE';

export interface PlaceRechargeRequest {
  /** The vendor's operator code — `A`, `RC`, `BT`… See `operators.ts`. */
  operatorCode: string;
  /** The vendor's circle code. `0` is accepted and means unknown. */
  circleCode: string;
  number: string;
  /** Rupees, as a string. The vendor refuses anything under ₹10. */
  amountInr: string;
  /**
   * Our order id, sent as their `orderid`. Theirs to refuse if repeated,
   * which is a second idempotency guard underneath our own.
   */
  externalOrderId: string;
}

export interface ProviderRecharge {
  /** The vendor's `txid`. */
  providerTxId: string;
  state: RechargeState;
  /**
   * The operator's reference on success — and the *reason* on failure, which
   * is the vendor overloading one field. Only `state` says which it is.
   */
  operatorRef: string | null;
  /**
   * What the vendor actually took from our float: their `debited`, which is
   * the amount less their commission.
   *
   * Null when they did not say — a `Pending` reply carries no commission
   * block, and the figure only becomes knowable once the recharge resolves.
   * The `COMPLETED` journal cannot be posted while it is null, because the
   * split of `LOCKED` into `EXTERNAL` and `REVENUE` has no other source.
   */
  costInr: string | null;
}

export type ConnectionType = 'PREPAID' | 'POSTPAID';

export interface OperatorLookupResult {
  number: string;
  operatorCode: string;
  operatorName: string;
  circleCode: string | null;
  circleName: string | null;
  connectionType: ConnectionType;
}

export type PostpaidBillStatus = 'DUE' | 'NO_BILL_DUE';

export interface PostpaidBillResult {
  number: string;
  operatorCode: string;
  status: PostpaidBillStatus;
  amountInr: string | null;
  dueDate: string | null;
  customerName: string | null;
  billPeriod: string | null;
}

export interface RechargePlanItem {
  id: string;
  amountInr: string;
  category: string;
  validity: string | null;
  data: string | null;
  dailyData: string | null;
  calls: string | null;
  sms: string | null;
  benefits: string[];
  description: string | null;
  popular?: boolean;
}

export interface RechargePlansResult {
  operatorCode: string;
  circleCode: string | null;
  plans: RechargePlanItem[];
}

export interface RechargeProvider {
  /** Place a recharge. Throws `RechargeFault` for anything retryable. */
  place(req: PlaceRechargeRequest): Promise<ProviderRecharge>;
  /** Read one back by our own order id. The authority for settlement. */
  read(externalOrderId: string): Promise<ProviderRecharge>;
  /** Our float with the vendor, in rupees. For the admin screen. */
  balanceInr(): Promise<string>;
  /** Optional: detect operator, circle & Prepaid/Postpaid (MNP-safe). */
  lookup?(number: string): Promise<OperatorLookupResult>;
  /** Optional: fetch live postpaid bill for a detected postpaid number. */
  fetchBill?(number: string, operatorCode: string): Promise<PostpaidBillResult>;
  /** Optional: fetch live recharge plans for an operator & circle. */
  plans?(
    operatorCode: string,
    circleCode: string | null,
    connectionType: ConnectionType,
  ): Promise<RechargePlansResult>;
}

/**
 * Something went wrong that is **ours**, not the customer's.
 *
 * The vendor reports four of these as an ordinary `Failure` with the reason
 * in `opid`: `Low Balance`, `Invalid IP`, `Operator Down`,
 * `Service Unavailable`. Taken at face value they would refund every
 * in-flight recharge the moment our float ran dry or an IP went
 * un-whitelisted — a customer losing their recharge because of our
 * accounting is the wrong answer to a problem a human fixes in a minute.
 *
 * So these leave the order non-terminal for the next sweep instead. The same
 * distinction `ProviderRejection`/`TRANSIENT_4XX` draws in
 * `rooter.adapter.ts`, and the test for membership is identical: whose fault
 * is it.
 *
 * Note which way round this is from the gift card path. There, the default is
 * retry and the *exception* list is "refuse permanently". Here the vendor
 * dresses its own outages up as customer failures, so the default is refuse
 * and the exception list is "this one is ours". Both lists exist because the
 * provider's vocabulary does not distinguish the two.
 */
export class RechargeFault extends Error {
  constructor(
    message: string,
    /** The vendor's own words, for the log. Never shown to a customer. */
    readonly reason: string,
  ) {
    super(message);
    this.name = 'RechargeFault';
  }
}

/**
 * The vendor refused this request and will refuse it again — a bad token, a
 * missing parameter, a repeated `orderid`. Retrying every minute holds the
 * customer's money forever against a recharge that can never happen, so this
 * refunds on the same path a genuine `Failure` takes.
 */
export class RechargeRejection extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = 'RechargeRejection';
  }
}
