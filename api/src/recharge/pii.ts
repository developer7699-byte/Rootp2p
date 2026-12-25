/**
 * Masking for the subscriber details A1Plan hands back.
 *
 * `dthInfoCheck` and the bill-fetch calls answer with a **real third party's**
 * identity — observed live on 2026-12-25 against one Airtel DTH card: a full
 * name, the registered mobile in the clear, and a complete street address.
 * None of that is the caller's own data. The person typing a viewing card
 * number needs exactly one thing from it: enough to recognise the account as
 * theirs before they pay. Everything past that point is somebody else's
 * personal information travelling through our API for no reason.
 *
 * **Masked at the vendor boundary, not on the way out.** `A1PlanAdapter` runs
 * every one of these fields through here the moment it parses a response, so
 * the unmasked form never reaches a service, a log line, a cache or a
 * response body. Masking in the controller instead would leave the real value
 * sitting in `DetectedDthOperator` for any future caller to pick up, and the
 * next person to add an admin route or a debug log would ship it without
 * knowing. The port's fields are masked by construction and say so.
 */

/** Honorifics carry no identifying weight and make a masked name read badly. */
const HONORIFICS = /^(mr|mrs|ms|miss|dr|shri|smt|sri|md)\.?$/i;

/**
 * Enough of a name to recognise, not enough to identify.
 *
 * `MR Raj Chenani` becomes `Raj C.` — the first real name survives whole
 * because that is what someone checks against, and every surname is reduced
 * to an initial. A single-token name is left alone: there is nothing to
 * reduce it to that would not erase it entirely.
 */
export function maskSubscriberName(value: string | null): string | null {
  if (!value) return null;

  const parts = value
    .trim()
    .split(/\s+/)
    // A token with no letter in it is punctuation, not a name. The vendor
    // sends `MR Milind .` for a subscriber with no surname on file, and an
    // initial taken from `.` would render as `..`.
    .filter((part) => /\p{L}/u.test(part) && !HONORIFICS.test(part));
  if (parts.length === 0) return null;

  const [first, ...rest] = parts;
  if (rest.length === 0) return first;

  return [first, ...rest.map((part) => `${part[0].toUpperCase()}.`)].join(' ');
}

/**
 * The last three characters and nothing else.
 *
 * `9028163514` becomes `XXXXXXX514`. The length is preserved because a
 * ten-character mask reads as a mobile number and a three-character one does
 * not, and the customer is matching it against a number they already know.
 *
 * **The vendor's own masking is re-masked, not trusted.** `dthBasicInfo`
 * sometimes answers an already-masked `98XXXXXX10`, which reveals the leading
 * digits — the opposite end from the one we show. Stripping to digits first
 * would read that as the four-digit number `9810` and emit `X810`, which both
 * leaks a leading digit and lies about the length. Masking by character
 * position instead collapses it to `XXXXXXXX10` and cannot expose anything
 * the vendor had already hidden.
 *
 * A value with fewer than four characters is dropped rather than masked:
 * three shown out of three is not a mask.
 */
export function maskRegisteredMobile(value: string | null): string | null {
  if (!value) return null;

  // Separators are noise, not information: `+91 90281-63514` and
  // `919028163514` are the same number and must mask identically.
  const compact = value.replace(/[^0-9A-Za-z]/g, '');
  if (compact.length < 4) return null;

  return 'X'.repeat(compact.length - 3) + compact.slice(-3);
}
