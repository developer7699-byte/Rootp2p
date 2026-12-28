# Merchant panel — adulteration report and closure

Date: 2026-12-29
Branch: `audit/merchant-panel-mock` (cut from `origin/dev_stage` @ `b633d2a`)

**Status: all findings closed.** The audit is kept below for the record; each
row now says what replaced it.

## What was wrong, and what it is now

| # | Finding | Closed by |
|---|---|---|
| A1 / C4 | **KYC modal was theatre.** PAN and Aadhaar numbers and two uploads went into `useState` and were discarded, then it rendered a "verified" screen. | Real document verification. `merchant_document` stores an Aadhaar image and a bank passbook in the object store; an admin reads both and approves or rejects. |
| A2 / C1 | **"Verified Desk" badge and `✓` were unconditional** — no backing field existed. | Both now render only when `tradingUnlocked` — i.e. the desk's documents were approved. |
| A3 | **Rating had no engine surface.** | `merchant_review`: one rating per settled order, customer side only, aggregated into `GET /p2p/merchant/stats`. |
| A4 | **Completion rate had no engine surface.** | COMPLETED over assigned, computed in the same stats query. |
| A5 | **`/merchant/settlements` was a browser regex** over wallet activity. | `GET /v1/p2p/merchant/settlements`, reading the merchant-scoped `settlement` table. |
| A6 | **`/merchant/withdrawals` was a browser regex.** | `GET /v1/wallet/withdrawals`, every status, newest first. |
| B1 | **Today Volume / Net Fee showed "Not tracked in v1"** while the engine already returned them. | Dashboard now calls `fetchMerchantStats`. All four "Not tracked in v1" placeholders are gone. |
| B2 / C2 | **Header said "Merchant Desk · LIVE" always** — no query at all. | Reads `fetchDesk`; shows the real name, and LIVE / PAUSED / the real status. |
| C3 | **Support contacts were inline literals** plus a fixed "24/7 Desk". | `SUPPORT_EMAIL` / `SUPPORT_TELEGRAM` / `SUPPORT_X` / `SUPPORT_HOURS` in `web/src/lib/brand.ts`, the same pattern `PLATFORM_NAME` uses. The hours label renders only if configured. |

## How the trading gate works

The gate is a **DENY in the capability registry** — the seam
`MerchantService.open()`'s docblock always named for vetting, and the one
`EligibilityService` already consults on every accept and every feed offer.
No second gate was introduced.

```
open desk  → APPLIED      + DENY P2P_BUY, P2P_SELL
upload one → APPLIED        (still denied)
upload both→ UNDER_REVIEW   (still denied; enters the admin queue)
admin OK   → ACTIVE       → denies deleted, desk trades
admin NO   → REJECTED     + reason shown to the merchant, denies stay
```

Approval **deletes** the deny rather than granting anything: `user_capability`
is unique on `(userId, capability, effect)` and `effective()` subtracts denies
last, so an ALLOW cannot undo a DENY. That is what `CapabilityService.revoke`
was added for.

**Existing desks are grandfathered.** Migration `0044` writes no DENY rows;
only `open()` does. Every desk trading before this shipped keeps trading.

## Routes added

| Route | Who |
|---|---|
| `GET /v1/p2p/merchant/documents` | the merchant |
| `POST /v1/p2p/merchant/documents/:kind` | the merchant (multipart) |
| `GET /v1/p2p/merchant/settlements` | the merchant |
| `GET /v1/wallet/withdrawals` | the account owner |
| `POST /v1/p2p/orders/:id/review` | the order's customer |
| `GET /v1/admin/merchants/documents/queue` | SUPPORT + SUPER_ADMIN |
| `GET /v1/admin/merchants/:id/documents` | SUPPORT + SUPER_ADMIN (signed URLs) |
| `POST /v1/admin/merchants/:id/review` | SUPER_ADMIN only |

The staff/admin split mirrors `AdminWithdrawalController`: reading a queue
decides nothing, so SUPPORT may; only SUPER_ADMIN lets a desk start trading.

Document images never cross as bytes — they leave as signed URLs with a
five-minute TTL, through the same `ObjectStore` that UPI QR Pay evidence uses.

## Migrations

- `0044_merchant_documents` — `merchant_document_kind` enum, `merchant_document`
  table, review columns on `merchant_profile`. No backfill, by design.
- `0045_merchant_review` — `merchant_review`, unique on `order_id`, with
  `CHECK (rating BETWEEN 1 AND 5)`.

## Still true

No fabricated money anywhere in the panel. No seeded order lists. No
`localStorage` data store. `lib/demo-data.ts` is still never imported by the
merchant panel.

## Known follow-up

PRD §9.1 reads *"Until a user has enrolled Google Authenticator the account has
no deposit address, no balance, and cannot place orders."* Two things now
contradict that line: `HdWalletService` no longer demands a security factor for
a deposit address (fixed 2026-12-29, because it was blanking the whole
dashboard), and desk vetting is now document-based. The line needs amending —
that belongs in a `questions/data.js` round, not a unilateral spec edit.
