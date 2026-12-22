# Rooter submit queue, and the end of the gift-card hold — design

**Date:** 2026-12-22
**Status:** approved design, not yet planned
**Decided in:** questions round `rooter-queue-20261222` (Q1–Q10, all recommendations taken)
**Touches:** `api/src/store/`, `api/src/jobs/`, `api/src/db/schema/store.ts`, `web/src/features/customer/`, `web/src/features/admin/`

---

## 1. Intent, and the why

A customer must be able to buy as many gift cards as they like, in one go, and
never be refused because the fulfilment engine is having a bad minute. Today a
burst of orders can take the whole store down, and the customer is the one who
waits.

The cause is precise, and it is not what it looks like from the outside.
`engine/monitor_bot/core/account_manager.py:393-419`: when no Rooter account —
reserve #5 included — is simultaneously active, healthy, idle and holding
`available_balance >= this order's payable price`, the engine sets a **global**
pause, parks that order as `QUEUED_PAUSED`, and from then on refuses every
other order with `PURCHASES_PAUSED`. Only `POST /api/v1/admin/resume` clears it.

Two things make that fire more often than it should:

1. `available_balance` is the **mirrored** wallet figure — scraped from the
   Rooter UI or typed in by an admin (`/admin/accounts/{id}/balance` "moves no
   real money", cookbook gotcha 2). A stale mirror pauses a store whose real
   wallet is full.
2. Every in-flight order reserves its price, lowering `available_balance` for
   the next one. So a burst does not fail the fifth order — it makes the fifth
   order the one that pauses everything, including the four behind it.

Arriving orders are *not* the trigger. `ALL_ACCOUNTS_BUSY` is handled
gracefully: the engine retries every 2 seconds. But it only retries for about
three minutes, and then fails the order outright with `QUEUE_TIMEOUT` — so
firing a burst at a busy engine auto-refunds customers who did nothing wrong.

Our side makes all of this as likely as possible: `sweepStoreOrders`
(`api/src/jobs/jobs.module.ts:47`) takes up to twenty non-terminal orders every
sixty seconds and submits every one that has no `provider_order_id`, with no
pause check, no balance check, and no limit on how many orders may be at the
engine at once.

The fix is a queue we own: orders accumulate in our database, and exactly one
goes to the engine at a time, only when the engine can actually fulfil it.

Alongside it, a scope change the client asked for: **gift cards lose the
held-for-review queue** (nobody should have to click a card out of limbo), while
**game top-ups keep it**, because a top-up lands in a live player account and
cannot be undone.

## 2. Goals

- A customer can buy up to ten cards in one purchase and nothing blocks them.
- The engine is never handed an order it cannot fund, so the global auto-pause
  stops being reachable from normal traffic.
- Exactly one order is at the engine at a time.
- Every waiting order has a visible reason and a visible position, to the
  customer and to an admin.
- A gift card never waits on a human. An ambiguous one resolves itself within
  about two minutes, either into a delivered card or into a full refund.
- Nobody's USDT sits locked for more than thirty minutes without the store
  either delivering or giving it back.

## 3. Non-goals

- Raising throughput. One at a time is slower than the engine can go, and that
  is accepted (Q3). The concurrency is a config value so it can be raised later
  with evidence.
- A general-purpose job queue. This queue serves provider-sourced gift-card
  orders. Recharge (A1Topup) has its own provider, its own sweep and no pause
  of this kind; the vault serves from our own stock and never talks to the
  engine; tier-3 merchant sourcing has its own clocks.
- Changing the engine. Removing its global auto-pause is the honest root-cause
  fix and was offered as approach C; the client chose the app-side queue. The
  engine is untouched by this work.
- Reordering the queue by hand, priority tiers, or paid queue-jumping.

## 4. Anti-goals — what would make this a failure even if it shipped

- **Paying twice for one card.** Refunding a customer for an order the engine
  later fulfils, or letting a resumed engine buy a card for an order we already
  refunded.
- **A silent queue.** An order stuck with no reason recorded, or a customer
  staring at a spinner with no idea whether their money is coming back.
- **A new way to write a balance.** Every refund here is the existing
  compensating journal and nothing else (PRD §5.1).
- **Trading the pause for a stall.** A queue that waits forever on a condition
  nobody is watching is worse than the pause it replaced.

## 5. Constraints

| # | Constraint | Source |
|---|---|---|
| C1 | The ledger is the only truth. A refund is `LOCKED → AVAILABLE`, the existing `fail()` journal, keyed `giftcard-failed:<id>`. No balance column is ever written. | PRD §5.1, CLAUDE.md money rule 1 |
| C2 | Every money operation is atomic, idempotent, auditable. A quantity purchase is one transaction or none of it. | PRD §5.2 |
| C3 | INR is `NUMERIC(20,2)`, USDT `NUMERIC(38,18)`, money crosses the boundary as strings, never a JS `number`. | PRD §5.3 |
| C4 | Never mock PostgreSQL in a ledger or matching test. The row locking *is* the behaviour under test. | CLAUDE.md money rule 4 |
| C5 | The customer's USDT is `LOCKED` for the entire wait — queued, paused or held. Any wait designed here is a wait on their money. | 2026-12-05 rule 6 |
| C6 | `MANUAL_REVIEW` money stays `LOCKED`, never auto-refunded, until resolved. Q1 narrows this to top-ups; for vouchers the resolution becomes automatic rather than absent. | 2026-12-05 rule 6, amended here |
| C7 | The engine's `available_balance` is a capacity reading, not money. It arrives as a JSON float and may be wrong. It may gate a submission; it may never enter ledger arithmetic. | cookbook gotcha 2 |
| C8 | Cost figures never cross to a customer-facing read path. `provider_cost_inr` stays out of every response `publicGiftCardOrder` builds. | 2026-12-05 rule 18 |

## 6. Approaches considered

**A — The order row is the queue. (Chosen.)**
A `PENDING` gift-card order with no `provider_order_id` already means "waiting
to be submitted", and nothing else in the system means that. A new fast job
claims one such row at a time, preflights the engine, and submits it.
Submission moves out of `advance()`, so the settle sweep goes back to settling
and exactly one code path talks to the engine's create route. Three columns
carry the tracking; position and round-robin are queries, not state.
*Trade-off:* the queue is implicit in a status plus a null column rather than a
thing you can `SELECT *` from, and the round-robin claim is a window function
rather than a simple `ORDER BY`.

**B — A `store_submit_queue` table.**
Explicit rows, trivially renderable, reorderable by hand later. Rejected: it
creates a second answer to "has this order been submitted?" that must agree
with `gift_card_order.provider_order_id` forever, and the order table already
holds every field the queue needs. More migration and more code for no
information gained.

**C — Change the engine, keep no app queue.**
Make `allocate_account_for_order` treat "nobody can fund this" as a per-order
wait rather than a global pause. Smallest diff, and it attacks the real root
cause. Rejected as the answer to *this* request: on its own it provides no
queue position, no tracking in our panel and no quantity, and it would hand
orders to the engine's own three-minute `QUEUE_TIMEOUT`, which auto-fails them.
Worth doing later as defence in depth, which is why §13 keeps it on the list.

## 7. The queue

### 7.1 What a queued order is

```
status = 'PENDING'  AND  provider_order_id IS NULL  AND  source = 'PROVIDER'
```

Nothing is copied anywhere. `created_at` is the queue timestamp.

### 7.2 Claiming the next one — round-robin by customer (Q9)

```sql
SELECT id FROM (
  SELECT id,
         created_at,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at) AS turn
    FROM gift_card_order
   WHERE status = 'PENDING'
     AND provider_order_id IS NULL
     AND source = 'PROVIDER'
) q
ORDER BY turn, created_at
LIMIT 1
FOR UPDATE SKIP LOCKED
```

Customer A's ten cards and customer B's one card interleave: A1, B1, A2, A3, …
A single bulk buyer cannot make the store look broken for everyone else.

A customer-facing **position** is the count of rows that sort ahead of a given
order under the same ordering. One query, no stored counter to go stale.

### 7.3 The submitter job

A new `JobTargets.submitStoreOrders`, on `@Interval(5_000)`, separate from the
60-second `pollStoreOrders`. One tick:

1. Take `pg_advisory_xact_lock(hashtext('store-submit'))`. `JobsService.running`
   only guards one process; production may run more than one API replica, and
   two submitters would reintroduce exactly the concurrency this exists to
   remove.
2. Count in flight: `provider_order_id IS NOT NULL AND status IN ('PENDING','PROCESSING')`.
   At or above `giftcard.submitConcurrency` (default **1**, Q3) — stop.
   `MANUAL_REVIEW` is deliberately not counted: the engine has released its
   account by then, so a parked order must not block the queue.
3. Claim one row (§7.2). None — stop, without calling the engine at all.
4. Preflight (§7.4). Fails — write `queue_reason`, bump `queue_attempts`, stop.
5. Submit it, by the exact path `advance()` uses today: the row's own
   `idempotency` column as `Idempotency-Key`, the frozen `provider_cost_inr` as
   the amount, `external_order_id = row.id`.
6. Settle immediately from the create response where that response is usable —
   the existing rule in `advance()`, including the "a COMPLETED create reply
   carries no code, so re-read it" exception for anything that owes a code.

7. Whatever the submit decision was, run the thirty-minute pass (§7.6) over at
   most twenty `PENDING` rows older than the floor. **Builder's call:** the
   clock lives here rather than in the 60-second settle sweep because it is the
   queue's own clock, and five seconds makes the refund prompt rather than
   something the customer waits another minute for.

An order the engine *refuses* (`ProviderRejection`) is still refunded on the
spot, as today. A transport fault still leaves the row untouched for the next
tick, as today.

### 7.4 The preflight — the check that actually prevents the pause (Q4)

Both reads already exist on `EngineAdminClient`; neither needs engine work.

- `GET /api/v1/health` → `purchases_paused`, `pause_reason`.
- `GET /api/v1/admin/accounts` → per account: `is_active`, `is_healthy`,
  `is_busy`, `is_in_cooldown`, `has_session_file`, `available_balance`.

Submit only when **both** hold:

- the engine is not paused, and
- at least one account satisfies
  `is_active && is_healthy && !is_busy && !is_in_cooldown && has_session_file`
  and `available_balance >= provider_cost_inr` for *this* order.

The second half is the whole point. The engine pauses on one unfundable order;
refusing to hand it one is what makes the pause unreachable.

`available_balance` is converted `String(value)` → decimal and compared
against `provider_cost_inr`. It gates a submission and touches nothing else
(C7). Memoise both reads for 3 seconds so a tick storm cannot hammer the engine.

The check is advisory, not a lock: the engine could become busy between the
preflight and the create call — the client's own Telegram path can place orders
too. That race is harmless. A busy engine answers `ALL_ACCOUNTS_BUSY` and
retries internally; it is only an *unfundable* order that pauses anything, and
fundability does not change under us.

`queue_reason` is written from this step, as one of a small closed set:
`ENGINE_PAUSED`, `NO_FUNDED_ACCOUNT`, `ONE_IN_FLIGHT`, `ENGINE_UNREACHABLE`.
Free text would end up in a customer-facing string eventually.

### 7.5 Clearing a stale auto-pause (Q5)

When health says `purchases_paused: true`, the app may call
`EngineAdminClient.resume()` only when **all** of:

- `pause_reason` matches the engine's own auto-pause text — it begins
  `Insufficient balance or unhealthy sessions across all accounts`
  (`account_manager.py:395`) — so an admin's typed reason is never touched;
- the claimed order is fundable under §7.4's account test;
- the engine is not already resuming (one attempt per tick, at most one per
  minute).

It writes the existing `STORE_ENGINE_RESUME` audit row, as every other engine
mutation from our side does, naming the queue rather than an admin as the
actor.

Note what resume also does: it requeues every `QUEUED_PAUSED` order the engine
is holding (`order_engine.py:171-196`). Those are our own orders, deduped by
`external_order_id`, so this is recovery, not duplication.

### 7.6 The thirty-minute floor (Q6)

An order that has been `PENDING` for thirty minutes — `giftcard.queueTimeoutMin`,
default 30 — is refunded **in full** and the customer is told plainly that
nothing was charged. The wording says the whole amount, with the figure in it;
Q6's comment asked for the full amount stated outright, not implied.

Two cases, and the difference matters:

- **Never submitted** (`provider_order_id IS NULL`). Nothing exists at the
  engine. Refund via the existing `fail()` journal, `error_code =
  QUEUE_TIMEOUT_LOCAL`. Clean.
- **Submitted, and the engine is sitting on it** (`QUEUED_PAUSED`, which our
  adapter maps to `PENDING`). Refunding alone is not safe: a later resume would
  buy the card for an order we have already paid back. So, in order:
  1. re-read the order at the engine; if it is no longer `PENDING`/
     `QUEUED_PAUSED` — the engine started work between our read and now —
     abandon the timeout and let settlement run;
  2. `POST /admin/orders/{id}/resolve` with `status: FAILED`,
     `refund_account_balance: true`, noting the timeout. No account was ever
     allocated, so nothing was spent at Rooter;
  3. only once that succeeds, post the refund journal. A failed resolve means
     no refund this tick, and the next tick tries again.

A `PROCESSING` order is never timed out. The engine is driving a browser
against Rooter and the money may be in motion.

## 8. Gift cards stop being held (Q1)

The engine reports `MANUAL_REVIEW` with a `delivery_type`, and that field — not
our guess from the player ID — is the fork:

- **`DIRECT_TOPUP`** → the engine believes it credited a live game account.
  Irreversible. Unchanged: hold, money stays `LOCKED`, notify every
  `SUPER_ADMIN` once, resolve from the admin panel.
- **anything else (`UNKNOWN`)** → "payment clicked but final voucher
  confirmation was ambiguous" (`rooter_client.py:1975-2001`). This is the
  voucher case, and it now resolves itself.

The self-resolution needs no new machinery, because `MANUAL_REVIEW` is already
*not* in `TERMINAL` (`settlement.service.ts:24-34`) — the sweep keeps visiting
it every minute:

1. First observation: record `review_seen_at`, keep the status, change no
   money. The customer screen says the provider is being re-checked.
2. A later pass where the engine now reports a code: the existing `complete()`
   path seals it. The two-minute wait exists for exactly this — the engine was
   merely slow to scrape.
3. A pass at or after `review_seen_at + giftcard.reviewGraceMin` (default 2,
   Q1) with still no code: `fail()`, `error_code = AMBIGUOUS_NO_CODE`. Full
   refund, existing journal, existing customer notification.

### 8.1 The "paid at Rooter, no code" report

Auto-refunding accepts a real risk: the card may have been bought with our
money and its code may be sitting in Rooter's order history. That loss must be
visible, not absorbed.

No new table. `GET /v1/admin/store/unrecovered` lists orders where
`status = 'FAILED' AND error_code = 'AMBIGUOUS_NO_CODE'`, newest first, with the
`provider_order_id` to look up at Rooter and the cost. It is a `SUPER_ADMIN`
read (it carries cost figures, so not `StaffGuard` — C8), rendered as its own
section on the admin gift-cards screen, and a recovered code goes into the
vault by the existing vault-intake path. One `SUPER_ADMIN` notification per
order, so a stream of these cannot pass unnoticed.

## 9. The held queue, now top-ups only (Q2)

- `GET /v1/admin/store/held` filters to `delivery_type = 'DIRECT_TOPUP'`.
  `StoreController.resolveHeldOrder`'s existing rule — a voucher resolution
  requires a code, a top-up resolution refuses one — is unchanged, and now only
  the top-up branch is reachable from the screen.
- The screen gains **Player ID** and **Delivery** columns, and repeats the
  player ID inside the resolve form, which is where the irreversible choice is
  actually made. Both fields are already in the payload
  (`purchase.service.ts:146-147`) and were simply never rendered — the runbook
  tells the admin to read the player ID off the row and today they cannot.
- The tab label and the stat tile stop saying "gift card" and say top-ups.
- `docs/RUNBOOK.md`'s "A gift card order is held for review" section is
  rewritten: for vouchers the answer is now "it resolves itself within two
  minutes, then look at the unrecovered report".

## 10. Buying several at once (Q7, Q8)

`BuyGiftCardDto` gains `quantity?: number` (`@IsInt()`, 1 to
`giftcard.maxQuantity`, default **10**, Q8; absent means 1).

One request, one transaction, all-or-nothing on the wallet (Q7):

- the capability, player-ID, price-echo and rate checks run **once**, exactly
  as they do now, before anything is written;
- the balance must cover `quantity × usdtAmount`, or the whole purchase is
  refused and nothing is locked;
- **N separate order rows**, each with its own `LOCKED` journal keyed
  `giftcard-lock:<orderId>`, each with `idempotency = '<key>#<n>'`.

N rows, not one row with a quantity: the reveal route, the replacement flow and
the completion journal are all one-code-per-order, and a quantity column would
break all three.

Idempotency holds in both directions. A retry of the same `Idempotency-Key`
replays `#1` and returns the same set, because `#1`'s unique index is what the
replay read finds.

**Builder's call — the response shape.** `POST /v1/store/giftcards/buy` returns
`{ orders: [...] }` **always**, including for a single card, rather than a bare
order for quantity 1 and a list above it. One shape is one code path in the web
adapter, the modal and the tests; a conditional shape is a branch that only the
rarely-exercised side ever breaks. Both sides ship together, so there is no
external consumer to keep compatible.

A top-up (`requires_uid`) is capped at quantity 1. Ten top-ups to one player ID
is a mistake far more often than an intention, and each is irreversible.

## 11. What the customer sees (Q10 and its comment)

**The purchase modal — keep the two-minute ring.** `VoucherProcessingTimer`
already exists and is already wired into both `GiftCardsPage` and
`GameTopupPage`. It stays, and gains:

- the assurance line, in plain words and always present, not only on error:
  *"Your money is safe. If the order can't be placed, you'll be refunded in
  full."*
- the queue position while the order is queued behind others: *"Queued — 3
  ahead of you."* No time estimate (Q10): position is a fact, an estimate is a
  promise that breaks the first time an order runs slow.
- when the engine is paused: *"The store is catching up — your order is in the
  queue."*
- for a multi-card purchase: a *2 of 5 delivered* counter instead of one card's
  three-step strip.

**The order list — no spinner.** `ops-pages.tsx:1174-1186` currently renders a
`Loader2 animate-spin` with "Processing / Issuing code…" on every `PENDING` or
`PROCESSING` row. The spin goes (Q10 comment). The row reads **In progress**,
static, with the position when queued, and carries the same money-is-safe line.
A seven-minute spinner reads as a hang; a static "In progress, 3 ahead of you"
reads as a queue.

The two-minute re-check window from §8 shows as *"Confirming with the
provider"* — never as "held", which is now a top-up word only.

## 12. Schema, settings, and the shape of the change

**Three columns on `gift_card_order`** (one migration, all nullable or
defaulted, no backfill):

| Column | Type | Why |
|---|---|---|
| `queue_reason` | `text` | Why it was not submitted on the last attempt, from the closed set in §7.4. Null once submitted. |
| `queue_attempts` | `integer NOT NULL DEFAULT 0` | How many preflights it has failed. Makes a permanently unfundable order findable instead of invisible. |
| `review_seen_at` | `timestamptz` | When `MANUAL_REVIEW` was first observed. Drives §8's grace window, durably — a restart must not restart the clock. |

No index is needed for the claim: `gift_card_order_status_created_at_idx`
already covers `status`, and the window function reads only the `PENDING` rows.

**Settings** (`platform-settings.ts`, all `INTEGER`, admin-editable):

| Key | Default | Meaning |
|---|---|---|
| `giftcard.submitConcurrency` | 1 | Orders allowed at the engine at once (Q3). |
| `giftcard.queueTimeoutMin` | 30 | Minutes `PENDING` before a full refund (Q6). |
| `giftcard.reviewGraceMin` | 2 | Minutes to re-check an ambiguous voucher before refunding (Q1). |
| `giftcard.maxQuantity` | 10 | Cards per purchase (Q8). |

**Two reads the web needs** (both builder's calls, both consistent with goal 4
— "visible to the customer and to an admin" — and with the client's "also
track"):

- `publicGiftCardOrder` gains `queuePosition: number | null`, non-null only for
  a `PENDING` order with no `provider_order_id`. It is not a pure projection of
  the row — the position is a query — so the *controller* computes positions
  for the whole list in one query and merges them in, rather than
  `publicGiftCardOrder` learning how to reach the database.
- `GET /v1/admin/store/queue` (`AdminGuard`), and a **Queue** tab beside the
  held tab on the admin gift-cards screen: every unsubmitted order with its
  reason, attempts, age, position and customer. Without it "track" means the
  customer can see the queue and the operator cannot.

**`fail()`'s notification becomes two.** Its current copy — "could not be
completed … returned to your available balance" — is right for a provider
refusal and wrong for a queue timeout, where nothing was ever charged. It takes
an optional reason that selects the wording; the default keeps today's text
unchanged. Q6's comment asked for the full amount stated outright, so the
timeout copy names the figure and says plainly that nothing was charged.

**`advance()` stops submitting.** Today it submits as a side effect of being
polled (`settlement.service.ts:256`). After this it only settles, and the
submitter job is the one path to the engine's create route. `sweepStoreOrders`
is shared with recharge (`jobs.module.ts:140-145`) — recharge keeps its own
`advance`, including its own submission, and is untouched.

## 13. Proof — what the tests must establish

Real PostgreSQL throughout (C4). The named cases, each pinning a decision
rather than a line of code:

*The queue*
- one order at the engine at a time: with two queued orders and one in flight,
  a tick submits nothing;
- `MANUAL_REVIEW` does not count as in flight: a parked order does not block
  the queue;
- round-robin: A×10 then B×1 submits A1 then B1;
- the advisory lock: two concurrent ticks submit one order between them;
- preflight refuses and records: engine paused → `ENGINE_PAUSED`, nothing
  submitted; every account short by a rupee → `NO_FUNDED_ACCOUNT`, nothing
  submitted;
- an unreachable engine leaves the row `PENDING` and untouched.

*Resume*
- an auto-pause whose cause has cleared resumes once, with an audit row;
- an admin's typed pause reason is never resumed;
- resume is not attempted when the claimed order is still unfundable.

*The floor*
- thirty minutes unsubmitted → full refund, `LOCKED → AVAILABLE` exact, one
  journal;
- thirty minutes submitted and `QUEUED_PAUSED` → engine resolved `FAILED`
  first, then refunded; a failed resolve posts **no** journal;
- an order the engine has started (`PROCESSING`) is never timed out;
- a race where the engine starts the order between read and resolve abandons
  the timeout.

*Vouchers*
- `MANUAL_REVIEW` + `UNKNOWN` records `review_seen_at`, moves no money, and
  never notifies an admin;
- a code arriving inside the grace window completes normally;
- the grace window elapsing refunds in full with `AMBIGUOUS_NO_CODE` and lists
  the order on the unrecovered report;
- `MANUAL_REVIEW` + `DIRECT_TOPUP` still holds, still notifies, still appears
  in the held queue — the top-up path is regression-tested, not rewritten.

*Quantity*
- ten orders, ten journals, one transaction; balance one wei short → nothing
  written at all;
- the same `Idempotency-Key` twice returns the same ten orders and creates no
  eleventh;
- a top-up request with `quantity: 2` is refused.

*Reads*
- `queuePosition` on a list of five queued orders matches the order the claim
  would submit them in;
- the admin queue read shows reason and attempts and carries no cost figure to
  a non-`SUPER_ADMIN`;
- the buy response is `{ orders: [...] }` for quantity 1 as well as 10.

*Web*
- the history row renders no spinning element for `PENDING`/`PROCESSING`;
- the assurance copy is present in the modal and the history row;
- position renders when queued and disappears once submitted.

## 14. Left to the builder

- Whether the submitter lives as a method on `StoreSettlementService` or as a
  small `StoreSubmitQueue` service beside it. The claim query, the preflight
  and the advisory lock are one concern and belong together; which file holds
  them is a structural call.
- The exact SQL shape of the position query, as long as it matches §7.2's
  ordering exactly — a position that disagrees with the claim order is worse
  than no position.
- Copy wording, within the constraints of §11: full amount stated, no time
  estimate, "held" reserved for top-ups.
- Whether the unrecovered report is its own admin tab or a panel on the
  existing gift-cards screen.
- The runtime validation shape for `EngineAdminClient.accounts()`, which
  returns `unknown` today. It must be parsed, not cast — the file's own
  convention, and `available_balance` arrives as a float.
- Engine approach C (removing the global auto-pause) stays unbuilt and
  unplanned here. It is the defence-in-depth follow-up, and it is a separate
  decision.
