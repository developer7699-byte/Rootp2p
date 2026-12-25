/**
 * A1Topup's code tables, transcribed from
 * `docs/vendor/a1topup/OBSERVED-API.md`.
 *
 * Served by `GET /v1/recharge/operators` rather than typed into a screen, so
 * the other team's picker is server-driven and cannot drift from what the
 * vendor will accept. Today's `UtilityFlow` has four hardcoded buttons and
 * already has drifted.
 *
 * **Mobile prepaid and DTH only** (round `recharge-a1topup-r2` Q3, answered
 * "every tile" on 2026-12-15 and revised the same day to mobile + DTH). The
 * two are the same shape — a number, an operator, an amount — which is what
 * makes them one slice.
 *
 * The vendor's full table also carries postpaid, landline, gas, 88
 * electricity boards, 15 FASTag banks and insurance. Deliberately not
 * transcribed: an electricity code typed wrong sends real money to the wrong
 * board and the vendor cannot tell it was wrong, and there is no catalogue
 * endpoint to check a code against. Transcribe a section when its tile is
 * built and can be tested against the sandbox.
 *
 * Those tiles also need `value1`/`value2` (an STD code, a bill group number,
 * a policyholder's date of birth). Nothing here does, so neither the columns
 * nor the plumbing exist — see the design doc.
 */

export type ServiceType =
  'MOBILE' | 'DTH' | 'ELECTRICITY' | 'FASTAG' | 'POSTPAID';

export interface RechargeOperator {
  /** The vendor's code. What travels on the wire. */
  code: string;
  /** What a customer sees. */
  name: string;
  service: ServiceType;
  /**
   * What the `number` field means for this operator, in the customer's own
   * words — "Mobile number", "Viewing card number". The other team labels
   * their input from this rather than guessing, and the guesses differ: every
   * DTH brand calls its identifier something else.
   */
  numberLabel: string;
}

/**
 * Operators A1Plan will run an R-Offer lookup for.
 *
 * Observed live on 2026-12-25: `rofferCheck` with `operatorcode=RC` answers
 * `ERROR:"11"`, `STATUS:"3"`, `"Only Check Airtel ,Idea And Voda"`. The
 * vendor reads subscriber offers from HLR and only has the three. Asking for
 * Jio or either BSNL product is a guaranteed refusal, so the route rejects it
 * before spending a hit and the screen hides the button rather than offering
 * a customer something that cannot work.
 */
const ROFFER_OPERATORS: ReadonlySet<string> = new Set(['A', 'I', 'V']);

export function supportsROffer(code: string): boolean {
  return ROFFER_OPERATORS.has(code.trim().toUpperCase());
}

/**
 * How a DTH brand's customer id is shaped, in the operator's own words.
 *
 * The vendor validates this itself and refuses before looking anything up —
 * `ATV` answers "Customer Id Starts with 3 and is 10 digits long" and `TTV`
 * answers "Starts with 1". Both were observed live on 2026-12-25 by sending
 * each brand the other's number. Checking here turns a raw vendor string into
 * a message written for a customer, and saves a billed hit on a number that
 * was never going to resolve.
 *
 * Only the two brands confirmed first-hand are listed. A brand that is not
 * here is not guessed at — it goes to the vendor as typed, exactly as before.
 */
const DTH_NUMBER_RULES: ReadonlyMap<
  string,
  { pattern: RegExp; hint: string }
> = new Map([
  [
    'ATV',
    {
      pattern: /^3\d{9}$/,
      hint: 'An Airtel Digital TV customer ID starts with 3 and is 10 digits long.',
    },
  ],
  [
    'TTV',
    {
      pattern: /^1\d{9}$/,
      hint: 'A Tata Play subscriber ID starts with 1 and is 10 digits long.',
    },
  ],
]);

export function dthNumberRule(
  code: string,
): { pattern: RegExp; hint: string } | null {
  return DTH_NUMBER_RULES.get(code.trim().toUpperCase()) ?? null;
}

const op = (
  code: string,
  name: string,
  service: ServiceType,
  numberLabel: string,
): RechargeOperator => ({ code, name, service, numberLabel });

const MOBILE_NUM = 'Mobile number';

/**
 * Two traps a four-button picker falls into, both live.
 *
 * **BSNL is two codes for one brand.** `BT` is a talk-time top-up, `BR` a
 * special tariff voucher. Different products, and the vendor infers neither
 * from the other — a single "BSNL" button cannot say which was meant.
 *
 * **Vodafone and Idea are still separate codes** years after the merger into
 * Vi, and only the customer knows which network their number sits on.
 */
export const OPERATORS: readonly RechargeOperator[] = [
  op('RC', 'Jio', 'MOBILE', MOBILE_NUM),
  op('A', 'Airtel', 'MOBILE', MOBILE_NUM),
  op('V', 'Vi (Vodafone)', 'MOBILE', MOBILE_NUM),
  op('I', 'Vi (Idea)', 'MOBILE', MOBILE_NUM),
  op('BT', 'BSNL Top-up', 'MOBILE', MOBILE_NUM),
  op('BR', 'BSNL Special Tariff', 'MOBILE', MOBILE_NUM),

  op('ATV', 'Airtel Digital TV', 'DTH', 'Viewing card number'),
  op('STV', 'Sun Direct', 'DTH', 'Smart card number'),
  op('TTV', 'Tata Play', 'DTH', 'Subscriber ID'),
  op('VTV', 'Videocon d2h', 'DTH', 'Customer ID'),
  op('DTV', 'Dish TV', 'DTH', 'Viewing card number'),
];

export interface RechargeCircle {
  code: string;
  name: string;
}

/**
 * `0` is first and is the default. The vendor accepts it as "unknown" and
 * resolves the circle itself, which beats anything we could derive: mobile
 * number portability broke prefix-to-circle mapping years ago, so a guess
 * would be wrong some of the time and wrong in the direction of a
 * mis-delivered recharge.
 */
export const CIRCLES: readonly RechargeCircle[] = [
  { code: '0', name: 'Detect automatically' },
  { code: '1', name: 'Punjab' },
  { code: '2', name: 'West Bengal' },
  { code: '3', name: 'Mumbai' },
  { code: '4', name: 'Maharashtra' },
  { code: '5', name: 'Delhi' },
  { code: '6', name: 'Kolkata' },
  { code: '7', name: 'Chennai' },
  { code: '8', name: 'Tamil Nadu' },
  { code: '9', name: 'Karnataka' },
  { code: '10', name: 'Uttar Pradesh East' },
  { code: '11', name: 'Uttar Pradesh West' },
  { code: '12', name: 'Gujarat' },
  { code: '13', name: 'Andhra Pradesh' },
  { code: '14', name: 'Kerala' },
  { code: '16', name: 'Madhya Pradesh' },
  { code: '17', name: 'Bihar' },
  { code: '18', name: 'Rajasthan' },
  { code: '20', name: 'Haryana' },
  { code: '21', name: 'Himachal Pradesh' },
  { code: '22', name: 'Jharkhand' },
  { code: '23', name: 'Orissa' },
  { code: '24', name: 'Assam' },
  { code: '25', name: 'Jammu and Kashmir' },
  { code: '26', name: 'North East' },
  { code: '27', name: 'Chhattisgarh' },
];

/**
 * What a valid `number` looks like, per service.
 *
 * A mobile number has one shape nationwide, so the check is strict. A DTH
 * identifier does not — the five brands issue 10 to 12 digit cards under five
 * different names — so the check is loose enough to accept all of them and
 * the brand is left as the authority. A wrong one comes back `Failure` and
 * refunds.
 */
const NUMBER_RULES: Record<ServiceType, { pattern: RegExp; hint: string }> = {
  MOBILE: {
    pattern: /^[6-9][0-9]{9}$/,
    hint: 'a 10-digit Indian mobile number, with no country code',
  },
  DTH: {
    pattern: /^[0-9]{8,16}$/,
    hint: 'the 8 to 16 digit number printed on your card or shown in your account',
  },
  ELECTRICITY: {
    pattern: /^[A-Za-z0-9]{4,30}$/,
    hint: 'the consumer number printed on the bill',
  },
  FASTAG: {
    pattern: /^[A-Za-z0-9]{4,15}$/,
    hint: 'the vehicle number linked to this FASTag',
  },
  POSTPAID: {
    pattern: /^[0-9]{6,15}$/,
    hint: 'the postpaid mobile or landline number on the bill',
  },
};

/**
 * Boards the vendor will not pay without an extra field.
 *
 * Matched on the live list's code and name, because the payment call uses
 * the same operator codes the biller list returns. A board that is not in
 * this table needs only the consumer number.
 */
export function billExtraFields(
  code: string,
  name: string,
): { value1: string | null; value2: string | null } {
  const key = `${code} ${name}`.toUpperCase();
  if (key.includes('MSEDC')) {
    return { value1: 'Billing unit', value2: 'Processing cycle' };
  }
  if (key.includes('RELIANCE')) {
    return { value1: 'Cycle number', value2: null };
  }
  return { value1: null, value2: null };
}

/** Bill amounts may carry paise. Mobile and DTH stay whole rupees. */
export function allowsPaise(service: ServiceType): boolean {
  return (
    service === 'ELECTRICITY' || service === 'FASTAG' || service === 'POSTPAID'
  );
}

const BY_CODE = new Map(OPERATORS.map((o) => [o.code, o]));
const CIRCLE_CODES = new Set(CIRCLES.map((c) => c.code));

/** Null for a code this slice does not sell — an electricity code included. */
export function findOperator(code: string): RechargeOperator | null {
  return BY_CODE.get(code.trim().toUpperCase()) ?? null;
}

export function isKnownCircle(code: string): boolean {
  return CIRCLE_CODES.has(code);
}

export function numberRule(service: ServiceType): {
  pattern: RegExp;
  hint: string;
} {
  return NUMBER_RULES[service];
}

/**
 * A circle is a telecom idea. A DTH subscription has none — the vendor still
 * requires the parameter, so `0` goes on the wire, but asking a customer to
 * pick their dish's "circle" would be nonsense on a screen.
 */
export function usesCircle(service: ServiceType): boolean {
  return service === 'MOBILE';
}

/**
 * The vendor's floor, enforced here too so a customer is told before their
 * money is locked rather than after the vendor answers `Failure`.
 */
export const MIN_RECHARGE_INR = '10';
