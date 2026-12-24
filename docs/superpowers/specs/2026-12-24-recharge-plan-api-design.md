# Operator detection and plan lists on A1Topup's plan host — design

Date: 2026-12-24
Status: **built** — round `recharge-plan-api-2026-12-24` answered 2026-12-24
Spec: `docs/PRD.md` §3 / §7, `docs/decisions/2026-12-05-phase-2-store-and-recharge.md`
Contract: `docs/vendor/a1topup/OBSERVED-API.md` → "The plan host"
Published API: `docs/API-RECHARGE.md`

## How this document came to be written

The client said the plan credentials had arrived and asked for the vendor's
documentation to be read before anything was integrated. Reading it, and then
probing the host, found four things the repository had recorded wrongly — two
of them in the direction of money going to the wrong place. The questions
round was written from the probes rather than from the guide, answered the
same day, and this is what was built from the answers.

**The previous round's premise did not survive the probing.** Round
`recharge-plans-and-operator-detect-2026-12-17` Q1 asked whether to wait for
the credentials, on the grounds that nothing here could be verified without
them. A public sandbox exists. Nothing had to wait.

## Intent

A customer types a number. We tell them whose number it is, and — for mobile —
what that operator sells, so they tap a plan instead of guessing an amount.
The money path does not change in any respect.

## Goals

- Detection fills the operator in and never decides it.
- Mobile plan lists from the vendor, grouped as the vendor groups them.
- A DTH screen that shows whose card it is and what is on it.
- Every vendor call billed at most once per two hours per answer that can be
  cached, and never at all for input we can already reject.
- One admin panel reading showing both the float and the plan quota.

## Non-goals

- **No new money path.** Tapping a plan fills the amount box. `POST
  /v1/recharge/orders`, the ledger, the journals and the idempotency key are
  untouched, and no file under `ledger/` was opened.
- **`rofferCheck`** — subscriber-specific promotional offers. Deliberately
  deferred (round `recharge-plans-and-operator-detect-2026-12-17` Q4): it is a
  price promise made on the operator's behalf, on the one screen where a wrong
  price is a wrong debit.
- **Bill fetch and KYC.** The plan host serves electricity, postpaid and
  FASTag bill fetch, and some seventeen identity-verification calls. Out of
  scope (PRD §3), and the KYC set is a standing temptation for the
  verification tiers v1 excludes. Noted in the vendor file, unbuilt.
- **No DTH plan list.** Not a choice — see below.

## Anti-goals

Things that would make this a failure even if every screen rendered:

- **A recharge delivered to the wrong network.** Detection that silently
  overrode a customer's own pick, or a circle code from the wrong vendor
  table, both arrive here.
- **A plan list that is believed.** A price we print is not a price we
  promise; the amount box must survive so no customer is ever cornered into a
  stale figure.
- **A quota spent on nothing.** Detection on every keystroke, plan lists
  fetched per customer, or retries on a billed call.

## What the probing corrected

| Previously recorded | Observed 2026-12-24 |
|---|---|
| "No sandbox prefix is documented for this host" | `/sandbox_api` exists with the vendor's own published credentials, free, no whitelist, and it **validates parameters** where the recharge sandbox did not |
| "`CircleCode` is up to two digits (`49`), which the existing DTO rule already accepts" | Three digits are real (`101`), and the plan host's circle table is **a different numbering entirely** — `02` is Punjab here, West Bengal on the recharge host |
| "There is no DTH operator detection" | `dthOperatorCheck` answers the brand from a card number, and `dthInfoCheck` adds the subscriber's name and standing balance |
| "A1Topup has no bill fetch" | True of the recharge host, false of this one |

## The circle code, which is the whole safety story

The plan host and the recharge host both take a parameter called a circle
code, and they mean different things by it. `operatorCircleFetch` answers
`101`, `90`, `02`; `CIRCLES` in `operators.ts` runs `0` to `27`. Feeding one
to the other is a recharge aimed at the wrong circle with no error from
anyone — the vendor cannot tell it was wrong.

**No mapping table exists and none should be built.** The value makes a
two-call journey and never leaves the host it came from:

```
number → operatorCircleFetch → (OpCode, CircleCode) → planFetch(OpCode, CircleCode)
                                    ↓
                          recharge sends NO circle at all
```

Three things enforce that:

1. The type is called `planCircleCode`, not `circleCode`, everywhere it
   appears — port, route, browser adapter and published contract.
2. `GET /v1/recharge/plans` validates its shape (`^[0-9]{1,3}$`) and
   **deliberately does not** check it against `CIRCLES`, with a comment saying
   why; validating against our table is the obvious mistake and would reject
   every real detection.
3. `a1plan.sandbox.spec.ts` asserts both halves against the live host: that
   this host answers codes ours has no room for, and that it refuses the codes
   ours uses.

## Shape of the work

A **third port**, `plan.port.ts`, beside `RechargeProvider` and
`FulfilmentProvider`. The seam is drawn here because the failure *means*
something different: a `RechargeFault` says money may have moved and must not
be refunded, while nothing on this host can move money at all. Sharing that
type would have put a plan lookup inside the settlement machinery's most
dangerous branch. Two errors instead:

| Error | HTTP | What the screen does |
|---|---|---|
| `PlanLookupUnavailable` | 503 | Nothing. The picker and the amount box were always the fallback |
| `PlanLookupNotFound` | 404 | Tells the customer, who mistyped |

**No mock adapter**, and this is the one deliberate departure from the
pattern `MockRechargeAdapter` set. The vendor's sandbox credentials are
published, the sandbox is free and reachable from anywhere, and it serves the
real wire shape — so a mock would be a third behaviour to keep honest standing
in for something already free. A missing credential therefore costs accuracy,
not function: the plans are samples, and the boot log says so.

### Cost control, which the design is shaped by

`planFetch` is billed per hit against the vendor wallet *and* a daily quota.
Four things stand between a customer and a bill:

- **A two-hour cache** per operator-and-circle, in process memory, window set
  by `A1PLAN_CACHE_HOURS` (round Q4). A typo in that variable falls back to
  the default rather than disabling the cache — disabling it is the expensive
  direction.
- **Shape validation before the call.** A half-typed number is rejected by
  `operators.ts`, which already knows, rather than by the vendor, which
  charges.
- **A 500ms client debounce**, longer than the quote's 350ms, because the
  quote is our own arithmetic and this is not.
- **`@Throttle` at 20/minute**, against a global budget of 120 — one script on
  the general limit could spend a 10,000-hit quota before lunch.

`retry: false` on every query for the same reason: a retry is a second billed
call for the same answer.

## What the screens do

**Mobile.** Detection pre-selects the operator; the picker stays and a manual
pick is never overridden afterwards (`operatorTouched`). Plans render under
the vendor's own headings, and tapping one fills the amount box — which stays
exactly where it was, because a ₹20 top-up is a real thing people do and no
plan list contains it.

**DTH.** The brand is detected, and the subscriber's name and standing balance
sit above the amount box. There is no plan list, because
`dthPlanFetch` answers a language-and-pack-count summary with no rupee figure
anywhere — observed for all five operators, and pinned by a test that fails
the day the vendor starts sending prices.

**Both.** A failed lookup shows nothing at all. `RechargePage.test.tsx` does
not mock either new call, so its thirty tests run with the real adapter
failing against no server — the fallback proven by accident, and kept that
way on purpose.

## What is left out and why

**`circleList` and `operatorList`** are free calls, live-only, and the
authority on the vendor's own tables. They are the first thing to pull when
the real credential lands, and they are the only way to confirm that the
operator table in `operators.ts` is complete rather than merely correct as far
as it goes. Not buildable against the sandbox, which does not serve them.

**The live wire shape.** Everything above is observed against sample data. The
divergence that cost the recharge slice a week — no commission block, ever —
was found by pointing an adapter at a real host, and the same remains possible
here until `A1PLAN_BASE_URL` points at `/planapi`.

## Proof

| | |
|---|---|
| `a1plan.adapter.spec.ts` | 30 tests, stubbed bodies, every one observed |
| `a1plan.sandbox.spec.ts` | 11 tests **against the real vendor host** |
| `recharge-plan-routes.spec.ts` | 24 tests — validation before a paid call, the HTTP mapping, the admin panel |
| `RechargePlans.test.tsx` | 10 tests — pre-selection, override, fallback, plan tap, DTH panel |
| `src/recharge` | 158 passing, nothing regressed |
