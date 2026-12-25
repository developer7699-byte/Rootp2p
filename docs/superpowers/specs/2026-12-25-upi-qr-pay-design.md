# UPI QR Pay — design

**Date:** 2026-12-25 · **Branch:** `feat/upi-qr-pay` (off `feat/sessions-and-live-wiring`)
**Status:** awaiting approval · all open questions settled

---

## 1. Intent

**Spend USDT without ever touching rupees.**

A user holds USDT. They owe somebody rupees. Today they must sell USDT, wait
for rupees to reach their bank, then pay from the bank. This feature removes
the middle two steps: they scan the payee's UPI QR, name an amount, and the
rupees reach the shop without passing through the user's hands or their bank
account at all.

That sentence is the product. Every decision below follows from it.

### Why now

It is intended as the flagship flow — the reason somebody opens this app
rather than an exchange. The engine it needs is already built and proven;
what is missing is the surface and one gap in what the engine records.

---

## 2. Goals

- A user pays a shop's UPI QR entirely out of their USDT balance.
- The user needs **no bank account and no payment method** on the platform.
  This is what makes "never touch rupees" literally true rather than nearly
  true.
- The shopkeeper can satisfy themselves they were paid, without the platform
  integrating with anything on their side.
- The customer-facing flow reads as *paying somebody*, never as *trading*.

## 3. Non-goals

- **Not a till product.** Decided in conversation: the user is physically at
  the shop, but both sides accept that this takes minutes, not seconds. The
  evidence the merchant leaves behind is what lets the customer walk away.
- **No soundbox integration.** Indian shop soundboxes announce incoming
  payments aloud. We rely on that existing behaviour by making the payer's
  name visible, and build nothing against it.
- No recent payees, no saved shops, no request-money, no recurring payments
  in this slice.
- No instant/guaranteed settlement. The merchant is a human with a bank app.

## 4. Anti-goals

Things that would make this a failure even if it shipped and worked:

- **Any screen that tells the user the shop was paid when it was not.** The
  UI never asserts a payment the engine has not recorded.
- **A second escrow.** If this ends up with its own locking or its own
  concurrency proof, the design has gone wrong.
- **Rupees in the user's hands.** If the flow ever requires the user to
  register a bank account, the product has lost its reason to exist.
- Trading vocabulary leaking into the customer's view: "sell", "escrow",
  "merchant", "order book", "locked".

---

## 5. Constraints

| Constraint | Source |
|---|---|
| The platform never holds rupees | PRD §1, §16 — the whole design follows from it |
| Balances derive only from the ledger | PRD §5 rule 1 |
| Money crosses the boundary as strings; never a JS `number` | PRD §5.3 |
| Money mutations need an `Idempotency-Key` | PRD §5.2 |
| Never mock PostgreSQL in a ledger or matching test | PRD §5.4 |
| A merchant takes ~2 min to accept, up to 15 min to pay | `order.searchWindowSeconds` = 120, `order.payerWindowSeconds` = 900 |

---

## 6. Approaches considered

### A. A sell order with a third-party payee — **chosen**

Scan-and-pay *is* a sell order; only the rupee destination differs. Reuses
escrow, the accept race, bonds, the state machine, timeouts, disputes and the
settlement journal untouched.

*Trade-off:* changes land on the path ordinary sells use, so the tests must
prove ordinary sells did not move.

### B. A separate payment flow of its own

Own table, own service, own state machine, sharing only the ledger.

*Rejected:* it means writing a second escrow, a second accept race and a
second timeout sweep — the hardest and most heavily tested code in the repo —
and redoing the row-locking proof from scratch. Two places to get concurrency
right, forever.

### C. A payment layer on top of sell orders

A `upi_payment` record owning the shop, the evidence rules and the proof,
driving an ordinary sell order underneath.

*Rejected:* two records per payment that can drift apart, and a
reconciliation question every time one moves. The isolation is largely
imaginary — the sell order underneath is what actually moves the money.

**Chosen: A**, with the explicit rule that the engine sees a sell order and
the user never does (§7.1).

---

## 7. The design

### 7.1 One engine, two presentations

The customer-facing surface is a separate product. The underlying order is an
ordinary sell.

**No new flag is needed to tell them apart.** An order whose payment
instruction has `payee_user_id IS NULL` is a QR pay — the rupees go to
somebody who has no account here. That is already the distinguishing fact, so
it is what the presentation keys on.

QR payments do **not** appear in the customer's trading history. They have
their own list.

### 7.2 The flow

1. **Scan.** Camera reads the QR. `parseUpiQr` pulls out the VPA, the claimed
   name, and an amount if the QR carries one.
2. **Verify.** The existing `POST /v1/wallet/payment-methods/validate-upi`
   resolves the VPA to its registered account name. That name is shown
   prominently — it is the only control that catches a swapped QR sticker.

   **When the lookup is unavailable, the payment is blocked** (decided
   2026-12-25). The verifier fails soft and reports "unavailable" rather
   than erroring, which is right for saving a payment method and wrong here:
   the resolved name is the only thing between the user and a swapped
   sticker. The feature goes dark during a verifier outage, deliberately —
   one fraud on an outage day costs more than the downtime.
3. **Amount.** The customer types it, **always**, even when the QR carries
   one. A QR is a sticker anyone can reprint; the amount is the customer's
   decision, not the sticker's. Quotes already accept an INR amount directly
   (`quote.service.ts:57`), so the typed rupee figure goes straight to the
   engine with no conversion in the browser. Subject to the floor in §7.9.
4. **Evidence choice.** An optional tick: *"I need proof of payment."*
5. **Confirm.** A sell quote for that INR amount; confirming locks the USDT
   and creates the order with the shop as payee.
6. **A merchant accepts,** declaring which of their saved payment methods
   they will pay from (§7.4).
7. **Merchant pays** the shop's VPA from that account, submits the UTR —
   already mandatory today — and the screenshot if the customer asked for one.
8. **Customer sees** the payer's name, the account it came from, the UTR, and
   the screenshot if there is one. They show it to the shopkeeper.
9. **Customer confirms** the shop was paid. Escrow releases to the merchant.

### 7.3 Who confirms, and why it needs no engine change

On a sell the engine's `receiverId` is already `order.customerId`. The
customer is already the confirmer. For a QR pay the customer is standing at
the counter and can see the shop's own confirmation, so the existing rule is
exactly the right one. **`confirmReceipt` is not modified.**

### 7.4 The payer instruction — the one real gap

The engine records where rupees *go*, never where they come *from*. On a buy
it binds the merchant's method as payee; on a sell it binds the customer's.
Nothing records the merchant's **paying** account.

Without that there is no name to show the shopkeeper, so it must be added:
**the merchant selects one of their saved payment methods when accepting a QR
pay order**, the same mechanism a buy already uses, pointing the other way.
`holderName` and the UPI ID come from a record that already exists and is
already server-verified.

*Consequence:* a desk with no payment method will not be offered QR pay work.
Buys already require one, so this is not a new burden.

*Why this is trustworthy enough:* a merchant who declares a name that is not
the one the shop's soundbox announces is caught on the first payment. The
check is the shopkeeper, and it is immediate.

### 7.5 Evidence

**Always, regardless of the customer's tick:** the payer's name and the
account it came from. This is the primary verification — the shop's soundbox
announces a payer name, the app shows the same name, they match.

**Always:** the UTR. Already mandatory for every order today; the engine
already refuses an empty one.

**Only when the customer ticked it:** a screenshot, which the merchant must
upload before they can mark the order paid.

A screenshot is the *weaker* evidence — anyone can edit one — which is why it
is the optional extra rather than the primary control.

### 7.6 Storage

Screenshots go to S3, provisioned locally in Docker (MinIO or equivalent).
`payment_proof.url` already exists, unused, for exactly this.

This is the only new infrastructure in the feature, and it carries
obligations the rest of the system does not have: upload size and type
limits, access control so only the two parties and an admin can read an
image, and a retention policy — a payment screenshot is personal data.

### 7.7 Schema changes

| Change | Why |
|---|---|
| `order_payment_instruction.payee_user_id` → nullable | A shop has no account here. *Migration `0040_external_payee.sql` already written and applied to dev and test.* |
| An evidence-required flag | Whether the merchant must upload before marking paid |
| A new platform setting for the rupee floor | §7.9; admin-configurable, default `100` |
| A record of the merchant's paying instrument | §7.4 |

No new order table, no new state machine, no changes to the ledger.

### 7.9 The minimum payment

A QR pay has its own floor, **in rupees, set by an admin, defaulting to
₹100** (decided 2026-12-25). It is a new platform setting, so it joins the
existing admin settings surface rather than becoming a constant.

This is separate from the engine's `order.minUsdt` (default 1 USDT, about
₹90), which still applies underneath. At the default the rupee floor binds
first, which is the intent: the refusal the user sees is about rupees, in
rupees, and never mentions USDT or orders.

*Builder note:* an admin can set the rupee floor below what the engine's USDT
floor would accept, and the rate moves underneath both. Whichever refuses,
the message the customer reads must stay inside the §4 vocabulary rule.

**Consequence worth stating:** this is not a tea-stall product. A ₹40 chai
cannot be paid this way, and that is accepted.

### 7.8 The customer needs no payment method

`OrderService.confirm` currently binds the customer's method on every sell,
and refuses when they have none. For a QR pay the customer receives nothing,
so that requirement is dropped for this path. This is the change that makes
goal 2 literally true.

---

## 8. Risks

**The dispute shape is new.** A shop cannot confirm anything, so if the
merchant pays and the customer walks off without confirming, the order hits
the receiver timeout and goes to `DISPUTED` — merchant's money gone, escrow
still locked, an admin left to resolve it. Today the confirmer is the person
who *wanted* the rupees, so the incentive is aligned; here it is not.

This is inherent to paying a third party and cannot be designed away. It can
be softened — reminders before the window closes, making confirmation one tap
from a notification — and the merchant's evidence is what an admin resolves
on. **It should be watched after launch.**

**Changes ride on the shared sell path.** Mitigated by proving ordinary sells
are unaffected, not merely that QR pay works.

---

## 9. Left to the builder

- Where the evidence-required flag lives (order vs. instruction) and how the
  merchant's paying instrument is recorded — a second instruction row with a
  role, or its own table. Either is fine; pick the one that keeps
  `PaymentInstructionService` coherent.
- Screenshot upload mechanics: direct-to-S3 with a signed URL, or through the
  API. Prefer whichever keeps image bytes out of the API process.
- Exact copy on the customer screens, within the vocabulary rule in §4.
- Whether QR pay gets its own tab or lives under Pay. Its own list either
  way (§7.1).

---

## 10. Already built on this branch

- `api/src/payment/upi-qr.ts` + spec — QR parser, 8 tests passing. Pure URI
  parsing; no vendor, no network, no credential.
- `api/drizzle/0040_external_payee.sql` — `payee_user_id` nullable, applied
  to dev and test.

Both uncommitted.
