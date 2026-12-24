# Dependencies — what I need, where to get it, what it costs

**Date:** 2026-11-16 · **Companion to:** `PRD.md`
**Prices and availability verified by web research on 2026-11-16.** Vendor terms
change; re-check before committing money.

Ordered by when it blocks work. Nothing here blocks M0–M2.

> **Never send me a private key, seed phrase, or production secret in chat.**
> Secrets go into the hosting platform's secret manager or a password manager. I
> work against testnet-only values. A secret pasted into a conversation should be
> treated as compromised and rotated.

---

## ⚠️ Read this first — two findings that change the plan

### 1. BscScan's free API no longer exists

The BscScan API was **deprecated in December 2025** and folded into Etherscan
API V2. Under V2 a single key covers 50+ chains via a `chainid` parameter — but
BNB Smart Chain mainnet (56) and testnet (97) are marked **paid tier only**,
except for source-code and ABI calls which stay free on every chain.

**Consequence:** the "free BscScan key" in the previous draft was wrong. We get
explorer-grade data from **NodeReal / BSCTrace (MegaNode)** instead, which BNB
Chain's own migration guide points to and which keeps a free tier. This is
convenient — the same vendor can supply both the RPC endpoint and the explorer
data, so it is one account rather than two.

### 2. FIU-IND registration is not only paperwork — it has a build dependency

The 2026 FIU-IND guidelines require, as part of registration, a **live demo of
your AML/CFT systems, including KYC, transaction monitoring, and blockchain
analysis**, plus a **cybersecurity audit certificate** and a **mandatory
in-person meeting**.

**Consequence:** you cannot register by filing forms. Working KYC, working
transaction monitoring, and a blockchain-analytics integration must exist and be
demonstrable *before* the meeting. That is engineering work sitting between v1
and mainnet, and it is not currently in the PRD's milestone list. Budget for it
as a phase of its own — see §5.2 for vendors and realistic cost.

---

## 0. Blocks nothing — I start now

M0 (repo hygiene), M1 (ledger core) and M2 (auth, roles, capabilities) need
nothing from you except availability to answer questions. Roughly the first
third of the build.

---

## 1. Blocks M2 — identity

### 1.1 Google OAuth client

| | |
|---|---|
| **Where** | <https://console.cloud.google.com/> → APIs & Services → Credentials → Create OAuth client ID (Web application) |
| **Cost** | Free |
| **Time** | ~15 minutes |
| **You need** | A Google account you control |
| **Give me** | The client ID only — this flow exchanges no authorization code, so there is no client secret to hand over. Add `http://localhost:5173` under **Authorized JavaScript origins**, and each deployed origin as it exists. Leave Authorized redirect URIs empty. |

### 1.2 SMS provider — for OTP

Verified pricing, November 2026:

| Provider | OTP rate | Notes |
|---|---|---|
| **MSG91** *(recommended)* | ~₹0.15 base, ~₹0.13 at high volume | Cheaper at starting volumes. <https://msg91.com> |
| Gupshup | ~₹0.17 base | Stronger on WhatsApp than pure OTP; enterprise pricing above 1 lakh/month. <https://gupshup.io> |

Both handle DLT. **MSG91 is the better fit** — you are sending OTP, not
conversational messaging, and it is cheaper at the volumes you will start at.

Signup is same-day, but the SMS will not actually deliver until DLT registration
completes — see §5.2.1. For development, OTP prints to the API log via
`OTP_STATIC_DEV`, already in `.env.example`.

### 1.3 Transactional email

| Provider | Free tier | Paid | Verdict |
|---|---|---|---|
| **Resend** *(recommended)* | 3,000/mo, 100/day, 3 domains, no expiry | $20/mo for 50,000 | Best default. <https://resend.com> |
| Postmark | 100/mo, genuine free tier not a trial | $15/mo for 10,000 | Pick if deliverability speed is the whole job |
| AWS SES | No dedicated free quota any more; new accounts get $200 credit for 6 months | $0.10 per 1,000 | Only worth it at high volume with engineers |

**You also need:** a domain, and DNS access to add SPF and DKIM records.

---

## 2. Blocks M3 — the chain. **First hard blocker.**

### 2.1 BSC RPC endpoint — needs HTTPS *and* WebSocket

The deposit watcher needs a WSS subscription. Do not use the public testnet RPC:
it is rate-limited and drops requests, and a watcher that misses blocks is the
one failure that silently loses money.

| Provider | Free tier | Testnet + WSS | Link |
|---|---|---|---|
| **NodeReal** *(recommended)* | Yes | Yes — HTTP and WSS, mainnet and testnet | <https://nodereal.io/api-marketplace/bsc-rpc> |
| **Chainstack** | Yes, mainnet + testnet | Yes | <https://chainstack.com/build-better-with-bnb-smart-chain/> |
| Ankr | Freemium, 200M credits/mo — now requires a free API key | Yes | <https://ankr.com> |
| QuickNode | Free tier lasts **one month only** | Yes | <https://quicknode.com> |

**Recommendation: NodeReal.** It covers the RPC, the WSS subscription, and —
per §0 above — the explorer data that BscScan no longer gives away. One account,
one key, free tier.

### 2.2 Explorer / transaction data

Use **BSCTrace via NodeReal MegaNode** (free tier retained). BNB Chain's own
migration guide directs former BscScan API users here.
<https://www.bnbchain.org/en/blog/migration-guide-bscscan-api-to-bsctrace-api-via-meganode>

Skip Etherscan V2 unless you later need something only it provides, at which
point BSC is a paid plan.

### 2.3 Testnet BNB (gas)

| Faucet | Amount | Requirement |
|---|---|---|
| **Official BNB Chain** <https://www.bnbchain.org/en/testnet-faucet> | 0.3 tBNB / 24h | **Requires ~0.002 BNB on BSC mainnet** — about ₹150 worth. Buy it once. |
| QuickNode <https://faucet.quicknode.com/binance-smart-chain> | — | Once per 12h |
| Chainstack | — | Bundled with the free account |
| GHOST | — | No requirement, no KYC |

The mainnet-balance requirement on the official faucet is the one that catches
people out. Sort it early rather than on the day.

### 2.4 Test USDT

**There is no official Tether token on BSC testnet.** I will deploy a mock
BEP-20 contract with 18 decimals that behaves like USDT. No action from you —
flagged so nobody goes looking for real USDT there.

### 2.5 Custody key policy — **your decision, not mine**

> **Decided 2026-11-21.** Custody material is **not** configuration. The HD
> master seed and the gas wallet key live in the environment or the host's
> secret manager, never in `system_setting`, never behind an admin screen, and
> never in this repository. `api/src/settings/platform-settings.ts` states the
> rule and a test asserts the registry holds no key whose name looks like a
> secret. The three questions below are still yours to answer before mainnet;
> v1 runs on a throwaway testnet seed.

The most important item on this page, and a policy decision before a technical
one.

- **Who generates the HD master seed, and who holds it?** My recommendation: you
  generate it, you hold it, I never see it. I build against a throwaway testnet
  seed for all of v1.
- **Where does cold storage live** — hardware wallet, or multisig with named
  signers?
- **Who has access, and what happens if that person is unavailable?** Write it
  down before mainnet, not after.

I will advise on all three. I should not be a key holder.

---

## 3. Blocks M4 — pricing and commercial parameters

### 3.1 Rate feed — USDT/INR

| Source | Endpoint | Notes |
|---|---|---|
| **CoinDCX** *(recommended primary)* | `https://api.coindcx.com/exchange/ticker` | Public, no key. FIU-registered Indian venue. |
| WazirX | `https://api.wazirx.com/api/v2/tickers` | Public. **Caution:** WazirX suffered a major 2024 security incident and subsequent restructuring — I would not make it the primary price source. |

**Recommendation:** CoinDCX as primary, a second source as a sanity bound. Two
independent sources is also what makes the §7 deviation check meaningful — a bad
tick on one venue is visible when the other disagrees.

### 3.2 The five numbers I do not have

PRD defaults cover markup, buffer and timeouts. These five are blank and are
**business decisions**:

| Parameter | Status |
|---|---|
| Platform buy-side fee (charged to merchant, in USDT) | **not set** |
| Withdrawal auto-approve threshold | **not set** |
| Per-user daily / weekly withdrawal caps | **not set** |
| Merchant default penalty | **not set** |
| Min / max order size | **not set** |

Needed before M4 ends.

---

## 4. Blocks M4.5 — people, not software

| # | Item | Why |
|---|---|---|
| 4.1 | **Two or three pilot merchants** | The spine cannot be validated with one party playing both sides. Real merchants surface partial payments, slow confirmations, disputes. |
| 4.2 | **An answer to "why bond here when Binance needs no bond?"** | PRD §6.5. Merchant supply is the scarcest resource in this design. |
| 4.3 | **Someone to work the dispute queue** | With manual settlement confirmation, disputes are routine operations. |

---

## 5. Staging, then real money

### 5.1 Infrastructure — needed by M6/M7

| Item | Recommendation | Cost (verified Nov 2026) |
|---|---|---|
| **Managed Postgres with PITR** | **Neon** — <https://neon.com> | Free plan includes **6h PITR**; Launch plan up to 7 days at $0.20/GB-month |
| | *Not Supabase* | PITR requires Pro **plus** a $100/mo add-on per 7-day window |
| **App hosting** | **Railway** — <https://railway.app> | Cheapest for low traffic: web + db + worker ≈ $10–15/mo. Hobby $5 |
| | Render | $21–34/mo for the same, flat-rate and predictable |
| | Fly.io | ~$4–6 hobby, cheapest at real scale |
| **Redis** | Upstash, or Railway's own | Free tier sufficient at this stage |
| **Error tracking** | Sentry | Free tier sufficient |
| **Domain** | Any registrar | ~₹1,000/yr |

**Neon is the clear pick** purely on PITR: it is the one feature the PRD calls
non-negotiable, Neon includes a basic form of it free, and Supabase charges
$100/mo on top of Pro for it.

### 5.2 Long-lead compliance — start now

#### 5.2.1 TRAI DLT registration — **blocks OTP, therefore blocks every real user**

| | |
|---|---|
| **What** | Three steps in strict order: **Principal Entity → Header (sender ID) → Template** |
| **Where** | Through a telecom operator's DLT portal (Jio, Airtel, Vi, BSNL). Your SMS provider will usually walk you through it. |
| **Cost** | Principal Entity ≈ **₹5,900** (₹5,000 + 18% GST). Headers and templates typically free. |
| **Timeline** | Entity 1–3 business days · header 1–2 days · templates 2–7 days · **full process ~7–10 business days** with correct documents |
| **You need** | GST, PAN, incorporation documents — i.e. a **registered entity first** |

**Critical detail:** OTP needs a **transactional alpha header**, or codes will
not reach DND-registered numbers — which is the majority of Indian mobile
numbers. Getting this wrong means OTP that works in testing and fails for most
real users.

#### 5.2.2 FIU-IND registration — blocks mainnet

| | |
|---|---|
| **Where** | FINgate portal, <https://fiuindia.gov.in/> |
| **Stages** | 1) Online registration → temporary reference ID · 2) **Mandatory in-person meeting with FIU-IND** · 3) Final Reporting Entity ID (RE-ID) |
| **Documents** | Incorporation documents, financials, GST and IT returns, ownership details, agreements, **cybersecurity audit certificate**, AML/CFT compliance proof |
| **Also required** | A **live demo** of AML/CFT systems — KYC, transaction monitoring, and blockchain analysis |

Every VDA service provider operating in India must register before commencing or
continuing operations, regardless of physical presence. Operating unregistered
is a PMLA violation.

**This is the finding from §0.2.** The live demo means §5.2.3 and §5.2.4 are
engineering prerequisites, not parallel paperwork.

#### 5.2.3 KYC vendor

Per-KYC pricing is generally not published; most require a sales call. Published
reference points:

| Vendor | Indicative pricing | Notes |
|---|---|---|
| **HyperVerge** | Sales call | iBeta-certified passive liveness, ISO 30107. >99.5% accuracy on Indian faces. <https://hyperverge.co> |
| **Signzy** | ~₹35–60 per full KYC | Deepest bank-grade RBI compliance. Aadhaar eKYC, Video KYC (V-CIP), face match. <https://signzy.com> |
| **IDfy** | Sales call | <https://idfy.com> |
| **Cashfree Secure ID** | Sales call | 20+ regional languages |
| Hypersign | ₹6 Aadhaar · ₹15 full journey with face match | Cheapest published |

Component rates where quoted: PAN ₹2–5, face match + liveness ₹3–10.

**Start with:** HyperVerge or Signzy. Both are credible to show FIU-IND.

#### 5.2.4 Blockchain analytics / transaction monitoring

Required for the FIU demo. Four products in this market: transaction monitoring,
wallet screening, investigations, counterparty due diligence.

| Vendor | Annual cost | Notes |
|---|---|---|
| **Merkle Science** *(realistic starting point)* | from ~**$10,000/yr** | APAC-based, accessible to first-time compliance stacks. <https://merklescience.com> |
| TRM Labs | $20,000–100,000+ | Volume-based. <https://trmlabs.com> |
| Chainalysis | €120,000–250,000+ | Most widely deployed among regulated US exchanges. Not realistic at your stage. |

**Budget ~$10k/year minimum** for this line. It is the cost of being allowed to
operate on mainnet in India, and it does not appear anywhere in SOW V2.0.

#### 5.2.5 Legal review

The entire architecture rests on the platform never custodying rupees. **Get
that position confirmed by qualified counsel before building on it for six
months**, not after. Also needed: merchant agreement, customer terms.

### 5.3 Entity — prerequisite for everything in §5.2

| # | Item |
|---|---|
| 5.3.1 | Registered business entity with GST and PAN |
| 5.3.2 | Business bank account |
| 5.3.3 | Confirmed product name — currently a `PLATFORM_NAME` config key, but the domain and the DLT sender header both bake it in permanently |

---

## 5.4 Blocks phase 2 — the digital store

Gift cards, game top-ups and our own inventory. Settled in `questions/data.js`
rounds `giftcard-inventory-r1..r5`, `giftcard-build-r1..r3` and
`rooter-selfhost-r1`; designed in
[`docs/superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md`](superpowers/specs/2026-12-10-gift-cards-and-the-vault-design.md)
and
[`docs/superpowers/specs/2026-12-13-rooter-self-hosted-integration-design.md`](superpowers/specs/2026-12-13-rooter-self-hosted-integration-design.md).

**The fulfilment engine is ours as of 2026-12-13** ([decision](decisions/2026-12-13-the-engine-comes-in-house.md)),
which closed 5.4.1 and 5.4.3 and narrowed 5.4.4. What is left below is what
the client still has to supply.

| # | Item | Why it blocks, and what unblocks it |
|---|---|---|
| 5.4.1 | ~~**The Rooter deployment is down**~~ **CLOSED 2026-12-13** | Closed by the engine coming in-house: it is vendored at `engine/`, runs in our own compose, and is no longer somebody else's deployment to be down. The **nine** wire-shape assumptions recorded in `RECONCILE-WITH-LIVE-API` (`.superpowers/sdd/2026-12-10-store-slice1-provider-path/task-4-report.md`) close with it — each was checked against the engine's own source rather than a live `GET /openapi.json`, which is the stronger check: the source is what answers the request. **Two were wrong.** (1) The create-order body: the engine requires `external_order_id`, `product_keyword`, `amount` and `payment_verified`, and answers 422 without any of them; `pack_id` is optional. The adapter had assumed `pack_id` identified the pack, with no keyword and no amount — which is why `gift_card_order` gained a `product_keyword` column. (5) The status strings are **not** 1:1 with `ProviderOrderState`: `order_engine.py` also writes `QUEUED_PAUSED` and `ALLOCATED`, now mapped to `PENDING` and `PROCESSING` through a named table, with an unknown status refusing to map rather than settling an order wrongly. Historical note, kept because it is why the mock adapter exists: on 2026-12-10 `worker-production-33e2ae79.up.railway.app` returned Railway's own `404 Application not found` on every path and every retry. See [`decisions/2026-12-13-the-engine-comes-in-house.md`](decisions/2026-12-13-the-engine-comes-in-house.md). |
| 5.4.2 | **A real player UID**, and which game it belongs to | **Narrowed 2026-12-13, still open.** The client supplied a real **Free Fire** player ID in chat (round `store-slice2-topups-r2` Q1), so the verification target is now concrete: the cheapest `free-fire-diamonds` pack, ₹80. What is still missing is the proof — Rooter has no validation endpoint, the ID is checked while the order is placed, and `DRY_RUN=true` returns before the Pay click and never contacts the game, so **a dry run cannot verify an ID at all**. The only proof is one real order reaching `COMPLETED`, which needs `DRY_RUN=false` and therefore release gate 5.4.4 first. By the client's decision it happens in the same sitting as one real voucher purchase, closing the "one voucher and one top-up" gate together. **BGMI remains unverified** — nobody has supplied a Character ID, and the two are different namespaces. Slice 2 ships with both products behind `giftcard.topupsEnabled=0` until then. **The supplied ID goes in the manual testing notes, never in this repository.** |
| 5.4.3 | ~~**Webhook signing secret and signature scheme**~~ **CLOSED 2026-12-13** | Closed by the same change: we own the engine, so we own the secret. `ROOTER_WEBHOOK_SECRET` on our side must equal the engine's effective signing secret — its `WEBHOOK_SIGNING_SECRET`, or `WEBSITE_API_SECRET` if that is blank. The scheme is HMAC-SHA256 over `timestamp.rawBody`, with a 300-second replay window compared as an absolute difference so a clock that has run ahead is refused at the same distance as one that has fallen behind — matching `security.py` on both sides. 2026-12-05 rule 9 is satisfied: the endpoint that can mark an order `COMPLETED` is signature-verified over the raw bytes. The poll sweep stays on as the safety net for a secret mismatch, which is silent on both sides. |
| 5.4.4 | **Rotation of the Rooter *account* credentials**, and of the A1Topup token | **Narrowed 2026-12-13, still a release gate.** The `web_live_…` website key stops being a client dependency — it is our own environment variable now, and ours to generate. What remains is the credential the gate was really about: the **Rooter shop account sessions** the engine drives a browser with. Those arrived through a chat window, are compromised, and are the one credential that can spend real money on `shop.rooter.gg`. The gate: the engine must not leave `DRY_RUN=true`, and A1Topup must not point at its live base URL, until the account sessions are re-established from a fresh login, the A1Topup token is in the hosting secret manager, and the server IP is whitelisted. **The A1Topup half narrowed 2026-12-17:** a working *sandbox* token arrived and lives in `api/.env`. The sandbox needs no whitelist and spends nothing, so recharge is now fully exercised against the real vendor (`A1TopupAdapter` and `a1topup.sandbox.spec.ts`, and the customer screens on top of them) — what the gate still holds is only the live prefix, which needs the token moved into the hosting secret manager and our egress IP whitelisted. Probing the sandbox immediately found a divergence the mock had hidden: **no commission block is ever returned**, which would have held every customer's funds locked forever, and is why `provider_cost_inr` can be NULL on a `COMPLETED` row (`docs/vendor/a1topup/OBSERVED-API.md`). Rotation was deferred to production cut-over by client decision (2026-12-06). Cookie and token import deliberately has no screen yet — round `rooter-selfhost-r1` Q5 settled that it will get one, with its own design pass. |
| 5.4.9 | **A1Topup *plan API* credentials** (`A1PLAN_USERNAME`, `A1PLAN_PWD`) | **Opened and immediately narrowed 2026-12-24 — not a blocker.** Operator detection and plan lists live on a second vendor host, `a1planapi.com`, with its own `username`/`pwd`; the recharge token answers `Authentication fail` against it. Round `recharge-plans-and-operator-detect-2026-12-17` Q1 recorded this as blocking because nothing could be verified without it. **That premise was wrong:** the vendor publishes a sandbox at `/sandbox_api` with its own public credentials (`sandbox`/`sandbox123`), which answers sample plans for free from any IP and — unlike the recharge sandbox — validates its parameters. The feature is built and tested against it (`a1plan.adapter.spec.ts`, `a1plan.sandbox.spec.ts`, 41 tests). What the real credential adds: live plan data instead of samples, and `circleList` / `operatorList`, which are free calls and live-only and are the first thing to pull when it lands. Unset, the API logs that plans are samples and carries on. |
| 5.4.5 | **Two new secrets of our own** | `GIFTCARD_ENCRYPTION_KEYS`, an AES-256-GCM key list for voucher codes, is required **now, for slice 1** — the store module builds its `SecretBox` while the application is wiring itself and that fails closed, so the API refuses to start without it, store or no store. Shape and generator one-liner are in `.env.example`. ~~The HMAC key for the vault's duplicate fingerprint is still slice 3.~~ **CLOSED 2026-12-15:** `GIFTCARD_FINGERPRINT_KEY` exists and is required now. `CodeFingerprint` fails closed at construction exactly as `SecretBox` does, so the API refuses to start without it — both keys are generated with the one-liner in `.env.example` and live in the hosting secret manager. Both come from the hosting secret manager, never the database and never a screen. Not a client dependency — recorded here because an environment without the first one has no API at all. |
| 5.4.6 | **Approved brand logos**, if the client wants to supply them | Otherwise they are fetched from the internet at build time and committed. Brand logos are trademarks; fetching them means unknown provenance per file. Normal practice for a gift card marketplace and usually defensible as nominative use, but the client's risk to carry. |
| 5.4.7 | **The 19 brand `keyword` values are slug guesses** | `web/src/features/store/brand-assets.generated.json` maps a catalogue `keyword` to a logo and a colour. The `keyword` field itself was observed on the live API; **its values never were** — every one of the 19 is a guess at the provider's slug (`amazon-pay`, `free-fire`, …). A wrong guess breaks nothing: the brand falls back to a deterministic colour with its initial, which is what the fallback is for. It does mean the 11 committed SVG logos stay unused until the keywords are reconciled against a live catalogue. **Still open 2026-12-13, but no longer a client dependency**: the catalogue is our own engine's now, so `GET /v1/admin/store/stock` through the admin panel lists every real keyword and the admin screen's stock report renders them. It stays open only because nobody has run the comparison yet, and running it needs the engine seeded and synced once against the live shop — which needs 5.4.4's account sessions. Reconcile the 19 guesses in that same pass. |
| 5.4.8 | **Which merchant desks may source gift cards** | Tier 3 (built 2026-12-15) broadcasts an out-of-stock order to desks holding the new `GIFT_CARD_SOURCE` capability, and it is granted to **no role and no desk by default** — deliberately, round `giftcard-tier3-merchants-r2` Q3. Until the client names the desks they trust to go and buy a real voucher against a customer's locked funds, `giftcard.tier3Enabled` stays `0` and an out-of-stock card refuses exactly as it did before. Not a blocker for anything else: the whole feature is dark until both the switch and at least one grant exist. The grant is one call to the existing `POST /v1/admin/capabilities/grant`. |

---

## 6. Cost summary

**To reach v1 on testnet:**

| Item | Cost |
|---|---|
| NodeReal RPC + explorer | Free tier |
| Google OAuth | Free |
| Testnet BNB | ~₹150 of mainnet BNB, once |
| Resend email | Free tier |
| Neon Postgres | Free tier |
| Railway hosting | ~$5–15/mo |
| Sentry | Free tier |
| Domain | ~₹1,000/yr |
| **Total** | **Under $20/month** |

**To reach mainnet, additionally:**

| Item | Cost |
|---|---|
| TRAI DLT registration | ₹5,900 one-time |
| SMS at ₹0.15/OTP | Usage-based |
| KYC vendor | ~₹35–60 per customer |
| Blockchain analytics | **~$10,000/yr minimum** |
| Cybersecurity audit | Quote required |
| Legal review | Quote required |
| Entity + compliance officer | Ongoing |

The gap between those two tables is the real shape of this project. v1 is cheap.
**Operating legally is not**, and the dominant line is blockchain analytics at
roughly $10k/year — a cost absent from every reference document you have.

---

## Summary — the short version

**Now:** nothing. I start M0.

> **Status 2026-11-21.** M0–M2 and M4 are done. NodeReal endpoints are in
> `api/.env`, so M3 is unblocked. The commercial numbers are now admin-editable
> at `PUT /v1/admin/settings/:key`, bounded and audited, so §3.2 below is a
> screen rather than a blocker.

**Soon (M2–M3):** Google OAuth client · **NodeReal account** (RPC + WSS +
explorer, one key) · ~₹150 of mainnet BNB to unlock the faucet · **your custody
key policy**.

**Before M4 ends:** the five unset commercial numbers · CoinDCX as rate feed.

**Before M4.5:** two or three pilot merchants.

**Start today:** registered entity → TRAI DLT (₹5,900, ~7–10 working days,
blocks OTP) → FIU-IND. And read §0.2 — FIU needs a **working** AML stack
demonstrated live, which is a build phase, not a form.
