# Gift card fulfilment chain: finishing the vault → router → desks path

Date: 2026-12-31
Status: approved 2026-12-31
Rounds: `giftcard-three-tier-2026-12-31`, `-r2-`, `-r3-` in `questions/data.js`

## Intent

A customer orders a gift card. The order tries three sources in order, and
only refuses once all three are out:

1. **Our own inventory** — the vault. A card is sitting there, so the
   customer gets the code immediately and the order is finished.
2. **The router** — the Rooter catalogue, bought on demand.
3. **Merchant desks** — the order is broadcast to the desks an admin has
   approved; one takes it, buys the card and pastes the code in.

All three tiers already exist and are tested. This slice finishes them:
it turns the third tier on in staging, makes it reachable from the merchant
panel, and extends it to cover a router order that fails *after* it was
accepted — today that refunds and stops.

## Why now

The third tier shipped behind a switch that has never been turned on
(`giftcard.tier3Enabled` defaults to `0`), and the desk screen it serves is
routed but has no link in the merchant navigation, so no desk can reach it
by clicking. The chain is therefore two tiers deep in practice. A router
failure is the most common way a customer is refused a card we could have
sourced, and it is the one case the current chain does not cover.

## Goals

- A non-UID gift card order that the vault and the router cannot serve
  reaches approved merchant desks instead of being refused.
- A router order that fails after acceptance falls back to the desks on the
  customer's existing order, at the existing price, without their money
  moving.
- The customer is told what is happening in plain words and is never asked
  to re-consent mid-order.
- An approved desk can reach the gift card desk from the merchant panel.
- The whole chain is proven end to end against real PostgreSQL.

## Non-goals

- **Game top-ups.** A product that asks for a player UID goes straight to
  the router and nowhere else: not the vault, not the desks. A desk cannot
  credit someone's game account, and our own stock is codes, not account
  credits. PRD rule 13. This is unchanged and is now also enforced on the
  fallback path.
- **Per-brand or per-order desk targeting.** The `GIFT_CARD_SOURCE`
  capability is the targeting: an admin grants it desk by desk in
  Admin → Users, it is granted to no role, and every holder sees the feed
  and races for it (round r2 Q1).
- **Production rollout.** Tier 3 goes on in staging only. Production stays
  at `0` until explicitly asked (round r1 Q2).
- A separate gift-card-only merchant type. A desk that sources gift cards
  stays an ordinary merchant (round r1 Q4).

## Anti-goals

Things that would make this a failure even if it worked:

- A customer's money unlocking and re-locking, or their order being
  re-priced, because the router failed. They agreed to a number.
- Two cards bought for one order — ours and a desk's — with no human
  told.
- A desk's bond kept because a clock ran out. A missed clock is not a
  penalty (PRD §6.9).
- Tier 3 reachable in production as a side effect of this work.

## Constraints

- CLAUDE.md money rules: the ledger is the only truth, every money
  operation is atomic, idempotent and auditable, money is strings and
  decimals, and no ledger test mocks PostgreSQL.
- PRD §6.9: a timeout may return funds to where they started and may never
  advance them to anyone's benefit.
- The engine reserves `MANUAL_REVIEW` for orders it may already have paid
  for (`rooter_client.py:2637`, asserted in `test_v2_fulfillment.py:1134`).
  `FAILED` therefore always means no money left our side — which is what
  makes "every `FAILED` falls back" safe.

## Approaches considered

**A. Fall back inside `fail()`, in the same transaction. — chosen.**
`settlement.service.ts` has exactly one refund point and all three router
failure paths reach it. Instead of posting the refund journal, the method
leaves the money `LOCKED`, moves the order to `SOURCING`, writes the
sourcing row with the accept deadline, and sends the reassuring
notification. The money never moves, the order keeps its id and its frozen
price, and the desk feed needs no change because the row it reads is the
same row `PurchaseService` already writes.

**B. Refund, then re-place the order through the purchase path with
`sourcing: true`.** Rejected: it unlocks and re-locks the customer's money,
mints a second order with a second id and a second idempotency key, and
re-prices at whatever the rate has since become. The customer agreed to one
number and would be charged another.

**C. Mark `FAILED` as today and let a background job re-broadcast recently
failed orders.** Rejected for B's re-pricing problem, plus a window in which
the customer's screen reads "failed, refunded" before it reads "finding a
seller".

## The decisions

| Decision | Chosen | Round |
|---|---|---|
| Is the chain already built? | Yes. Finish the wiring, do not rebuild | r1 Q1 |
| Turn tier 3 on | Staging only, after a desk holds the capability | r1 Q2 |
| Which router failures fall back | Every `FAILED`, no code list to maintain | r2 Q2 |
| Desk targeting | The capability list is the targeting | r2 Q1 |
| Second consent on fallback | None. A friendly status instead | r2 Q3 |
| Merchant desk visibility | Nav link gated on the capability; desk stays a full merchant | r1 Q4 |
| Where the fallback happens | In `fail()`, same transaction | r3 Q1 |
| The 15 minutes | Accept 5 min + deliver 10 min = 15 total | r3 Q2 |
| Late router `COMPLETED` on a sourced order | `MANUAL_REVIEW`, surfaced on the held-orders queue | r3 Q3 |

## Behaviour

### The three doors into the fallback

All land in `SettlementService.fail()`:

| Door | Site | Cause |
|---|---|---|
| Router refuses the create outright | `settlement.service.ts:327` | unknown keyword, drifted price, withdrawn product |
| Router denies an order id it issued | `settlement.service.ts:187` | engine restarted onto a database that never saw our orders |
| The order ran and came back `FAILED` | `settlement.service.ts:259` | any engine failure code |

### When a failure still refunds

The fallback is skipped and the existing refund runs unchanged when any of
these holds:

1. The order carries a `gaming_uid` — it asked for a player ID, so it is a
   top-up and goes nowhere but the router.
2. `giftcard.tier3Enabled` is `0`.
3. Nobody currently holds `GIFT_CARD_SOURCE`.

The first is the new guard; the second and third already gate tier 3 at
purchase time (`purchase.service.ts:594`) and are applied identically here,
for the same reason: promising a wait nobody can serve is worse than a
clean refusal.

### What the customer sees

Status moves `PROCESSING → SOURCING`. The order screen already renders
`SOURCING` as "Finding a seller" (`ops-pages.tsx:1139`); the notification
tells them their money is safe and quotes about 15 minutes. Nothing is
charged again and nothing is returned yet.

### The clocks

`giftcard.tier3AcceptWindowSec` becomes 300 and
`giftcard.tier3DeliverWindowSec` becomes 600, so the merchant stage is 15
minutes end to end. Both are admin settings and retunable without a deploy.
Expiry of either cancels the order, refunds the customer in full and returns
the desk its bond untouched — the existing `SourcingService.sweep()` paths,
unchanged.

### The late router completion

Once an order is `SOURCING` the poller stops visiting it, but the engine's
signed callback arrives on its own and reaches the same settle path. A
terminal provider report on a `SOURCING` order moves the order to
`MANUAL_REVIEW` rather than completing it, which surfaces it on the admin held-orders queue (`GET /v1/admin/store/held`) — there is no separate admin notification channel and this slice does not add one: we may hold
two cards, and only a human can decide which the customer gets and what
happens to the other. Dropping the report would lose a card we paid for;
completing it would race a desk that may already have delivered.

## Changes by layer

| Layer | Change |
|---|---|
| `api/src/store/settlement.service.ts` | the fallback branch in `fail()`; the `SOURCING` guard in `apply()` |
| `api/src/store/store.module.ts` | `SettlementService` gains `CapabilityService` and the settings reader. It has neither today, and the fallback cannot ask "is tier 3 on" or "does any desk hold the capability" without them. Its provider is a hand-written factory with a positional `callbackUrl`, so the wiring is edited by hand |
| `api/src/settings/platform-settings.ts` | accept window default 300, deliver window default 600 |
| `api/src/notifications/` | the reassuring fallback message |
| `web/src/layouts/DeskLayout.tsx` | gift card desk link in `merchantLinks`, shown only to capability holders |
| staging settings | `giftcard.tier3Enabled = 1`, after a desk holds `GIFT_CARD_SOURCE` |

Two new constructor dependencies on `SettlementService`; no new table, no migration, no new service. The sourcing row, the desk feed,
the bond, the sweep, the complaint window and the refund journals are all
reused exactly as they are.

## What is left to the builder

- How the nav link learns whether the signed-in merchant holds
  `GIFT_CARD_SOURCE` — follow whatever the panel already does for gated
  screens.
- The exact wording of the fallback notification, within the sense agreed:
  money is safe, code in about 15 minutes, refund if nobody delivers.
- Whether the `SOURCING` guard belongs in `apply()`'s switch or beside the
  `TERMINAL` check above it.

## Proof

- A router `FAILED` on a non-UID voucher broadcasts instead of refunding,
  with the customer's `LOCKED` balance unchanged and the order id the same.
- A router `FAILED` on an order carrying a `gaming_uid` still refunds.
- A router `FAILED` with tier 3 off, and with nobody holding the
  capability, still refunds.
- A late provider `COMPLETED` on a `SOURCING` order reaches
  `MANUAL_REVIEW` and completes nothing.
- Nobody accepts within 15 minutes: full refund, no bond kept.
- The full chain end to end: vault hit; vault miss then router hit; both
  miss then desk delivers.

All against real PostgreSQL (money rule 4).
