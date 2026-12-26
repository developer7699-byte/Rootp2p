/**
 * A suggested anti-phishing code, for the Generate button.
 *
 * Same shape as the one the engine issues at sign-up — `SAFE` and ten
 * Crockford base32 characters — so a generated code and an issued one are
 * indistinguishable to the reader comparing either against an email. The
 * alphabet drops I, L, O and U for that same reader: this code is checked
 * by eye, and `0`/`O` and `1`/`I` read alike in most mail clients.
 *
 * From `crypto.getRandomValues`, not `Math.random`. The code's whole job is
 * that someone who did not send the email cannot know it, and a predictable
 * suggestion is one a kit can print in a forgery.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function suggestAntiPhishingCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  let code = ''
  // Rejection-free: 32 divides 256, so a plain mask is uniform over the
  // alphabet rather than favouring its first characters.
  for (const byte of bytes) code += ALPHABET[byte & 31]
  return `SAFE${code}`
}
