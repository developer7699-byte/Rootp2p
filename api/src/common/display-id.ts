import * as schema from '../db/schema';

/**
 * Crockford base32, minus `I`, `L`, `O` and `U`. A code is three fixed prefix
 * characters then ten from that alphabet, with no separator: `ORD7K2M9XQPTB`.
 *
 * The excluded letters are the point: a customer reading a code to support
 * cannot confuse `0` with `O` or `1` with `I`, and a code arriving with one of
 * them in it was mistyped rather than issued.
 */
export const DISPLAY_ID_PATTERN = /^([A-Z]{3})([0-9A-HJKMNP-TV-Z]{10})$/;

/**
 * Prefix to the table that issues it. The fifteen user-facing tables and no
 * others (docs/decisions/2026-12-18-display-numbers-replace-uuids-on-screen.md).
 *
 * `STL` and `TRF` are deliberately absent: `settlement` and `transfer` have no
 * application code reading them, so they carry no column. Whoever wires them
 * up should use those letters. `TKT` joined the list when support tickets
 * were built.
 */
export const DISPLAY_ID_TABLES = {
  USR: schema.user,
  ORD: schema.p2pOrder,
  WDR: schema.withdrawal,
  DEP: schema.deposit,
  DSP: schema.dispute,
  NTF: schema.notification,
  AUD: schema.auditLog,
  TXN: schema.ledgerTransaction,
  RCH: schema.rechargeOrder,
  GFT: schema.giftCardOrder,
  VLT: schema.vaultCard,
  SRC: schema.giftCardSourcing,
  PAY: schema.paymentMethod,
  ACC: schema.walletAccount,
  TKT: schema.supportTicket,
} as const;

export type DisplayIdPrefix = keyof typeof DISPLAY_ID_TABLES;

/**
 * The prefix of a well-formed display id, or null.
 *
 * Null covers everything that is not one: a UUID, a truncated code, a code
 * carrying an excluded letter, an empty string. A known prefix is not required
 * here — `ZZZ7K2M9XQPTB` parses and then resolves to nothing, which keeps
 * "shape is wrong" and "nothing has that code" as one answer to the caller.
 */
export function parseDisplayId(input: string): { prefix: string } | null {
  const m = DISPLAY_ID_PATTERN.exec(input?.toUpperCase() ?? '');
  return m ? { prefix: m[1] } : null;
}
