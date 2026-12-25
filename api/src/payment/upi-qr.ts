import { BadRequestException } from '@nestjs/common';

export interface ParsedUpiQr {
  /** The payee's VPA, lower-cased — VPAs are case-insensitive. */
  vpa: string;
  /** The name the QR claims. Advisory: the QR is a sticker anyone can print. */
  payeeName: string | null;
  /** A fixed amount, when the QR carries one. A string, never a number. */
  amountInr: string | null;
}

/**
 * Enough of a VPA to be worth sending to the verifier. Deliberately loose on
 * the handle and strict on the shape: banks invent new handles constantly,
 * and the lookup is what actually decides whether one exists.
 *
 * Exported so `PaymentInstructionService.bind` can reject the same shape
 * before freezing an external payee onto an immutable order row — the
 * parser and the freezing point agree on what a VPA looks like rather than
 * each inventing their own notion of it.
 */
export const VPA = /^[a-z0-9.\-_]{2,256}@[a-z][a-z0-9.\-_]{1,63}$/;

/** Two decimal places, the INR scale. `10`, `10.5` and `10.50` all parse. */
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;

/**
 * Parse a UPI QR payload.
 *
 * A UPI QR is a `upi://pay?...` URI and nothing more, so this needs no
 * vendor, no network call and no credential — which is the whole reason it
 * lives here as pure code rather than behind a provider port.
 *
 * It is **parsing, not trust**. A QR sticker on a counter can be replaced by
 * anyone with a printer, so `payeeName` is whatever the code claims and the
 * only real check is the VPA lookup, whose resolved name the customer reads
 * before they confirm.
 *
 * Unknown parameters are ignored rather than refused. The spec carries a
 * dozen optional fields (merchant category, reference, signature) and a QR
 * that includes one this does not read is still a perfectly payable QR.
 */
export function parseUpiQr(payload: string): ParsedUpiQr {
  const raw = (payload ?? '').trim();

  if (!/^upi:\/\/pay\?/i.test(raw)) {
    throw new BadRequestException(
      'That is not a UPI QR code. Scan the one on the shop counter.',
    );
  }

  const params = new URLSearchParams(raw.slice(raw.indexOf('?') + 1));

  const vpa = (params.get('pa') ?? '').trim().toLowerCase();
  if (!VPA.test(vpa)) {
    throw new BadRequestException(
      'That QR code carries no usable UPI ID. Ask the shop for a different one.',
    );
  }

  const name = (params.get('pn') ?? '').trim();

  // `am` is optional: a static shop QR usually omits it and the customer
  // types the amount. A malformed one is dropped rather than refused — the
  // customer can still type it, and refusing a payable QR over a field they
  // were going to overwrite helps nobody.
  const amount = (params.get('am') ?? '').trim();

  return {
    vpa,
    payeeName: name.length > 0 ? name.slice(0, 120) : null,
    amountInr: AMOUNT.test(amount) ? amount : null,
  };
}
