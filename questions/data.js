// FundFusion / PandaPay — grilling session data. Append-only.

round({
  id: "scope-r1",
  title: "Round 1 — Scope lock: what is in v1, what is out",
  settled: false,
  qs: [
    {
      id: "q1",
      t: "What is the v1 spine — the thing that must work end to end before anything else is built?",
      ctx: "PandaPay SOW V2.0 bundles four separable subsystems: (1) hybrid wallet with USDT deposit/send/withdraw on a double-entry ledger, (2) P2P USDT buy/sell marketplace with merchant liquidity providers and escrow, (3) UPI QR scan-and-pay (customer scans a shop's UPI QR, a merchant pays that shop in INR, customer's USDT is released), (4) a digital store for gift cards and game top-ups fulfilled by a Python Playwright worker driving shop.rooter.gg, plus utilities (recharge/DTH/bills). Your stated scope names only (1) and (2).",
      o: [
        "A — Wallet (USDT BEP-20 deposit/send/withdraw) + P2P buy/sell with merchant escrow. Nothing else in v1.",
        "B — A, plus UPI QR scan-and-pay.",
        "C — B, plus the gift card / game top-up store.",
        "D — Everything in SOW V2.0 including utilities, verification tiers and social linking."
      ],
      r: 0,
      why: "A is exactly what you stated, and it is the only part that must be correct before anything else can be trusted. UPI QR pay is sell-side P2P with a different payee — it reuses the same escrow engine and can be layered on in phase 2 with no rework. The gift card store is a different business (supplier automation, stock, refunds) that shares nothing with the ledger except the debit. Building A alone is roughly a third of the SOW and still the hardest third."
    },
    {
      id: "q2",
      t: "Does the platform ever hold, move or custody INR?",
      ctx: "This is the single largest regulatory and architectural fork in the whole project. SOW V2.0 shows merchants with an INR balance split into Available / Locked / Pending buckets, which reads like the platform keeps an INR float. But the sell-side flow has the merchant paying the customer directly by UPI, bank-to-bank, with the platform only verifying a UTR.",
      o: [
        "A — Never. INR moves merchant↔customer bank-to-bank by UPI. The platform only records the UTR as proof and moves USDT. Merchant 'INR balance' is a declared/monitored figure used for eligibility, not custodied money.",
        "B — Platform mirrors an INR ledger internally for eligibility and reporting, still never touching real INR.",
        "C — Platform holds a real INR float through a PSP / payment aggregator and settles from it."
      ],
      r: 0,
      why: "A keeps you out of payment-aggregator territory. The moment the platform holds customer INR you need an RBI PA/PPI licence or a sponsor bank, and the build becomes a regulated-entity project rather than a software project. A is also what the SOW's own settlement flow actually describes. B is a reporting layer on top of A and is fine; C is a different company."
    },
    {
      id: "q3",
      t: "Which chains and assets does v1 support?",
      ctx: "You named USDT on BEP-20. The SOW mentions USDT generally. The existing Prisma schema already has a BlockchainNetwork table, so multi-chain is cheap to model and expensive to operate (separate node access, separate confirmation rules, separate withdrawal signing, separate reorg handling).",
      o: [
        "A — USDT on BEP-20 (BSC) only.",
        "B — USDT on BEP-20 and TRC20 (Tron).",
        "C — Multi-asset: USDT plus BTC/ETH."
      ],
      r: 0,
      why: "A. One chain, one asset, one set of confirmation and gas rules. Model the network as a row from day one (the schema already does) so TRC20 is a config addition later, but do not operate two chains before the first one is proven. TRC20 matters commercially in India, so expect it in phase 2 — not phase 1."
    },
    {
      id: "q4",
      t: "What is the crypto custody model?",
      ctx: "Everything else follows from this: key storage, withdrawal signing, deposit sweeping, insurance, and what happens if the server is compromised.",
      o: [
        "A — Fully custodial, self-managed: platform HD wallet, one derived deposit address per user, internal ledger is the source of truth, deposits swept to a hot/cold split, withdrawals signed server-side behind an isolated signer interface.",
        "B — Custodial via a third-party wallet provider (Fireblocks / BitGo / Cobo / Circle).",
        "C — Non-custodial: users hold their own keys, platform only orchestrates."
      ],
      r: 0,
      why: "A for the build, with the signer behind a narrow interface so B can replace it without touching the ledger. C is incompatible with escrow — you cannot lock funds you do not control. B is the right end state for real money at volume but costs money and onboarding time you do not need while proving the product."
    },
    {
      id: "q5",
      t: "Does v1 talk to a real blockchain, or stay on mocks?",
      ctx: "IDEA.md mandates 'mock everything, connect real providers later'. That path has already run once in this repo and produced a UI with an in-memory store that resets on restart. Real chain behaviour (confirmations, reorgs, gas, stuck transactions, dust, failed sends) is precisely what mocks never teach you.",
      o: [
        "A — Real BEP-20 from day one, on BSC testnet, with mainnet behind a config flag. Real provider code, zero money at risk.",
        "B — Mock provider only; real chain integration as a later phase (the current IDEA.md plan).",
        "C — BSC mainnet from day one with small amounts."
      ],
      r: 0,
      why: "A. Testnet gives you genuine confirmations, genuine reorg handling and genuine failure modes at zero financial risk, and the provider interface stays identical when you flip to mainnet. Mocks defer every hard problem to the moment real money arrives, which is the worst possible time to meet them."
    },
    {
      id: "q6",
      t: "Which client surfaces ship in v1?",
      ctx: "SOW V2.0 lists Flutter iOS + Android AND a Next.js web app. The existing repo is a single Vite React web app with a mobile-simulator layout. A camera QR scanner works in mobile browsers, so native apps are not required for the UPI flow.",
      o: [
        "A — Responsive web only: one React app serving customer, merchant and admin behind role routing.",
        "B — Responsive web, installable as a PWA (adds home-screen install and push, no app stores).",
        "C — Web plus native Flutter apps for iOS and Android."
      ],
      r: 1,
      why: "B. It is A plus a manifest and a service worker — days, not months — and it gets you an icon on the home screen and push notifications, which is most of what people actually want from 'an app'. C doubles the surface area, adds app-store review (which is hostile to crypto-to-fiat apps) and should wait until the web product has users."
    },
    {
      id: "q7",
      t: "What identity verification does v1 build?",
      ctx: "SOW FR1.8 defines three tiers (phone / social-linked / KYC) with configurable limits, and FR3.9 the admin limit configuration. Both were on the IDEA.md removal list. Separately: in India, VDA service providers must register with FIU-IND and run KYC/AML — so this answer is about what you build now, not what you can legally launch with.",
      o: [
        "A — Phone OTP only, flat per-user limits, no tiers and no KYC vendor. Build the limit engine so tiers slot in later.",
        "B — The SOW's three tiers including social account linking.",
        "C — Full KYC (PAN / Aadhaar / liveness) through a vendor from day one."
      ],
      r: 0,
      why: "A to build. Social linking (tier 2) is security theatre — a linked Twitter account proves nothing about identity — so that tier should probably never exist. Flag clearly: before real money moves on mainnet you will need C plus FIU-IND registration, so treat KYC as a launch gate, not a feature you can skip. Building the limit engine now makes adding it a configuration change rather than a migration."
    },
    {
      id: "q8",
      t: "What happens to the existing code?",
      ctx: "web/ is ~21,900 LOC of React covering far more than your scope (Launchpad, Copy Trade, Earn, Virtual Card, Leaderboard, Rewards, Referral, Cardless Cash, markets tables). api/ is ~2,500 LOC backed by an in-memory store that resets on restart. The Prisma schema is 536 lines, structurally sound, and completely unused. The repo also carries four different product names.",
      o: [
        "A — Keep the repo and the design system. Delete every out-of-scope screen. Rebuild the backend properly on PostgreSQL using the existing Prisma schema as the starting point. Pick one brand name.",
        "B — Keep both web and api as they are and extend them.",
        "C — Start a fresh repo; salvage only visual components by copy-paste."
      ],
      r: 0,
      why: "A. The UI work and the Prisma schema are real assets worth keeping. The in-memory store is not an asset — it is a placeholder that actively prevents the atomic, row-locked, double-entry behaviour the whole product depends on, and every hour spent extending it is wasted. Deleting the out-of-scope screens is a one-day job that removes months of implied obligation."
    },
    {
      id: "q9",
      t: "Do we build the full commercial engine (3% / 3.75% / 0.25% weekly bonus pool) in v1?",
      ctx: "SOW V2.0 section 5 specifies: sell-side 3% platform cut in USDT; buy-side 3.75% direct merchant reward plus 0.25% accrued to a conditional weekly target bonus pool that reverts to platform revenue if the merchant misses target. Open register D-01 and D-02 leave the calculation basis and the weekly target criteria undecided. The bonus pool is a whole subsystem: accrual ledger bucket, weekly cutoff job, clawback on reversal, anti-self-trade detection.",
      o: [
        "A — Build a configurable fee engine (rates, basis, versioned rules) and the 3% / 3.75% postings. Defer the 0.25% weekly bonus pool, its cutoff job and clawback logic to phase 2.",
        "B — Build the whole engine including the weekly bonus pool now, exactly as specified.",
        "C — Hardcode a single flat fee for v1 and make it configurable later."
      ],
      r: 0,
      why: "A. The fee engine must be configurable and versioned from day one because historical orders have to keep their original rates forever. But the weekly bonus pool depends on D-01 and D-02, which are still undecided commercial questions — building it now means building it twice. C is wrong: retrofitting configurability into ledger postings is a migration you do not want."
    }
  ]
});

answer("scope-r1", {
  q1: [0, ""],
  q2: [0, ""],
  q3: [0, ""],
  q4: [0, ""],
  q5: [0, ""],
  q6: [1, "Right now this will be only Web Application. No contract for App for android and ios."],
  q7: [0, "User can onboard via oauth, email & phone but verification only be phone otp."],
  q8: [0, "Re-evaluate the tech stack on both sides — what we use now vs what could be used. Also cut a branch off main, then make the changes there."],
  q9: [0, ""]
});

round({
  id: "scope-r2",
  title: "Round 2 — The P2P engine, the INR problem, and the stack",
  settled: false,
  qs: [
    {
      id: "q10",
      t: "What shape is the P2P marketplace — an ad board, or a quote-and-broadcast engine?",
      ctx: "These are two different products that both get called 'P2P'. (a) Ad/orderbook marketplace, Binance-P2P style: merchants publish ads with their own rate, limits and payment methods; the customer browses, picks a merchant, and opens a trade. (b) Quote-and-broadcast, which is what SOW V2.0 section 6.2 actually specifies: the platform issues a quote at a platform-set rate, broadcasts the order to every eligible merchant at once, and the first merchant to tap Accept wins it atomically via SELECT ... FOR UPDATE. The customer never chooses, never sees a merchant list, and never negotiates.",
      o: [
        "B — Quote-and-broadcast, first-accept-wins. Platform sets the rate. Customer sees a price and a countdown, not a merchant list. (SOW V2.0 spec.)",
        "A — Ad marketplace. Merchants post their own rates and limits; customer picks who to trade with.",
        "Hybrid — Broadcast by default, with an optional 'choose your merchant' view later."
      ],
      r: 0,
      why: "B. It is what the SOW specifies, it is far simpler to build correctly, and it is the only one of the two that gives you a payments product rather than an exchange. An ad board means merchant-set pricing, ad management, rate competition, merchant reputation browsing and per-merchant limits — a much larger build — and it makes the UPI-QR-pay phase 2 flow impossible, because a person scanning a shop's QR will not stop to browse merchants. The cost of B is that you own the price, and therefore you own the spread risk."
    },
    {
      id: "q11",
      t: "If the platform never touches INR, how do we know a merchant can actually pay the INR?",
      ctx: "This is the hole that Round 1 q2 opened, and SOW V2.0 does not close it. Section 6.1 CASE B gates sell-side eligibility on Merchant_Available_INR >= Payout × (1 + buffer). But if the platform never custodies INR, that figure is self-declared and unenforceable. Concretely: a merchant accepts a 100 USDT sell order, the customer's 100 USDT sits locked, the merchant never sends the ₹9,700, and the platform has nothing to seize. The customer is stuck until timeout; the merchant pays no price for griefing.",
      o: [
        "A — USDT collateral. On sell-side accept, lock USDT from the merchant's own platform balance equal to the INR obligation at the quoted rate. If they fail to pay within the window, that collateral settles the customer and the merchant eats the loss. The merchant's USDT bond IS the INR guarantee.",
        "B — Self-declared INR balance plus reputation: track completion rate, auto-pause merchants who miss, no money at stake.",
        "C — Merchant posts a fixed upfront security deposit in USDT that caps their concurrent order exposure."
      ],
      r: 0,
      why: "A. It is the only option where the guarantee is enforceable by code rather than by trust, and it needs nothing the platform does not already control. It also replaces the SOW's unenforceable INR eligibility check with a USDT one, which the platform can actually verify. C is a weaker version of A (a cap rather than per-order cover). B puts the entire sell-side risk on the customer. Note the consequence: merchants must hold roughly 2× working capital — USDT to earn with and USDT bonded against INR obligations — so model this in the merchant economics before you promise anyone 3.75%."
    },
    {
      id: "q12",
      t: "Who is authoritative that the INR actually arrived?",
      ctx: "With no PSP and no payment callback (Round 1 q2 = A), nothing automated can observe the INR leg. SOW V2.0 says 'System verifies payment callback/UTR or merchant confirms receipt' and that 'Customer screenshot alone is never sufficient proof' — but with no callback, only humans remain. Sell-side: merchant pays customer. Buy-side: customer pays merchant.",
      o: [
        "A — Whoever RECEIVES the INR confirms it. Sell-side the customer confirms receipt and escrow releases; buy-side the merchant confirms receipt and escrow releases. The payer uploads a UTR as evidence. If the receiver does not confirm within the window, the UTR goes to admin dispute review.",
        "B — The payer's UTR submission alone releases escrow, with a challenge window afterwards.",
        "C — Admin reviews and releases every single order manually."
      ],
      r: 0,
      why: "A. The party receiving money is the only one who can actually see their own bank account, so they are the only honest oracle available. It also puts the incentive in the right place on both sides: the receiver wants to confirm (sell-side customer wants their USDT released to the merchant so the trade closes; buy-side merchant wants to close out). B lets a payer release escrow with a fabricated UTR. C does not scale past a handful of orders a day. Build the dispute queue as a first-class feature, not an afterthought — with manual verification it is a core operational surface, not an edge case."
    },
    {
      id: "q13",
      t: "Where does the USDT/INR rate come from, and who owns the spread?",
      ctx: "SOW V2.0's worked example prices sell at ₹97 and buy at ₹104 — a ₹7 spread, roughly 7%. Under q10=B the platform sets the price and therefore carries the risk of setting it wrong. There is no clean global oracle for USDT/INR: it is a local premium market, so the number has to come from Indian venues or from a human.",
      o: [
        "A — Pluggable rate provider behind an interface. Start with an Indian exchange ticker as the reference feed, apply an admin-configured markup per side, and let the admin override with a manual rate bounded by a maximum deviation from the feed. Store an immutable snapshot on every quote. Quote TTL 90s.",
        "B — Admin sets both rates manually; the feed is display-only.",
        "C — Take the rate straight from an external feed plus a fixed markup, no manual override."
      ],
      r: 0,
      why: "A. It covers both the normal case (feed plus markup) and the real case (the feed is stale, wrong, or the market gapped and a human must intervene), while the deviation bound stops a fat-fingered manual rate from draining the platform. Whatever you choose, two rules are absolute: every order stores the exact rate it was quoted at, forever; and no historical order is ever recomputed at the current rate. Decide the TTL deliberately — too long and merchants arbitrage you on a moving market, too short and customers watch quotes expire mid-payment."
    },
    {
      id: "q14",
      t: "Frontend stack: keep Vite + React, or move to Next.js as the SOW recommends?",
      ctx: "What exists: Vite 8 + React 19 + TypeScript + Tailwind 4 + react-router 7 + TanStack Query + react-hook-form/Zod, ~21,900 LOC. SOW V2.0 recommends Next.js. The product is now settled as web-only, PWA-installable, three role surfaces behind auth, needing a camera QR scanner in phase 2 and heavy dashboard tables.",
      o: [
        "A — Keep Vite + React SPA. Add vite-plugin-pwa for install and push. Prerender or statically host the marketing landing page separately.",
        "B — Migrate to Next.js App Router, as SOW V2.0 recommends.",
        "C — Move to TanStack Start or Remix for typed routing with SSR."
      ],
      r: 0,
      why: "A. This app is ~95% authenticated dashboard, where server rendering earns almost nothing — the data is per-user, private, and uncacheable. Next.js would buy you SEO for one marketing page, and cost you a migration of ~22,000 LOC of react-router code plus a new mental model for the team, none of which makes the ledger one line more correct. The SOW's Next.js line was written for a greenfield build that no longer describes this repo. Keep the stack, delete the out-of-scope screens, and spend the saved weeks on the backend."
    },
    {
      id: "q15",
      t: "Backend stack: keep NestJS + Prisma, or change the data layer?",
      ctx: "What exists: NestJS 11 + Prisma 6 + PostgreSQL + JWT + decimal.js, with a 536-line Prisma schema that is structurally sound and currently unused. The crux of this product is a single operation done perfectly: lock a row with SELECT ... FOR UPDATE, re-check liquidity inside the lock, and write a balanced double-entry journal — all in one transaction. Prisma has no first-class row-locking API; you reach that through $queryRaw inside an interactive transaction. Drizzle expresses .for('update') natively and is SQL-first.",
      o: [
        "A — Keep NestJS, replace Prisma with Drizzle. Translate the existing 536-line schema (mechanical). PostgreSQL + Redis/BullMQ for queues and broadcast.",
        "B — Keep NestJS + Prisma exactly as is; use $queryRaw for the locking paths.",
        "C — Keep NestJS + Prisma for ordinary CRUD, and write the ledger and matching engine in raw SQL."
      ],
      r: 0,
      why: "A, with B as a perfectly defensible alternative. NestJS is unquestionably right here — modular monolith, DI, guards for RBAC, and it matches both the SOW and the existing code. The argument against Prisma is narrow but lands exactly on this product's crux: the hardest and most important code paths are the ones where Prisma makes you drop to raw SQL anyway, so you end up maintaining two query styles. Drizzle keeps one. The schema translation is mechanical and the schema is small. If the team already knows Prisma well, B is fine — just never let a balance change happen outside an explicit FOR UPDATE transaction."
    },
    {
      id: "q16",
      t: "What is the product actually called, and what branch do we work on?",
      ctx: "Four names are live in the material: FundFusion (the directory), NEXORA PAY (PROJECT_STATE.md and the existing UI), PandaPay (SOW V2.0, the client-facing document), FASTXP2P (IDEA.md). The name goes in the schema, the JWT issuer, the email templates, the domain and every screen, so it is cheap now and expensive in three weeks.",
      o: [
        "A — PandaPay. It is the name on the current client-facing SOW V2.0, which supersedes everything else.",
        "B — NEXORA PAY, matching the UI and docs already built.",
        "C — FundFusion, matching the repository.",
        "D — A new name entirely."
      ],
      r: 0,
      why: "A, unless there is a commercial reason not to — V2.0 is the newest and most authoritative document and it is what any client or stakeholder has in hand. Whatever you pick, put the display name in config rather than hardcoding it across 22,000 lines, so a later rebrand is an environment change. For the branch: cut feat/v1-rebuild off main and keep main as the last known state of the prototype until v1 is working."
    },
    {
      id: "q17",
      t: "Who is building this, and against what deadline?",
      ctx: "SOW V2.0 budgets 45 days across 8 milestones, and SOW V1.0's resource list assumes backend developers, frontend developers, QA engineers and a DevOps engineer — a full agency team. The previous collaborator who wrote the existing UI is no longer on the project. This answer changes the plan more than any technical question in this round: a 45-day team plan and a solo-plus-AI plan are not the same project.",
      o: [
        "A — You plus me, no fixed external deadline. Sequence for correctness: ledger first, then P2P engine, then surfaces.",
        "B — You plus me, against the SOW's 45-day commitment to a client or investor.",
        "C — A team will be hired or is already engaged.",
        "D — You plus me now, with more people joining once the foundation is laid."
      ],
      r: 0,
      why: "A if it is true, because it is the only honest basis for a plan. If the real answer is B, say so now and we will cut scope rather than quality — the 45-day figure assumes four to six people in parallel, so a two-of-us version of that scope is not a schedule, it is a wish. Tell me which it is and the plan changes shape accordingly, but either way the ledger and the matching engine get built first and get built properly; everything else can be staged."
    }
  ]
});

answer("scope-r2", {
  q10: [0, ""],
  q11: [0, "How do Binance and other platforms handle this issue? — answered: Binance never touches fiat either and relies on structure (crypto escrowed first, fiat payer never pays out of locked funds) plus cancellation-rate bans, appeals, and a standing security deposit for merchant-tier accounts. Re-confirm in R3 q11b."],
  q12: [0, ""],
  q13: [0, "PENDING — explain with an example first, then answer. Re-asked as R3 q13b."],
  q14: [0, ""],
  q15: [0, ""],
  q16: [2, "Name not yet confirmed. Use what the UI says for now. Resolution: PLATFORM_NAME config key, default to the UI's current string; package/repo stays fundfusion."],
  q17: [0, ""]
});

round({
  id: "scope-r3",
  title: "Round 3 — Rate engine re-ask, money movement, and operational policy",
  settled: false,
  qs: [
    {
      id: "q13b",
      t: "RE-ASK with the worked example: where does the rate come from, and who owns the spread?",
      ctx: "Worked example at reference R = Rs 100.00, sell markup 3%, buy markup 4%, deviation bound 2%, TTL 90s. 10:00:00 customer requests a quote; system writes an immutable snapshot {reference 100.00, customer_rate 97.00, qty 100, fee 3%, expires 10:01:30}; customer sees 'You receive Rs 9,700.00, expires in 90s'; confirms at 10:00:20; 100 USDT moves to Locked. At 10:05 the market is Rs 103 and the order STILL settles at Rs 97 because the snapshot is law. TTL too long writes a free option for merchants (market drops to 95, everyone rushes to confirm their 97 quote, you get picked off only when it hurts). TTL too short kills conversion. The 2% deviation bound is what stops a bad feed tick of Rs 1,000 from promising Rs 97,000 on a 100 USDT sell order; it fails closed to 'pricing unavailable' instead, and it also bounds the admin's manual input so a typo of 1,080 for 108 is rejected.",
      o: [
        "A — Pluggable rate provider: exchange ticker as reference feed, admin markup per side, manual override bounded by max deviation, immutable snapshot per quote, TTL 90s. All values admin-configurable.",
        "B — Admin sets both rates manually; the feed is display-only and advisory.",
        "C — Pure feed plus fixed markup, no manual override, fail closed on a bad tick."
      ],
      r: 0,
      why: "A still. It is the only option that handles both the normal case and the three failure cases that actually occur: feed outage, bad tick, and a genuine market gap the feed has not caught up with. B makes a human the single point of failure on pricing, every hour of every day. C has no answer when the feed is correct but lagging a real move. Pick the TTL deliberately rather than inheriting 90s from me — it is the dial that trades conversion against adverse selection, and it is the one number merchants will try to exploit."
    },
    {
      id: "q11b",
      t: "RE-CONFIRM: USDT collateral, or Binance-style reputation only?",
      ctx: "Binance never touches fiat either. Their protection is structural, not collateral: the crypto is escrowed first, so the fiat payer is never paying out of someone else's locked funds. If the fiat buyer ghosts, the trade times out and the crypto returns to the seller — nothing was at risk. They police it with cancellation-rate metrics, temporary bans, an appeal desk working from bank statements, and a standing security deposit for merchant-tier accounts only. Mapped onto us: merchant ghosts, customer's USDT unlocks, customer loses only time. So option B genuinely loses no money. The case for A is that your customer is a payer rather than a trader (their quote dies and the rate may have moved), that phase-2 UPI QR pay puts someone at a shop counter where 'timeout, try again' is a product failure, and that broadcast-to-eligible means YOU chose the merchant rather than the customer choosing.",
      o: [
        "A — Keep USDT collateral per order (your Round 2 answer). Strongest guarantee, enforced in code.",
        "B — Binance model: no money at stake. Completion-rate metrics, auto-pause, bans, admin appeal desk.",
        "Hybrid — Collateral required only above an order-size threshold; reputation alone below it."
      ],
      r: 0,
      why: "A, and the capital objection I raised last round was overstated: per-order locking and a standing deposit are economically near-identical, since both only require covered >= open obligations and both recycle as orders complete. The real cost of A is not capital, it is merchant supply — a merchant can earn on Binance with zero bond and will ask why they should bond here. Be ready to answer that with rate, volume, or settlement speed. If merchant recruitment turns out to be the binding constraint, the Hybrid is the retreat position."
    },
    {
      id: "q18",
      t: "What can an account do before phone OTP verification?",
      ctx: "Round 1 q7 settled that onboarding accepts OAuth, email and phone, but verification is phone OTP only. That leaves the actual security question open: is phone the gate on money, or just one of three equal doors? Phone numbers cost money to acquire in bulk and can be rate-limited by number and by device; OAuth and email are free and infinitely farmable.",
      o: [
        "A — Phone OTP is the financial gate. Sign in by Google, email or phone, but no deposit address, no balance, no orders until a phone is verified. One verified phone equals exactly one account, enforced by unique constraint.",
        "B — Any verified method unlocks everything; phone is just one option.",
        "C — Phone-only onboarding. Drop OAuth and email sign-in entirely."
      ],
      r: 0,
      why: "A. It gives you the convenience of social sign-in while keeping the one identifier that actually costs an attacker something as the gate on anything financial. The unique-phone constraint is what stops one person farming a hundred accounts to self-trade, which matters the moment you add any volume-based incentive. For v1 use Google as the only OAuth provider — Apple sign-in is a requirement driven by iOS app review, and native apps are out of scope. Verified email should be allowed for recovery only after it is confirmed."
    },
    {
      id: "q19",
      t: "How many confirmations before a BEP-20 deposit is credited?",
      ctx: "BSC produces a block roughly every 3 seconds. Fewer confirmations means a faster, better deposit experience and more reorg exposure; more means the opposite. Binance itself uses 15 confirmations for BEP-20 deposits, about 45 seconds. Whatever you choose, a credited deposit that is later reorged out must be reversible by a compensating journal entry — the ledger can never simply delete the credit.",
      o: [
        "A — 15 confirmations (about 45s) for every deposit, with a live confirmation counter shown as Pending in the UI.",
        "B — Amount-tiered: 6 confirmations below a threshold for fast small deposits, 30 above it.",
        "C — 1 to 3 confirmations for a near-instant experience, accepting reorg risk."
      ],
      r: 0,
      why: "A. It matches the number the largest venue on this exact chain uses, 45 seconds is a perfectly acceptable wait when the UI counts up honestly, and one rule is far easier to reason about and to reconcile than a tiered one. B optimises the wrong thing: small deposits are exactly where a reorg loss is cheap to absorb and large ones are where the extra wait is least noticed anyway, so the tiering buys little. Build the reorg-reversal journal path in v1 even though you will almost never fire it — retrofitting it after the first incident means doing it under pressure."
    },
    {
      id: "q20",
      t: "Where do deposited funds actually sit, and who pays the gas to move them?",
      ctx: "A per-user deposit address is not a vault — it is an inbox. Funds must be swept somewhere. The gotcha specific to BEP-20: moving a USDT balance out of a deposit address requires BNB for gas IN that address, and a freshly derived deposit address has none. So every sweep is two transactions — fund the address with BNB, then sweep the USDT — and the BNB dust left behind is a real, recurring cost that must be budgeted and monitored.",
      o: [
        "A — Sweep to a hot wallet when a deposit address crosses a threshold. The hot wallet holds only a few days of expected withdrawals; the remainder goes to cold storage (hardware or multisig) topped up manually on a schedule. A funded gas wallet dispenses BNB per sweep, with a low-balance alert.",
        "B — Sweep everything into a single hot wallet. Simpler, and the whole float is online.",
        "C — Do not sweep. Leave funds in deposit addresses and pay withdrawals from a separately funded wallet."
      ],
      r: 0,
      why: "A. The hot/cold split is the single control that bounds what a server compromise can cost you, and it is much cheaper to build now than to introduce once real balances exist. B means one leaked key loses everything. C sounds simpler but is worse: your float is scattered across thousands of addresses, every one needs gas to ever be moved, and reconciliation becomes a nightmare. Decide the hot-wallet ceiling as a policy number up front, alert when it is breached, and treat the gas wallet as production infrastructure with its own monitoring — running it dry silently halts all sweeps."
    },
    {
      id: "q21",
      t: "Which withdrawals need a human to approve them?",
      ctx: "SOW FR3.6 puts every withdrawal in an admin approval queue. That is safe and it does not scale — it makes you slower than every competitor and it means withdrawals stop when nobody is awake. The opposite, automatic approval with no controls, is how hot wallets get emptied in one request after a session is stolen.",
      o: [
        "A — Auto-approve below a configurable amount with per-user daily and weekly velocity caps; queue anything above it, or anything tripping a risk rule, for manual review.",
        "B — Manual approval for every withdrawal, as SOW FR3.6 specifies.",
        "C — Fully automatic with velocity caps only."
      ],
      r: 0,
      why: "A. Pair it with the three controls that actually stop account-takeover losses, independent of the threshold: a withdrawal address allowlist, a cooldown of 24 hours before a newly added address can be used, and a fresh OTP on the withdrawal itself rather than relying on the session. Those three matter more than where you set the threshold, because they defeat the attack that the threshold alone does not — an attacker who is patient and withdraws just under the line."
    },
    {
      id: "q22",
      t: "What are the order timeout windows, and what happens when one expires?",
      ctx: "An order has four clocks after the quote TTL: how long it waits for any merchant to accept, how long the payer has to send the INR and submit a UTR, how long the receiver has to confirm the money arrived, and how long a dispute may sit before escalation. The dangerous one is the third. If receiver silence auto-releases escrow in the payer's favour, you have built a machine that can be farmed: submit a plausible UTR, never actually pay, wait out a silent receiver, collect.",
      o: [
        "A — Defaults: 120s to find a merchant, 15 min for the payer to pay and submit the UTR, 15 min for the receiver to confirm. On receiver timeout the order escalates to a DISPUTE for admin review — it never auto-releases. All four values admin-configurable.",
        "B — The same windows, but receiver timeout auto-releases to the payer with a post-release challenge window.",
        "C — Leave all windows undecided and configure them after watching real orders."
      ],
      r: 0,
      why: "A. The rule to hold onto is that a timeout may always return funds to where they started, and may never advance them to someone's benefit — escrow that pays out on silence will be farmed within weeks of launch. C is tempting but you cannot observe real orders without shipping numbers first, so ship these, instrument them, and tune. Expect the 15-minute payer window to be the one that needs widening: bank transfers and UPI limits do not always cooperate inside 15 minutes."
    },
    {
      id: "q23",
      t: "How do merchants learn about an order in time to race for it?",
      ctx: "Under first-accept-wins, the broadcast mechanism is not just plumbing — it decides who wins. If merchant A learns of an order 400ms before merchant B, A wins essentially every contested order, and B eventually stops showing up. Fairness of delivery is a product property here, not an implementation detail. Merchants will keep this screen open for hours at a time.",
      o: [
        "A — WebSocket gateway (NestJS supports this natively) fanned out over Redis pub/sub, with a single server-side publish instant for all eligible merchants. Customers poll or subscribe for their own order status.",
        "B — Server-Sent Events: simpler to operate, one-way, reconnects natively. Accept remains an ordinary POST.",
        "C — Short polling every 2 seconds for everyone."
      ],
      r: 0,
      why: "A, with B a genuinely reasonable lighter choice given the only client-to-server action is an ordinary POST to accept. Either way, publish to all eligible merchants from one place at one instant rather than looping per merchant, or you build in a systematic advantage for whoever sits earliest in the loop. C is defensible only to get moving: a 2-second poll makes the race almost random, which is arguably fairer but wastes the responsiveness merchants need. Whatever you pick, log the broadcast timestamp and each accept timestamp from day one — the first merchant complaint about fairness will be unanswerable without them."
    },
    {
      id: "q24",
      t: "How many admin roles exist in v1?",
      ctx: "SOW FR3.1 specifies a four-way split: Support, Operations, Finance, and Super-Admin, with mandatory MFA, reason codes on every privileged action and immutable audit logs. Building four roles now is premature when there may be two people. Building one is how a support account ends up able to release escrow, which is the most common insider-fraud path in platforms like this.",
      o: [
        "A — Two roles. SUPPORT: read everything, answer tickets, add dispute notes, and nothing that moves money. SUPER_ADMIN: everything, with MFA and a mandatory reason code. Split into the SOW's four later.",
        "B — One ADMIN role with full powers, MFA and complete audit logging.",
        "C — The full four-way split now, as specified."
      ],
      r: 0,
      why: "A. The cheap and essential separation is between people who look at things and people who move money; the further split between Operations and Finance only starts to matter when you have separate operations and finance people. Three rules apply regardless of the answer: MFA is mandatory on every admin account, every privileged action demands a typed reason code that is stored, and no admin may ever edit a balance directly — corrections happen only as a compensating double-entry journal with an author and a reason, exactly like every other ledger movement."
    }
  ]
});

answer("scope-r3", {
  q13b: [0, ""],
  q11b: [0, ""],
  q18: [0, ""],
  q19: [0, ""],
  q20: [0, ""],
  q21: [0, ""],
  q22: [0, ""],
  q23: [0, ""],
  q24: [0, "Super admin must control permissions at ROLE level AND at individual USER level, expressed as service/feature capabilities — e.g. block gift cards for one user, block self-withdrawal for another. Shapes R4 q25."]
});

round({
  id: "scope-r4",
  title: "Round 4 — Entitlements, disputes, and everything around the code",
  settled: false,
  qs: [
    {
      id: "q25",
      t: "How should per-user capability control actually work?",
      ctx: "From your q24 comment: the super admin must control permissions at role level AND at individual user level, expressed as services or features — block gift cards for one user, block self-withdrawal for another. That is an entitlement layer sitting on top of RBAC, and it is a genuinely useful risk tool: you can freeze one capability on one suspicious account without blocking the entire user and generating a support ticket.",
      o: [
        "A — Capability registry. Every feature declares named capabilities (DEPOSIT, WITHDRAW, P2P_BUY, P2P_SELL, and later GIFT_CARD, UTILITY). Roles grant sets of them. Per-user overrides can GRANT or DENY any single capability, and DENY always wins. Effective = (role grants + user grants) minus user denies. Every override carries an actor, a reason and an optional expiry.",
        "B — Role-level permissions only. Per-user control stays as today: block or unblock the whole account.",
        "C — A full policy engine (CASL or OPA) with attribute-based rules."
      ],
      r: 0,
      why: "A. It is exactly what you described, it is one table plus one guard, and new features extend it by registering a capability rather than by a migration — which is what makes gift cards and utilities drop in cleanly later even though they are out of v1. The optional expiry matters more than it looks: most denies are temporary risk holds, and without an expiry they silently become permanent and nobody remembers why. C is a real engine for a team that needs attribute rules; with two people it is a dependency and a mental model you will not use."
    },
    {
      id: "q26",
      t: "When a merchant defaults on the INR payment, what actually happens to their bond?",
      ctx: "This follows straight from q11b and the SOW does not address it. Walk the sell-side default: customer locked 100 USDT, merchant bonded the INR obligation, merchant never paid. Returning the customer's 100 USDT already makes the customer materially whole — so the bond is NOT restitution. What the bond really buys you is (1) a pot to resolve from when payment is disputed rather than simply absent, (2) protection for the MERCHANT when a customer receives the money and refuses to confirm, and (3) a penalty that makes defaulting cost something. Decide which of those you are buying.",
      o: [
        "A — Proportionate penalty. On verified default: customer's USDT returns in full, plus a configurable compensation (flat fee or small percentage) taken from the merchant's bond; the rest of the bond releases. Repeated defaults auto-pause the merchant.",
        "B — Bond always releases in full on cancellation. It proves capacity only; consequences are reputational (completion rate, auto-pause, ban).",
        "C — Full bond forfeited on default, split between the customer and the platform."
      ],
      r: 0,
      why: "A. C is disproportionate — a merchant whose bank had a genuine outage loses 100 USDT, word spreads, and merchant supply dries up, which is already your scarcest resource. B makes the bond theatre: if nothing is ever taken from it, it is just a liquidity check. A sizes the consequence to the harm and keeps the pot available for the cases where it does real work. Specify the admin dispute outcomes explicitly as a closed list — release to merchant, refund to customer, partial split, penalise bond — because an open-ended admin action on escrow is the exact power you separated out in q24."
    },
    {
      id: "q27",
      t: "Which notification channels exist in v1, and how does the OTP get delivered?",
      ctx: "Phone OTP is the financial gate (q18), so SMS is not optional — it is on the critical path to anyone holding a balance. In India, transactional SMS requires DLT registration with TRAI: sender IDs and templates must be pre-registered, which takes real calendar time and is a launch gate in the same way FIU-IND registration is. Providers that handle Indian DLT well (MSG91, Gupshup) differ from the usual global default (Twilio). Separately, native push is unavailable since apps are out of scope, but PWA web push is.",
      o: [
        "A — In-app notification centre as the durable record for everything, web push for order events, email for receipts and security alerts, SMS for OTP only (it is the expensive channel). All behind one provider interface; an India-capable SMS vendor chosen for DLT.",
        "B — In-app notification centre only for v1; add other channels later.",
        "C — Every event on every channel."
      ],
      r: 0,
      why: "A. The in-app centre must be the durable record regardless, because it is the only channel you control and can replay; the others are best-effort delivery on top of it. Keeping SMS to OTP alone keeps the bill predictable and keeps your DLT template set small, which matters because every template needs separate approval. Start the DLT registration early — it is paperwork with a waiting period, and discovering it the week you want to launch is a self-inflicted delay."
    },
    {
      id: "q28",
      t: "What environments exist, and where do they run?",
      ctx: "docker-compose.yml already provisions PostgreSQL 16 and Redis 7 locally, and .env.example already has access/refresh JWT settings — so local development is close to ready. What does not exist is anywhere to deploy. With two people and no external deadline, infrastructure sophistication is a cost, not a virtue.",
      o: [
        "A — Local Docker Compose for development, plus ONE always-on staging environment running against BSC testnet on a managed host (Railway, Render or Fly). Production is a later decision, made when there is something to launch.",
        "B — Local only until v1 works end to end, then decide everything about deployment.",
        "C — Infrastructure as code with Kubernetes from the start, so staging and production are identical."
      ],
      r: 0,
      why: "A. A permanently running staging environment earns its cost quickly here, because the things most likely to break are the things that only appear over time: deposit watchers missing blocks, sweep jobs running dry on gas, websocket reconnects, cron timing. None of those show up in a local session you start and stop. Choose managed PostgreSQL with point-in-time recovery over self-hosting the database — that single choice matters more for your risk profile than which platform runs the app container. C is a trap at this size."
    },
    {
      id: "q29",
      t: "How do we know the books are right, and that we could recover them?",
      ctx: "Two different guarantees that get conflated. Backup answers 'can we get the data back'. Reconciliation answers 'is the data correct right now'. For a custodial platform the second is the one that catches real incidents — a missed deposit credit, a double credit, an unauthorised withdrawal, a sweep that moved coins the ledger never recorded. The check that matters is whether the sum of all ledger balances equals the custody total actually observable on chain across hot, cold and unswept deposit addresses.",
      o: [
        "A — Managed PostgreSQL with point-in-time recovery, plus a scheduled restore drill. Plus an automated reconciliation job: every journal balances to zero, and total ledger USDT equals on-chain custody, alerting on any drift beyond a dust tolerance.",
        "B — Automated backups only; reconcile by hand when something looks wrong.",
        "C — Backups plus journal-balance checks, but no on-chain comparison."
      ],
      r: 0,
      why: "A. The internal balance check in C is nearly free and catches almost nothing — double-entry code that is written correctly balances by construction, so that assertion mostly proves your own arithmetic back to you. The on-chain comparison is the one that catches the incidents that actually cost money, because it is the only check whose two sides are produced by independent systems. Run it continuously and alert on drift. And do the restore drill: an untested backup is a belief, not a capability."
    },
    {
      id: "q30",
      t: "What gets instrumented, and what wakes someone up?",
      ctx: "Generic application monitoring (response times, CPU, error rates) is worth far less here than money-shaped monitoring. The questions that matter at 3am are: is escrow locked equal to the sum of open orders, is the gas wallet about to run dry and silently stop every sweep, is the deposit watcher still keeping up with the chain head, is the dispute queue growing faster than it is being worked.",
      o: [
        "A — Structured JSON logs carrying request id and idempotency key end to end, error tracking (Sentry or equivalent), and money metrics: orders by state, total escrow locked, broadcast-to-accept latency, deposit watcher lag behind chain head, hot wallet balance, gas wallet balance, dispute queue depth. Alerts on hot wallet ceiling, gas wallet floor, reconciliation drift, watcher lag, and stuck orders.",
        "B — Structured logs and error tracking only; add metrics when something hurts.",
        "C — A full APM and dashboard stack from day one."
      ],
      r: 0,
      why: "A. The specific alerts are the deliverable here, not the tooling — any competent stack can emit them. Gas wallet floor and deposit watcher lag deserve special attention because both fail silently: nothing errors, nothing 500s, deposits simply stop being credited and sweeps simply stop happening while every dashboard stays green. Carrying the idempotency key through the logs is what makes a duplicate-request investigation take minutes instead of an afternoon."
    },
    {
      id: "q31",
      t: "What does the test suite have to prove?",
      ctx: "SOW V2.0 section 11.2 names the acceptance tests: sell-side math exact to the paisa, buy-side math, the buffer eligibility rule, and crucially five merchants tapping Accept simultaneously where exactly one wins and four receive ORDER_ALREADY_ASSIGNED. That last one cannot be tested against a mocked database, because the behaviour under test IS PostgreSQL's row locking. Mocking the database in a ledger test proves only that your mock agrees with itself.",
      o: [
        "A — Four layers: unit tests on decimal money math; integration tests against a real PostgreSQL (testcontainers) for every ledger, escrow and settlement path; a concurrency test firing N simultaneous accepts asserting exactly one winner; and an invariant test asserting every journal sums to zero and no balance ever goes negative after arbitrary operation sequences. Thin end-to-end coverage of the happy path only.",
        "B — Unit tests plus manual QA against staging.",
        "C — A, plus a full Playwright end-to-end suite across all three surfaces."
      ],
      r: 0,
      why: "A. The invariant test is the highest-value item and the one most often skipped: generate random sequences of deposits, locks, releases, settlements and refunds, then assert the books still balance and nothing went negative. It finds the ordering bugs that example-based tests miss entirely, and it keeps finding them as the code changes. Rule with no exceptions: never mock PostgreSQL in a ledger or matching test. C is the right end state but broad UI automation before the surfaces have settled mostly generates maintenance."
    },
    {
      id: "q32",
      t: "What is the milestone sequence, and what does 'v1 done' mean?",
      ctx: "q17 settled the principle: ledger first, then the P2P engine, then surfaces. The proposed sequence is M0 repo hygiene (cut out-of-scope screens, translate the schema to Drizzle, platform name to config, CI); M1 ledger core; M2 auth, RBAC and capabilities; M3 wallet on BSC testnet (deposit watching, sweeps, withdrawals); M4 the P2P engine (quotes, broadcast, atomic accept, collateral, settlement); M5 disputes, admin and reconciliation; M6 surfaces and notifications; M7 hardening and a staging soak.",
      o: [
        "A — That sequence, with one adjustment: after M4, wire a deliberately thin customer and merchant path end to end before building out M6 properly, so the whole spine is proven on testnet before any surface is polished.",
        "B — That sequence exactly as listed, surfaces last.",
        "C — Vertical slices: take one flow at a time all the way through from database to screen."
      ],
      r: 0,
      why: "A. Pure back-to-front (B) risks discovering at M6 that the engine's shape is wrong for the screens, which is the expensive moment to learn it. Pure vertical slicing (C) is usually right, but not when the foundation is a ledger: every slice encodes assumptions about the ledger, so getting it wrong after three slices means rewriting three slices. A takes the useful half of each. Propose for 'v1 done': the SOW acceptance tests all pass on BSC testnet — sell-side and buy-side math exact, collateral eligibility enforced, five-way concurrency yielding exactly one winner, timeout escalating to dispute rather than releasing, a reorged deposit correctly reversed, and reconciliation clean for seven consecutive days on staging."
    }
  ]
});

answer("scope-r4", {
  q25: [0, ""], q26: [0, ""], q27: [0, ""], q28: [0, ""],
  q29: [0, ""], q30: [0, ""], q31: [0, ""], q32: [0, ""]
});

round({
  id: "scope-r5",
  title: "Round 5 — The buy-side revenue hole, money representation, and order denomination",
  settled: false,
  qs: [
    {
      id: "q33",
      t: "How does the platform earn anything on a buy-side order?",
      ctx: "Sell-side revenue is clean because the platform takes its cut from an asset it custodies: 100 USDT escrowed, 97 to the merchant, 3 to platform revenue. Buy-side under q2=A has no such asset. Customer wants 97 USDT, pays Rs 10,088 directly into the merchant's bank, merchant releases 97 USDT. The only USDT that moved was the 97 going from merchant to customer, and the platform touched none of it. The merchant's '3.75% direct reward' in SOW section 5.2 is not a payment the platform makes — it is the merchant's own spread, realised in INR, outside the system entirely. This is also why open-register item D-01 cannot settle on a calculation basis: you cannot compute a platform cut from money the platform never sees.",
      o: [
        "A — Charge the merchant a platform fee in USDT, debited from their available balance on completion. The merchant locks 97 USDT for the customer and is separately debited the fee. Revenue arrives in the asset you custody, enforceable in the same journal as the settlement.",
        "B — Charge the customer in USDT: quote them for 100 USDT worth of INR but deliver 97, keeping 3 as the fee. Symmetrical with sell-side from the ledger's point of view.",
        "C — Buy-side earns the platform nothing by design. It exists to acquire users and fund wallets; sell-side carries the business."
      ],
      r: 0,
      why: "A. It puts revenue in the asset you actually control, it posts inside the same atomic settlement journal as everything else, and it leaves the customer's quote honest — they asked for 97 USDT and they receive exactly 97 USDT. B is cleanest on paper but the customer experience is poor: they pay for 100 and receive 97, which reads as a hidden deduction no matter how you label it, and it is the single most common complaint on platforms that do it. C is a legitimate strategic choice if buy-side is purely an acquisition funnel, but decide it deliberately rather than discovering after launch that half your volume is unmonetised. Whichever you pick, the merchant fee must be configurable and versioned like every other rate, and the merchant must see it in the order preview before they accept."
    },
    {
      id: "q34",
      t: "How is money stored, and where does rounding residue go?",
      ctx: "USDT carries 18 decimals on BEP-20; INR carries 2. Every conversion between them creates a remainder that has to land somewhere, and if it lands nowhere your journals stop summing to zero — which breaks the one invariant the entire system rests on. The decision has three parts: storage type, rounding direction, and what happens to the residue.",
      o: [
        "A — PostgreSQL NUMERIC(38,18) for USDT and NUMERIC(20,2) for INR, carried as strings in JS and computed with a decimal library, never a float or a JS number. Round only at user-facing boundaries, conservatively: customer payouts round DOWN, customer payables round UP. Every rounding residue posts to a dedicated ROUNDING ledger account so journals still balance to the last unit.",
        "B — Same storage, but round half-up everywhere and let the residue fall into platform revenue.",
        "C — Store integer minor units (USDT in wei-equivalent, INR in paise) and avoid decimals entirely."
      ],
      r: 0,
      why: "A. The part people skip is the ROUNDING account, and it is the part that matters: a residue that is silently dropped means a journal that does not balance, which means your reconciliation alert fires forever and you learn to ignore it — and an ignored reconciliation alert is how real losses hide. Conservative rounding means the platform is never short by construction, and the amounts involved are sub-paisa so no customer notices. C is genuinely defensible and some exchanges do exactly that, but it makes every query and every log line unreadable by a human, which matters when you are debugging a disputed settlement at speed."
    },
    {
      id: "q35",
      t: "Does the customer enter a USDT quantity, or an INR amount?",
      ctx: "These produce different quote models. 'I want 100 USDT' solves for INR payable. 'I want to spend Rs 10,000' solves for USDT quantity, which will not be a round number. Phase-2 UPI QR pay is INR-denominated by its nature — the shop wants Rs 500, not 5.1546 USDT — so that direction has to exist eventually regardless.",
      o: [
        "A — Both. The customer enters either side and the system solves for the other, snapshotting both figures plus a flag recording which one was authoritative.",
        "B — USDT-denominated only in v1; add INR denomination with the UPI QR flow in phase 2.",
        "C — INR-denominated only, since that is what the phase-2 flow needs."
      ],
      r: 0,
      why: "A, and it is nearly free now: one extra field and the inverse calculation. Retrofitting it later means changing the quote model, which by then is referenced by orders, receipts, disputes and reports. The authoritative flag is what makes rounding defensible afterwards — the side the customer typed is exact, the derived side absorbs the remainder, and a dispute six months later can show exactly which was which rather than arguing about a paisa."
    },
    {
      id: "q36",
      t: "What stops a customer tying up merchant liquidity by abandoning buy orders?",
      ctx: "The mirror of q11, pointing the other way. A customer opens a buy order, the merchant's USDT locks, the customer never pays, and at timeout the USDT unlocks. The merchant lost time and had capital frozen for 15 minutes for nothing. Repeated across many fake orders this is a cheap denial-of-service against your merchant supply — and merchant supply is already the scarcest resource in this design.",
      o: [
        "A — Limits, not money: cap concurrent open buy orders per customer at one or two, track an abandonment rate, and apply an escalating cooldown after repeated abandonments. A merchant whose customer abandons takes no reputational hit and no penalty.",
        "B — Require the customer to hold a balance as a bond before opening a buy order.",
        "C — Nothing specific; the timeout already returns the merchant's funds."
      ],
      r: 0,
      why: "A. B is structurally impossible for the user you most want: a first-time customer buying USDT has, by definition, an empty wallet, so a bond requirement means nobody can ever make a first purchase. The concurrent-order cap is what actually blunts the attack, since abandonment only ties up liquidity while an order is open. The second half matters as much as the first — make sure a merchant is never penalised for a customer's abandonment, or merchants will learn to avoid accepting buy-side orders at all and you will have broken the side you were protecting."
    }
  ]
});

answer("scope-r5", { q33: [0, ""], q34: [0, ""], q35: [0, ""], q36: [0, ""] });

// Correction appended 2026-11-16 after researching current BSC parameters.
// q19 premise was stale. BSC block time is ~0.45s (Fermi, Jan 2026), not ~3s,
// and BEP-126 provides deterministic fast finality (~1.1s) exposed via
// eth_getBlockByNumber("finalized"). BNB Chain directs exchanges and custodians
// to credit on that signal. Counting 15 confirmations is therefore both slower
// and a weaker guarantee than reading the finalized head.
// DECISION CHANGED: credit deposits on finality (~1-2s), not on a confirmation
// count. Watcher reads logs at the finalized head, never at the chain head —
// which also avoids a known BSC failure mode where eth_getLogs returns
// incomplete results at the head and ERC-20 deposits are silently missed.
// Reorg-reversal journal path is still built in v1.

round({
  id: "engine-r1",
  title: "M4 — two clocks the spec runs over one order",
  settled: false,
  qs: [
    {
      id: "q37",
      t: "When a merchant accepts, which clock decides whether the order is still live — the quote's 90s TTL or the order's 120s search window?",
      ctx: "PRD §6.9 gives a quote a 90s TTL and the merchant search 120s. §6.7 step 2 says accept must assert the order is AWAITING_MERCHANT 'and its quote has not expired'. Those two cannot both hold: between 90s and 120s every broadcast order has an expired quote, so a literal reading of §6.7 kills every order at 90s and makes the 120s window unreachable. M4 was built on the second reading — accept checks the search window, not the TTL — and a code review flagged that §6.7's sentence is therefore unimplemented. The settings registry now refuses a window shorter than the TTL, so the gap cannot be configured open, but the question of which clock binds is yours.",
      o: [
        "A — The search window binds at accept. The TTL bounds the customer's decision to confirm; once funds are escrowed the order's own clock takes over. This is what is built.",
        "B — The TTL binds at accept too, and the default TTL must therefore be raised above the search window (e.g. TTL 180s, window 120s).",
        "C — Collapse them: one clock from broadcast, and drop the separate quote TTL."
      ],
      r: 0,
      why: "A, because the risk each clock guards is different. The TTL exists so a customer cannot sit on a favourable price and confirm only when the market moves their way — that risk ends the moment they confirm and their USDT is locked. The merchant's version of that risk is bounded by the search window. B works but makes the TTL do two jobs with one number, and every future change to one has to be checked against the other. C is tempting and wrong: before confirmation nothing is escrowed, so the two periods have genuinely different stakes."
    }
  ]
});

round({
  id: "identity-r1",
  title: "Email-only identity — what replaces the one-phone-one-account rule?",
  settled: false,
  qs: [
    {
      id: "q38",
      t: "With phone verification gone, what stops one person running many accounts and trading with themselves?",
      ctx: "Identity moved to email on 2026-11-21, with an authenticator as the financial gate. That removes TRAI DLT registration from the critical path, which is a real win. But PRD §9.1's phone rule was not only an auth step: 'one verified phone equals exactly one account, enforced by a unique constraint — this is what stops one person farming accounts to self-trade.' An email is close to free to create and an authenticator is free to enrol, so neither carries that property. Self-dealing on the P2P engine is the one place this platform's incentives can be gamed: a person on both sides of an order moves their own money, collects whatever incentives exist, and generates volume that looks like traction. v1 has no incentive programme, which is why this is a question rather than an emergency.",
      o: [
        "A — KYC above a threshold. Below a small lifetime volume anyone may trade; above it, a KYC vendor verifies a real person. The vendor is needed for FIU-IND registration anyway (DEPENDENCIES §5.2.3), so this is work that was coming regardless.",
        "B — Manual review of merchants only. Customers stay cheap to create; merchants — the side that must bond USDT — are approved by a human. Self-dealing needs both sides, so gating one side breaks it.",
        "C — Accept it for v1. No incentive programme exists, so self-trading costs the farmer fees and gains them nothing. Revisit before any referral or rewards scheme.",
        "D — Device binding. Tie accounts to a device fingerprint and refuse several accounts per device."
      ],
      r: 1,
      why: "B, with C as the honest fallback. Self-dealing needs a merchant on one side, and merchants already post a bond and already need approval — so the control costs nothing new and breaks the loop at its narrowest point. A is the strongest answer and you will need the vendor anyway, but it taxes every customer at exactly the moment you are trying to acquire them. D sounds cheap and is not: fingerprints are defeated by a second browser profile, and they misfire on shared and office machines, so you pay in support tickets for a control that stops nobody determined."
    }
  ]
});

round({
  id: "ui-r1",
  title: "UI rebuild — porting the main-branch design onto the real v1 API",
  settled: false,
  qs: [
    {
      id: "ui-r1-q1",
      t: '"Use exact main UI" — what does "exact" cover?',
      ctx: "main ships screens PRD §3 forbids in v1: gift-cards, utilities (mobile/DTH/electricity/bill), pay/scan (UPI QR), convert, multi-asset BTC/ETH, referrals, rewards. CLAUDE.md: do not leave routes or tables for out-of-scope lying around. So a literal 1:1 copy ships banned scope.",
      o: [
        "Exact visual design/layout/components of main, but ONLY the v1-legal screens (auth, wallet, buy, sell, send, receive, orders, merchant desk, admin). Banned screens dropped.",
        "Literally every main screen, banned ones included.",
        "main design as a loose reference; redraw where v1's money model differs."
      ],
      r: 0,
      why: "Option 1 contradicts the spec you set (PRD §3). Option 0 keeps main's look and obeys scope. Option 2 loses the point of 'use main'."
    },
    {
      id: "ui-r1-q2",
      t: "Base strategy — what do we build on?",
      ctx: "Current branch has a plain but REAL, TESTED v1-wired spine (auth-v1, wallet-v1, orders-v1, merchant-v1 specs, all green). main has the pretty UI but every data call hits the DELETED prototype API (/api, token nx.access, envelope {success,data,error}) and silently falls back to hardcoded fake balances. v1 is /api/v1, token ff.access. None of main's wiring works against the real backend.",
      o: [
        "Reskin the current v1-wired spine using main's components/styles/layout. Keep the working wiring + tests; restyle screen by screen.",
        "Drop current UI, port main's screens in, rip out the prototype api layer, rewire every call to v1 from scratch.",
        "Fresh branch from main, delete out-of-scope, then rewire to v1."
      ],
      r: 0,
      why: "The wiring is the hard, money-critical, already-passing part. Options 1/2 throw away working+tested v1 integration to chase pixels, then rebuild the same integration against a UI whose every data call is prototype-shaped. Reskin keeps the ledger-correct flows and borrows main's look. Only pick 1/2 if main's screen STRUCTURE (not just style) is worth more than the test coverage."
    },
    {
      id: "ui-r1-q3",
      t: "First slice — which features in the first cut?",
      ctx: "You named auth, buy, sell, send, receive. 'Receive' = a deposit address; 'send' = an on-chain/withdrawal. Buy/sell are P2P order flows that need a bound payee (0.3.2) and OTP. So the core flows pull in deposit/withdraw and payment-methods whether named or not.",
      o: [
        "Auth + wallet (deposit/receive + withdraw/send) + buy + sell + payment-methods + order detail. The smallest set where money actually round-trips on screen.",
        "Exactly the five you named (auth, buy, sell, send, receive), defer deposit/withdraw/payment-methods.",
        "Everything v1-legal in one pass."
      ],
      r: 0,
      why: "Option 1 breaks: buy/sell can't complete without a payee method and the send/receive you named IS deposit/withdraw. Option 2 is the coherent minimum. Option 2-wide (all) is a big-bang with more regression surface."
    },
    {
      id: "ui-r1-q4",
      t: "The out-of-scope screens in main — delete or hide?",
      ctx: "Gift-cards, utilities, pay/scan, convert, referrals, rewards exist as routes + components + mock stores in main. PRD §18 leaves a re-entry path for some, but §3 + CLAUDE.md say don't ship them in v1.",
      o: [
        "Delete the routes, components and mock stores now. Re-add from PRD §18's path if/when scoped.",
        "Keep the components in the tree but unreachable (no route/nav).",
        "Keep routes behind a feature flag, off in v1."
      ],
      r: 0,
      why: "CLAUDE.md is explicit: do not leave routes or tables lying around. Dead-but-present code rots and invites accidental exposure. git history is the re-entry path, not a parked flag."
    },
    {
      id: "ui-r1-q5",
      t: "main's wallet shows BTC + ETH. v1 holds USDT + INR only. What happens to multi-asset?",
      ctx: "main's WalletSnap lists BTC/ETH assets (display-only in the mock). v1's ledger is USDT (NUMERIC 38,18) and INR (NUMERIC 20,2). No other asset exists or can.",
      o: [
        "Drop multi-asset entirely. Wallet shows USDT balance + INR estimate, matching the ledger.",
        "Keep a multi-asset list UI but feed it only USDT (one row).",
        "Keep BTC/ETH as display-only placeholders."
      ],
      r: 0,
      why: "Option 2 shows assets the ledger can never hold — a lie on a money screen. Option 1 matches what exists. A multi-asset shell with one row (opt 1-mid) is pointless chrome."
    }
  ]
});

answer("engine-r1", { q37: [0, "Accepted the recommendation — search window binds at accept; this is what is built."] });

answer("ui-r1", {
  "ui-r1-q1": [0, "main's visual design/layout/components, v1-legal screens only."],
  "ui-r1-q2": [1, "Drop current UI; port main's screens, rip out the prototype api, rewire to v1."],
  "ui-r1-q3": [0, "First slice: auth + wallet (deposit/withdraw) + buy + sell + payment-methods + order detail."],
  "ui-r1-q4": [1, "Keep out-of-scope components in the tree but unreachable — no route/nav."],
  "ui-r1-q5": [0, "Drop multi-asset. Wallet shows USDT + INR estimate only."]
});

round({
  id: "ui-r2",
  title: "UI rebuild — gaps the builder check surfaced before a plan",
  settled: false,
  qs: [
    {
      id: "ui-r2-q1",
      t: "Who accepts a customer's buy/sell order so it completes on testnet this slice?",
      ctx: "The engine has NO auto-accept. An order parks at AWAITING_MERCHANT until a merchant accepts from the feed (POST /v1/p2p/orders/:id/accept). Memory records a one-price 'first eligible merchant auto-wins' INTENT, but that is not built — baseline engine is manual accept. With only customer screens, no order ever reaches COMPLETED. Goal #1 says buy/sell work end to end on testnet.",
      o: [
        "Seed/operator merchant stands in. Keep the parked SpineMerchant (or a seed+accept script) as the testnet counterparty so the customer loop completes, without building merchant UI now.",
        "Pull a minimal merchant accept path into this slice (feed + accept + merchant utr/confirm). Bigger slice, but a real two-sided round-trip.",
        "Re-scope Goal #1 to 'customer side up to AWAITING_MERCHANT'. Full completion waits for the merchant slice.",
        "Build backend auto-accept now so a single platform price auto-matches (matches the memory intent). Backend change, outside the UI slice."
      ],
      r: 0,
      why: "Option 0 is the cheapest way to prove the customer loop completes on testnet without front-loading merchant UI. Option 1 doubles the slice. Option 2 means buy/sell never visibly finish this slice. Option 3 is real backend work and contradicts 'UI-and-wiring only'."
    },
    {
      id: "ui-r2-q2",
      t: "MFA enrollment screen — main never designed it, but the money gate needs it.",
      ctx: "Every wallet/p2p/payment route 403s until TOTP is enrolled (/auth/mfa/begin → /confirm). main's auth set is Login/Register/VerifyOtp(email)/ForgotPassword — no authenticator-enrollment screen. The spine (SpineAuth stage 'enrol', shows secret + begin/confirm) has the wiring to copy. This is a missing SCREEN, not a missing endpoint.",
      o: [
        "Design a new enrollment screen in main's visual language. A conscious, documented deviation from 'exact main' — the screen is mandatory and permanent.",
        "Enroll out-of-band for testnet (script/manual); no enrollment UI this slice.",
        "Inline the enrollment step into the existing VerifyOtp screen's flow."
      ],
      r: 0,
      why: "The gate blocks the entire money slice; enrollment is permanent product, not testnet scaffolding. Option 1 leaves a hole in the real app. Option 2 (inline) may fight main's layout; a dedicated screen in main's style is cleanest. Deviation from 'exact main' is unavoidable — main simply never drew this."
    },
    {
      id: "ui-r2-q3",
      t: "main's wallet has Deposit / Withdraw / Send / Receive. v1 has two operations. How do the four tiles map?",
      ctx: "v1: GET /v1/wallet/address (receive a deposit) and POST /v1/wallet/withdrawals (external, allowlisted, TOTP-gated). Internal user-to-user 'send' has NO endpoint (memory lists it open). So Send maps to nothing today.",
      o: [
        "Send = inert <ParkedAction> (internal transfer, no backend). Withdraw = the real external send. Deposit and Receive both = the address screen (merge or keep both pointing at it).",
        "Send = alias of Withdraw (treat 'send' as external send-out). Drop the separate Withdraw tile or point both at withdrawals.",
        "Keep all four tiles exactly; Send and Deposit become inert until backend exists."
      ],
      r: 0,
      why: "Option 0 keeps every main tile in place, lights up the two real operations, and parks internal-send honestly per the ui-r1-q4 inert rule. Option 1 loses a tile main designed. Option 2 makes Deposit inert even though the address screen already serves it."
    },
    {
      id: "ui-r2-q4",
      t: "The dashboard/wallet 'INR estimate' — where does it come from?",
      ctx: "v1 balances are USDT-only. No rates GET endpoint exists. PRD §5 bars the UI from multiplying balance × rate (float risk, no re-derivation of money). The only INR figure today is from POST /v1/p2p/quotes, which persists a side-specific quote row per call.",
      o: [
        "Show USDT only this slice; defer the INR headline. Raise a backend finding to add a server-computed INR estimate (decimal) on /v1/wallet/summary or a dedicated endpoint.",
        "Create a quote (POST /quotes) on each dashboard/wallet load to get INR — pick the SELL-side rate. Accepts a persisted quote row per view.",
        "Drop the INR estimate permanently; USDT is the only balance shown."
      ],
      r: 0,
      why: "Option 1 pollutes the quote table with a row per page view and picks a side arbitrarily. The estimate must be server-computed to obey §5, so the clean path is USDT-only now (opt 0) plus a backend finding. Option 2 is a correctness/clutter hazard. Opt 0 keeps the headline coming back once the backend lands."
    }
  ]
});

answer("identity-r1", { q38: [1, "Manual review of merchants only — gate the bonded side; self-dealing needs both sides."] });

answer("ui-r2", {
  "ui-r2-q1": [0, "Seed/operator merchant stands in as testnet counterparty; no merchant UI this slice."],
  "ui-r2-q2": [0, "Design a new MFA-enrollment screen in main's visual language (documented deviation)."],
  "ui-r2-q3": [0, "Send = inert ParkedAction; Withdraw = real external send; Deposit/Receive = address screen."],
  "ui-r2-q4": [0, "USDT only this slice; raise a backend finding for a server-computed INR estimate."]
});

// --- Round closure appended 2026-11-27 ---
// All nine rounds answered; grilling frontier empty. Marking each round settled
// so the page shows a closing line. Append-only: these mutate the settled field
// that round() set to false, and run before questions.html calls render().
[
  ["scope-r1",    "Closed 27 Nov 2026 · 9/9 answered · logged in grilling.md Round 1."],
  ["scope-r2",    "Closed 27 Nov 2026 · 8/8 answered · logged in grilling.md Round 2."],
  ["scope-r3",    "Closed 27 Nov 2026 · 9/9 answered · logged in grilling.md Round 3."],
  ["scope-r4",    "Closed 27 Nov 2026 · 8/8 answered · logged in grilling.md Round 4."],
  ["scope-r5",    "Closed 27 Nov 2026 · 4/4 answered · logged in grilling.md Round 5."],
  ["engine-r1",   "Closed 27 Nov 2026 · 1/1 answered · logged in grilling.md Round 6."],
  ["identity-r1", "Closed 27 Nov 2026 · 1/1 answered · logged in grilling.md Round 7. Supersedes q7/q18 (phone gate)."],
  ["ui-r1",       "Closed 27 Nov 2026 · 5/5 answered · logged in grilling.md Round 8."],
  ["ui-r2",       "Closed 27 Nov 2026 · 4/4 answered · logged in grilling.md Round 9."]
].forEach(([id, note]) => {
  const r = ROUNDS.find(r => r.id === id);
  if (r) r.settled = note;
});

round({
  id: 'int-r1',
  title: 'Engine-into-main UI integration — open decisions',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'After the engine merges into feat/v1-integration, how does the designer run main?',
      ctx: 'The merge removes mains Prisma prototype api/. To run the UI, main would then need Postgres + docker + chain config. The designer currently just runs the prototype. This decides the git workflow between us and the designer.',
      o: [
        'Merge the integration branch back to main at each milestone; designer runs the full stack (Postgres+docker) from then on',
        'Integration branch stays downstream until v1 is done; we keep pulling main for UI; never push api/ onto main yet',
        'Keep a lightweight stub/mock backend mode so the UI still runs on main without the real stack'
      ],
      r: 0,
      why: 'Merging back is the only way both one home and designer-pushes-reach-us-by-pull hold. The stub mode re-creates the prototype we are deleting. If the designers simple workflow matters more, pick option 1 and accept that api/ pulls will conflict.'
    },
    {
      id: 'Q2',
      t: 'Who draws the flows the engine needs but mains confirmed UI does not?',
      ctx: 'MFA enrolment (money gate 403s all wallet/P2P until TOTP enrolled), one-price buy/sell replacing the dealer offer-book, withdrawal TOTP code + allowlist, paymentMethodId on sell/accept, pre-enrol overview state. These are new screens/fields, not an import swap, so they edit the designers files and risk pull conflicts.',
      o: [
        'We build them in new files in mains visual language, minimal edits to existing screens (prior ui-r2 Q2 precedent); the one-price ruling still binds',
        'Designer redraws these on main first; we only wire',
        'Mixed: designer redraws buy/sell + MFA, we handle withdrawal/paymentMethodId plumbing'
      ],
      r: 0,
      why: 'We already drew the MFA screen once in mains style; waiting on the designer stalls INT-1/3/4. Confirms the one-price ruling still binds now main is home.'
    },
    {
      id: 'Q3',
      t: 'In-PRD admin/merchant actions main draws but the engine has no endpoint for: build now or defer-and-flag?',
      ctx: 'admin balance-adjust (must be a compensating journal, never a direct write), settlement approve/reject with UTR, merchant pause + settlement/withdrawal queues, password reset. If left mock, in-PRD admin screens show non-ledger money, breaching an anti-goal and money-rule 1.',
      o: [
        'Build all now as part of the integration (balance-adjust strictly as a compensating journal)',
        'Build password reset + settlement approve/reject now; defer merchant pause/queues + balance-adjust and flag those screens',
        'Defer all; flag every such screen as not-yet-wired'
      ],
      r: 1,
      why: 'Password reset + settlement are needed for the core loop; merchant liquidity ops + balance-adjust are heavier and were already still-open in the alignment memory.'
    },
    {
      id: 'Q4',
      t: 'Internal user-to-user Send — build now or keep parked?',
      ctx: 'PRD Goal section 3 lists send; it was parked (no endpoint); main draws a SendFlow; the SEND capability exists in the registry.',
      o: [
        'Keep parked / flagged (standing decision)',
        'Build it now as a ledger transfer (idempotent, both legs journalled)'
      ],
      r: 0,
      why: 'Parked is the standing decision; building adds a money-moving endpoint not needed for the buy/sell core loop.'
    },
    {
      id: 'Q5',
      t: 'Any single screen/flow you need wired to real data first for a client demo?',
      ctx: 'Default order is auth then wallet reads then deposit/withdraw then P2P then merchant then admin. A demo deadline could reprioritise.',
      o: [
        'Follow the default milestone order',
        'Customer buy/sell end-to-end first',
        'Wallet balance + deposit first',
        'Merchant desk first'
      ],
      r: 0,
      why: 'Default order is dependency-safe (auth+wallet underpin everything); only a specific demo should override it.'
    },
    {
      id: 'Q6',
      t: 'Deposit screen on testnet — real address + poll, or keep the prototypes simulate buttons?',
      ctx: 'The prototype had simulate-broadcast/confirm buttons so demos could fake a deposit. The real flow shows an address and polls until 15 confirmations credit it. Behave-like-the-mock might favour keeping a simulate affordance on testnet.',
      o: [
        'Real address + pending-to-confirmed poll (prior spec, honest)',
        'Keep a testnet-only simulate affordance so demos can trigger a credit without a real transfer',
        'Both: real address, plus a hidden dev-only simulate'
      ],
      r: 0,
      why: 'Testnet deposits need a real transfer to arrive; real+poll is the honest default. A dev-only simulate (option 2 or 3) is reasonable if demo smoothness matters.'
    }
  ]
});

answer('int-r1', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [1, ''],
  Q4: [0, ''],
  Q5: [0, 'will do it each step by step'],
  Q6: [0, '']
});
round({ id:'int3b-1', title:'INT-3b withdraw', settled:false, qs:[
  { id:'Q1', t:'Withdrawal fee display', ctx:'POST /wallet/withdrawals returns the fee on the created row, but there is no fee-preview endpoint, so the amount screen cannot show the fee before submit. main’s mock showed a static "Fee: 1 USDT" badge.',
    o:['Show fee only on the receipt (from the server row); drop the pre-submit badge','Add a GET /wallet/withdrawal-fee preview endpoint (new backend, out of INT-3b scope)','Keep a static fee badge on the amount screen'],
    r:0, why:'Honest: the fee is server truth and we only know it from the row. A preview endpoint is new backend; a static badge is the kind of fabricated number a655a5d removed.' }
]});
round({ id:'int4-1', title:'INT-4 p2p orders', settled:false, qs:[
  { id:'Q1', t:'Order cancel (UI freeze)', ctx:'main’s mock had a customer "cancel broadcast" button (POST /orders/:id/cancel). order.state.ts has NO cancel transition — QUOTED/AWAITING_MERCHANT only go to ACCEPTED or EXPIRED (timeout); no cancel endpoint to wire. BUT the UI visual freeze forbids removing the button. So the button can be neither wired (no endpoint) nor removed (freeze).',
    o:['Keep the button visible per the freeze; make it a flagged no-op that shows "cancel isn’t available — an unmatched order expires automatically" (PRD §6.9), no fake success','Client approves removing the cancel button (a visible change to sign off)','Add a customer-cancel transition + endpoint (new backend, out of INT-4 scope)'],
    r:0, why:'Honors the freeze (no removal) and honesty (no lying success): the button stays but tells the truth. The 120s search window already releases an unmatched order via EXPIRED. Faking a cancel is the class a655a5d/d82e2fa removed.' },
  { id:'Q2', t:'CONVERT side', ctx:'QuoteFlow handled BUY/SELL/CONVERT. The v1 quote DTO accepts only BUY and SELL. Convert in/out is an open item (memory).',
    o:['Split CONVERT into a flagged mock (ConvertFlow), BUY/SELL go live','Drop the CONVERT screen entirely now','Wire CONVERT to a new convert endpoint (out of scope)'],
    r:0, why:'Matches the Send/WithdrawFlow split precedent: the live sides go to v1, the undecided one stays a marked mock rather than breaking or going live by accident.' },
  { id:'Q3', t:'AWAITING_MERCHANT counterparty view', ctx:'While AWAITING_MERCHANT the customer waits for a merchant to accept. Full click-through needs INT-5 (merchant desk). The customer screen is read-only here.',
    o:['Read-only "finding a merchant" waiting view that polls order detail; completion actions appear once ACCEPTED','Hide the order until a merchant accepts','Simulate an auto-accept in the UI'],
    r:0, why:'Honest: the customer genuinely waits. Polling reflects the real state; no UI simulation of a merchant. Merchant accept arrives in INT-5.' },
  { id:'Q4', t:'SELL screen under UI freeze (SELL parked)', ctx:'Two freeze blockers on SELL. (1) The approved SELL branch of QuoteFlow has no amount input, no quote display and no confirm button — only a payment-methods UI; wiring SELL to v1 means inventing those controls. (2) Even the add-payment form lacks holderName, which the v1 add-DTO requires, so no v1 payout method can be created through it. So SELL is parked as a flagged mock (like CONVERT) in INT-4; only BUY goes live. GET-list + DELETE on payment methods are wired; ADD stays mock.',
    o:['Keep SELL parked (flagged mock); ship BUY live now; build the SELL screen + holderName form in a later milestone with client sign-off','Approve building the SELL quote/confirm controls + holderName form now as a visible UI change the client signs off','Drop SELL from v1 entirely'],
    r:0, why:'Honoring the visual freeze: no new controls or fields without client sign-off. BUY delivers the live buy path now; SELL unblocks the moment the client approves the screen (option 2). Raising the gap, not inventing controls or faking the flow.' },
  { id:'Q5', t:'Stale BUY copy under one-price (freeze deviation)', ctx:'The approved BUY confirm step shows merchant-auction copy — "Broadcasting to Merchants…", "Waiting for first desk to accept & lock escrow…", "broadcasted to all online merchant desks". The v1 engine is one-price auto-match; the customer never sees a desk race, so this wording is misleading. The UI freeze forbids changing the copy without sign-off. Separately, no platform-fee element exists on the BUY screen, so the fee (on the order row) is not shown before confirm — only inrAmount is.',
    o:['Keep the copy as-is for now (freeze); flag both as deviations; client approves revised one-price copy + a fee line in a later pass','Approve editing the BUY copy to one-price wording + adding a fee line now (visible changes to sign off)','Leave copy and omit the fee permanently'],
    r:0, why:'Freeze holds: misleading copy and a missing fee line are raised, not silently changed. The figures shown (rate, INR total) are real and string-safe; only the surrounding narrative and the fee display await client sign-off.' },
  { id:'Q6', t:'Order-detail screen freeze deviations', ctx:'The approved order-detail screen is a prototype whose controls/copy fight an honest v1 wiring. Under the freeze these are recorded, not changed: (a) the real settlement confirm sits on the existing "Simulate Merchant Release" / "Demo Testing Shortcut" button with a wrong-for-SELL banner ("Escrow will release…", "Merchant alerted") — a one-click irreversible money action behind a Simulate label; (b) there is no error slot, so engine refusals render in the green success-styled notice box (mitigated with a "Failed:" text prefix); (c) a failed order-list load renders an empty list (looks like "no orders") because there is no error element; (d) the platform fee (platformFeeUsdt, on the order row) is not displayed — no fee element; (e) stale copy: "14 verified desks", "multi-sig vault", "15-minute window" contradict one-price.',
    o:['Record all as deviations; keep BUY live; schedule an order-detail honesty pass (relabel settlement control, add error state + fee line, fix copy) with client sign-off in a later milestone','Approve the order-detail visible changes now (relabel, error element, fee line, copy) as a signed-off UI change','Leave as-is permanently'],
    r:0, why:'Freeze holds; the matrix + money handling are correct and safe. GATE: SELL must stay parked until the settlement control is relabelled (option 2) — a real money action must not ship behind a "Simulate" label. Fee is the highest-priority disclosure gap.' }
]});
round({ id:'int5-1', title:'INT-5 merchant desk', settled:false, qs:[
  { id:'Q1', t:'Invented merchant counterparty/commission fields (freeze deviation)', ctx:'main’s merchant feed, accept modal and order detail showed buyer name/rating, buyer trade count and a "Desk Commission (1.5%)" line computed client-side as usdtAmount * 0.015. The v1 FeedOrder/OrderDetail carry none of these — there is no buyer-identity or per-order commission field — and * 0.015 is JS-number money (PRD §5.3). They were dropped from the live feed/accept/detail paths.',
    o:['Keep them dropped from the live paths; raise with the client whether the engine should expose a buyer reputation + per-order commission figure in a later milestone','Approve adding server-backed buyer-reputation + commission fields now (new backend, out of INT-5 scope)','Fabricate the fields client-side'],
    r:0, why:'Honest: no server value exists, and fabricating a reputation or a * 0.015 commission is the class of fake number earlier honesty passes removed. Dropped on the live path; the gap is raised, not invented.' },
  { id:'Q2', t:'Stale merchant escrow copy + encrypted chat (freeze deviation)', ctx:'The merchant order-detail hero/lifecycle copy said "Automated Multi-Sig Escrow", "24/7 Desk Arbitrator", a "15-minute window", and carried an "Encrypted Trade Chat" panel. One-price v1 auto-match has no multi-sig, no desk arbitrator chat, and the chat has no backend (notifications/messaging are M6). The hero copy is now driven by the allowed action (merchantAction); the chat panel is parked as flagged mock.',
    o:['Keep the chat parked (flagged mock) and the one-price-accurate hero copy; client approves a copy pass + decides messaging in M6','Approve building a real trade-chat/messaging backend now (out of INT-5 scope)','Leave the stale multi-sig/arbitrator copy as-is'],
    r:0, why:'Freeze + honesty: the hero no longer promises a release the merchant cannot make, and the chat is not wired to a fake backend. Messaging is an M6 decision; the misleading copy is raised, not silently kept.' },
  { id:'Q3', t:'Accept has no payee picker', ctx:'On a BUY the merchant receives the rupees, so accept binds the merchant’s payee (PRD §6.4). The accept modal has no payee picker, so accept omits paymentMethodId and the engine binds the merchant’s default method. The feed already excludes a merchant with no live payee.',
    o:['Keep accept on the default payee for now; client approves a payee picker on the accept modal (a visible new control) in a later pass','Approve building the accept payee picker now as a signed-off UI change','Never offer a payee choice on accept'],
    r:0, why:'Default-payee accept is correct and complete for one desk/one method; a picker is a new control under the freeze, so it is raised for sign-off rather than invented.' },
  { id:'Q4', t:'Merchant manual-UTR box was wrong for BUY (removed from live path)', ctx:'main’s merchant order detail had a "manual UTR / Save" box that called submitUtr as the merchant. On a BUY the CUSTOMER is the payer and submits the UTR; the merchant is the receiver and confirms receipt. So the merchant submitting a UTR is wrong for the only live side. On a SELL the merchant IS the payer (SUBMIT_UTR), but SELL is parked. The box was removed from the live path.',
    o:['Keep it removed on the live (BUY) path; the merchant-payer SUBMIT_UTR control returns when SELL is unparked with client sign-off','Approve building the merchant SELL payer UTR flow now (depends on unparking SELL, INT-4 Q4)','Restore the manual-UTR box on BUY'],
    r:0, why:'The engine makes the customer the payer on BUY; a merchant UTR there contradicts the state machine. Removed on the live path and tied to the SELL unparking decision.' },
  { id:'Q5', t:'Merchant liquidity deposit/withdraw parked (deferred-flagged)', ctx:'The merchant wallet had "Deposit USDT Vault" and "Withdraw & Settle" modals (a "Simulated" top-up, a client-side /91.5 FX estimate, alert() paths). Merchant on-chain funding is the same deposit/withdraw machinery as the customer (INT-3a/3b) but for the merchant role — a milestone of its own. INT-5 wires only the merchant BALANCE read (real, string via dp2). The funding modals stay parked/flagged, per the spec’s "pause/queues deferred-flagged" boundary.',
    o:['Keep the funding modals parked (flagged mock); wire real merchant deposit/withdraw in a dedicated milestone (mirrors INT-3a/3b)','Wire merchant deposit/withdraw now (expands INT-5 well beyond the desk)','Leave the simulated funding as the permanent behaviour'],
    r:0, why:'Scope: the balance is server truth now, but on-chain funding for a new role is its own slice. Parked and flagged rather than shipped simulated.' },
  { id:'Q6', t:'Open-desk control (new minimal control)', ctx:'A merchant with no desk (GET /p2p/merchant/desk returns null) had no way to open one — main had no open-desk control, and the demo seed opens the desk out-of-band. m46 Task 7 mandates "opens a desk for a user who has none". A minimal inline form (one deskName input + an Open-desk button) was added, rendered only when no desk exists, posting only { deskName }.',
    o:['Keep the minimal open-desk form; client signs off its placement/styling in the merchant onboarding pass','Approve a fuller desk-onboarding screen now','Remove it and rely on the seed/admin to open desks'],
    r:0, why:'The "merchant with no desk" path is plan-required functionality with no existing control, so a minimal honest form delivers it; it is a new control under the freeze, so its styling is raised for sign-off.' },
  { id:'Q7', t:'Order-list fee line dropped + raw timestamp (disclosure/format deviation)', ctx:'The merchant order list/detail did not show the platform fee: platformFeeUsdt is on the order row, but its meaning from the merchant’s side (the platform’s cut vs the merchant’s earning) is not spelled out, so no fee line was shown rather than mislabel it. The list also renders updatedAt as a raw ISO string (no date formatting).',
    o:['Keep the fee line off until the client confirms the merchant-side fee wording; add a shared date formatter for updatedAt in a polish pass','Approve a merchant fee line now with agreed wording + formatted timestamps','Leave both as-is'],
    r:0, why:'Honesty over a mislabelled number: the fee’s merchant-side meaning is a client call, and a raw timestamp is a formatting gap to tidy, both raised rather than guessed.' },
  { id:'Q8', t:'Integration branch merge-back to main', ctx:'The migration spec says the integration branch merges back to main at each milestone (int-r1 Q1). INT-4 and INT-5 are complete on feat/v1-integration but not yet merged to main.',
    o:['Merge INT-4 then INT-5 to main now, keeping one-milestone-per-merge','Hold all integration work on the branch and merge once at the end','Rebase/squash the INT series before merging'],
    r:0, why:'Process, not code: the spec’s per-milestone merge keeps main releasable and the diff reviewable. Raised for the human to run the merge (a shared-branch action the executor does not take unasked).' },
  { id:'Q9', t:'Merchant dashboard still mock, beside the now-real desk (freeze deviation)', ctx:'MerchantDashboardPage is still a full client-side mock (useMerchantStore myOrders/availableOrders/earnings). Its "Verify & Release" / "Dispute" buttons were repointed to the orders list so they no longer dead-end on a 404, but the page still shows a client-side "Est. Commission" computed as usdtAmount * 0.015 and mock availableUsdt/lockedUsdt next to the now-real wallet balance. Q1 said the commission line was dropped from the live paths — a client who lands on the dashboard first still sees it.',
    o:['Keep the dashboard parked (flagged mock) and wire it to v1 (feed + orders + balance) in a dedicated dashboard pass with client sign-off','Wire the whole dashboard to v1 now (expands INT-5 beyond the desk surfaces)','Leave the mock dashboard numbers beside the real wallet'],
    r:0, why:'The dashboard was never in INT-5’s file set; wiring it is its own slice. Flagged now so the mock commission/balance beside real data is a recorded deviation, not a silent one, and reconciles Q1.' },
  { id:'Q10', t:'Parked merchant profile cluster: online/pause, rating, limits (deferred-flagged)', ctx:'The spec names desk "pause" as deferred-flagged. MerchantProfilePage still drives its online/pause toggle, the "99.8%" rating, the verified ✓, the "Gold 1.50%" tier and the trading-limits modal from useMerchantStore — mock values sitting beside the now-real desk name and balance.',
    o:['Keep the online/pause + rating + tier + limits cluster parked (flagged mock); wire pause/queues and real desk metrics in a later milestone per the spec’s deferred-flagged boundary','Wire desk pause + real metrics now (out of INT-5 scope)','Leave the cluster as unflagged mock'],
    r:0, why:'Spec puts pause/queues as deferred-flagged; the rating/tier/limits have no v1 source. Parked and raised rather than shipped as unflagged mock next to real data.' },
  { id:'Q11', t:'Mock wallet ledger rendered beside the real balance (freeze deviation)', ctx:'MerchantWalletPage now shows the real Available/Locked/Total balance from the ledger, but the transaction list below it still renders the mock store `ledger` ("Escrow Locked −100.00 USDT", "+2,000 top-up"). fetchWallet already returns the real activity rows (snap.activity), which are fetched and discarded. So a real balance sits above a fabricated history.',
    o:['Wire the wallet rows to the real snap.activity (drop the mock ledger) in a short follow-up, OR park the list as clearly-flagged demo until then','Wire the real activity rows now','Leave the mock ledger beside the real balance'],
    r:0, why:'Honesty: a fabricated transaction history beside a real balance is the class of fake data the project removed elsewhere. The real rows already arrive on the wire; raised so the list is wired or flagged, not silently mock.' }
]});

round({
  id: 'int-merchant-dashboard-2026-12-03',
  title: 'Merchant dashboard wired to v1 — deviations from the frozen mock',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Unbacked desk stats on the merchant dashboard (rating, completion rate, period earnings/volume)',
      ctx: 'The frozen mock showed a 4.9 rating, completion %, today volume and today commission. v1 exposes none of these, and money can never be summed client-side without a decimal library (PRD §5.1). The wired dashboard now renders them as "—" with "Not tracked in v1". Settled trades is kept because it is an integer count of COMPLETED orders, not money.',
      o: ['Keep as "—" until an M5/M6 analytics surface exists', 'Build a merchant-stats endpoint now (out of current slice)', 'Remove the tiles entirely'],
      r: 0,
      why: 'Honest-fallback matches the INT pattern; no v1 data and no client money math is allowed.',
    },
    {
      id: 'Q2',
      t: 'Online/Pause desk toggle',
      ctx: 'The mock had a Pause Desk / Go Online toggle writing to local state. There is no v1 endpoint to pause a desk (openDesk only creates one). The toggle is now a read-only status line driven by desk.status from GET /p2p/merchant/desk.',
      o: ['Keep read-only desk status (demo-gated toggle removed)', 'Add a pause endpoint + wire the toggle (backend work)'],
      r: 0,
      why: 'No backend route exists; inventing a fake toggle would mislead. Raise as a deviation, do not build.',
    },
    {
      id: 'Q3',
      t: 'Deposit / Withdraw buttons on the dashboard',
      ctx: 'The mock buttons opened modals calling mock depositLiquidity/withdrawLiquidity/settleToBank. The dashboard buttons now link to /merchant/wallet (the live-balance wallet page). NOTE: the wallet page deposit/withdraw MODALS are still mock and are shared with MerchantWallet (pre-existing, not introduced here). Real deposit = INT-3a address; real withdraw = INT-3b allowlist+OTP flow (needs its own UI).',
      o: ['Follow-up slice to wire the shared modals to INT-3a/3b', 'Demo-gate the modals now (label clearly as demo)', 'Leave as-is for this slice'],
      r: 0,
      why: 'Out of the dashboard-wiring scope; the modals are a separate shared surface. Flag for a follow-up.',
    },
    {
      id: 'Q4',
      t: 'Escrow tile now shows three buckets (Available / Locked / Bond)',
      ctx: 'The frozen tile showed two columns (Available, Locked Escrow). A merchant bond posts to BONDED on a SELL accept and to LOCKED on a BUY accept (api eligibility.service.ts, settlement-legs.ts). Showing LOCKED alone hid SELL collateral. The tile is now three columns; the buckets are shown side by side, never summed (no decimal lib on web).',
      o: ['Keep three separate buckets', 'Sum locked+bond with a decimal library (adds a web dependency)'],
      r: 0,
      why: 'Correctly surfaces SELL collateral without a client-side money sum; a copy/layout deviation from the freeze.',
    },
    {
      id: 'Q5',
      t: 'MerchantEarnings, MerchantNotices pages and the nav notices badge stay on the mock store',
      ctx: 'These surfaces have no v1 backing this slice and still read @/lib/merchant-store. They were left untouched and remain demo mock.',
      o: ['Leave on mock and flag on-screen', 'Wire when an M5/M6 surface exists'],
      r: 0,
      why: 'No v1 data; consistent with the out-of-PRD-UI-on-mock decision.',
    },
  ],
});

round({
  id: 'int6-closeout-2026-12-05',
  title: 'INT-6 close-out — the admin role gate, and what stays mock',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The admin route gate asked for a role the engine never issues',
      ctx: "App.tsx gated /admin on <RequireAuth role=\"ADMIN\" />, testing user.roles.includes('ADMIN'). v1 issues CUSTOMER | MERCHANT | SUPPORT | SUPER_ADMIN (capability.types.ts), so every real operator — including SUPER_ADMIN — was redirected off the admin surface, and the 'admins pass every gate' escape hatch never fired anywhere. Fixed: STAFF_ROLES + admits() now live beside homeFor in web/src/lib/auth.ts and mirror the server's StaffGuard (SUPPORT and SUPER_ADMIN read; AdminGuard still guards the writes).",
      o: ['Keep the gate mirroring StaffGuard in web/src/lib/auth.ts', 'Gate on a capability read from /auth/me instead of a role name'],
      r: 0,
      why: 'The role vocabulary now has one owner on the web side, next to the only other place that reads it. Raised because the defect means no operator could have reached the admin screens on any build before this one.',
    },
    {
      id: 'Q2',
      t: 'A refused user is sent to their own dashboard, not the landing page',
      ctx: "The gate redirected a wrong-surface user to '/' — the marketing page — with no explanation. It now redirects to homeFor(user). A live read that 403s renders 'Admin / staff access required' (AdminLoadError), now on the dashboard too, so a refusal never reads as an empty queue.",
      o: ['Keep the redirect to the user\'s own home', 'Show a dedicated 403 page instead of redirecting'],
      r: 0,
      why: 'Consistent with the honest-refusal pattern used on the four admin list screens; no new surface.',
    },
    {
      id: 'Q3',
      t: 'Admin settings stays fully mock — the engine model and the screen do not line up',
      ctx: "GET/PUT admin/settings exist, but the screen's fields (killswitches, maintenance mode, fee schedules, ticket limits) do not map onto the engine's setting keys. Wiring it would have meant inventing fields. fetchSettings and fetchDispute are therefore exported and tested but used by no screen — dead surface flagged for the INT-7 prune pass.",
      o: ['Leave the screen mock and prune the unused adapter calls in INT-7', 'Reconcile the setting model and wire the screen now (backend work)'],
      r: 0,
      why: 'Out of INT-6 UI-wiring scope and it needs a backend model decision; raised rather than invented.',
    },
    {
      id: 'Q4',
      t: 'Admin balance correction can never go live as written',
      ctx: "The Adjust Balance control uses a JavaScript number and writes no journal. It stays mock and toasts 'Demo only'. PRD §5 rules 1 and 3 mean a correction must be a compensating journal entry computed with a decimal library — i.e. a new engine route, not a wiring job.",
      o: ['Keep it demo-flagged until an admin-correction route exists', 'Remove the control from the screen'],
      r: 0,
      why: 'Recorded so the control is never mistaken for a wiring gap; it is a money-rule gap.',
    },
  ],
});

round({
  id: 'giftcard-recharge-r1-2026-12-05',
  title: 'Gift cards, game top-ups and recharge — the client APIs arrived',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Record the re-entry rather than quietly breaking the mock-only rule',
      ctx: "The 2026-11-28 decision says out-of-PRD screens get no backend route, table or migration. PRD §18 names the opposite path: register a GIFT_CARD capability against a client-supplied fulfilment API — pending contract and API docs. Those docs arrived (Rooter Gift Card Fulfillment API v2.0.0, live, DRY_RUN=true), so the two documents now disagree and one of them has to move.",
      o: ['New decision doc amending 2026-11-28; gift cards move mock → live; add GIFT_CARD to the capability_key enum', 'Rewrite PRD §3 to put gift cards inside v1 scope', 'Keep everything mock and treat the API as a later phase'],
      r: 0,
      why: 'The PRD already designed this door (§18 re-entry). §3 stays as written; the decision doc records what walked through it. Rewriting §3 would make the spec look like it always planned v1 gift cards, which it did not.',
    },
    {
      id: 'Q2',
      t: 'Charge exactly customer_price, and never let cost data reach the browser',
      ctx: "The live catalog exposes rooter_payable_price and rooter_discount_percent per pack — that is our cost — plus margin_percent and a global_margin_percent of 1.0. A naked proxy would ship our margin to the browser. The provider already bakes its margin into customer_price. Separately, the existing GiftCardsModal advertises invented per-brand cashback (5%, 8%) that nothing funds.",
      o: ['Strip cost/margin fields in the backend, charge exactly customer_price, delete the fake cashback badges', 'Add a second FundFusion markup on top of customer_price, from platform settings', 'Keep the cashback badges and fund them from REVENUE'],
      r: 0,
      why: 'One margin, owned by the provider admin API, and no reward promise shipped that nobody funds. A platform markup is a commercial decision and a second place margin would live — raise it separately if the client wants one.',
    },
    {
      id: 'Q3',
      t: 'The wallet is debited in USDT at a rate locked at order time',
      ctx: "Wallets hold USDT; the catalog prices in INR. RateService already produces a RateQuote (referenceRate, customerRate, markupBps) and conversion_quote already exists as a table. A purchase would take a quote, lock it on the order row and debit USDT; INR stays metadata. The ledger_entry amount column is NUMERIC(38,18) with an asset_symbol, and every entry in it today is USDT.",
      o: ['Debit USDT at a quote locked on the order row; INR is display metadata', 'Introduce a real INR wallet balance the customer tops up and spends from'],
      r: 0,
      why: 'An INR wallet means a new bucket, a new deposit path and new reconciliation, for one feature. The locked quote reuses machinery that already exists and is already tested.',
    },
    {
      id: 'Q4',
      t: 'Hold the funds in LOCKED until the order reaches a final state',
      ctx: "This is the shape withdrawal.service.ts already uses. On submit: AVAILABLE DEBIT → LOCKED CREDIT. On COMPLETED: LOCKED DEBIT → EXTERNAL + REVENUE CREDIT. On FAILED: LOCKED DEBIT → AVAILABLE CREDIT, reversing the exact USDT debited rather than re-quoting. On MANUAL_REVIEW the money simply stays in LOCKED — shown to the customer as held, never auto-refunded, until an admin resolves it through the provider's resolve endpoint.",
      o: ['Mirror the withdrawal journal: AVAILABLE → LOCKED → EXTERNAL/REVENUE, reverse on FAILED', 'Debit straight to EXTERNAL and post a compensating entry if it fails', 'Use the PENDING bucket instead of LOCKED'],
      r: 0,
      why: "It reuses a journal pattern the ledger tests already cover, and it makes the client's never-auto-refund-on-MANUAL_REVIEW rule structural instead of a comment someone can delete.",
    },
    {
      id: 'Q5',
      t: 'Serve the catalog through a cached backend proxy, with no catalog tables',
      ctx: "The backend holds the secret, calls GET /api/v1/catalog, strips cost fields, caches roughly 60s in memory and serves the UI. The provider runs its own 60-minute sync and reports sync_status.is_stale and last_run, so mirroring 19 products into Postgres duplicates a sync someone else owns. The ordered pack's details get snapshotted onto our order row for audit.",
      o: ['Cached backend proxy, no tables; snapshot the pack onto the order row', 'Persist product and pack tables plus a periodic sync job', 'Live passthrough on every page load, no cache'],
      r: 0,
      why: 'Catalog tables would be a second source of truth for stock, which is the field most likely to be wrong. The order snapshot gives audit without owning the catalog.',
    },
    {
      id: 'Q6',
      t: "Poll for order status; don't build the webhook yet",
      ctx: "CreateOrderRequest accepts a callback_url, but the client has specified no signing secret or signature scheme for it. An unauthenticated public endpoint that can mark an order COMPLETED is a way to mint free vouchers. JobsService already owns every clock in the system (scanDeposits, expireOrders, sweepDeposits, reconcile); a pollFulfilment target fits beside expireOrders.",
      o: ['Poll GET /orders/{id} from a JobsService target', 'Build the webhook endpoint now and poll as a safety net', 'Webhook only'],
      r: 0,
      why: 'Add the webhook when the client defines how we verify it — then polling becomes the safety net rather than dead code written against an unknown contract.',
    },
    {
      id: 'Q7',
      t: 'Mock compatibility = one provider port with a mock adapter behind an env flag',
      ctx: "Reading of 'support mock data compatibility'. The backend defines a FulfilmentProvider port; the real adapter calls Railway, the mock adapter serves a frozen snapshot of today's catalog and fakes order states including MANUAL_REVIEW, so that path is testable. Selected by env, not by build. The UI never knows which is behind it.",
      o: ['Backend port + mock adapter chosen by env', 'Keep the current localStorage demo screens running alongside the live ones', 'Frontend-only fallback when the API is unreachable'],
      r: 0,
      why: 'It makes demos, tests and offline dev identical to production for every layer above the adapter. This is the question I am least sure I read correctly — correct me if mock compatibility meant something else.',
    },
    {
      id: 'Q8',
      t: 'The admin screen becomes provider-facing; its own-inventory half stays demo-flagged',
      ctx: "AdminGiftCardsPage.tsx is 942 lines of localStorage across five tabs — Inventory, Router, Forwarded, Simulator, Logs. The provider API offers admin accounts + set balance, margin get/set, pause/resume, trigger sync, and resolve-order. That maps onto Router and a new Orders / Manual Review queue, but not onto manually stocked voucher inventory or the merchant-forwarding flow.",
      o: ['Wire margin, pause/resume, sync and MANUAL_REVIEW resolution; leave Inventory and the merchant-forward Simulator as Demo', 'Build a real own-inventory table and a routing engine as well', 'Delete the Inventory and Simulator tabs'],
      r: 0,
      why: 'Own-inventory is a second fulfilment source nobody has asked for yet. Deleting the tabs would throw away confirmed client UI the 2026-11-28 decision deliberately kept.',
    },
    {
      id: 'Q9',
      t: 'Convert provider floats to decimal strings at the adapter boundary',
      ctx: "The catalog returns money as JSON numbers, not strings: customer_price 858.06, face_value 899.0, rooter_payable_price 849.56. PRD §5 rule 3 says a JavaScript number never holds money. The adapter would convert via Decimal(String(n)), validate against NUMERIC(20,2) with the existing inr() helper, and throw on anything that does not round-trip.",
      o: ['Convert and validate at the adapter boundary; refuse anything lossy', 'Trust the float and format it at the edge'],
      r: 0,
      why: 'A few lines, and this is the only place in the system where money enters as a number. A provider bug then surfaces as a refused order rather than a mispriced one.',
    },
    {
      id: 'Q10',
      t: 'Hold recharge entirely until the client sends real documentation',
      ctx: "The recharge screenshot did not come through — the attached file is an empty placeholder image. All that arrived is 'Api userid 505857'. There is no base URL, endpoint list, auth scheme or operator/circle/plan model, and recharge does not appear anywhere in the gift card catalog (19 products: Shopping 7, Gaming 5, Food & Dining 4, Entertainment 3), so it is not the same provider.",
      o: ['Hold recharge; build the gift card slice provider-agnostic so recharge drops in as a second adapter', 'Guess at a recharge contract and build against it now', 'Assume recharge is served by the same Rooter worker'],
      r: 0,
      why: 'Needed from the client: base URL, endpoint list, auth header, and what 505857 identifies. Please resend the screenshot or paste the raw text.',
    },
    {
      id: 'Q11',
      t: 'Grant GIFT_CARD to CUSTOMER and MERCHANT by default',
      ctx: "Both role types hold spendable USDT. SUPPORT and SUPER_ADMIN get nothing — staff do not buy. Per-user DENY overrides with an actor, reason and optional expiry already work in CapabilityService, so a risk hold needs no new machinery.",
      o: ['GIFT_CARD to CUSTOMER and MERCHANT; add UTILITY to the enum but grant it to nobody yet', 'CUSTOMER only', 'Add both keys and grant neither until the client asks'],
      r: 0,
      why: 'UTILITY enters the enum now so the recharge slice needs no second migration, but stays ungranted until recharge exists.',
    },
  ],
});

answer('giftcard-recharge-r1-2026-12-05', {
  Q1: [0, 'One ordinary feature, built in phase 2. Decision doc written; PRD §3 untouched.'],
  Q2: [0, "Not certain. We hold the Rooter doc and recharge has public docs — hit every relevant endpoint, read the real responses and shape them to our use case. Client: do NOT use /api/v1/admin/* for website integration (those are their admin controls; sending WEBSITE_API_SECRET there returns 403 Invalid admin API secret). Test GET /health, GET catalog, GET /api/v1/prices and POST create order with the website auth header from /docs carrying the web_live_… key, not x-admin-secret."],
  Q3: [0, 'Debit the USDT equivalent of the INR price at a locked rate. A ₹100 Amazon card at 1 USDT = ₹102.34 charges 0.97149 USDT.'],
  Q4: [0, ''],
  Q5: [0, ''],
  Q6: [1, 'Webhook plus polling. The webhook configuration is to be confirmed with the client — the steps to send them were given in chat. Polling stays as the safety net either way.'],
  Q7: [0, ''],
  Q8: [0, ''],
  Q9: [0, 'Accepted, with the standing caution that this path touches real money.'],
  Q10: [0, "Hold lifted — the documentation is the screenshot in the Downloads folder. Recharge is A1Topup (business.a1topup.com), token auth, one recharge URL with circlecode / operatorcode / number / amount / orderid / format, plus a whitelisted-IP check. A different provider from Rooter, so the provider-agnostic port and a second adapter still stand. What arrived is a credential, not a contract — carried to round 2."],
});

round({
  id: 'giftcard-recharge-r2-2026-12-05',
  title: 'Phase 2 — what round 1 left open',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Grant GIFT_CARD to CUSTOMER and MERCHANT by default',
      ctx: 'Carried unanswered from round 1 Q11. Both role types hold spendable USDT. SUPPORT and SUPER_ADMIN get nothing — staff do not buy. Per-user DENY overrides with an actor, reason and optional expiry already work in CapabilityService, so a risk hold needs no new machinery. UTILITY enters the same enum migration so recharge needs no second one.',
      o: ['GIFT_CARD to CUSTOMER and MERCHANT; add UTILITY to the enum but grant it to nobody yet', 'CUSTOMER only', 'Add both keys and grant neither until the client asks'],
      r: 0,
      why: 'A merchant holds the same custodied USDT a customer does, and nothing about a desk makes buying a voucher riskier. UTILITY in the enum now avoids a second migration later.',
    },
    {
      id: 'Q2',
      t: 'A1Topup sent a credential, not a contract — ask for the rest before building the adapter',
      ctx: "All that arrived is a token and one URL shape: /recharge/api?token=…&circlecode=2&operatorcode=A&number=…&amount=10&orderid=1001&format=json, plus a note that the whitelisted-IP check stays on. There is no operator or circle code list, no status-check endpoint, no balance endpoint and no failure vocabulary. A recharge is irreversible the moment it leaves, and MANUAL_REVIEW money sits in LOCKED until someone can query its real state.",
      o: ['Ask for the operator/circle list, status and balance endpoints and the error codes; build the gift card slice first and drop recharge in as the second adapter', 'Build the recharge adapter now from the one known URL and discover the rest by calling it', 'Treat recharge as phase 3 and keep its screens mock for longer'],
      r: 0,
      why: 'Gift cards are fully documented and can proceed immediately, so nothing is blocked by waiting. Discovering a money-moving contract by firing live top-ups is the one way to learn it that costs real money per attempt.',
    },
    {
      id: 'Q3',
      t: 'Rotate the A1Topup token before phase 2 starts',
      ctx: "The token arrived inside a screenshot, so it has been through a chat window and now sits in a Downloads folder. DEPENDENCIES.md's standing rule is that a secret pasted into a conversation is compromised and gets rotated. A1Topup also offers a whitelisted-IP check, which is a second lock on the same door.",
      o: ['Rotate now, store the new token in the hosting secret manager, and confirm the server IP is whitelisted', 'Rotate when phase 2 development actually begins', 'Keep it — the IP whitelist is enough on its own'],
      r: 0,
      why: 'The token spends real money and the screenshot says the value is not shown again, so rotating is also the only way to be sure what we hold is current. The IP whitelist narrows the blast radius but does not un-leak a credential.',
    },
  ],
});

round({
  id: 'phase2-probe-2026-12-06',
  title: 'Rooter probed live — what the real responses changed',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Get a real Player UID from the client before claiming the top-up leg works',
      ctx: "The voucher order went end to end: PENDING → PROCESSING → COMPLETED in 25s, returning a DRYRUN code and pin. The BGMI top-up FAILED after 30s with error_code INVALID_UID, 'Game UID verification failed on Rooter' — the UID is verified against the live game even under DRY_RUN, so an invented number can never pass. The client asked us to verify one voucher and one top-up before they switch DRY_RUN off.",
      o: ['Ask the client for a test Player UID they control', 'Use a team member’s own BGMI / Free Fire UID', 'Report the voucher leg only and leave the top-up unverified until go-live'],
      r: 0,
      why: 'The UID belongs to a real game account and the order attaches to it. Borrowing a personal one puts a staff member’s account in the test path; the client can supply a throwaway.',
    },
    {
      id: 'Q2',
      t: 'Never show the provider’s own label or denomination to a customer',
      ctx: "Round 1 Q2 settled that cost fields get stripped in the backend. The live catalog shows that is not enough: the display strings themselves carry the cost. A Flipkart pack has label AND denomination '10 ₹9.75 ₹10 -2.5%', and the order response repeats rooter_payable_price, margin_percent and net_profit. Only a few products (JioHotstar '12 Months', BGMI '60 UC') have clean strings.",
      o: ['Render our own label from face_value + customer_price in the adapter; the provider’s label and denomination never reach the browser', 'Ask the client to strip cost from the label and denomination fields at their end', 'Pass the provider strings through and accept the leak'],
      r: 0,
      why: 'It is our own output we control, it works today without waiting on anyone, and it survives the client re-adding the cost to a string later. Worth asking them for option 1 as well, but not worth depending on.',
    },
    {
      id: 'Q3',
      t: 'Tell the client their catalog is readable with no secret',
      ctx: 'Writes are properly gated — POST /orders with no secret or a wrong one returns 403, admin routes reject the website secret, and payment_verified:false is refused with 400. But GET /catalog, GET /catalog/{id}, GET /prices and GET /health answer 200 with no header at all, and those bodies carry rooter_payable_price, rooter_discount_percent, margin_percent and global_margin_percent. Anyone who learns the Railway URL reads the cost book.',
      o: ['Report it and ask them to require the website secret on catalog and prices', 'Say nothing; we strip the fields in our backend anyway', 'Treat it as acceptable because the URL is unguessable'],
      r: 0,
      why: 'It is their exposure and their margin, and they would want to know. Our own stripping protects our browser surface, not their data.',
    },
    {
      id: 'Q4',
      t: 'Recharge is no longer blocked — A1Topup has a sandbox and a full contract',
      ctx: "Round 2 Q2 asked whether to hold recharge for documentation. The published docs answer it: base URLs for live and sandbox, six endpoints (api, balance, status, complain, dispute raise/status), token auth with an IP whitelist on live only, the operator and circle code tables, the Success / Failure / Pending vocabulary, five named error strings, and a callback format. The sandbox runs from any IP, and the last digit of the test number picks the outcome — 7 is pending-then-failure, 8 pending-then-success, 9 failure.",
      o: ['Keep gift cards first; recharge follows as the second adapter, developed against the sandbox', 'Build both adapters in parallel', 'Leave recharge out of phase 2 entirely'],
      r: 0,
      why: 'Nothing is blocked any more, but gift cards are the slice with a live counterparty waiting on our test results. The sandbox means the recharge adapter can be written and tested without spending a rupee.',
    },
    {
      id: 'Q5',
      t: 'Both provider secrets have been through a chat window — rotate both',
      ctx: 'Round 2 Q3 covered the A1Topup token. The Rooter website secret has since arrived the same way, so the same rule applies to it. Rooter is still DRY_RUN=true, so there is a clean window before real money moves. A1Topup also offers an IP whitelist, which narrows the blast radius but does not un-leak a credential.',
      o: ['Rotate both before Rooter goes DRY_RUN=false; store each in the hosting secret manager; confirm the server IP is whitelisted with A1Topup', 'Rotate the A1Topup token only, since Rooter cannot spend money yet', 'Rotate both at go-live'],
      r: 0,
      why: 'The rotation costs minutes now and has to happen before live either way. Doing it while DRY_RUN is on means the first real-money call is made with a credential that was never pasted anywhere.',
    },
    {
      id: 'Q6',
      t: 'Which phase-1 item to take next',
      ctx: 'With the PWA dropped, phase 1 has: the sweep hazard (SweepService sweeps on on-chain balance alone, so an uncredited deposit goes to the treasury — recorded in DEMO.md §5, never fixed), the M6 notifications backend (none exists; the web client is a hardcoded array), admin settings and dispute-resolve wiring, the merchant mocks, and then all of M7.',
      o: ['The sweep hazard', 'The notifications backend', 'Admin settings and dispute resolve'],
      r: 0,
      why: 'It is the only item on the list that can lose real money, it is small and contained, and M7’s seven-day soak would otherwise run on top of a known leak.',
    },
  ],
});

round({
  id: 'notifications-r1-2026-12-06',
  title: 'M6 notifications — how they are written, delivered and seen',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Write the notification in the same transaction as the money',
      ctx: "The notification table already exists (db/schema/ops.ts) with user, type, title, body, read_at and a (user_id, created_at) index — nothing in the API references it. PostingService already writes a balanced journal in one transaction under an idempotency key, so a notification row is one more insert inside that transaction. The alternative is emitting after the commit, which loses a notification whenever the process dies in between and duplicates it whenever a retry succeeds twice.",
      o: ['Transactional outbox — the row commits with the journal; a worker delivers from it', 'Emit after the journal commits, and accept the gap', 'Write notifications from the web client when a mutation returns'],
      r: 0,
      why: 'PRD §10 already calls the in-app centre the durable record of everything. Only a row written inside the money transaction can actually be that. It also reuses the transaction machinery the ledger already has.',
    },
    {
      id: 'Q2',
      t: 'The outbox worker is a JobsService target, not a queue product',
      ctx: "JobsService already owns every clock (scanDeposits, expireOrders, sweepDeposits, reconcile) with an overlap guard. A deliverNotifications target beside them claims rows with SELECT … FOR UPDATE SKIP LOCKED and carries attempts plus next_attempt_at for backoff. Redis runs in docker-compose but nothing in the API connects to it, and neither redis nor bullmq is installed — PRD §11's 'Redis+BullMQ' diagram is aspirational.",
      o: ['A JobsService target over a Postgres outbox, claimed with FOR UPDATE SKIP LOCKED', 'Install BullMQ and Redis now and run notifications on a real queue', 'Send inline from the request that caused the event'],
      r: 0,
      why: 'SKIP LOCKED costs nothing today and is what stops a double send the day a second instance exists. BullMQ is a dependency and an ops surface for one feature on a single-instance system — it is the upgrade path, not the start.',
    },
    {
      id: 'Q3',
      t: 'How the browser finds out',
      ctx: "The web app has no socket client — socket.io-client is not a dependency and nothing in web/src opens a socket. Every live screen polls (4s on the merchant dashboard, 12s on the wallet). The Socket.IO gateway on /p2p exists server-side with handshake auth and a merchants room, and its own comment says the missing Redis adapter is a deployment fact rather than an oversight. Whichever is chosen, the push carries no content: it says something changed and the client refetches the authenticated read, so a dropped connection costs latency and never data.",
      o: ['Poll the notifications read, like every other live screen already does', 'Reuse the Socket.IO gateway with a per-user room; add socket.io-client to web', 'Server-sent events — native EventSource, no client dependency'],
      r: 0,
      why: 'A bell icon does not need sub-second delivery, and this is already a polling application. The outbox design is identical under all three, so the socket stays available later as a one-file optimisation rather than a rewrite.',
    },
  ],
});

/* Overtaken by events, 2026-12-06. Each of these four rounds was asked while
   its slice was being built; the slice shipped and the decision is recorded in
   that slice's plan close-out. Closed rather than answered — nobody answered
   them, and pretending otherwise would put invented picks in the record. */
settle('int3b-1', 'Closed 2026-12-06 — INT-3b shipped. The withdraw screens are live on v1; the fee is shown from the server row as the recommendation read. See docs/superpowers/plans/2026-11-29-int3b-withdraw.md.');
settle('int4-1', 'Closed 2026-12-06 — INT-4 shipped. Customer orders, order detail and the state-side action matrix are live on v1; the freeze deviations were recorded in the plan as they were made. See docs/superpowers/plans/2026-12-01-int4-p2p-orders.md.');
settle('int5-1', 'Closed 2026-12-06 — INT-5 shipped. The merchant desk, feed, accept, payees and balance run on v1; the parked and deferred-flagged items are listed in the plan. See docs/superpowers/plans/2026-12-02-int5-merchant-desk.md.');
settle('int-merchant-dashboard-2026-12-03', 'Closed 2026-12-06 — the merchant dashboard is wired to v1 and its remaining mock tiles are recorded in docs/DEMO.md §8 and in merchant-store.ts. Superseded by the INT-5 close-out.');

answer('int6-closeout-2026-12-05', {
  Q1: [0, ""],
  Q2: [0, ""],
  Q3: [0, ""],
  Q4: [0, ""],
});

answer('giftcard-recharge-r2-2026-12-05', {
  Q1: [0, ""],
  Q2: [0, "I have provided the docs for this — do not ask in chat again what you need."],
  Q3: [0, "I have provided the docs."],
});

answer('phase2-probe-2026-12-06', {
  Q1: [0, "Tell me what to ask, in chat, together with everything else that needs asking."],
  Q2: [0, ""],
  Q3: [0, "Okay."],
  Q4: [0, ""],
  Q5: [0, ""],
  Q6: [0, ""],
});

answer('notifications-r1-2026-12-06', {
  Q1: [0, ""],
  Q2: [0, ""],
  Q3: [0, "How do Binance and other big players handle this feature?"],
});

round({
  id: 'otp-storage-2026-12-06',
  title: 'Where the sign-in OTP lives',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Keep the challenge in Postgres; the retrieval was never the slow part',
      ctx: "Measured against the dev database and the real verify path: the challenge lookup takes 0.077 ms, and the bcrypt.compare beside it takes 61.8 ms. The lookup is 0.1% of consume(); the other 99.9% is bcrypt, which is slow on purpose because that is what makes a leaked hash useless. Redis would make the 0.077 ms faster. It would also put a second datastore on the sign-in path — if Redis is down, nobody signs in, including an admin resolving a dispute — and it would drop the otp_challenge row, which is the only record of who requested codes and how many attempts failed. That row is a brute-force signal and evidence in any account-access dispute.",
      o: ['Keep it in Postgres', 'Move the OTP challenge to Redis with a TTL', 'Write both — Redis for reads, Postgres for the audit trail'],
      r: 0,
      why: 'Redis is a genuinely good fit for OTP in the abstract — native TTL, atomic INCR — and if the lookup were the bottleneck I would say move it. It is not: it is a thousandth of the operation. What it would add is a second single point of failure on the financial gate. Dual-writing is the worst of the three: two places to disagree about whether a code was already used.',
    },
    {
      id: 'Q2',
      t: 'otp_challenge has no index — that is the real performance finding',
      ctx: "The table has only its primary key. consume() filters on user_id, destination, purpose and consumed_at IS NULL, ordered by created_at — today a sequential scan. It is 0.077 ms on an empty table and it will not stay that way. One partial index on the open challenges covers it exactly.",
      o: ['Add a partial index on the open challenges (user_id, destination, purpose) WHERE consumed_at IS NULL', 'Add a plain composite index', 'Leave it until the table is large enough to matter'],
      r: 0,
      why: 'A partial index only holds the rows the query actually looks at — open challenges — so it stays small no matter how much history the table accumulates. It is one migration and it is the fix Redis was being asked to provide.',
    },
    {
      id: 'Q3',
      t: 'Expired challenges need a cleanup, which is the one thing Redis would have given free',
      ctx: "Nothing deletes from otp_challenge. Every code ever requested stays forever, and at a code per sign-in that grows without bound. Redis TTL would have handled it; in Postgres it is a job. JobsService already owns every clock in the system. Consumed and expired rows older than a retention window can go, while recent ones stay for the audit and brute-force signal.",
      o: ['A JobsService target that deletes challenges older than a retention window (say 30 days)', 'Delete a user’s expired challenges whenever they request a new code', 'Leave it; the table is small'],
      r: 0,
      why: 'It keeps the audit window explicit and bounded rather than tying cleanup to whether a user happens to come back. The second option never cleans up after a user who leaves, which is exactly the account you most want history for.',
    },
    {
      id: 'Q4',
      t: 'OTP_STATIC_DEV must be impossible to inherit into production',
      ctx: "The generator short-circuits to a fixed code when OTP_STATIC_DEV is set — correct for demo:seed, which reads the code from the log. There is nothing stopping that variable from being copied into a production environment file, and if it is, every account shares one sign-in code and the financial gate is open. Now that the code itself comes from the CSPRNG, this is the remaining way to make it predictable.",
      o: ['Refuse to start when OTP_STATIC_DEV is set and NODE_ENV is production', 'Log a loud warning at startup instead', 'Leave it to deployment discipline'],
      r: 0,
      why: 'A warning in a log nobody reads is how this gets to production. Refusing to boot is the one response that cannot be ignored, and it costs a developer nothing because they never set NODE_ENV=production locally.',
    },
  ],
});

answer('otp-storage-2026-12-06', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [0, ''],
});

round({
  id: 'int7-dispute-resolution-2026-12-06',
  title: 'INT-7 — wiring dispute resolution to the engine',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The arbitration buttons name the wrong party on a SELL',
      ctx: "The screen's two controls read 'Force Release … USDT to Buyer' and 'Refund Escrow to Merchant'. The engine does not work that way. RELEASE runs the settlement that would have happened, so it pays the counterparty — the merchant on a SELL, the customer on a BUY. REFUND returns the escrow to whoever escrowed it — the customer on a SELL, the merchant on a BUY. On a SELL both labels therefore name the opposite party, and an operator who reads the button gets the payment backwards. The dispute row already carries `side`, so the party can be derived rather than written.",
      o: [
        'Derive the named party from the order side; keep both controls, their placement and their styling',
        'Leave the list buttons and name the party correctly only inside the confirmation modal',
        'Rename the controls to the engine words — RELEASE and REFUND — and name no party',
      ],
      r: 0,
      why: 'A money button that states who gets paid has to state it correctly on both sides of the book; this is the smallest change that makes it true, and it touches no layout. Option 3 is safe but makes the operator translate the engine vocabulary under time pressure, which is where a wrong click comes from.',
    },
    {
      id: 'Q2',
      t: 'Two of the four outcomes have no control on the screen',
      ctx: "The engine resolves a dispute as RELEASE, REFUND, SPLIT or REFUND_WITH_PENALTY. The confirmed screen offers two buttons. SPLIT pays the counterparty a partial amount and returns the rest; REFUND_WITH_PENALTY returns the escrow and compensates from the defaulting desk's bond. Both are built, tested and reachable by API; neither has a control, and the UI freeze says a missing control is raised rather than invented.",
      o: [
        'Ship INT-7 with the two controls that exist; ask the client for a split/penalty screen as its own slice',
        'Add an amount field and a third and fourth button now',
        'Treat SPLIT and REFUND_WITH_PENALTY as API-only for v1 and say so on the screen',
      ],
      r: 0,
      why: 'A split needs an amount input, a validation story and a preview of what each party receives — that is a screen, not a button, and inventing it inside a wiring slice is exactly what the freeze is meant to stop. Nothing is blocked meanwhile: the two common outcomes are the ones the queue fills with.',
    },
    {
      id: 'Q3',
      t: 'A SUPPORT account would see a button that can only be refused',
      ctx: "Resolution is SUPER_ADMIN only (PRD §9.2) — a support account able to release escrow is the insider-fraud path the split exists to close. SUPPORT can read the dispute queue. If the ruling buttons render for them, every click returns 403.",
      o: [
        'Hide the ruling controls from SUPPORT and show a line saying resolution is SUPER_ADMIN only',
        'Show them disabled, with the reason on hover',
        'Leave them live and surface the engine 403 when it comes back',
      ],
      r: 0,
      why: 'Mirrors the server guard instead of guessing at it, and tells a support agent what to do next — escalate — rather than letting them believe the system is broken. The server stays the authority either way; this only decides what is drawn.',
    },
    {
      id: 'Q4',
      t: 'The dispute card still calls the customer the buyer on a SELL',
      ctx: "Beside the action buttons, the two party cards are headed 'Buyer (Claiming Paid)' and 'Merchant (Escrow Holder)'. On a SELL the customer is the seller and the one holding escrow is the customer, so both headings are wrong there too. Unlike the buttons, these are read-only: the names and ids under them are right, and no money moves from them.",
      o: [
        'Leave the card headings for a copy pass; fix only the controls that move money in INT-7',
        'Make the card headings side-aware in this slice as well',
        'Drop the role words and head the cards with the party names alone',
      ],
      r: 0,
      why: 'Keeps the slice to the defect that can cost money and keeps the diff reviewable. The headings are worth fixing, but they are a copy question across several admin screens, not a wiring one — and the client has the final say on arbitration-desk wording.',
    },
  ],
});

answer('int7-dispute-resolution-2026-12-06', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [0, ''],
});

round({
  id: 'phase1-close-2026-12-06',
  title: 'Closing phase 1 — the merchant screens and the M7 pass',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The merchant earnings screen reports a commission the platform never pays',
      ctx: "MerchantEarningsPage shows 'Total Net Revenue Earned', a '1.50% commission per trade' tier rate and a 'VIP Gold Liquidity Partner' badge, and converts USDT to rupees by multiplying by a hardcoded 91.5 in JavaScript. PRD §6.4 is explicit the other way: the merchant's margin is their own spread, realised in rupees, outside the system — and on a buy the merchant PAYS the platform a fee in USDT. There is no commission figure the engine can produce, and the multiplication breaks the rule that a JavaScript number never holds money.",
      o: [
        'Rebuild the screen on what the engine holds: settled USDT and INR volume, completed trades, and the platform fee the desk paid',
        'Leave the whole screen as a client-side mock with a Demo badge',
        'Show only the completed trade count and drop the money figures entirely',
      ],
      r: 0,
      why: 'The three figures the engine can produce are the ones a liquidity desk actually needs — what I moved, and what it cost me. Keeping the screen on a mock leaves a number on a merchant\'s dashboard that looks like money owed to them and is not, which is the worst of the three outcomes if anyone ever believes it.',
    },
    {
      id: 'Q2',
      t: 'That screen needs a new backend read',
      ctx: "Totals have to be summed by PostgreSQL: the browser may not add money (PRD §5.1), and the merchant's own orders are the only honest source. That means one new route, GET v1/p2p/merchant/stats, scoped to the caller's own assignments. It is a read; it writes nothing, and it adds no table and no migration. The 2026-11-28 mock-only rule bars backend work behind out-of-PRD screens — a merchant earnings view is not one of those, but it is still a route that did not exist.",
      o: [
        'Add the scoped read; it is ordinary M6 "surfaces built out" work',
        'Leave the screen mock until phase 2 and ship phase 1 without it',
        'Reuse GET /p2p/orders and total it in the browser',
      ],
      r: 0,
      why: 'Option 3 is the one that is actually forbidden — it puts money arithmetic in JavaScript. Between the other two, a read scoped to the caller is a small, well-understood addition, and M6\'s done line is "three roles usable end to end"; a merchant who cannot see what they settled does not have that.',
    },
    {
      id: 'Q3',
      t: 'The rate limit is configured and not enforced',
      ctx: "app.module.ts imports ThrottlerModule.forRoot([{ ttl: 60s, limit: 120 }]) and nothing registers ThrottlerGuard, so no route is limited. PRD §13.5 lists OTP rate limiting and API rate limiting in the baseline. Today POST auth/login — which mails a sign-in code — takes unlimited requests, and so does the code-verification route behind it. Enforcing the guard changes behaviour: callers over the line start receiving 429.",
      o: [
        'Enforce the guard globally at 120/min, and put the credential routes (register, login, mfa/begin) on a much tighter named limit of 10/min',
        'Enforce the guard globally at 120/min and leave every route on that one limit',
        'Leave it as it is and rate-limit at the reverse proxy instead',
      ],
      r: 0,
      why: 'A sign-in code route and a balance read do not deserve the same budget: one of them mails something and seeds a brute-force surface. Option 3 is a real pattern, but it moves a PRD baseline requirement into infrastructure nobody has provisioned yet, and the proxy cannot see which route is a credential route.',
    },
    {
      id: 'Q4',
      t: 'Production would serve its own API documentation',
      ctx: "main.ts mounts Swagger at api/docs unconditionally, so a deployed instance publishes every route — including every admin route — to an unauthenticated reader. Its description also still reads 'All monetary operations are simulated', which stopped being true at M1.",
      o: [
        'Mount Swagger only when NODE_ENV is not production, and correct the description',
        'Keep it mounted but behind an admin guard',
        'Leave it; the routes are guarded anyway',
      ],
      r: 0,
      why: 'Guarded routes are not the point — the document is a map of the attack surface, including which admin routes exist and what they take. Option 2 is defensible but it is new auth code on a documentation endpoint, which is effort spent protecting something production does not need at all.',
    },
    {
      id: 'Q5',
      t: 'One part of the definition of done cannot be finished by writing code',
      ctx: "PRD §15.7 requires reconciliation to be clean for seven consecutive days on staging. That is a calendar gate: the job, its drift alert and its tests can all be in place today, and the seven days still have to elapse on a deployed environment. Everything else in §15 is provable by test.",
      o: [
        'Declare phase 1 code-complete, record §15.7 as an open release gate with the key rotation gate, and start the soak when staging is deployed',
        'Hold the phase-1 completion claim until the soak has run',
        'Drop the soak requirement from the definition of done',
      ],
      r: 0,
      why: 'The soak proves the deployment, not the code, and nothing further can be built against it until an environment exists. Recording it beside the Rooter and A1Topup key rotation gate keeps both visible as things that must happen before real money moves, rather than quietly disappearing into a "done" claim.',
    },
  ],
});

answer('phase1-close-2026-12-06', {
  Q1: [1, 'leave the screen mock; the API is built and integrated later'],
  Q2: [0, 'right just build the api we integrate it later.'],
  Q3: [0, ''],
  Q4: [0, ''],
  Q5: [0, ''],
});

round({
  id: 'giftcard-build-r1-2026-12-09',
  title: 'Building the gift card slice — what the live catalog forces us to decide',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'How much of the gift card feature is one slice?',
      ctx: "Phase 1 is code-complete — every plan in docs/superpowers/plans is closed — and the Rooter API answered again today: GET /api/v1/health returns mode DRY_RUN, purchases_paused false, 19 products, sync fresh at 18:02 UTC. The whole feature is six parts: the GIFT_CARD capability and its migration, the cached catalog proxy, the order write with its LOCKED journal, the order state machine (webhook plus polling), the customer screen rewired onto real packs, and the provider-facing admin screen. That is more than one plan can hold honestly.",
      o: [
        'One vertical slice — a customer buys a non-UID voucher end to end: capability, catalog proxy, order, journals, code shown on screen, both the mock and the Rooter adapter. Admin screen and game top-ups are their own slices after it',
        'One plan covering all six parts',
        'Catalog proxy and browse-only first, with no buying at all in this slice',
      ],
      r: 0,
      why: 'The 2026-12-05 rules that are hardest to get right — the USDT debit at a locked rate, LOCKED money that is never auto-refunded on MANUAL_REVIEW, and the adapter that refuses money that will not round-trip — only get exercised when an order actually moves. A browse-only slice proves the easy half and defers every risk. Building all six at once makes a diff nobody can review against the money rules.',
    },
    {
      id: 'Q2',
      t: 'The confirmed screen sells brands the provider does not stock',
      ctx: "GiftCardsModal hardcodes six brands — Amazon Pay, Flipkart Voucher, Google Play, and three more — with invented cashback badges and round denominations (250/500/1000/2000/5000). The live catalog has 19 products in four categories (Entertainment, Food & Dining, Gaming, Shopping) and 'Amazon Pay' is not among them; the nearest is 'Amazon Fresh Gift Cards'. Packs are the provider's, not ours: JioHotstar sells '12 Months', not ₹500. The 2026-12-05 decision already deletes the cashback badges (rule 4) and bars the provider's own label strings from the browser, because a Flipkart pack's label reads '10 ₹9.75 ₹10 -2.5%' and that ₹9.75 is our cost.",
      o: [
        'Drive the modal from the live catalog, keeping the screen\'s layout and visual language — tiles and amounts become whatever the provider actually stocks, with labels we build from face_value and customer_price',
        'Keep the curated six, map each to a catalog product id and hide the other thirteen',
        'Keep the hardcoded brands and amounts and order the nearest pack behind the scenes',
      ],
      r: 0,
      why: 'Option 3 sells a customer something we did not buy. Option 2 throws away stock we are paying to have synced and still breaks the moment the provider adds or drops a brand. The screen is the source of truth for how it looks, which option 1 keeps — what it may not be the source of truth for is which brands exist, because we do not control that.',
    },
    {
      id: 'Q3',
      t: 'Game top-ups need a field the screen does not have, and a UID we do not have',
      ctx: "Two catalog products — BGMI UC Purchase and Free Fire Diamonds — carry requires_uid true with a uid_label. The 2026-12-06 probe proved the UID is verified against the live game even under DRY_RUN: an invented number came back FAILED, INVALID_UID, after 30 seconds — which is after the wallet has been debited and the money locked. GiftCardsModal has no UID input anywhere. The client still owes a real Player UID, and said they wanted one voucher and one top-up verified before DRY_RUN goes off; the voucher half is done.",
      o: [
        'Gift cards only in this slice. The Gaming category is filtered out until a UID entry screen is designed and a real UID arrives',
        'Add a UID field to the existing modal now and ship gaming with it',
        'Show the gaming tiles disabled, with a line saying top-ups are coming',
      ],
      r: 0,
      why: 'A UID is not a text box — it is an identity the customer can get wrong, and getting it wrong costs them a 30-second wait and a refund journal. That screen is the client\'s to approve, and inventing it inside this slice is what the UI freeze exists to stop. Option 3 advertises a date nobody has set.',
    },
    {
      id: 'Q4',
      t: 'What the customer sees when the provider is unwell',
      ctx: "Health today reads accounts_total 5, accounts_healthy 1 — the supply side is one account away from zero, and it has read that way since 2026-12-06. The payload also carries purchases_paused, pause_reason and catalog_sync_stale; each product carries stock_status and out-of-stock pack counts, and each pack carries in_stock. None of that is drawn anywhere today.",
      o: [
        'Out-of-stock packs are not offered at all; a paused or stale provider shows one line on the modal and disables buying',
        'Show everything and let the order come back with the provider\'s own failure reason',
        'Hide the gift card entry point entirely whenever the provider is paused',
      ],
      r: 0,
      why: 'Option 2 charges the ritual — lock the USDT, wait, reverse it — to tell the customer something we already knew before they tapped. Option 3 makes a whole feature vanish from the dashboard with no explanation, which reads as a broken app. The cost of option 1 is one disabled state and one line of copy.',
    },
    {
      id: 'Q5',
      t: 'Who gets GIFT_CARD on day one — carried from 2026-12-05 and still open',
      ctx: "GIFT_CARD and UTILITY enter the capability_key enum in the phase-2 migration; capability.spec.ts currently asserts both are absent, so that test moves with it. The enum is the migration — but the grants are not: role_capability is an ordinary table, so adding MERCHANT later is one row, not a second migration. Staff get neither key; staff do not buy. Per-user DENY already works for a risk hold.",
      o: [
        'CUSTOMER only. Merchant desks get it when someone asks, which costs a row',
        'CUSTOMER and MERCHANT together, as the 2026-12-05 doc first sketched',
      ],
      r: 0,
      why: 'Nothing is cheaper to widen later and nothing is more awkward to narrow. A merchant desk spending its AVAILABLE balance on vouchers is not wrong, but no one has asked for it, and the grant it would need is a single insert whenever they do.',
    },
  ],
});

round({
  id: 'giftcard-inventory-r1-2026-12-09',
  title: 'Round 1 — Our own vault beside the provider catalogue',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The confirmed screen has three tiers; the twist describes two',
      ctx: "AdminGiftCardsPage already ships a full three-tier router — local vault, then the API, then broadcast to OTC merchant desks for manual procurement — with a FORWARDED tab, a manual fulfilment modal and a per-order route trace in admin-store.ts. The 2026-12-05 decision (rule 10) kept the own-inventory and merchant-forward halves Demo-flagged because nobody had asked for them. You have now asked for the vault; you did not mention the merchant desk. Tier 3 is a whole second feature: broadcasting an order to desks, someone accepting it, a human typing a code in, and a customer waiting on all of it.",
      o: [
        'Two tiers. Vault first, provider second, and if neither has it the customer cannot buy it. The FORWARDED and SIMULATOR tabs stay Demo-flagged exactly as they are',
        'All three tiers in this feature, including merchant procurement',
        'Two tiers, and delete the merchant-forward UI so nobody thinks it works',
      ],
      r: 0,
      why: 'Tier 3 turns an instant purchase into an open-ended wait on a human, which needs its own order state, its own customer messaging and its own answer to what happens when no desk picks it up. None of that is implied by what you described. Keeping the tabs on mock costs nothing and keeps the screen you approved intact.',
    },
    {
      id: 'Q2',
      t: 'Nothing on the Add Voucher form says what the card sells for',
      ctx: "The provider hands us customer_price per pack — it computes the margin itself and we charge exactly that (2026-12-05 rule 3). A vault row has no price at all: the Add Voucher modal captures brand, denomination, code, pin and expiry, and that is the whole form. So the moment a customer buys from the vault, the engine has no number to debit. There is also no record of what the card cost us, which is the only thing that makes the vault's margin reportable. Both are missing controls on a confirmed screen, which the UI freeze says I raise rather than invent — this is the raise.",
      o: [
        'The admin types two numbers per batch: what we paid and what it sells for. Face value stays what is printed on the card',
        'One platform setting — a gift card margin in basis points — applied to face value for all own stock, no per-batch pricing',
        'Mirror the provider\'s price for the same brand and denomination, and refuse to stock anything the provider does not already sell',
      ],
      r: 0,
      why: 'Stock is bought in batches at whatever a distributor offered that week, so one global margin either leaves money on the table or prices a batch below cost. Option 3 is worse than it looks: it makes the vault useless for exactly the cards the provider cannot supply, which is the main reason to own a vault. The cost field is what later answers "did the vault make money".',
    },
    {
      id: 'Q3',
      t: 'A vault card and a catalogue product cannot currently be the same thing',
      ctx: "Inventory rows carry brand as free text — 'Amazon Pay', 'Steam Wallet', 'Apple Store'. The live catalogue carries product ids and its own names: product 11 is 'Amazon Fresh Gift Cards', product 3 is 'Steam Wallet Gift Card', and Apple is not stocked at all. Your rule is that a customer sees a brand if the vault has stock OR the catalogue lists it, and that the vault wins — which only works if the engine can tell that two rows mean the same brand. With free text, 'Amazon Pay' and 'amazon pay' are two brands and neither ever matches Rooter.",
      o: [
        'A small admin-managed brand registry: one row per brand, with the catalogue product id on it when there is one. Vault rows pick a brand from the list, never type it',
        'Vault rows must pick an existing catalogue product, so we can only ever stock what Rooter also lists',
        'Keep free text and match on a normalised string',
      ],
      r: 0,
      why: 'Option 2 contradicts the point of the vault — Apple Store is in your mock stock today and Rooter does not sell it. Option 3 means one typo creates a brand that shows up as its own tile on a customer screen. A brand list is a small table and an admin dropdown, and it is also where the logo and category live.',
    },
    {
      id: 'Q4',
      t: 'How a stored code is encrypted — there is no encryption in this codebase today',
      ctx: "Nothing in api/src encrypts anything; the only secrets are environment variables. A voucher code has to come back out readable, so hashing is not available — it must be reversible. platform-settings.ts already states the rule this sits under: a key an admin can read is a key that leaks with an admin account, and no provider key, seed or credential goes in the database.",
      o: [
        'AES-256-GCM in the application. The key lives in the environment or the hosting secret manager, never in system_setting and never on any screen. The ciphertext, nonce and tag sit in the inventory row',
        'pgcrypto inside PostgreSQL, encrypting and decrypting in SQL',
        'A plain text column, protected by database access control alone',
      ],
      r: 0,
      why: 'Option 2 keeps the key in the same database as the data it protects, so one dump carries both and the key also lands in query logs. Option 3 means every database backup, every read-replica and every admin with a psql prompt is a pile of live money. Option 1 is roughly thirty lines of Node crypto and one more environment variable, and it fails closed if the key is missing.',
    },
    {
      id: 'Q5',
      t: 'Whether an admin can read a code that has not been sold yet',
      ctx: "The vault screen puts an eye toggle on every row and reveals the full code and PIN. An unsold code is a bearer instrument: whoever reads it can spend it, and the customer who later buys that card gets a dead one and a complaint nobody can resolve, because a reveal leaves no trace today. PRD §9.4 already requires a typed reason code on every privileged action, and the audit service refuses to record one without it.",
      o: [
        'Reveal is a privileged action: SUPER_ADMIN only, a typed reason, an audit row, and the card is flagged as exposed so a later dispute can see it was read before sale',
        'Write-only vault. Once saved, nobody ever sees more than the last four characters; a bad code is voided and replaced, never read',
        'Reveal freely, as the screen does now',
      ],
      r: 0,
      why: 'Option 2 is the safest and it breaks the ordinary case: an admin who mistypes one character can never check, so the customer finds the error instead. Option 1 keeps the check possible and makes it expensive and visible, which is the same bargain every other privileged action in this system already makes.',
    },
    {
      id: 'Q6',
      t: 'A vault sale does not need the LOCKED step the provider sale needs',
      ctx: "The 2026-12-05 journal (rule 6) was written for an async provider: AVAILABLE to LOCKED when the order is submitted, LOCKED to EXTERNAL plus REVENUE when the provider says COMPLETED, back to AVAILABLE on FAILED. A vault card is already ours and delivery takes no time at all — there is nothing to wait for, and nothing leaves the platform, so EXTERNAL is the wrong account for it.",
      o: [
        'One database transaction: lock the card row (FOR UPDATE SKIP LOCKED so two customers cannot take the same card), post AVAILABLE to REVENUE, mark the card sold, create the order already COMPLETED. All of it or none of it',
        'Put vault orders through the same two-step LOCKED lifecycle anyway, so there is only one state machine to reason about',
      ],
      r: 0,
      why: 'A LOCKED state that is entered and left in the same breath is a state nothing can ever observe, and it invites a crash between the two steps that leaves a customer\'s money held against a card already marked sold. The two sources genuinely differ: one is a promise from a third party, the other is a row we already own.',
    },
    {
      id: 'Q7',
      t: 'The rupees we spend buying stock never touch the ledger',
      ctx: "Buying 500 Amazon cards from a distributor happens off-platform, in rupees, from a company bank account. The ledger only ever sees the customer\'s USDT. So from the ledger\'s point of view the entire sale price is revenue and the real margin is invisible, which is exactly the number the vault exists to earn.",
      o: [
        'The ledger stays out of it. The cost sits on the inventory row as metadata and margin is a report, not a journal',
        'Add a cost-of-goods account and post a second, non-cash journal at the moment of sale',
        'Record no cost anywhere',
      ],
      r: 0,
      why: 'The ledger is the truth about USDT that exists (PRD §5.1); rupees spent at a distributor are not platform money, and a journal invented for them would be fiction sitting in the one place that must never contain any. The report answers the business question without putting a fake entry in the books.',
    },
    {
      id: 'Q8',
      t: 'How many cards an admin loads at once, and who is allowed to',
      ctx: "The Add Voucher modal takes one card: one code, one pin, one expiry, one submit. Distributors sell in hundreds, and a human retyping 200 codes will transpose some of them — and a transposed code is only discovered by the customer who bought it. Separately, PRD §9.2 says SUPPORT reads everything and moves no money; unsold stock is money.",
      o: [
        'SUPER_ADMIN only. Single entry now, exactly as the screen is drawn; bulk paste or CSV becomes its own slice once the single path is proven',
        'SUPER_ADMIN only, with bulk paste in this slice — many codes at once, validated line by line, with a report of which lines were rejected',
        'SUPPORT may load stock; only SUPER_ADMIN may void or reveal it',
      ],
      r: 1,
      why: 'If the realistic batch is twenty cards for a pilot, option 1 is right and bulk is a waste. If it is two hundred, single entry guarantees typos and the vault gets abandoned within a week. I lean to option 2 because a validated paste is a day of work and a mistyped bearer code is a customer complaint with no clean resolution — but tell me the batch size you actually expect and that decides it.',
    },
    {
      id: 'Q9',
      t: 'Nothing stops the engine selling a card that expires next week',
      ctx: "Inventory rows carry an expiry date and nothing reads it. A customer who buys a ₹1,000 Swiggy card on the last day of its validity has effectively been sold nothing, and unsold stock that quietly expires is money written off with no warning to anyone.",
      o: [
        'Refuse to sell a card with fewer than N days left — N a platform setting, default 30 — and surface expiring stock on the admin screen before it dies',
        'Sell anything not yet expired, and show the customer the expiry date clearly before they pay',
        'Ignore expiry; the date is for the admin to watch',
      ],
      r: 0,
      why: 'The buffer protects both sides of the same mistake: the customer never receives a card they cannot realistically use, and the admin sees stock going stale while there is still time to sell it. The number belongs in platform settings with bounds, like every other tunable in that registry.',
    },
    {
      id: 'Q10',
      t: 'Where the customer reads the code afterwards — and who else can',
      ctx: "Two screens are involved. The buy modal shows the code and PIN once, with a Copy button, and forgets it when the customer taps Done. The Purchased Vouchers screen at /customer/gift-cards/orders then lists every past voucher with its code and PIN in plain text, permanently, with no re-authentication — so anyone holding an unlocked phone reads every code that account ever bought. Your rule that the code appears only after a completed transaction is already satisfied by both; what neither answers is what happens on the hundredth day.",
      o: [
        'History lists orders with the code masked and a reveal button per order; revealing calls a scoped read that decrypts that one order for that one owner',
        'Render them all in plain text as the screen does today',
        'Show the code once at purchase and never again — the customer is told to save it',
      ],
      r: 0,
      why: 'Option 3 loses a real customer their money the first time a modal closes early. Option 2 turns the order history into a wallet with no lock on it. A reveal per order is the same gesture the screen already has for the admin vault, and it keeps the decrypted code out of a list response that something could cache or log.',
    },
  ],
});

answer('giftcard-inventory-r1-2026-12-09', {
  Q1: [0, 'explain this question'],
  Q2: [0, ''],
  Q3: [0, 'what is a vault card and a row? first I want to understand what we have related to gift card, vault and voucher, and how it differs from our idea of gift card and voucher top-up'],
  Q4: [0, ''],
  Q5: [0, ''],
  Q6: [0, ''],
  Q7: [0, 'but when they purchase the card they pay the USDT equivalent only. eg: a ₹100 Amazon GC shows 100/104.3 = 0.96 USDT'],
  Q8: [1, ''],
  Q9: [0, 'non-expiring cards too, and the system should sell the earliest-expiring card first, before it crosses the threshold, to clear stock'],
  Q10: [0, ''],
});

round({
  id: 'giftcard-inventory-r2-2026-12-10',
  title: 'Round 2 — Pricing the vault, and the risks of owning stock',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'What rupee number a vault card shows the customer',
      ctx: "Your worked example prices a ₹100 Amazon card at ₹100 — face value. Round 1 Q2 has the admin typing a sell price per batch. Those are only the same thing if the sell price is always face value. It matters because Rooter prices below face: a ₹10 Flipkart pack sells at ₹9.75 before margin. If our vault sells the same card at ₹100 while Rooter sells it at ₹98.50, our own stock is the expensive option on our own screen.",
      o: [
        'The admin types a sell price per batch, defaulting to face value, bounded: never above face, never below what we paid. Most batches will just be face value',
        'Face value always. The admin records only what we paid, and the margin is face minus cost',
        'Mirror the provider\'s customer_price for that brand and denomination, and for brands the provider does not list, use face value',
      ],
      r: 0,
      why: 'Option 2 matches your example but hands the provider the cheaper tile for every brand we both carry, which is most of them. Option 3 cannot price the brands the vault exists for — Apple Store is in your own mock stock and Rooter does not sell it. A bounded default of face value gives you option 2 for free on the day and room to undercut when a batch was bought well.',
    },
    {
      id: 'Q2',
      t: 'The same brand in both places, at two different prices',
      ctx: "Once the brand registry lands, the engine can tell that our Flipkart ₹500 and Rooter's Flipkart ₹500 are the same thing. The customer sees one tile. Behind it are two prices that will rarely match, and the vault runs out — so a customer who paid one price on Tuesday sees another on Thursday, with no explanation, because 2026-12-05 rule 1 says the UI never knows which source is behind it.",
      o: [
        'Where the provider lists the brand, the provider\'s price is the price, full stop. The vault still fulfils first and simply earns more or less on that sale. The admin\'s sell price only applies to brands the provider does not carry',
        'Vault price while we have stock, provider price once it runs out. The number on the tile moves when stock moves',
        'Show the cheaper of the two',
      ],
      r: 0,
      why: 'Option 2 makes our stock level visible as a price change and means a customer can be quoted two prices for one card in a day. Option 3 is the same problem with extra steps. Option 1 gives one stable price per card, keeps rule 1 honest, and puts the consequence of a badly bought batch where it belongs — on our margin, not on the customer\'s screen.',
    },
    {
      id: 'Q3',
      t: 'Which exchange rate the 104.3 in your example is',
      ctx: "Platform settings already hold rate.markupBps (default 300, so 3% per side), rate.maxDeviationBps and quote.ttlSeconds (90s), and they exist for P2P. A gift card sale does not need that markup for the same reason: on a provider card the margin is already inside customer_price, and on a vault card the margin is face minus what we paid. Charging 3% on top would be charging twice. Separately, the tile shows 0.96 USDT before the customer taps buy, and the rate moves between the two moments.",
      o: [
        'Its own setting, giftcard.markupBps, defaulting to 0 — so today the customer pays the plain feed rate, and the business has one knob if it ever wants more. The rate is locked when the order is submitted, not when the tile is drawn, and the locked rate is written on the order row',
        'Use the same rate.markupBps as P2P, so there is one pricing path across the platform',
        'The raw feed rate, with no setting and no knob',
      ],
      r: 0,
      why: 'Option 2 silently adds 3% to every gift card, which is a price change nobody decided. Option 3 is right today and leaves no way to change it without a migration. Locking at submit rather than at display is the same rule the P2P quote already follows — a rate frozen when a screen rendered is a free option for anyone who leaves the tab open.',
    },
    {
      id: 'Q4',
      t: 'Whether the customer is ever told how much stock we have',
      ctx: "The vault knows it holds three ₹500 Flipkart cards. The provider reports in_stock per pack and nothing more. Showing depth is a choice with consequences in both directions: it creates urgency, and it tells anyone watching how thin our float is and when a competitor could drain it.",
      o: [
        'Never. A denomination is offered or it is not. Nothing on the customer screen distinguishes a card we own from one the provider will issue',
        'A low-stock nudge under five — "only 2 left" — and nothing above that',
        'Exact counts, as an honest marketplace would',
      ],
      r: 0,
      why: 'Depth is a number we would then have to honour: showing "2 left" and failing the second buyer because one was reserved mid-checkout is worse than showing nothing. It also leaks the one thing rule 1 is trying to hide — which source is behind the tile — because the provider has no depth to show.',
    },
    {
      id: 'Q5',
      t: 'A code we sold that turns out to be dead',
      ctx: "This is the risk that comes with owning stock rather than renting it. A vault sale is one atomic transaction: the money is already in REVENUE, the card is marked sold, the code is on the customer's screen. If that code does not work — mistyped on entry, already spent by whoever revealed it, or a dud from the distributor — there is no path back today. PRD §5.1 is explicit that an admin correction is a compensating journal entry like any other movement, never a balance write.",
      o: [
        'Support voids the dead card and delivers the next matching card from the vault — an audit row, no money movement, because the customer already paid for what they are finally getting. If no stock matches, a compensating journal refunds the USDT at the rate frozen on the original order',
        'Always refund in USDT at the original rate; never replace',
        'All sales final once the code is revealed',
      ],
      r: 0,
      why: 'A replacement gives the customer the thing they wanted and keeps the ledger still, which is the cleanest outcome available. A refund at today\'s rate would hand them more or less USDT than they paid, so the original rate is the only honest one — the same reasoning rule 6 already applies to a FAILED provider order. Option 3 is how a platform earns a chargeback.',
    },
    {
      id: 'Q6',
      t: 'What happens the day the encryption key changes',
      ctx: "Round 1 settled on AES-256-GCM with the key in the hosting secret manager. That key then becomes the single thing standing between us and every unsold card in the vault plus every code any customer ever bought. If it is lost, that is real money destroyed with no recovery; and the 2026-12-05 release gate already requires provider secrets to be rotated before go-live, so a rotation is coming regardless.",
      o: [
        'Every encrypted row carries a key id. A new key can be introduced while the old one still decrypts older rows, and rows migrate in the background. Costs one small column now',
        'One key for the life of the system, with backing it up recorded as a release gate beside the provider key rotation',
        'Do not plan for it',
      ],
      r: 0,
      why: 'A key id is an integer column and a lookup; retro-fitting one onto a vault full of live ciphertext is a migration you have to run while the thing is earning. Option 2 is not really a decision to keep one key — it is a decision that the first rotation will be an outage.',
    },
    {
      id: 'Q7',
      t: 'Whether a support account sees what we paid for the stock',
      ctx: "PRD §9.2 says SUPPORT reads everything and moves no money, and it was written about customer and order data. The vault adds a category that did not exist when that line was drafted: our purchase cost, our per-batch margin and the vault's profitability. Support agents need stock levels and order outcomes to answer tickets; none of their work needs the cost column. The same question covers the provider side, where 2026-12-05 rule 3 already strips rooter_payable_price and margin_percent before anything reaches a browser.",
      o: [
        'Cost, margin and vault profitability are SUPER_ADMIN only. SUPPORT sees brands, stock levels, expiry and order outcomes, and no money-in figures',
        'SUPPORT reads everything, exactly as §9.2 reads today',
        'No restriction inside the admin panel at all',
      ],
      r: 0,
      why: 'What we pay a distributor is commercial information with no bearing on any ticket a support agent will ever work. Narrowing it costs one guard on one read and keeps the cost book inside the same boundary the provider rule already draws.',
    },
  ],
});

answer('giftcard-inventory-r2-2026-12-10', {
  Q1: [0, ''],
  Q2: [1, 'vault price while stock lasts, provider price after — overrides the recommendation'],
  Q3: [0, ''],
  Q4: [0, ''],
  Q5: [0, ''],
  Q6: [0, ''],
  Q7: [0, ''],
});

round({
  id: 'giftcard-inventory-r3-2026-12-10',
  title: 'Round 3 — What follows from the price following the stock',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Vault-first now means the customer pays more whenever we have stock',
      ctx: "Three settled answers now point at each other. Round 1 Q1: the vault is always tried first. Round 2 Q1: a vault card defaults to face value. Round 2 Q2: the tile shows the price of whichever source serves it. Rooter sells below face — a ₹10 Flipkart pack goes out at ₹9.75 before its 1% margin. So for every brand we both carry, holding stock makes our own screen more expensive, and the router deliberately sends the customer to the dearer of the two. Nobody chose that; it fell out of three separate choices.",
      o: [
        'Keep vault-first, and bound the sell price: where the provider lists the same brand and denomination, our price may not exceed the provider\'s. The admin is told at save time if a batch breaks the bound',
        'Route to whichever source is cheaper for the customer, so stock clears more slowly but nobody ever overpays',
        'Keep vault-first unconditionally. We bought the stock, we sell the stock, and our price is our price',
      ],
      r: 0,
      why: 'The reason to hold stock is to clear it, so option 2 fights the purpose of the vault. Option 3 means a customer who happens to arrive while we hold stock pays a penalty they can never see. The bound keeps the router simple and makes the dearer-tile case impossible rather than unlikely — and it is a check at save time, where an admin can still do something about it.',
    },
    {
      id: 'Q2',
      t: 'The price the customer tapped is not always the price they are charged',
      ctx: "Round 2 Q3 locks the rate at submit, not at display, which is right — but the rupee price can now move too, because the last vault card can be taken by someone else between the tile rendering and the tap. So two numbers can shift under the customer: the USDT figure from a rate tick, and the rupee figure from a source switch. p2p_quote already handles this for trading with an immutable snapshot and an expiry; its comment reads 'the snapshot is law'.",
      o: [
        'The buy request carries the price the customer was shown. If the engine computes a different one, nothing is charged — the customer gets a short "the price changed" screen with the new figure and taps once more',
        'Charge the engine\'s price. The customer agreed to buy a ₹100 Flipkart card, not to a particular USDT figure',
        'Issue a real gift card quote like p2p_quote — a row with an expiry that reserves the vault card for ninety seconds',
      ],
      r: 0,
      why: 'Option 3 lets anyone empty the vault by opening tiles, because a reservation costs the holder nothing. Option 2 is how a customer ends up debited more than the screen promised and tells people the app steals. Option 1 needs no new table and no reservation: the client echoes back what it drew, and a mismatch becomes one extra tap instead of a complaint.',
    },
    {
      id: 'Q3',
      t: 'Whether a card an admin has read can still be sold',
      ctx: "Round 1 Q5 lets a SUPER_ADMIN reveal an unsold code with a reason and an audit row, and flags the card as exposed. What the flag does was left open. The honest case for revealing is checking a code that was typed wrong; the dishonest case is reading it in order to spend it, and from the vault's point of view the two look identical.",
      o: [
        'Exposed is a flag, not a block. The card still sells, the flag shows on the vault row and attaches to the order, so a dead-code complaint about that card starts with who read it and why',
        'An exposed card is quarantined and cannot be sold until a second SUPER_ADMIN clears it',
        'Exposed cards sell normally and the flag is internal only',
      ],
      r: 0,
      why: 'Quarantine punishes the legitimate reason for revealing — an admin checking a typo would have to find a second admin to undo their own check — and most installations will not have a second SUPER_ADMIN awake. The flag plus the round 2 Q5 replacement path handles the abuse case after the fact, which is the only point at which anyone can tell the two cases apart.',
    },
    {
      id: 'Q4',
      t: 'The vault earns a margin and no screen reports it',
      ctx: "Round 1 Q7 made the margin a report rather than a journal, and round 2 Q7 made it SUPER_ADMIN-only. Neither says where it is drawn. The confirmed admin screen has five tabs — INVENTORY, ROUTER, FORWARDED, SIMULATOR, LOGS — and none of them shows money we made; the inventory list shows brand, denomination, code, status and expiry. This is a missing surface on a confirmed screen, so it is raised rather than invented.",
      o: [
        'Three more columns on the existing INVENTORY tab — paid, sells for, margin — plus a totals strip above the list, visible to SUPER_ADMIN only. No new tab',
        'A sixth tab, a proper vault P&L: margin by brand, by batch and by month, with stock ageing',
        'No screen. The figures are on the API and exported when someone asks',
      ],
      r: 0,
      why: 'The data is per card, which is exactly what the inventory list already is, so columns put the answer where the question gets asked. A full P&L tab is a reporting feature with its own date ranges and aggregates, and worth building once someone has actually run the vault for a quarter and knows which cut of it they look at.',
    },
    {
      id: 'Q5',
      t: 'Encryption makes it impossible to notice the same code twice',
      ctx: "A SUPER_ADMIN pastes two hundred codes, the request times out halfway, and they paste the same list again. Normally a unique index catches that — but AES-GCM uses a fresh nonce per encryption, so the same code encrypted twice produces two different ciphertexts, and the database cannot see they match. Decrypting the whole vault on every insert to compare is not an option at any real size. The same blindness hides a distributor selling us a code we already own.",
      o: [
        'Store a keyed fingerprint beside the ciphertext — HMAC-SHA256 of the code, one more secret from the same manager — with a unique index on it. Identical codes collide and are rejected line by line, and the fingerprint reveals nothing about the code itself',
        'No duplicate detection. A paste that runs twice creates two rows and the second one simply never sells, because the first is sold and gone',
        'Decrypt and compare on insert',
      ],
      r: 0,
      why: 'Option 2 sounds harmless and is not: the duplicate sells to a second customer, who gets a code the first customer already spent — the exact dead-code case round 2 Q5 exists to clean up, manufactured by us. A plain SHA-256 would also work but lets anyone with the database test guesses against it; an HMAC does not, and it is the same cost.',
    },
  ],
});

answer('giftcard-inventory-r3-2026-12-10', {
  Q1: [0, 'a vault card defaulting to face value is the mistake'],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [0, ''],
  Q5: [0, ''],
});

round({
  id: 'giftcard-inventory-r4-2026-12-10',
  title: 'Round 4 — The last of the vault: price default, returns, voiding, and who gets told',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'If face value is the wrong default, what should the sell price start at',
      ctx: "You called the face value default the mistake, and it is: it is the reason the vault came out dearer than the provider on every shared brand. The bound from round 3 stops the bad case, but a bound is not a default — the Add Voucher form still has to put a number in that box before the admin changes it. Rooter's customer_price for the same brand and denomination is a number we already hold, refreshed hourly, and it is by definition inside the bound.",
      o: [
        'The provider\'s customer_price for that brand and denomination, where the provider carries it. Face value only for brands the provider does not sell, like Apple Store. The admin may lower it, never raise it above the bound',
        'No default at all. The admin types a sell price for every batch and the form will not save without one',
        'Cost plus a margin percentage from platform settings, so one number governs the whole vault',
      ],
      r: 0,
      why: 'This also quietly repairs your round 2 Q2 choice: if our default price equals the provider\'s, the tile stops moving when stock runs out in the ordinary case, and only moves for a batch somebody deliberately priced lower. Option 2 makes a two hundred line paste into two hundred decisions. Option 3 ignores that the provider\'s own price already moves, so a fixed margin drifts away from the market within a week.',
    },
    {
      id: 'Q2',
      t: 'A customer who simply bought the wrong card',
      ctx: "Round 2 Q5 covers a code that does not work. This is the other case: the code is perfectly good and the customer wanted Swiggy, not Zomato. The code is already on their screen, and a revealed code cannot be un-revealed or resold — whoever saw it can spend it. Rooter has no return path either; its orders go PENDING, PROCESSING, COMPLETED or FAILED, and a COMPLETED order with a code on it is final.",
      o: [
        'No returns. Revealing the code completes the sale, and the buy screen says so plainly before the customer pays',
        'A short window — fifteen minutes — in which an unrevealed order can be cancelled for a full refund at the original rate, after which it is final',
        'Support may refund at their discretion with a reason code and a compensating journal',
      ],
      r: 0,
      why: 'Option 2 only works if we can prove the code was never seen, and we cannot: round 1 Q10 shows it on the success screen the moment the order completes, so by the time anyone could cancel, it has been displayed. Option 3 puts an unbounded money decision in a support agent\'s hands for a case where we have definitively lost the asset. The honest answer is a clear line on the screen before the money moves.',
    },
    {
      id: 'Q3',
      t: 'The trash icon on every vault row',
      ctx: "The confirmed inventory list has a delete button wired to deleteInventoryItem, which removes the row outright. Two different things are behind that one icon. Deleting an unsold card destroys an asset we paid for and leaves no trace of what was destroyed. Deleting a sold one is worse: round 1 Q10 lets a customer reveal their code from order history months later, and that code lives in the vault row the order points at.",
      o: [
        'Sold rows can never be removed, by anyone — the customer\'s code lives there. Unsold rows are voided, not deleted: a typed reason, an audit row, the card marked VOID and kept out of every sale',
        'Hard delete for unsold rows, with an audit row recording the brand, denomination and fingerprint but not the code',
        'Keep the current behaviour and delete the row',
      ],
      r: 0,
      why: 'Void keeps the one thing a dispute will ask for — what was in the vault, and who removed it — and it costs a status value we already need for expired stock. Hard delete means a distributor dispute about a batch is unanswerable six weeks later, and the current behaviour can silently delete a customer\'s own voucher out from under their order history.',
    },
    {
      id: 'Q4',
      t: 'Who finds out the vault is empty, and what a delivery email may contain',
      ctx: "The notification table is per user — one row per recipient, in-app always, email optional — and there is no role broadcast, so telling every SUPER_ADMIN means one row each. Low stock is the vault's main operational failure: nothing breaks, the brand just quietly stops appearing and nobody notices until sales drop. Separately, the customer gets a notification when their order completes, and that notification must never carry the code: email is not a channel we control once it has left, and round 1 Q10 just built a reveal screen precisely so the code stays behind an authenticated read.",
      o: [
        'Both. A per-brand low-stock threshold the admin sets, firing one in-app notification to each SUPER_ADMIN when a brand crosses it; and a delivery notification to the customer that says the card is ready and links to it, never containing the code or PIN',
        'The customer notification only. Stock is something an admin checks when they open the screen',
        'Neither; the vault screen shows stock levels and the success screen shows the code',
      ],
      r: 0,
      why: 'A vault nobody restocks is a vault that degrades into the provider path without anyone deciding that, which is the slow failure worth spending one notification on. The threshold is per brand because five Apple cards is low and five Amazon cards is nothing. The code staying out of email is not really a choice — it is the same reasoning that put it behind encryption in the first place.',
    },
  ],
});

answer('giftcard-inventory-r4-2026-12-10', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, 'make them soft deleted'],
  Q4: [0, ''],
});

round({
  id: 'giftcard-inventory-r5-2026-12-10',
  title: 'Round 5 — Three gaps the screens and the provider left behind',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The provider vanished today, and the vault is now a resilience story',
      ctx: "Yesterday the Rooter API answered every probe. Today the same hostname returns Railway's own 404, 'Application not found' — that is the platform saying no deployment is listening there, not the app reporting an error. It has been down for every retry. 2026-12-05 rule 7 caches the catalogue for about sixty seconds and leans on the provider's own sync_status.is_stale to report freshness; neither covers the provider simply not existing, and after sixty seconds our cache is empty. With two tiers and the vault first, a provider outage means our own stock keeps selling and every provider-only brand disappears from the screen mid-session.",
      o: [
        'Serve the last good catalogue for a grace period — thirty minutes — while buying from the provider is disabled, then drop provider brands from the screen entirely. Vault brands are unaffected throughout. The admin screen shows the provider as unreachable from the first failed fetch',
        'Drop provider brands the moment one fetch fails. Only what we own stays buyable',
        'Keep serving the cached catalogue indefinitely and let the order fail when someone buys',
      ],
      r: 0,
      why: 'Option 3 takes the customer\'s money to a LOCKED state against a provider that cannot be reached, which is the worst outcome available. Option 2 makes a thirty second blip empty the shop. A grace period where browsing survives and buying does not keeps the catalogue honest without either lying or flickering — and today is the argument for building the mock adapter first, because the provider being gone cannot be allowed to stop development.',
    },
    {
      id: 'Q2',
      t: 'Nineteen brands and no artwork anywhere',
      ctx: "The catalogue payload carries product_id, keyword, name, category, stock and pricing fields and nothing else — no image, no logo, no colour. The screens invent their own: GiftHub picks an emoji per brand, GiftCardsModal hardcodes a Tailwind colour pair per brand. Neither covers a brand the provider adds next month, and the vault adds brands the provider has never heard of. Brand logos are also trademarks, which makes 'just fetch them' a question with a legal edge rather than a technical one.",
      o: [
        'The brand registry owns the look: each brand row carries a category and a colour, and an optional logo URL left empty for now. A brand with no logo renders its initial on its colour, which is what a new brand gets automatically',
        'Upload a logo image per brand in the admin panel, stored by us',
        'Keep the hardcoded emoji and colours per brand in the frontend',
      ],
      r: 0,
      why: 'Option 3 means a brand added to the catalogue at the provider shows up on a customer screen with no identity at all, or does not show up until someone ships frontend code. Option 2 is file upload, storage and a moderation surface for what is at most nineteen pictures — worth doing when the client sends an approved logo pack, not before. A coloured initial is never broken and never infringes anything.',
    },
    {
      id: 'Q3',
      t: 'The ROUTER tab has an input box for the provider API key',
      ctx: "The confirmed admin screen's ROUTER tab exposes providerName, endpoint, apiKey, timeoutMs and autoRetryCount as editable fields, seeded with 'live_qwik_992109841289_prod'. platform-settings.ts already forbids exactly this: no provider key, seed or credential appears in the settings registry or in system_setting, because a key an admin can read is a key that leaks with an admin account. An editable endpoint is the same problem wearing a different hat — anyone who can retype it can point our orders at a server they control. 2026-12-05 rule 10 says this screen becomes provider-facing, but it did not say what happens to these fields.",
      o: [
        'The endpoint and key leave the screen and become environment configuration. The tab keeps timeout and retry, and gains what rule 10 named: the provider\'s margin, pause and resume, trigger a sync, resolve a MANUAL_REVIEW — plus the reachability state from Q1',
        'Keep them visible but read-only, with the key masked to its last four characters',
        'Leave the tab as drawn and store both in the database',
      ],
      r: 0,
      why: 'Option 3 is the one the existing rule was written to prevent, and it also means a database dump hands over the ability to spend. Option 2 looks harmless and still puts the production endpoint on a screen, where it is one support screenshot away from public — and a masked key invites someone to try editing it. What the tab loses in fields it more than gains in controls that actually do something.',
    },
  ],
});

answer('giftcard-inventory-r5-2026-12-10', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, ''],
});

answer('giftcard-build-r1-2026-12-09', {
  Q1: [0, ''],
  Q2: [0, 'show all gift cards grouped by the category we get from the catalogue, and from the inventory where available'],
  Q3: [1, 'we have a real UID — you can build this'],
  Q4: [0, ''],
  Q5: [0, ''],
});

round({
  id: 'giftcard-build-r2-2026-12-10',
  title: 'Round 2 — Redrawing the slice, now that top-ups and the vault are both in',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Two of your answers describe different first slices',
      ctx: "Round 1 Q1 picked a single vertical slice: a customer buys a non-UID voucher end to end, with the admin screen and game top-ups explicitly left as later slices. Round 1 Q3 then put game top-ups in now. Meanwhile the five vault rounds added an entire admin surface — brand registry, encryption with key rotation, bulk paste, reveal with audit, margin columns, low-stock alerts, a rebuilt ROUTER tab — none of which fits inside a slice that was defined as having no admin screen. The order is partly forced: the vault cannot be built before the catalogue exists, because a vault card's price defaults to the provider's price for the same brand.",
      o: [
        'Three slices. One: the provider path end to end — capability, catalogue proxy, customer screen on real packs, order, journals, mock and Rooter adapters. Two: game top-ups, which extend that same path with a UID. Three: the vault, with everything the five rounds settled. Each one ships on its own',
        'Three slices in a different order: provider path, then the vault, then top-ups last',
        'Two slices: the provider path and the vault together, then top-ups',
      ],
      r: 0,
      why: 'Top-ups are a field, a confirmation step and a different failure path on a road that already exists — days. The vault is a new table, a new secret, a new encryption scheme and six admin surfaces — weeks. Doing the small one second also closes a gate you already have: the client asked for one voucher and one top-up verified before DRY_RUN is switched off, and the voucher half is done.',
    },
    {
      id: 'Q2',
      t: 'The real UID — which game, and can we have it',
      ctx: "You said we have a real UID. I do not have it, and I cannot ask Rooter whether it is valid today: the API has been returning 'Application not found' on every path since this morning. The UID is checked against the live game during order creation, not before it — there is no validate endpoint on the provider's OpenAPI surface — so the only proof a UID works is a real order reaching COMPLETED. Rooter stocks two UID products: BGMI UC Purchase and Free Fire Diamonds.",
      o: [
        'Build the whole UID path against the mock adapter now, and verify against Rooter the moment it is reachable again. Send me the UID and which of the two games it belongs to, and it goes in the manual testing doc, not in the repository',
        'Do not start the top-up slice until the provider is back and the UID is in hand',
        'Build it and ship it without ever verifying a real top-up',
      ],
      r: 0,
      why: 'The mock adapter already has to fake every order state including a UID failure, so the work is real work whether or not the provider is up. Option 3 would ship the one path in this feature that cannot be undone — a top-up sent to a stranger\'s account is simply gone.',
    },
    {
      id: 'Q3',
      t: 'What protects a customer from typing the wrong player ID',
      ctx: "An invented UID came back FAILED with INVALID_UID after thirty seconds, which is the good case — the money reverses. The bad case is a UID that is valid and belongs to someone else: the order completes, a stranger's account is credited, and nothing can be recovered. There is no verification endpoint to call before taking payment, and the catalogue gives us only a uid_label per product to put beside the box.",
      o: [
        'A confirmation step: after typing, the UID is shown back on its own in large text with one line saying a top-up sent to the wrong ID cannot be refunded, and the customer confirms before paying. The last UID used per game is remembered and offered',
        'A single input field on the existing modal, as drawn',
        'Ask the customer to type the UID twice and compare',
      ],
      r: 0,
      why: 'Typing twice catches a slip and not a misremembered ID, and people paste into both boxes anyway. A confirmation screen is the only honest protection available when the provider will not tell us whether an ID exists until after we have charged for it — and remembering the last ID means the regular customer stops retyping it, which is where most mistakes come from.',
    },
    {
      id: 'Q4',
      t: 'Gaming currently means two completely different purchases',
      ctx: "You asked for the customer screen grouped by the categories the catalogue gives us: Entertainment, Food & Dining, Gaming and Shopping. With top-ups in the slice, Gaming now holds both kinds — Steam, Google Play and Razer hand over a code, while BGMI and Free Fire ask for a player ID and credit an account. Same category, same tile shape, two different checkouts and two different refund stories. The catalogue tells them apart reliably with requires_uid and is_topup_mode.",
      o: [
        'Split them on the screen: Gaming keeps the code-based cards, and top-ups get their own group, derived from the provider\'s own requires_uid flag rather than invented',
        'Keep the four categories exactly as the catalogue gives them, and let the checkout branch when the customer taps a top-up tile',
        'Group by what the customer gets — a code or an account credit — across all categories',
      ],
      r: 0,
      why: 'A customer who tapped a tile in Gaming expecting a code and met a player ID form has been surprised at the worst moment. The split is not invented — it is a field the provider already publishes, and it keeps your rule that categories come from the catalogue rather than from us.',
    },
    {
      id: 'Q5',
      t: 'Whether a top-up is the same capability as a gift card',
      ctx: "2026-12-05 put GIFT_CARD and UTILITY into the capability enum, UTILITY being for recharge. A game top-up is neither: it is not a voucher and it is not a bill. It is also the riskiest thing in this feature — irreversible, credited to an account we cannot verify, and the obvious target if someone is testing stolen funds. Capability keys are the lever the platform already has for that: per-user DENY is built and works, but only at the granularity of a key.",
      o: [
        'A third key, GAME_TOPUP, added in the same phase-2 migration. Granted to CUSTOMER alongside GIFT_CARD, and deniable on its own so a risk hold can stop top-ups without closing the whole store',
        'GIFT_CARD covers both. One key for the store',
        'Put top-ups under UTILITY',
      ],
      r: 0,
      why: 'One enum value now costs nothing — the migration is being written anyway — and the alternative is a migration later, at the exact moment someone urgently needs to stop top-ups for one account without taking their vouchers away. Option 3 would mean the first recharge grant silently switches top-ups on for everybody.',
    },
  ],
});

answer('giftcard-build-r2-2026-12-10', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [0, ''],
  Q5: [1, 'one key for the store — a risk hold on top-ups also stops vouchers'],
});

round({
  id: 'giftcard-build-r3-2026-12-10',
  title: 'Round 3 — Two things slice one cannot ship without',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Slice one can trap a customer\'s money with no way to release it',
      ctx: "Slice one was defined as having no admin screen. But 2026-12-05 rule 6 says that when the provider returns MANUAL_REVIEW the customer's USDT stays in LOCKED — shown as held, never auto-refunded — until an admin resolves it through the provider's resolve endpoint, POST /api/v1/admin/orders/{id}/resolve. So the first slice can produce held money that nothing in the first slice can release. Rule 10 puts that control on the admin gift-card screen, which is slice three.",
      o: [
        'Slice one carries the minimum: a list of orders sitting in MANUAL_REVIEW and a resolve action on each, plus a notification to SUPER_ADMIN when one appears. Nothing else admin-side moves forward',
        'Slice one ships without it. A held order is resolved by hand through the API until slice three arrives',
        'Treat MANUAL_REVIEW as a failure and reverse the money automatically',
      ],
      r: 0,
      why: 'Option 3 contradicts rule 6 for a good reason — the provider may still deliver that card, and refunding a customer who then receives it pays twice. Option 2 means the first production incident is answered by somebody with a curl command and a secret, with no audit row and no reason code, which is the opposite of how every other privileged action in this system works. One list and one button is small, and without it the slice is not honestly shippable.',
    },
    {
      id: 'Q2',
      t: 'Nineteen brands need a colour before the vault exists',
      ctx: "The brand registry was settled in the vault rounds: it owns each brand's category and colour, and renders an initial on that colour until logos arrive. But the customer screen lands in slice one, and the catalogue carries no artwork at all — so slice one needs colours for nineteen brands while slice three is where the registry and its admin screen were placed. The only reason the registry has to exist is a brand the catalogue does not know about, and in slice one there are none.",
      o: [
        'Slice one derives each brand\'s colour from its name, deterministically, from a fixed palette — no table, no admin screen, and the same brand always gets the same colour. The registry arrives with the vault, when a brand the catalogue has never heard of finally needs a row',
        'Build the brand registry in slice one, seeded from the catalogue, and add the vault\'s link to it in slice three',
        'Hardcode the nineteen brands and their colours in the frontend, as the screens do today',
      ],
      r: 0,
      why: 'A registry in slice one means an admin surface in a slice defined as not having one, to hold rows that are a copy of the catalogue. Option 3 means a brand the provider adds next month appears with no identity until somebody ships frontend code. A hash into a fixed palette is stable, needs nothing, and is thrown away the day the registry genuinely has something to store.',
    },
  ],
});

answer('giftcard-build-r3-2026-12-10', {
  Q1: [0, ''],
  Q2: [0, 'fetch the colour and the logo from the internet, save them in a folder in the repo for now (S3 later, not now) and map brand to asset'],
});

round({
  id: 'giftcard-build-r4-2026-12-10',
  title: 'Round 4 — One contradiction the design doc cannot resolve by itself',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The resolve button in slice one calls an endpoint we were told never to call',
      ctx: "Two rules written on the same day point opposite ways. 2026-12-05 rule 6: when the provider returns MANUAL_REVIEW the customer's money stays in LOCKED until an admin resolves it through the provider's resolve endpoint. 2026-12-05 rule 11: website integration uses the provider's non-admin endpoints only, because /api/v1/admin/* belongs to the client's own control plane and the website key returns 403 Invalid admin API secret there — which was verified by probe, not assumed. The resolve endpoint is POST /api/v1/admin/orders/{order_id}/resolve. It is behind the wall. So the one control that releases a customer's held money is, as things stand, one we cannot call.",
      o: [
        'The queue is read-only on our side. We show held orders, notify SUPER_ADMIN and poll GET /orders/{id}; the client resolves on their own Rooter control plane and we observe the state change. Nothing of ours ever holds the admin secret',
        'The client issues us the admin secret for this one purpose. The resolve button works, and we hold a credential that can also change margin, pause purchasing and read the cost book',
        'Ask the provider for a website-scoped resolve endpoint — resolution without the rest of the admin surface',
      ],
      r: 0,
      why: 'Option 2 hands one server a key that can move the provider\'s commercial settings, to operate a single button; a leak there is worse than the problem it solves. Option 3 is the right end state and it is somebody else\'s roadmap, so it cannot be the plan. Option 1 ships today, keeps the credential boundary that rule 11 drew, and the customer\'s experience is identical either way — their money is held and labelled held until somebody resolves it. What it costs is that our admin cannot finish the job in our own panel, which is worth saying out loud now rather than discovering in an incident.',
    },
  ],
});

answer('giftcard-build-r4-2026-12-10', {
  Q1: [0, ''],
});

round({
  id: 'rooter-selfhost-r1-2026-12-13',
  title: 'Round 1 — Coupling FundFusion to the Rooter engine we now host ourselves',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Where does the Rooter engine live, and what deploys it',
      ctx: "It is a Python 3.12 / FastAPI service with its own Dockerfile, and it drives Playwright Chromium, so it needs roughly a gigabyte of RAM, one process only (the account allocator and browser pool are in-memory and must stay atomic), and a persistent volume for sessions and screenshots. It is a separate git repository today, sitting beside FundFusion on your disk. The old deployment died over hosting cost, so wherever it goes next is also a cost decision.",
      o: [
        "It stays its own repository and its own deploy, and FundFusion reaches it over HTTP on a private network. We add it to our docker-compose for local work as an image reference, pinned by tag",
        "We vendor it into the FundFusion monorepo as a second service directory, with one git history, one CI pipeline and one compose file. Still HTTP between them, but one thing to deploy and one place to version",
        "We port the engine into NestJS so there is one application",
      ],
      r: 1,
      why: "Option 3 is months of work rewriting Playwright scraping, a five-account allocator and a price-sync engine, and buys nothing a port boundary does not already give us. Between 1 and 2: the engine is not third-party any more, it is ours, and every change to its wire shape now breaks our adapter in the same commit window. One repository means CI proves both halves against each other and a reviewer sees the whole change. The cost is a Python toolchain in our CI and a bigger image to build. Option 1 is right only if somebody else will own the Python side.",
    },
    {
      id: 'Q2',
      t: 'Two margins now exist and they compound',
      ctx: "Rooter computes customer_price itself: cost plus a global margin percent, with an optional per-product override, and our catalogue adapter reads that customer_price as the pack price. Our own platform setting giftcard.markupBps then applies a second margin on top, in the catalogue service. Its description says it is kept separate from rate.markupBps precisely because the provider price already carries a margin. With both knobs ours, charging twice is now our own bug to avoid.",
      o: [
        "Rooter owns the margin. Our giftcard.markupBps goes to zero, and the admin screen edits Rooter's global and per-product margin through our proxy, which writes the audit row",
        "We own the margin. Rooter's margin is set to zero so customer_price equals cost, and giftcard.markupBps stays the only one — audited in our settings table, as every other commercial number already is",
        "Both stay, and we document the compounding so an admin can reason about it",
      ],
      r: 0,
      why: "Option 3 asks a human to hold two percentages in their head while pricing. Between 1 and 2, Rooter's margin engine already does something ours cannot: a per-product override, which is exactly the control a shop needs when one brand's cost moves. Rebuilding that in our settings table is work we would be doing only to keep the number on our side of the wire, and proxying the write through our API gets the audit row anyway. Option 2 is the better answer if you would rather every commercial number live in one audited table, and it costs the per-product knob.",
    },
    {
      id: 'Q3',
      t: 'The engine can push a signed webhook that carries the voucher code',
      ctx: "On every terminal outcome the engine posts the full order to our callback_url, HMAC-SHA256 signed, with the decrypted code and pin in the body, retrying at 0s, 1s, 3s and 8s, and there is an admin route to re-fire it. Our settlement today polls GET /orders/{id} every fifteen seconds and reads the code from the poll. Rule 9 said an unverified endpoint that can mark an order COMPLETED is never shipped; the signature now makes verification possible.",
      o: [
        "Polling stays the only truth. The webhook is accepted, signature-verified, and does nothing but trigger an immediate advance() for that order — we never read the code or the status out of the body",
        "The webhook becomes the primary path: verify the signature and settle straight from the body, with polling kept as a slow safety net for orders whose webhook never arrived",
        "Keep polling only. Do not expose a callback endpoint at all",
      ],
      r: 0,
      why: "Option 2 means a code path that writes a voucher code and a terminal state from a request body, and that path has to be as careful as the poll path about replay, ordering and idempotency — two ways to settle the same order, both of which must be perfect. Option 1 collapses the webhook's worth into one sentence: it makes settlement fast instead of up to fifteen seconds slow, and the worst a forged request can do is cause one extra poll. Option 3 keeps the fifteen-second wait for no gain now that we hold the signing secret.",
    },
    {
      id: 'Q4',
      t: 'How much of the engine admin surface lands in our panel in this slice',
      ctx: "Twenty-nine endpoints: held-order resolve, pause and resume, alerts, accounts with balance reconcile and cookie import and screenshots, catalogue sync, stock report, margin, profit stats. Our admin gift-card screen was slice three in the build order, and slice one shipped only a read-only held queue.",
      o: [
        "The minimum that makes the shop operable: held orders with a working resolve, pause and resume, and the alert list with acknowledge. Everything else waits",
        "That, plus the operational half: catalogue sync trigger, stock report, per-product enable and margin — everything that does not touch an account credential",
        "The whole surface, accounts and cookie import included, in one go",
      ],
      r: 1,
      why: "Option 1 leaves somebody running curl for the thing they will do weekly — syncing a product whose price moved — which is the same complaint that made rule 23 untenable. Option 3 puts a Rooter login token paste box in the panel in the same slice as everything else, and that one control deserves its own design conversation about who may see it and what we log. The split at the credential line is natural: the operational half is read-mostly and safe to proxy now, accounts come next.",
    },
    {
      id: 'Q5',
      t: 'Pasting a Rooter login into our admin panel',
      ctx: "An account is logged in by importing a raw user_auth token, a Playwright storage_state JSON, or a cookie export. Whoever holds that string can act as that Rooter account on shop.rooter.gg, where the real money sits. The engine encrypts it at rest with its own Fernet key. If our panel offers the paste box, the token crosses our API.",
      o: [
        "It goes in our panel, SUPER_ADMIN only, with a typed reason and an audit row, and our API never persists or logs the token — it forwards and forgets, the same way the reveal action is privileged but not stored",
        "It never goes in our panel. Cookie import stays a direct call against the engine by whoever runs the server",
        "It goes in our panel with no special gate, like any other admin form",
      ],
      r: 0,
      why: "Option 3 is out: this is the highest-value credential in either system. Between 1 and 2 the honest question is whether the person importing cookies is the same person who can reach the server, and for a shop that is run day to day rather than deployed weekly, they are not. Option 1 is the same shape as the vault's reveal action, which is already designed and already audited. Option 2 is safer by one hop and makes a routine recovery task need a shell.",
    },
    {
      id: 'Q6',
      t: 'Whether the engine shares our PostgreSQL',
      ctx: "The engine keeps its own SQLite file by default and can be pointed at PostgreSQL with a DATABASE_URL. Its own env file recommends a dedicated SQLite volume so Drizzle never conflicts. It is also the process that runs a headless browser against a third-party website.",
      o: [
        "It keeps its own store, on its own volume, and never shares a database with the ledger. The only thing crossing between them is HTTP",
        "It points at our PostgreSQL instance, in its own database with its own role, so there is one backup and one thing to operate",
        "It points at our PostgreSQL and shares the application database in a separate schema",
      ],
      r: 0,
      why: "Option 3 puts the ledger's tables inside the blast radius of a process whose job is to scrape a website, and no grant list survives contact with a hurried migration. Option 2 is defensible and is mostly an operations preference: one instance to back up, at the cost of a second role to manage and a shared failure domain. Option 1 keeps the boundary exactly where the port already draws it, and a SQLite file on a volume is also the cheapest thing to host, which is how this engine came to us in the first place.",
    },
    {
      id: 'Q7',
      t: 'Where this work sits against the build order',
      ctx: "The 2026-12-10 build order is: slice 1 the provider path, slice 2 game top-ups, slice 3 the vault. Slice 1 is done and green. Your message says this update could go in our slice as well. Self-hosting changes the adapter's create call, adds a callback endpoint, and adds an admin proxy — none of which slice 2's plan contains.",
      o: [
        "A slice of its own, before slice 2: reconcile the adapter against the real schema, add the signed callback, and put the operable admin controls on our panel. Slice 2 then builds UID entry on an adapter that actually works",
        "Fold it into slice 2. One plan covers self-hosting and game top-ups, since both touch the same create-order call",
        "Do the adapter reconciliation now as a fix, and leave the admin panel integration for after slice 3",
      ],
      r: 0,
      why: "Slice 2's whole verification story is one real UID order reaching COMPLETED, and that cannot happen through an adapter that posts a body the engine rejects with a 422. Option 2 bundles a plan that must finish before the next one can be verified with a plan that is blocked on a client dependency — a real player UID — so the blocked half would hold the working half hostage. Option 3 leaves the held-money problem that rule 23 already identified unanswered for two more slices, and it is answerable today.",
    },
  ],
});

answer('rooter-selfhost-r1-2026-12-13', {
  Q1: [1, ''],
  Q2: [0, ''],
  Q3: [1, 'webhook primary, polling kept as the slow safety net'],
  Q4: [1, ''],
  Q5: [0, ''],
  Q6: [0, 'Go with the plan which is better with this system based on performance and CPU load.'],
  Q7: [0, ''],
});

round({
  id: 'store-slice2-topups-r1-2026-12-13',
  title: 'Slice 2 — game top-ups (player UID entry)',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'A top-up whose outcome the engine cannot confirm: refund it, or hold it for a human',
      ctx: "Today a provider refusal refunds the customer and a provider fault retries (slice 2 of the engine work). That is right for a voucher: nothing was delivered, so nothing is lost by refunding. A top-up is different — the diamonds or UC land in the player's game account and cannot be pulled back. The engine already has a switch for exactly this, STRICT_TOPUP_MANUAL_REVIEW, currently false in engine/.env. With it true, a top-up whose outcome is uncertain goes to MANUAL_REVIEW instead of being called FAILED, and the customer's USDT stays LOCKED until an admin resolves it from our panel.",
      o: [
        "Turn STRICT_TOPUP_MANUAL_REVIEW on. An uncertain top-up holds: money stays LOCKED, the order sits in the held queue, an admin checks the game account or the Rooter order and resolves it as delivered or refunded",
        "Leave it off. An uncertain top-up is refunded automatically, the same as a voucher, and we accept paying twice when the provider actually delivered",
        "On for one game and off for the other, decided per product once we see which one is flakier",
      ],
      r: 0,
      why: "Option 2 is the one failure the money rules exist to prevent: a delivery that happened plus a refund that also happened, with no way to claw either back. Option 1 costs an operator a few minutes per incident and the customer a wait, which is recoverable; option 2 costs real money and is not. Option 3 is option 1 with extra bookkeeping and no screen to manage it. The held queue and its resolve action already exist, so option 1 needs no new surface — it is one environment variable plus the tests that prove a top-up holds rather than refunds.",
    },
    {
      id: 'Q2',
      t: 'Whether we store the player UID on the order, and whether it is encrypted',
      ctx: "The UID is what the top-up was sent to. Support needs it to answer 'where did my diamonds go', and an admin resolving a held top-up needs it to check the game account. It is not a secret like a voucher code — the customer types it from their own game client and it identifies their account rather than unlocking money — but it is personal data about a named customer, and gift_card_order has no column for it today. The voucher code column is already encrypted with AES-256-GCM through SecretBox.",
      o: [
        "A plain gaming_uid column on gift_card_order. Readable by support and on the held queue, carried in the audit row for a resolution",
        "An encrypted column through the existing SecretBox, decrypted only on the order detail and the held queue, with the reveal audited the way a voucher code is",
        "Not stored at all. It goes to the engine on create and lives only in the engine's own order row, which our panel can read through the admin proxy",
      ],
      r: 0,
      why: "Option 2 treats a game account name like a bearer secret: it buys nothing, because the UID cannot be spent, and it costs every support and admin view a decrypt plus an audit row. Option 3 is the purest but it makes the one question support will actually be asked answerable only by proxying to the engine, and it leaves our own order row unable to explain itself after the engine's retention window. Option 1 is what the data is: an identifier the customer gave us, stored beside the order it belongs to, visible to the staff roles that already see the customer's email and amounts.",
    },
    {
      id: 'Q3',
      t: 'Remembering the last player ID per game',
      ctx: "The design already settled that the last ID used per game is remembered and offered back, because retyping is where mistakes come from, and a top-up to a mistyped ID is unrecoverable. Where it is remembered is still open. If Q2 stores the UID on the order, the server can derive the last one from the customer's own order history with no new table.",
      o: [
        "Derived on the server from the customer's own completed top-up orders — the most recent UID per product, returned with the catalogue or on the top-up screen",
        "Remembered in the browser's localStorage only, so it never leaves the device and needs no route",
        "A dedicated table of saved player IDs per customer, with a name per entry, so somebody can keep two accounts",
      ],
      r: 0,
      why: "Option 1 follows from Q2 option 1 at no extra cost and survives a new phone or a cleared browser, which is exactly when somebody is most likely to retype an ID wrongly. Option 2 is free but forgets at the worst moment and cannot be shown to support. Option 3 is a real feature with a screen, a naming flow and a delete flow, and nothing has asked for two accounts yet — it stays available later because option 1 stores the same fact on the order either way.",
    },
    {
      id: 'Q4',
      t: 'Shipping slice 2 before a real player UID exists to verify it',
      ctx: "Dependency 5.4.2 is still open: nobody has supplied a real BGMI or Free Fire player ID, and the provider has no validation endpoint — the only proof a UID works is a real order reaching COMPLETED. The engine's catalogue has both products live right now with 18 in-stock packs (BGMI UC from ₹75, Free Fire diamonds from ₹80). The engine is on DRY_RUN=true, which returns COMPLETED one step before the Pay click, so the whole path can be exercised without spending money or touching a real game account.",
      o: [
        "Build it all and leave the two products hidden behind a setting until one real top-up has verified a real UID, then flip the setting",
        "Build it all and ship it visible. DRY_RUN already means nothing is really bought, and the setting is one more thing to forget",
        "Build and verify in DRY_RUN only, and treat the real-UID order as a separate task that waits for the client",
      ],
      r: 0,
      why: "Option 2 risks the worst version of this feature reaching a customer: a real order, real money locked, and an unverified claim that the ID will work. Option 3 is honest but leaves the slice unfinishable on paper for as long as the dependency sits open, which makes the build order hard to read. Option 1 keeps the slice shippable and reviewable now, puts the risky switch in one place an operator can see, and turns the client dependency into a single visible step rather than a blocker on the whole slice.",
    },
  ],
});

round({
  id: 'store-slice2-topups-r2-2026-12-13',
  title: 'Slice 2 — the player ID you supplied',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Which game does the player ID belong to',
      ctx: "You gave a ten-digit player ID in chat (kept out of the repository, per DEPENDENCIES.md 5.4.2). Ten digits fits both candidate products, and they are different namespaces: the engine's catalogue carries bgmi-uc-purchase with the label 'BGMI Character ID' and free-fire-diamonds with 'Free Fire Player UID'. Sending diamonds to a BGMI character ID is exactly the unrecoverable mistake the confirm step exists to prevent, so the verification order has to be aimed at the right one.",
      o: [
        "BGMI — it is a Character ID, so the verification order buys UC (packs from ₹75)",
        "Free Fire — it is a Player UID, so the verification order buys diamonds (packs from ₹80)",
        "Both games are mine and I can supply the second ID too, so each product gets its own verification order",
      ],
      r: 0,
      why: "No recommendation is possible on the facts — only you know which game the account is in, and the provider has no endpoint that would tell us. BGMI is listed first only because its cheapest pack is the cheapest verification order of the two (₹75 against ₹80). Option 3 is the strongest outcome if it happens to be true: it closes the dependency for both products rather than leaving the second one unverified when DRY_RUN comes off.",
    },
    {
      id: 'Q2',
      t: 'Spending real money on the one verification order, once the credential gate clears',
      ctx: "A dry run cannot verify a player ID: DRY_RUN=true returns COMPLETED one step before the Pay click with a fake code, so it never touches the game account. The only proof is a real order, which needs DRY_RUN=false — blocked today by release gate 5.4.4, because the Rooter shop account sessions arrived through a chat window and are treated as compromised until re-established from a fresh login. The engine also believes its account holds ₹490, which is a figure somebody typed rather than a reading of the real wallet.",
      o: [
        "Yes — once the sessions are re-established, run one real top-up of the cheapest pack and treat that as the slice's verification",
        "Yes, but only alongside a real voucher purchase in the same sitting, so the client's 'one voucher and one top-up' gate closes in one go",
        "No — keep everything on DRY_RUN for now and leave the real order as a separate decision later",
      ],
      r: 1,
      why: "Option 2 is the gate the client already set: one voucher and one top-up verified before DRY_RUN comes off. Doing both in one sitting means the Rooter wallet is checked once, the account session is proven once, and the two orders can be compared against each other if one behaves oddly — a voucher that works while a top-up fails points at the UID rather than the engine. Option 1 is the same thing minus that comparison. Option 3 is defensible while the sessions are compromised, but it is the status quo rather than a decision, and it leaves the slice unverifiable on paper.",
    },
  ],
});

answer('store-slice2-topups-r1-2026-12-13', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [0, ''],
});

answer('store-slice2-topups-r2-2026-12-13', {
  Q1: [1, 'Free Fire — Player UID'],
  Q2: [1, ''],
});

round({
  id: 'store-slice2-topups-r3-2026-12-13',
  title: 'Slice 2 — what ships, with the UI frozen',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Nothing in the confirmed UI can collect a player ID on the engine path. What ships?',
      ctx: "Two screens mention game top-ups. The utilities mock (BillPaymentModal.tsx) has an operator dropdown, a consumer-ID field and an amount — but it is BBPS surface, and CLAUDE.md with the 2026-11-28 decision forbid giving those screens any backend route, table or migration. The engine-backed screen (GiftCardsPage) buys a pack with no ID field at all; its types already carry requiresUid and uidLabel per product (store-adapter.ts:27-28) and ignore them. So the server can be finished and proven while a customer still cannot complete a top-up, because no screen asks for the ID.",
      o: [
        "API only. Build and prove the whole server path, keep the products behind the setting, and hand your UI partner a short written contract: the field, its label source, the confirm step, the error codes and what each means",
        "API plus the smallest possible UI addition — a labelled ID field driven by the product's own uid_label, and the confirm-twice step the design already specifies, added to the existing gift-card screen with nothing else on it touched or restyled",
        "Wire the existing utilities mock to the engine, since it already has the field and the amount",
      ],
      r: 1,
      why: "Option 3 is out: it puts a backend behind a screen the scope line says must have none, and it would make a game top-up look like a bill payment to the ledger and to support. Between 1 and 2 the question is what 'do not change the UI' protects. If it protects the design and the layout, option 2 honours it — the addition is a field and a confirmation panel on a screen that already belongs to this feature, using the game's own label from the catalogue rather than invented copy, and it is the difference between a slice a customer can use and a slice only curl can use. If it protects the files themselves, because your UI partner is working in them right now and a merge conflict costs more than the delay, option 1 is right and the contract document is what keeps their work unblocked.",
    },
    {
      id: 'Q2',
      t: 'Whether top-up products appear in the catalogue before a screen can buy them',
      ctx: "Q4 of round 1 settled that the two products stay behind a setting until one real top-up verifies a real player ID. That setting also decides whether they are visible at all: the API filters them out of the catalogue today (catalogue.service.ts:113), which is what keeps them off the gift-card screen.",
      o: [
        "Keep filtering them out while the setting is off, so no tile can appear that no screen can complete. The setting turns both visibility and buying on together",
        "Serve them with a flag the screen can read, so the UI partner can build and see the real products before the setting is turned on",
      ],
      r: 0,
      why: "Option 1 means one switch, and it is impossible for a customer to meet a tile that refuses them. Option 2 is friendlier to whoever builds the screen, but it puts the burden of hiding an unbuyable product on the browser, and a screen that forgets is a customer tapping a tile that cannot work. A developer can turn the setting on locally to see the real products, which gets option 2's benefit without the risk.",
    },
  ],
});

answer('store-slice2-topups-r3-2026-12-13', {
  Q1: [1, ''],
  Q2: [0, ''],
});

round({
  id: 'store-slice2-topups-r4-2026-12-13',
  title: 'Slice 2 — correcting round 1 Q1 on STRICT_TOPUP_MANUAL_REVIEW',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Now that the switch is understood: hold every top-up, or only the ambiguous ones?',
      ctx: "Round 1 Q1 was answered on my wrong description of this switch. Reading rooter_client.py end to end: with STRICT_TOPUP_MANUAL_REVIEW off, an explicit payment failure is FAILED/PAYMENT_FAILED (we refund), an invalid player ID is FAILED/INVALID_UID caught BEFORE the Pay click at line 1432 (we refund, and nothing was spent at the provider), a positively verified top-up is COMPLETED with code None, and anything ambiguous falls through unconditionally to MANUAL_REVIEW with 'Payment clicked but final top-up confirmation was ambiguous. Auto-retry disabled.' With the switch ON, line 1940 skips the verified path, so every top-up — verified ones included — goes to MANUAL_REVIEW and waits for an admin. The double-payment risk round 1 was defending against is already covered with the switch off.",
      o: [
        "Leave it off. Ambiguity already holds; a verified top-up completes by itself and the customer gets their diamonds in seconds instead of waiting for an operator",
        "Turn it on anyway. Every top-up gets a human look before the customer's money is recognised as revenue, accepting that somebody must work the queue for every single order",
        "Off now, with a platform setting of our own that can turn held-every-top-up on later if the provider proves unreliable",
      ],
      r: 0,
      why: "Option 2 buys a second pair of eyes but pays for it on every order, including the ones the engine already verified — and an operator who resolves fifty routine top-ups learns to click through them, which is worse than no review. Option 1 keeps the hold where the uncertainty actually is. Option 3 sounds prudent but it is a setting with no demand behind it: the engine's switch already exists and flipping it is one line in engine/.env plus a restart, so wrapping it in our own platform setting is a second control for the same fact. If the provider turns out to be unreliable, flip the engine's switch then.",
    },
  ],
});

answer('store-slice2-topups-r4-2026-12-13', {
  Q1: [0, ''],
});

round({
  id: 'giftcard-tier3-merchants-r1-2026-12-15',
  title: 'Tier 3 — when neither the vault nor Rooter has the card, send it to merchants',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Why do you want this now — what does a good outcome look like to you?',
      ctx: "This was written down as a deliberate non-goal on 2026-12-10 ('Tier 3, forwarding an order to an OTC merchant desk... Nobody asked for it'), and decision rule 12 says 'Two tiers, not three'. You are now asking for it, so the rule changes — but the reason you want it decides a hundred smaller things I would otherwise guess at. If the point is never losing a sale, speed matters most and the clocks should be short. If the point is selling brands we can never stock, coverage matters most and a longer wait is acceptable. If the point is giving your merchant desks something to earn on between P2P trades, the payout matters most. Pick the closest and please correct me in the comment — your own words are more useful here than my options.",
      o: [
        'Never lose a sale: a customer who wants to buy should not meet an out-of-stock wall',
        'Coverage: sell brands the vault does not hold and Rooter does not carry, at all',
        'Give the merchant desks a second way to earn, and use them as live inventory',
        'Make the confirmed admin screen honest — it already draws tier 3 and today it is a lie',
      ],
      r: 0,
      why: "I am guessing option 1 because 'it says unavailable or gift card not found' is how you described the thing you want to remove. But this is the one question where my recommendation is worth least — tell me in the comment.",
    },
    {
      id: 'Q2',
      t: 'All merchants race for it, or one desk gets handed it?',
      ctx: "You said 'this should show to all the merchants and give it to them' — a broadcast, first one to take it wins. The confirmed admin mock draws something different: web/src/lib/admin-store.ts picks the first ACTIVE desk ('Auto-forwarded to Merchant Desk (Orbit Desk LLP)'), and the person who types the voucher code is an ADMIN in the admin panel's fulfil modal, not the merchant. The engine already has a real race and it is proven: p2p/assignment.service.ts broadcasts, accepts under FOR UPDATE, and concurrency.spec.ts shows five merchants racing and exactly one winner. Reusing that is cheap. The mock's single-desk version is cheaper still, but it puts one of your operators in the loop on every single out-of-stock order.",
      o: [
        'Broadcast to every eligible merchant, first to accept wins — reuse the P2P race',
        'Auto-assign to one desk the way the mock draws it, and an admin fulfils from the admin panel',
        'Broadcast to merchants, and keep an admin fulfil button as the backstop when nobody takes it',
      ],
      r: 0,
      why: "Option 1 is what you described and the matching machinery already exists and is tested. Option 2 does not scale past a few orders a day and makes your staff the bottleneck. Option 3 sounds safest but the backstop is a second fulfilment path with its own journal and its own way to go wrong; if nobody takes the order, the honest answer is the refund you already asked for.",
    },
    {
      id: 'Q3',
      t: 'What does the merchant get paid for the card?',
      ctx: "This is the money question and nothing in the system answers it today. A Rooter sale locks the customer's USDT (AVAILABLE to LOCKED) and splits it at delivery into EXTERNAL (what the provider is owed) plus REVENUE (our margin). A vault sale goes straight AVAILABLE to REVENUE because we already paid for that card months ago. Tier 3 is a third shape: the locked amount splits into the merchant's own AVAILABLE balance plus our REVENUE, and something has to decide where the line falls. The customer's price is already fixed by the time we get here — they agreed to it before we knew the card was out of stock.",
      o: [
        'A platform setting: the merchant receives the price the customer paid less a tier-3 commission in basis points, the rest is our REVENUE',
        'The merchant names their price when accepting; the customer’s locked amount is the ceiling and whatever is left over is our margin',
        'The merchant receives exactly what the customer paid; we earn nothing on tier 3 and carry it to keep the sale',
      ],
      r: 0,
      why: "Option 1 is one number an admin can tune, one journal shape, and the customer's price never moves. Option 2 is a second auction bolted onto the first — it needs its own screens, it slows every accept down, and a desk that lowballs still wins by being fast. Option 3 makes the path we take for every out-of-stock brand the one path that earns nothing.",
    },
    {
      id: 'Q4',
      t: 'Does a merchant have to put money down to accept one of these?',
      ctx: "In P2P a merchant bonds USDT when they accept, so walking away costs them something real — PRD 6.10's REFUND_WITH_PENALTY draws compensation straight from that bond. You described tier 3 without a penalty: miss the clock or cancel, the order cancels and the customer is refunded, full stop. That is clean for the customer, but it means accepting an order costs a merchant nothing, so one desk can accept everything in the queue, deliver none of it, and every one of those customers waits out the full clock before getting their money back. merchant-stats.service.ts already tracks per-desk behaviour, so a miss can at least be recorded either way.",
      o: [
        'Bond the payout on accept, like P2P. A miss refunds the customer in full and releases the bond untouched — the bond exists only to cap how many orders one desk can sit on',
        'No bond. Accepting is free, a miss refunds the customer and is recorded against the desk’s stats',
        'Bond, and a miss costs the desk a slice of it as compensation (PRD 6.10 REFUND_WITH_PENALTY)',
      ],
      r: 0,
      why: "Option 1 gives the queue teeth without inventing a penalty policy you have not asked for: a desk can only hold as many orders as it can fund, which is the actual defence against hoarding. Option 2 is exactly what you said and is fine if your desks are few and known to you. Option 3 is a real policy decision about punishing your own merchants and should not be smuggled in with a feature.",
    },
    {
      id: 'Q5',
      t: 'Does the customer agree to wait, or does the wait just start?',
      ctx: "Today an out-of-stock card is an instant refusal and nothing is charged — the customer taps buy, gets told no, and still has their money. Tier 3 replaces that with an open-ended wait on a stranger, with their USDT sitting in LOCKED the whole time. The 2026-12-10 design doc names this as the main reason tier 3 was deferred: 'it changes what a purchase is — from an instant delivery to a wait on a stranger.' That change is the part a customer notices, and it is the part that generates the support ticket.",
      o: [
        'Ask first: the screen says we do not have it, we can source it in about N minutes, Buy anyway or Cancel. Money locks only if they say yes',
        'Just do it: the order goes to merchants automatically and the customer watches a Sourcing state on the order',
        'Ask first, and let the customer choose how long they are willing to wait before it auto-cancels',
      ],
      r: 0,
      why: "Option 1 keeps the customer's consent attached to the thing that actually changed. Option 2 is fewer taps and the first complaint is 'my money is gone and I have no code'. Option 3 hands the customer a dial nobody asked for, and a customer who picks two minutes just creates a cancelled order.",
    },
    {
      id: 'Q6',
      t: 'The merchant-side screens for this do not exist. Where do they go?',
      ctx: "The confirmed merchant desk UI is P2P only. web/src/features/merchant/ has nine screens — feed, orders, wallet, earnings, payees, profile, notices — and not one of them mentions gift cards. There is no feed row for a gift card order and no surface for a merchant to paste a voucher code and PIN. AGENTS.md says the confirmed UI is the source of truth and a missing control is raised, never invented, so I am raising it rather than drawing it. The admin side does have a FORWARDED tab and a manual-fulfil modal already drawn in AdminGiftCardsPage.tsx, but both run on the client-side mock.",
      o: [
        'Add gift card orders to the existing merchant feed as a second kind of row, and put the paste-the-code step on the order detail screen the desk already uses',
        'New dedicated merchant screens for gift card sourcing, designed to match the existing desk style, with a mockup for you to approve before anything is built',
        'Admin-only for now: merchants are told out of band and an operator types the code into the FORWARDED modal that is already drawn',
      ],
      r: 0,
      why: "Option 1 puts the work where the desks already look all day, which is the difference between an order being seen in two minutes and in two hours. It is also the smallest build. Option 2 is the right answer only if you want gift card sourcing to feel like a separate business from P2P. Option 3 contradicts Q2's broadcast. Whichever you pick, I will send you a sketch before it is built.",
    },
  ],
});

answer('giftcard-tier3-merchants-r1-2026-12-15', {
  Q1: [0, 'if rooter does not finds it will broadcast the orders to the merchant, if any merchant picks under 3-4 min (admin configured) the meerchant need to get the user same gift card cand and provide the code/pin under 5 min it wasn\'t able to provide it the order will be cancelled and user money will be refunded.'],
  Q2: [0, ''],
  Q3: [0, 'will discuss the free and comission in later part you just focus on operation Free & commission is important thing and tricky so will do it later after all the workflow'],
  Q4: [0, ''],
  Q5: [0, ''],
  Q6: [0, ''],
});

round({
  id: 'giftcard-tier3-merchants-r2-2026-12-15',
  title: 'Tier 3 — the holes round 1 left open',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'A merchant hands over a code that turns out to be dead. Then what?',
      ctx: "Nobody can check a voucher code. The desk pastes it, we seal it, the customer gets it, and an hour later they say it is dead or already spent. For our own stock this is already planned — slice 3 Task 11 replaces a dead code from the vault. Tier 3 has no stock to replace from, and under your round 1 Q4 answer the merchant's bond is released the moment they deliver, so by the time the complaint arrives there is nothing of theirs left to reach. The disputes module already exists and already knows how to freeze money and put an admin in front of it, so the machinery is not the problem — the only question is whether the desk is still on the hook when the complaint lands.",
      o: [
        'Hold the bond for a complaint window after delivery (admin-set, 24h to start). A complaint inside the window opens a dispute against that bond; silence releases it automatically',
        'Release the bond at delivery as round 1 said, and a dead code becomes an ordinary support ticket — we refund the customer from our own pocket or from vault stock',
        'Leave it for later: ship the sourcing flow, and deal with dead codes in a round of its own once you have seen how often it happens',
      ],
      r: 0,
      why: "Option 1 is the only one where the person who supplied the bad code is the person who pays for it, and it costs one extra timestamp plus a sweep that already runs. Option 2 is simpler but it means a desk that hands over dead codes loses nothing and we absorb every one. Option 3 is honest about uncertainty, but 'the customer has a dead code and the merchant has been paid' is not an edge case you discover later — it is the first fraud anyone tries.",
    },
    {
      id: 'Q2',
      t: 'Can the customer change their mind while they are waiting?',
      ctx: "They agreed to wait up to about nine minutes and their USDT is sitting in LOCKED the whole time. At minute two they may well want out. But by minute two a desk may already have accepted, bonded, and physically gone to buy the card — cancelling on them then means they are holding a voucher they bought for a sale that no longer exists, and they will stop accepting these orders.",
      o: [
        'Only before a desk accepts. Once somebody is out buying the card, the customer waits for the clock',
        'Any time until the code arrives. The desk carries the risk of a cancelled order',
        'Never. Once they tapped Buy anyway, the two clocks are the only way out',
      ],
      r: 0,
      why: "Option 1 splits the wait where the risk actually changes hands: before an accept nobody has spent anything, after it somebody has. Option 2 makes accepting an order a gamble and your desks will stop taking them. Option 3 is simplest to build and leaves a customer staring at a screen with no way out, which is the support ticket.",
    },
    {
      id: 'Q3',
      t: 'Which merchants see these orders?',
      ctx: "The GIFT_CARD capability is granted to CUSTOMER only today; the 2026-12-10 design doc says desks get it 'when somebody asks, which costs one row.' Going out and buying a real Amazon voucher is a different business from swapping USDT for INR — it needs a float, a supplier and somebody at a keyboard during the five minutes. Not every desk will want it, and a desk that does not want it still has to scroll past the rows.",
      o: [
        'An admin grants it per desk. Only those desks see gift card rows in the feed',
        'Every ACTIVE desk automatically. The feed is the filter — ignore what you cannot fill',
        'Desks switch it on themselves from their own profile screen',
      ],
      r: 0,
      why: "Option 1 means you choose who is trusted to source vouchers, which matters because this path hands a stranger's money to a desk on the strength of a code nobody can verify. It is also one row in a table you already have. Option 2 fills every desk's feed with work most of them cannot do. Option 3 is option 1 without you deciding who, which is the wrong default for a path with this much trust in it.",
    },
    {
      id: 'Q4',
      t: 'Do game top-ups go to merchants too, or vouchers only?',
      ctx: "Decision rule 13 keeps top-ups out of the vault, and for a reason that does not carry over: a top-up is an action performed on a live game account, not a string that can be held in a table. A human merchant genuinely can perform one — log into the game, send the diamonds to the player ID. So the vault's impossibility is not tier 3's. What is true for tier 3 is that the desk would be handed the customer's player ID, and 'the diamonds arrived' is a claim nobody can check afterwards — worse than a voucher code, which at least either redeems or does not.",
      o: [
        'Vouchers only. A top-up Rooter cannot complete is refused exactly as it is today',
        'Top-ups as well. The desk is given the player ID and marks it done when the diamonds are sent',
      ],
      r: 0,
      why: "Option 1 keeps the feature to the thing you described, and keeps the unverifiable-delivery problem down to one kind. Option 2 doubles the surface and gives a stranger a customer's game account identifier for a delivery that leaves no evidence either way. If top-up sourcing is worth having, it is worth its own round after this one works.",
    },
    {
      id: 'Q5',
      t: 'Out-of-stock cards only, or brands we do not carry at all?',
      ctx: "A finding, not a guess: purchase.service.ts:248 refuses an out-of-stock pack AFTER the price is already known, so an out-of-stock card still has a real price to lock the customer's money against. A brand the catalogue does not carry has no product, no pack, no price and no tile — there is nothing for a customer to tap in the first place. Covering those would mean a customer naming a brand and an amount, merchants quoting it, and the customer accepting a quote: a second auction, a second set of screens, and a price nobody has agreed in advance.",
      o: [
        'Out-of-stock only. The product exists and is priced; nobody has stock right now',
        'Brands we do not carry too — the customer asks for anything and merchants quote a price',
      ],
      r: 0,
      why: "Option 1 is the feature you described and it reuses the price the customer has already agreed to, which is what keeps the money rules simple. Option 2 is a genuinely different product — a request-for-quote marketplace — and it should not arrive disguised as a fallback tier.",
    },
    {
      id: 'Q6',
      t: 'What does the desk see about the customer?',
      ctx: "The admin mock puts a buyerName on every forwarded row. In P2P a merchant must know who they are dealing with, because they are matching a bank transfer against a human being. Sourcing a voucher is not that: the desk buys a card and pastes a code, and the code reaches the customer through us. They never need to know who it is for.",
      o: [
        'Nothing identifying: brand, denomination, what they will be paid, and the clock',
        'The customer’s display name, the way the admin mock draws it',
      ],
      r: 0,
      why: "Option 1 is less data in front of a stranger for no loss of function, and it is the easier thing to defend later. The mock shows a name because it was drawn as an admin screen, where an operator does have a reason to see one.",
    },
  ],
});

answer('giftcard-tier3-merchants-r2-2026-12-15', {
  Q1: [0, ''],
  Q2: [2, ''],
  Q3: [0, ''],
  Q4: [0, ''],
  Q5: [0, ''],
  Q6: [0, 'for voucher they give code pin and exipy date if available'],
});

round({
  id: 'mainnet-and-flow-coverage-r1-2026-12-15',
  title: 'Mainnet, production readiness, and the sell + withdrawal gap',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'What does "test on mainnet" mean here — a rehearsal with your own money, or real customers?',
      ctx: 'Two separate walls sit in front of mainnet. (1) Legal: PRD §17 and DEPENDENCIES §5.2.2 say FIU-IND registration is required before any mainnet operation, and FIU wants a live demo of KYC, transaction monitoring and blockchain analytics (~$10k/yr). None of that stack is built. Operating unregistered is a PMLA violation. (2) Code: api/src/chain/chain.config.ts throws on any chain id other than 97, on purpose, so reaching mainnet is a deliberate change with a decision behind it — not a pasted env value. A rehearsal you run against yourself, with no public signups and no third-party funds, is a different thing from operating a service, and only the second is the regulated activity.',
      o: [
        'Rehearsal now with my own money and no public users; customers on mainnet only after the FIU-IND work lands',
        'Rehearsal only. I am not planning customer mainnet yet',
        'Straight to real customers on mainnet',
        'No mainnet yet. "Production ready" means a deployed staging on testnet, soaking for the seven clean reconciliation days (PRD §15.7)'
      ],
      r: 0,
      why: 'A rehearsal proves the parts that only real mainnet can prove — real gas prices, real finality, the real USDT contract, a real payout — and it involves nobody else\'s money, so the FIU gate does not bite yet. Option 3 is also real work and has to happen anyway; option 0 does not skip it, it just does not wait for it.'
    },
    {
      id: 'Q2',
      t: 'Which custody seed does the mainnet rehearsal run on?',
      ctx: 'DEPENDENCIES §2.5 leaves three questions explicitly to you and says they are answered before mainnet: who generates the HD master seed and holds it, where cold storage lives, and who has access if that person is unavailable. Today BSC_HD_SEED and BSC_GAS_WALLET_KEY sit in api/.env as plain text. That is correct for a throwaway testnet seed and wrong for anything holding real value.',
      o: [
        'A fresh throwaway mainnet seed for the rehearsal only, with a small float, and the real custody policy decided before any customer money',
        'The real seed now: you generate it offline, you hold the only backup, it goes into the host secret manager, I never see it',
        'Generate it on the server, straight into the secret manager',
        'A third-party custodian from the start'
      ],
      r: 0,
      why: 'A rehearsal seed that only ever holds a small float can be treated as disposable, so the rehearsal does not block on a key-holding policy that deserves its own unhurried decision. Option 1 is still needed, just not to run the first test.'
    },
    {
      id: 'Q3',
      t: 'The sell and withdrawal gap is narrower than "untested". Which shape of coverage do you want?',
      ctx: 'What already exists: api/test/p2p.e2e-spec.ts:380 completes a full sell over HTTP against real PostgreSQL and asserts the settlement journal. withdrawal.service.spec.ts and payout.service.spec.ts cover the allowlist, the cooldown, the fresh OTP, the daily and weekly caps, the fee, review, idempotency, and a failed broadcast. chain:roundtrip ran a real deposit, sweep and withdrawal on BSC testnet on 2026-11-21. What is genuinely missing: (a) no successful withdrawal over HTTP at all — wallet-v1.e2e-spec.ts exercises only the five refusals of POST /v1/wallet/withdrawals; (b) no single test that walks sell, then balance, then withdraw as one customer journey; (c) neither flow has been driven through the real browser UI.',
      o: [
        'All three: the HTTP success path, one sell-to-withdraw journey spec, then a browser run of both',
        'The two API-level specs only — HTTP success path and the journey',
        'A browser run only. I want to watch it work in the UI',
        'A mainnet roundtrip script with a small float, and nothing else'
      ],
      r: 0,
      why: 'The HTTP success path is the real hole and is cheap. The journey spec is what catches a sell that settles into a balance the withdrawal path then refuses — a seam neither existing spec crosses. The browser run is the only one that tells you the screens agree with the API.'
    },
    {
      id: 'Q4',
      t: 'Where does production run? Nothing is configured for it today.',
      ctx: 'There are no deployment artifacts in the repo. docker-compose.yml brings up local PostgreSQL and Redis only; there is no API Dockerfile and no host. PRD §12 requires managed PostgreSQL with point-in-time recovery, not self-hosted, and says no Kubernetes. DEPENDENCIES §5.1 recommends Neon (free plan includes 6h PITR) and explicitly not Supabase, whose PITR needs Pro plus a $100/mo add-on.',
      o: [
        'Railway for the API and web, Neon for PostgreSQL',
        'Render for the API and web, Neon for PostgreSQL',
        'Fly.io for the API and web, Neon for PostgreSQL',
        'A VPS I already have'
      ],
      r: 0,
      why: 'Railway is the least ceremony for a NestJS monolith plus a Redis add-on, and PRD §12 already names it first. The database choice matters far more than the host, and Neon is the same answer on all three.'
    },
    {
      id: 'Q5',
      t: 'How much real money funds the mainnet rehearsal?',
      ctx: 'A rehearsal needs real BNB in the gas wallet to pay for sweeps and payouts, and real USDT to move through deposit, sweep, and withdrawal. Everything above the gas is recoverable — it ends the run back in an address you control. The gas is spent.',
      o: [
        'About $20 of USDT and about $5 of BNB',
        'About $100 of USDT and about $10 of BNB',
        'About $500, so the velocity caps and the review threshold are exercised at realistic sizes',
        'You tell me what the test needs'
      ],
      r: 0,
      why: 'The chain does not care about the size. $20 proves finality crediting, the two-transaction sweep, the gas top-up and a real payout exactly as $500 would. The caps and the review threshold are configuration and are already proven against real PostgreSQL in withdrawal.service.spec.ts.'
    }
  ]
});

round({
  id: 'store-slice3-close-2026-12-15',
  title: 'Slice 3 is built — two things left that are yours, not mine',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The admin vault screens are still on the mock. Build them now, or leave them for the UI partner?',
      ctx: "Everything behind the INVENTORY tab exists and is tested: list with money columns and a totals strip, batch paste with a per-line rejection report, void with a reason, and the privileged reveal. The tab itself (AdminGiftCardsPage.tsx) still runs on admin-store.ts's client-side mock, so an operator cannot actually load stock without curl. You told me to build API only and hand the UI over as docs, which is why I stopped — but the vault is unusable by a human until somebody wires it, and unlike the merchant screens this one is a tab that already exists and already draws the right layout.",
      o: [
        'Leave it. I will have the UI partner do it from a contract document like the tier 3 one',
        'Wire it now — it is an existing tab with the right layout, and the vault is unusable by hand until it is done',
        'Wire just enough to load stock and void a card; leave the reveal and the totals strip for the partner',
      ],
      r: 0,
      why: "Option 1 is what you already told me, and I am not reopening it without asking. The reason it is worth asking at all: this is not a new screen, it is a tab whose layout is already confirmed and already drawn, so the work is wiring rather than design — the argument that applied to the merchant screens applies less here. If you would rather keep one rule for all UI, option 1 and I will write the contract document.",
    },
    {
      id: 'Q2',
      t: 'The web test suite has 51 failures that predate all of this work. What do you want done about it?',
      ctx: "I measured it both ways: 51 failing tests and 356 lint warnings on the web side, identical before and after everything I changed today. My own changes added none — the customer gift card screen and its tests are green. But `npm run lint` and `npx vitest run` both exit non-zero in web/, which means neither can gate anything in CI right now, and a real regression would be invisible in that noise. Most of the failures are in admin screens (admin-giftcards-held, gift-history, gift-cards-route) rather than anything slice 3 touched.",
      o: [
        'Leave it for now, it is known and not urgent',
        'Spend a session triaging it — find out how many are real regressions versus stale fixtures, and report before fixing anything',
        'Fix it as part of slice 3, before this branch merges',
      ],
      r: 1,
      why: "Option 2 first because I do not yet know what those 51 are. Some will be stale fixtures from the UI rebuild and cheap to delete or update; some may be real breakage nobody noticed. Committing to fix them (option 3) before knowing which is which is committing to unknown work inside this slice. Option 1 is defensible if you already know what they are — but while they are red, the web suite cannot tell you when something actually breaks.",
    },
  ],
});

answer('store-slice3-close-2026-12-15', {
  Q1: [0, ''],
  Q2: [2, ''],
});

answer('mainnet-and-flow-coverage-r1-2026-12-15', {
  Q1: [0, 'No FIU-IND registration. This will be done after success of the application — we cannot afford it. Ignore this legality for now. We rehearse the withdrawal locally first against mainnet, then do the same on the deployed version.'],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [0, 'Suggest based on our application and compute: which platform is cheapest and reliable, which handles the application on a smaller bill. Give a monthly budget for this application along with the engine, for the first 6 months.'],
  Q5: [0, '']
});

round({
  id: 'mainnet-rehearsal-approach-r2-2026-12-15',
  title: 'How mainnet opens, the shape of the coverage work, and whether the engine deploys',
  settled: true,
  qs: [
    {
      id: 'Q1',
      t: 'How does mainnet get unlocked in chain.config.ts?',
      ctx: 'api/src/chain/chain.config.ts:52 throws on any chain id other than 97, with a comment saying mainnet should be a deliberate change to that file and never a pasted env value.',
      o: [
        'An allowlist of {97, 56} that needs a second, separate env flag to agree before mainnet is permitted, plus a startup banner naming the chain',
        'Drive it purely from BSC_CHAIN_ID',
        'A separate rehearsal script that builds mainnet config directly, leaving the API guard untouched'
      ],
      r: 0,
      why: 'It keeps the property the file exists for — one pasted value still cannot reach mainnet — while letting the deployed API run there, which option 2 gives up and option 3 never reaches.'
    },
    {
      id: 'Q2',
      t: 'What shape does the sell and withdrawal coverage take?',
      ctx: 'wallet-v1.e2e-spec.ts covers only the five refusals of POST /v1/wallet/withdrawals. No test crosses sell into withdraw.',
      o: [
        'Extend wallet-v1.e2e-spec.ts with the success path, add a separate sell-to-withdraw journey spec, then a browser run',
        'One combined spec covering everything'
      ],
      r: 0,
      why: 'Each spec keeps one subject, and the journey spec is the only one that crosses the seam between settlement and withdrawal.'
    },
    {
      id: 'Q3',
      t: 'Does the fulfilment engine deploy alongside the API?',
      ctx: 'RUNBOOK.md release gate 2 holds the engine at DRY_RUN=true until the Rooter shop account sessions are re-established from a fresh login, the A1Topup token is in the secret manager, and the server IP is whitelisted. Deploying it costs roughly $9/mo of Railway memory because it holds a warm Chromium.',
      o: [
        'Leave it local-only until the sessions are rotated',
        'Deploy it with the API, at DRY_RUN=false'
      ],
      r: 0,
      why: 'Recommended 0 at the time. The client chose 1 — see the answer comment.'
    }
  ]
});

answer('mainnet-rehearsal-approach-r2-2026-12-15', {
  Q1: [0, 'sounds good'],
  Q2: [0, 'go'],
  Q3: [1, 'It will be deployed with our API as a dry run false.']
});

round({
  id: 'recharge-a1topup-r1-2026-12-15',
  title: 'Mobile recharge — the A1Topup adapter, and the screen it has to match',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Where are the A1Topup docs? What arrived is the token page again',
      ctx: "The screenshot is business.a1topup.com's token page: the credential, and one example URL (token / circlecode / operatorcode / number / amount / orderid / format=json). The 2026-12-05 decision doc records that the full contract was read on 2026-12-06 — six endpoints, operator and circle code tables, the Success/Failure/Pending vocabulary, five named error strings, a callback shape, and a sandbox whose last test digit picks the outcome. But that reading is second-hand prose in a decision doc; docs/vendor/ holds rooter only, and no A1Topup page, PDF or response sample is in this repository. An adapter cannot be written from a summary: the operator code table, the circle code table and the exact JSON bodies for api / status / balance are each needed verbatim.",
      o: [
        'Give me the docs (paste the pages, drop the PDF in docs/vendor/a1topup/, or give me the doc URL to fetch) — then the adapter is written against the real contract',
        'Give me sandbox access instead and I probe the six endpoints first-hand, the way Rooter was probed on 2026-12-06, and write docs/vendor/a1topup/observed-api.md from what answers',
        'Build to the second-hand summary in the decision doc and guess the operator and circle codes'
      ],
      r: 0,
      why: 'Option 2 is the stronger proof and is what was done for Rooter, but it still needs the sandbox base URL and a token that works from this machine. Option 3 invents a code table that silently recharges the wrong operator, which is money leaving for nothing. The docs plus one sandbox probe is the honest combination — 0 if you have the pages, 1 if you would rather I go and find out.'
    },
    {
      id: 'Q2',
      t: 'How much of the utilities screen does this slice cover?',
      ctx: "App.tsx routes four services into one UtilityFlow component: /customer/utilities/mobile-recharge, /dth, /electricity and /bill-payment. The dashboard's BillPaymentModal offers eight categories (mobile, electricity, DTH, broadband, piped gas, water, FASTag, game topup). You asked for mobile recharge. A1Topup's operator table is reported to carry more than mobile, but every tile beyond prepaid mobile is a different consumer-id format, a different validation, and in the bill cases a fetch-the-bill step the recharge endpoint has no equivalent of.",
      o: [
        'Prepaid mobile only. The other three routes stay Demo-badged mock exactly as they are today',
        'Prepaid mobile plus DTH — both are a number, an operator and an amount, so they are the same shape',
        'Every tile A1Topup can serve, in one slice'
      ],
      r: 0,
      why: 'It is what you asked for, it is the one flow the sandbox can prove end to end, and it makes the first real money movement through a new provider as small as it can be. DTH is genuinely the same shape and is a cheap follow-on once mobile is proven; bills are not, and nothing in the current screen collects a bill.'
    },
    {
      id: 'Q3',
      t: 'Does recharge go behind the existing FulfilmentProvider port, or get its own?',
      ctx: "Decision rule 1 (2026-12-05) says two providers, two adapters, one FulfilmentProvider port. That rule was written before the port existed in its present shape. As built, fulfilment.port.ts is pack-shaped: catalogue() returns products holding packs, packForOrder(packId) resolves a pack, and createOrder takes packId + productKeyword + amountInr. A1Topup has no catalogue endpoint at all and no pack ids — a recharge is circlecode + operatorcode + number + a free amount the customer types. Forcing it through the port means inventing synthetic pack ids for every amount a customer might enter, and a catalogue() that returns something fabricated.",
      o: [
        'A second, narrow RechargeProvider port beside FulfilmentProvider — operators(), createRecharge(), readRecharge() — with the mock/live selection, money rules and settlement machinery shared',
        'Keep one FulfilmentProvider port and model each operator as a product with synthetic packs',
        'No port — call A1Topup directly from the recharge service'
      ],
      r: 0,
      why: 'Rule 1 was really protecting two things: the browser never learns which provider is behind it, and a mock sits behind the same seam for tests. Both hold with a second port. The pack abstraction is the part that does not fit, and bending a free-amount recharge into fabricated pack ids would corrupt the gift card path for a rule that was about provider-agnosticism, not about this specific interface. Option 2 is a real cost to flag: a reviewer reading rule 1 literally will ask, so the design doc records the departure and why.'
    },
    {
      id: 'Q4',
      t: 'Its own order table, or generalise gift_card_order?',
      ctx: "gift_card_order and StoreSettlementService are tightly bound to vouchers: product_keyword, pack_id, pack_label, face_value_inr, the encrypted code, the vault source column, and a COMPLETED journal that splits LOCKED into EXTERNAL plus REVENUE using provider_cost_inr. A recharge has no code, no pack and no face value — it has an operator, a circle, a mobile number and one amount. The money path, though, is identical, and so is the migration cost of a second table.",
      o: [
        'A recharge_order table of its own, with its own settlement service modelled line for line on StoreSettlementService (AVAILABLE to LOCKED on submit; LOCKED to EXTERNAL plus REVENUE on success; LOCKED back to AVAILABLE on failure; Pending stays LOCKED)',
        'Widen gift_card_order with nullable recharge columns and one status machine for both',
        'A shared order table both features write to, migrating gift_card_order into it'
      ],
      r: 0,
      why: 'Option 1 keeps each table honest — no column that is null for half the rows — and the duplicated settlement logic is about 150 lines that are easy to audit side by side, which for money is a feature. Option 2 is the cheapest migration and the worst table. Option 3 is the cleanest end state and a rewrite of a path that currently moves real money; not worth it for the second feature.'
    },
    {
      id: 'Q5',
      t: 'What does the customer pay, and where is our margin?',
      ctx: "Gift cards charge the provider's customer_price and keep the difference from rooter_payable_price as REVENUE (rule 3). Recharge is the other way round: a 299 recharge puts exactly 299 of value on the phone, and A1Topup pays us a commission, so our cost is below 299 and the customer's price is fixed by the operator, not by us. The screen today shows USDT Required computed from the amount alone at a hardcoded 91.5.",
      o: [
        'Customer pays the recharge amount exactly, converted to USDT at the locked rate. Our commission from A1Topup is the REVENUE leg on COMPLETED',
        'Customer pays the recharge amount plus a visible platform fee, like the withdrawal fee',
        'Customer pays the amount and we take no margin in this slice'
      ],
      r: 0,
      why: 'Charging more than 299 for a 299 recharge is the one thing a customer will instantly compare against every other app and lose on. The commission is already the business model here and it maps onto the existing journal without inventing a fee row. If the commission is not known until the status call returns, say so and the REVENUE leg is computed at settlement rather than at purchase.'
    },
    {
      id: 'Q6',
      t: 'The circle code the API requires is not on the screen',
      ctx: "A1Topup's recharge URL requires circlecode as well as operatorcode. UtilityFlow (ops-pages.tsx:1288) collects an operator from four hardcoded buttons (Jio, Airtel, Vi, BSNL), a number, and an amount. There is no circle anywhere in the UI, and the 2026-12-05 ground rule says the confirmed screen is the source of truth and a disagreement with the provider gets raised rather than resolved silently in the backend's favour. This is that disagreement.",
      o: [
        'Add a circle picker to the screen, defaulted from the number where the operator allows it',
        'Derive the circle server-side from the mobile number prefix and never show it — refuse the recharge if it cannot be derived',
        'Send a fixed circle code for every recharge'
      ],
      r: 0,
      why: 'A wrong circle is a failed or mis-delivered recharge, and prefix-to-circle mapping stopped being reliable in India once mobile number portability landed — a Delhi number can sit on a Karnataka circle. Showing the field, pre-filled with our best guess and correctable, puts the one piece of knowledge we cannot derive in front of the person who has it. Option 3 is wrong often enough to lose money.'
    },
    {
      id: 'Q7',
      t: 'What happens to the money while a recharge is Pending?',
      ctx: "A1Topup answers Success, Failure or Pending, and a pending recharge can sit for minutes — the operator is the slow part. There is a callback (txid, status, opid) and a status endpoint. Decision rule 6 settled the equivalent for gift cards: on MANUAL_REVIEW the money stays LOCKED, shown as held, never auto-refunded, until a human resolves it. Rule 9 settled that an unverified public endpoint must never be able to mark an order COMPLETED, so webhook and polling both exist.",
      o: [
        'Mirror rule 6 exactly: Pending holds the funds LOCKED and shows as held; the poll sweep and the callback both settle it; no automatic refund on any timeout',
        'Refund automatically after a timeout and reconcile later if the recharge lands',
        'Treat Pending as success and credit the customer optimistically'
      ],
      r: 0,
      why: 'The callback is a query string with no signature in the documented shape, so on its own it can never be allowed to settle money — the sweep calling the status endpoint is the authority and the callback only wakes it early. An automatic refund on a recharge that later succeeds pays for the recharge twice, which is the exact failure rule 6 exists to prevent.'
    },
    {
      id: 'Q8',
      t: 'Who gets the UTILITY capability? (carried over from 2026-12-05)',
      ctx: "The UTILITY capability key already exists in the capability_key enum and is deliberately granted to nobody — v1.service.ts:72 says so in a comment, and purchase.service.spec.ts asserts the role_capability table holds no UTILITY row. The 2026-12-05 doc left the same question open for GIFT_CARD and marked it carried to the next round. Staff roles get neither; staff do not buy.",
      o: [
        'CUSTOMER only',
        'CUSTOMER and MERCHANT, matching GIFT_CARD',
        'Granted to nobody and enabled per user by hand while it is proven'
      ],
      r: 0,
      why: 'A merchant desk exists to provide liquidity, not to recharge phones, and nobody has asked for it. Per-user DENY already works in CapabilityService, so a risk hold needs no new machinery either way. Option 2 if you expect merchants to use the consumer side of the app like anyone else.'
    }
  ]
});

round({
  id: 'recharge-a1topup-r1b-2026-12-15',
  title: 'Mobile recharge — amendment: backend only, another team wires the screen',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Scope narrowed mid-round: we build the API, another team wires the UI',
      ctx: "Round recharge-a1topup-r1 was written assuming one team did both halves. You have since said the UI integration goes to another team, so nothing under web/ is touched by this work and UtilityFlow stays exactly as it is, Demo-badged. Q1 through Q5, Q7 and Q8 of that round are unaffected — they are all backend decisions. Q6 changes: the circle is no longer a question about whether a picker appears on a screen we control, it is a question about what our request body requires of whoever calls it. Q2 changes from which screens to which endpoints.",
      o: [
        'Confirmed — backend only. The deliverable is the routes, the adapter, the order table, the settlement path, and a written contract the other team builds against',
        'Backend plus a thin web/ adapter function (like store-adapter.ts) so the other team has typed calls ready, but no screen changes'
      ],
      r: 0,
      why: 'Taking you at your word. Option 1 is the clean seam: they get an OpenAPI-shaped document in docs/ and own everything in the browser. Option 1 with a caveat worth naming — a written contract is only as good as its examples, so the deliverable includes a real sandbox request and response for each route, not just field tables.'
    },
    {
      id: 'Q2',
      t: 'Revised Q6 — the circle code, now that it is a request field rather than a screen field',
      ctx: "A1Topup requires circlecode alongside operatorcode. Since the screen is not ours, the question is what POST /v1/recharge/orders demands. Mobile number portability means a number's prefix no longer reliably tells you its circle, so deriving it server-side is a guess that fails in the direction of a mis-delivered recharge. Whatever is chosen, the other team must be told, because today's screen collects no circle at all.",
      o: [
        'circleCode is a required field on the request. We publish GET /v1/recharge/operators returning the operator and circle tables so their picker is server-driven, never hardcoded',
        'circleCode is optional; when absent we derive it from the number prefix and refuse the order if we cannot',
        'We derive it always and never expose it'
      ],
      r: 0,
      why: 'A required field is the honest contract: we cannot know the circle, the caller can ask the customer, and a server-driven operator list means their picker never drifts from the provider table the way the four hardcoded buttons on the current screen already have. It does mean a screen change is unavoidable on their side, which is worth telling them now rather than at integration.'
    }
  ]
});

round({
  id: 'recharge-a1topup-r1c-2026-12-15',
  title: 'Mobile recharge — the contract is in, and the token does not work',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Round r1 Q1 is closed — I went and got the documentation',
      ctx: "The vendor publishes a full integration guide at a1topup.com/api/recharge-api-integration. It is now transcribed into docs/vendor/a1topup/OBSERVED-API.md: both base prefixes, five endpoints, every parameter, the JSON bodies, the Success/Failure/Pending vocabulary, the five error strings, the callback shape, the sandbox digit rules, the dispute API, and the operator and circle tables. I also probed the host read-only — no recharge placed, no money moved — and the endpoints answer with exactly the documented error strings, typo included. A separate GitHub sample repo from the vendor contradicts the guide on four points (username/password auth, no sandbox, optional circlecode); the guide matches your token page and the live host, so the repo is recorded as stale and ignored.",
      o: [
        'Noted — no action needed, the blocker is closed',
        'Ask the vendor to confirm the guide supersedes their GitHub samples before building'
      ],
      r: 0,
      why: 'Your own token page says "Send only token — remove username and pwd", which settles the only contradiction that could have cost real money. Worth mentioning to them in passing, but not worth waiting on.'
    },
    {
      id: 'Q2',
      t: 'The token in the screenshot does not authenticate',
      ctx: "Probed read-only on 2026-12-15. Both /sandbox/balance and /recharge/balance, and both status endpoints, answer 'Authentication fail! Invalid token' — the identical string the host returns for a token I invented for the test. A missing token gives a different reply ('Paramenter is missing'), so the token is being read and rejected rather than ignored. The IP whitelist is not the cause: sandbox needs no whitelist, and an unwhitelisted IP answers 'Invalid IP', not 'Invalid token'. The vendor's guide says generating a new token invalidates the previous one immediately, so the likeliest story is that the screenshot captured a token a later one has replaced. Nothing beyond the two reads can be exercised until this is fixed — the sandbox is the whole test strategy.",
      o: [
        'Generate a fresh token in Developer > API Token and send it; I check it against /sandbox/balance (a working one answers 10000.00) before building anything on it',
        'I build the adapter against the documented contract now and we discover whether it works when a token arrives',
        'Ask the vendor why this token is rejected before generating another'
      ],
      r: 0,
      why: 'One curl answers it in seconds, and a wrong assumption here is not visible until the first recharge. Option 2 is not unreasonable — the contract is complete enough to build against, and the sandbox digit rules mean the tests can be written now — but it means the adapter has never once spoken to the real host, which is exactly the gap that made the Rooter probes worth doing. Option 3 only if a fresh token is also rejected. Whichever way: the new token goes in the hosting secret manager and not into a chat window, since this one is burned either way.'
    },
    {
      id: 'Q3',
      t: 'Revised again — circlecode accepts 0 for unknown, so no picker is forced',
      ctx: "Round r1 Q6, and its revision in r1b Q2, both assumed the circle had to come from somewhere and recommended a required field plus a server-driven operator list. The guide says circlecode is required but that 0 is accepted and means unknown, and the vendor resolves it. That is strictly better than any guess we could make: mobile number portability broke prefix-to-circle mapping years ago, so our best derivation would be wrong some of the time and wrong in the direction of a mis-delivered recharge. One real constraint survives for the other team: the operator list cannot be the four hardcoded buttons on the current screen. BSNL is two codes (BT for top-up, BR for special tariff), and Vodafone and Idea are still separate codes years after the merger into Vi.",
      o: [
        'circleCode optional on our request, defaulting to 0; we publish GET /v1/recharge/operators so their picker is server-driven and the BSNL and Vi splits are handled in one place',
        'circleCode required from the caller, as previously recommended',
        'Always send 0 and never expose circle at all'
      ],
      r: 0,
      why: 'It asks the customer for nothing we cannot already handle, while leaving the field open for a caller who does know. Option 3 is nearly as good and simpler, but a customer who knows their circle gets a marginally better routing by saying so, and the field costs one nullable column. The operator endpoint is the part that matters either way — without it the other team hardcodes four buttons and silently cannot recharge a BSNL STV.'
    }
  ]
});

/* Consolidated into recharge-a1topup-r2 below. Split across three rounds the
   page renders only the last of as open, which made them awkward to answer;
   every still-live question is carried forward verbatim, and the two that
   were overtaken (the missing docs, the circle picker) are closed on their
   own terms. */
settle('recharge-a1topup-r1-2026-12-15', 'Consolidated into recharge-a1topup-r2-2026-12-15. Q1 closed by fetching the vendor guide; Q6 superseded once circlecode=0 turned out to be accepted. The other six are carried forward.');
settle('recharge-a1topup-r1b-2026-12-15', 'Consolidated into recharge-a1topup-r2-2026-12-15.');
settle('recharge-a1topup-r1c-2026-12-15', 'Consolidated into recharge-a1topup-r2-2026-12-15.');

round({
  id: 'recharge-a1topup-r2-2026-12-15',
  title: 'Mobile recharge on A1Topup — every open question, in one round',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The token does not authenticate — the one blocking item',
      ctx: "Probed read-only on 2026-12-15, no recharge placed. Both /sandbox and /recharge, both /balance and /status, all answer 'Authentication fail! Invalid token' — the identical string the host gives for a token invented for the test. Omitting the token entirely gives a different reply ('Paramenter is missing'), so it is being read and rejected rather than ignored. The IP whitelist is not the cause: the sandbox needs none, and an un-whitelisted IP answers 'Invalid IP'. The vendor's guide says generating a new token invalidates the old one at once, so the screenshot most likely caught one that has since been replaced. docs/vendor/a1topup/probe.sh runs the check.",
      o: [
        'Generate a fresh token in Developer > API Token and send it; I verify it against /sandbox/balance (10000.00 means working) before anything else',
        'Carry on against the mock and find out when a token eventually arrives',
        'Ask the vendor why this specific token is rejected before generating another'
      ],
      r: 0,
      why: 'One curl settles it. Everything else is already built and testable without it, but the adapter has never once spoken to the real host — the Rooter integration found two wire-shape assumptions wrong only by probing, and this one has not had that chance. The new token goes in the hosting secret manager, not a chat window: this one is burned either way.'
    },
    {
      id: 'Q2',
      t: 'Backend only, with the UI going to another team — confirming',
      ctx: "You said the UI integration goes to another team, so nothing under web/ has been touched and UtilityFlow keeps its Demo badge. The deliverable is the routes, the adapter, the order table, the settlement path, and a contract document they build against.",
      o: [
        'Confirmed — backend plus a written contract with real request and response examples',
        'Also add a thin typed web/ adapter function (like store-adapter.ts) so they have ready-made calls, still no screen changes'
      ],
      r: 0,
      why: 'Built this way. Option 1 is a small addition if they would rather not hand-roll the fetch calls.'
    },
    {
      id: 'Q3',
      t: 'How much of the utilities screen does this cover?',
      ctx: "App.tsx routes four services into one UtilityFlow component (mobile-recharge, dth, electricity, bill-payment) and the dashboard modal offers eight tiles. A1Topup's operator table covers DTH, postpaid, landline, gas, about seventy electricity boards, fourteen FASTag banks and insurance. Every tile beyond prepaid mobile is a different consumer-id format and a different validation; the bill tiles also need a fetch-the-bill step the recharge endpoint has no equivalent of. Built as mobile prepaid only.",
      o: [
        'Prepaid mobile only; the other routes stay Demo-badged mock',
        'Prepaid mobile plus DTH — both are a number, an operator and an amount',
        'Every tile A1Topup can serve'
      ],
      r: 0,
      why: 'What you asked for, and the one flow the sandbox proves end to end. DTH is genuinely the same shape and is a cheap follow-on. A seventy-row electricity table copied by hand is seventy chances to mistype a code that sends money to the wrong board.'
    },
    {
      id: 'Q4',
      t: 'A second port, or the existing FulfilmentProvider?',
      ctx: "Decision rule 1 (2026-12-05) says two providers, two adapters, one FulfilmentProvider port — written before that port existed in its present shape. As built it is pack-shaped: catalogue() returns products holding packs, packForOrder(packId), createOrder({packId, productKeyword, amountInr}). A1Topup has no catalogue endpoint and no packs; a recharge is an operator, a circle, a number and a free amount. Built as a second RechargeProvider port, which is a deliberate departure from a written rule and the main thing worth challenging here.",
      o: [
        'A second RechargeProvider port beside FulfilmentProvider, sharing the money rules, the mock-by-environment seam and the settlement machinery',
        'One port, modelling each operator as a product with synthetic packs per amount',
        'No port — call A1Topup from the service'
      ],
      r: 0,
      why: 'Rule 1 was protecting two properties — the browser never learns which provider is behind a purchase, and a mock sits behind the same seam for every test. Both survive a second port. Option 1 means fabricating a pack id for every rupee amount and a catalogue() that invents its return value, which damages the gift card path to honour the letter of the rule.'
    },
    {
      id: 'Q5',
      t: 'Its own order table, or widen gift_card_order?',
      ctx: "gift_card_order carries product_keyword, pack_id, pack_label, face_value_inr, four secret_* columns and a vault source. A recharge has none of them and brings an operator code, a circle code and a number instead. Built as its own recharge_order table with its own settlement service, modelled line for line on StoreSettlementService.",
      o: [
        'Its own recharge_order table and its own settlement service',
        'Widen gift_card_order with nullable recharge columns, one status machine for both',
        'One shared order table, migrating gift_card_order into it'
      ],
      r: 0,
      why: 'Option 1 keeps both tables honest — no column that is null for half the rows. The duplicated settlement logic is about 150 lines, and for money code two journals that can be read side by side is closer to a feature than a cost. Option 2 is the cheapest migration and the worst table.'
    },
    {
      id: 'Q6',
      t: 'What does the customer pay, and where is the margin?',
      ctx: "Recharge inverts the gift card economics. A gift card is bought below face value and sold at a marked-up customer_price. A 299 recharge puts exactly 299 on the phone — the operator fixes the price, not us — and A1Topup pays us a commission out of it, so our cost is below what the customer pays and there is no markup anywhere. Their commission=1 parameter returns 'debited' on the same response that places the recharge, so the cost is known at purchase without any catalogue.",
      o: [
        'Customer pays the recharge amount exactly, converted at the locked rate; the commission is the REVENUE leg on success',
        'Customer pays the amount plus a visible platform fee, like the withdrawal fee',
        'Customer pays the amount and we take no margin in this slice'
      ],
      r: 0,
      why: 'Charging more than 299 for a 299 recharge is instantly comparable against every other app in India, on the one screen where comparison is easiest. The commission is already the business model and maps onto the existing journal with no fee row invented.'
    },
    {
      id: 'Q7',
      t: 'What happens to the money while a recharge is Pending?',
      ctx: "A1Topup answers Success, Failure or Pending, and their guidance for Pending is explicitly 'do not resend'. A pending recharge can sit for minutes. There is a callback and a status endpoint. Decision rule 6 settled the equivalent for gift cards: the money stays LOCKED, shown as held, never auto-refunded. Their callback is a bare query string — ?txid=&status=&opid= — with no signature, no secret and no timestamp, and txid is our order id despite the name, so anyone who guesses an order id could post a Success.",
      o: [
        'Mirror rule 6: Pending holds the funds LOCKED; the callback only wakes the poller early and /status is the sole authority; no automatic refund on any timeout',
        'Refund automatically after a timeout and reconcile later if the recharge lands',
        'Treat Pending as success'
      ],
      r: 0,
      why: 'Refunding a recharge that later succeeds pays for it twice, and that is the single most expensive mistake available here. The unsigned callback can never be allowed to settle money on its own — it is weaker than Rooter, where HMAC over the raw body is verified, and that cannot be fixed from our side. What can be fixed is never trusting it.'
    },
    {
      id: 'Q8',
      t: 'The circle code',
      ctx: "A1Topup requires circlecode alongside operatorcode, but accepts 0 meaning unknown and resolves it themselves. Mobile number portability broke prefix-to-circle mapping years ago, so a Delhi number can sit on a Karnataka circle and any derivation of ours would be wrong some of the time — wrong in the direction of a mis-delivered recharge. Separately, the operator list cannot be the four hardcoded buttons the current screen has: BSNL is two codes (BT top-up, BR special tariff) and Vi is still two codes (V Vodafone, I Idea) years after the merger.",
      o: [
        'circleCode optional, defaulting to 0, and GET /v1/recharge/operators serves the operator and circle tables so the other team picker is server-driven',
        'circleCode required from the caller',
        'Always send 0 and never expose circle at all'
      ],
      r: 0,
      why: 'It asks the customer for nothing we cannot already handle while leaving the field open for one who does know. Option 2 is nearly as good and simpler. The operator endpoint is the part that matters either way — without it they hardcode four buttons and silently cannot recharge a BSNL special tariff.'
    },
    {
      id: 'Q9',
      t: 'Who gets the UTILITY capability?',
      ctx: "UTILITY already exists in the capability_key enum and is deliberately granted to nobody — v1.service.ts says so in a comment and a test asserts the role_capability table holds no UTILITY row. The 2026-12-05 doc left the same question open for GIFT_CARD and marked it carried forward. Staff roles get neither; staff do not buy. Per-user DENY overrides already work in CapabilityService, so a risk hold needs no new machinery whichever is chosen.",
      o: [
        'CUSTOMER only',
        'CUSTOMER and MERCHANT, matching GIFT_CARD',
        'Nobody by default; enabled per user by hand while it is proven'
      ],
      r: 0,
      why: 'A merchant desk exists to provide liquidity, not to recharge phones, and nobody has asked for it. Option 1 if you expect merchants to use the consumer side of the app like anyone else.'
    },
    {
      id: 'Q10',
      t: 'Their GitHub samples contradict their own guide',
      ctx: "The vendor publishes code samples at github.com/A1topup/a1topup-recharge-api that disagree with their integration guide on four points: username+pwd auth rather than token, 'no separate sandbox exists, test with live 10-rupee recharges', circlecode optional, and six extra endpoints. Your own token page settles the first — 'Send only token, remove username and pwd' — and the guide matches the endpoints that actually answer, so the repo is recorded as stale in docs/vendor/a1topup/OBSERVED-API.md and ignored.",
      o: [
        'Noted — no action needed',
        'Mention it to the vendor so they fix or retire the samples'
      ],
      r: 0,
      why: 'Following those samples would have meant building username/password auth and testing against live with real money. Worth telling them in passing, not worth waiting on.'
    }
  ]
});

/* Repair, 2026-12-15 — the page stopped rendering partway down.

   `mainnet-rehearsal-approach-r2-2026-12-15` was written with `settled: true`.
   The renderer treats `settled` as a *note string* — `if (r.settled) ...
   esc(r.settled)` — and `esc` is `s => s.replace(...)`, so a boolean passes
   the truthiness guard and then throws `s.replace is not a function`. That
   kills the whole `ROUNDS.forEach`, so every round from that one onward
   silently vanished from the page while `copyRound` kept working, because it
   reads ROUNDS directly and never goes through the renderer.

   Normalised here rather than edited in place, because this file is
   append-only. `delete` rather than a coerced string: `true` was never a note,
   it was someone meaning `settled: false`, and inventing a sentence to show
   under the heading would put words in their mouth. Dropping the key makes the
   guard falsy and the round renders exactly as it should have all along.

   Written as a sweep over every round, not a single id, so the next boolean
   typed into this field is harmless instead of blanking the page again. */
ROUNDS.forEach((r) => {
  if (r.settled && typeof r.settled !== 'string') delete r.settled;
});

answer('recharge-a1topup-r2-2026-12-15', {
  Q1: [0, 'Fresh token to be generated and sent; verified against /sandbox/balance before anything is built on it.'],
  Q2: [0, 'Backend plus a written contract with real request and response examples.'],
  Q3: [2, 'Every tile A1Topup can serve — NOT the recommended mobile-only slice. Widens scope to DTH, postpaid, landline, gas, ~70 electricity boards, 14 FASTag banks and insurance, and brings the value1/value2 biller fields with it.'],
  Q4: [0, 'explain this in detail'],
  Q5: [0, ''],
  Q6: [0, ''],
  Q7: [0, ''],
  Q8: [0, ''],
  Q9: [0, ''],
  Q10: [0, '']
});

/* Q3 CHANGED by the client, 2026-12-15, same day. "Every tile A1Topup can
   serve" was answered first and revised to mobile + DTH within the hour,
   after the fallout was laid out: 131 operator codes, 88 of them electricity
   boards that cannot be verified against anything; no bill-fetch endpoint, so
   a customer would have to know their exact electricity bill and type it in;
   and a policyholder's date of birth landing in the orders table for the two
   insurance codes. Re-answered rather than edited — the first pick stays
   visible in the comment, per the "mark it Changed, do not delete it" rule.
   Q1 also gains the client's note that the real token arrives tomorrow and
   the sandbox is the target until then. */
answer('recharge-a1topup-r2-2026-12-15', {
  Q1: [0, 'Real token arrives 2026-12-16; build and test against the sandbox until then. CHANGED from the original note — the token is promised rather than supplied.'],
  Q2: [0, 'Backend plus a written contract with real request and response examples.'],
  Q3: [1, 'CHANGED 2026-12-15: first answered 2 ("every tile A1Topup can serve"), revised within the hour to 1 — mobile prepaid plus DTH. The two are the same shape (a number, an operator, an amount), which is what makes them one slice. The 120 codes for postpaid, landline, gas, electricity, FASTag and insurance are not transcribed, and the value1/value2 plumbing those tiles need was removed rather than left dormant.'],
  Q4: [0, 'explain this in detail — answered in chat: the existing FulfilmentProvider port is pack-shaped (catalogue, packForOrder, createOrder by packId) and A1Topup has no catalogue and no packs, so reuse would mean fabricating a pack id per rupee amount and a catalogue() with nothing to return. The two properties rule 1 protected — the browser never learns the provider, and a mock sits behind the same seam — both survive a second port.'],
  Q5: [0, ''],
  Q6: [0, ''],
  Q7: [0, ''],
  Q8: [0, ''],
  Q9: [0, ''],
  Q10: [0, '']
});

round({ id:'oauth1', title:'Google OAuth — wiring it for a real domain', settled:false, qs:[
  { id:'Q1', t:'What is the domain, and where is the app actually served from today?',
    ctx:'Google checks the origin exactly. One client ID needs every origin listed: the production domain, the staging domain, and http://localhost:5173 for development. I cannot guess them.',
    o:['Apex + www of one domain, plus localhost — I will paste the exact hostnames',
       'One subdomain only (e.g. app.example.com) plus localhost',
       'Domain bought but nothing deployed yet — localhost only for now, add the rest later'],
    r:2, why:'Nothing is deployed from this branch yet, so a localhost-only client is the only one you can test today. Adding origins later is a 1-minute edit in the console, no code change.' },

  { id:'Q2', t:'Which Google flow?',
    ctx:'The backend seam already verifies an ID token (google-oauth.service.ts verifyIdToken). It is wired into nothing: no module registers it, no route calls it. Either flow needs new code.',
    o:['Google Identity Services in the browser: the button returns an ID token, the browser POSTs it to a new /v1/auth/google route. Needs Authorized JavaScript origins only. No redirect URI, no client secret in play.',
       'Server-side authorization-code redirect: browser goes to Google, Google redirects to /api/v1/auth/google/callback, the API exchanges the code with the client secret. Needs exact redirect URIs per environment.'],
    r:0, why:'It is what the existing service already does, it is the smaller change, and a redirect flow buys nothing here because we do not need a Google refresh token or Google API access — only the identity.' },

  { id:'Q3', t:'Does Google sign-in still require the email OTP?',
    ctx:'PRD 9.1: email + password, then a one-time code to that email, both required every time. Google already proves control of the mailbox. This is a security decision, so it is yours.',
    o:['Google sign-in replaces the OTP step: verified Google email goes straight to a session. TOTP still gates all money.',
       'Google sign-in still sends an email OTP. Same number of steps as password login; Google only saves typing a password.',
       'Google sign-in is for registration only; returning users use email + password + OTP.'],
    r:0, why:'A Google ID token with email_verified is stronger evidence than a code mailed to the same address — the OTP would be verifying the mailbox we just proved. The financial gate (TOTP, and a fresh code per withdrawal) is untouched either way.' },

  { id:'Q4', t:'A Google sign-in arrives for an email that already has a password account. What happens?',
    ctx:'This is the classic account-takeover hole if it is got wrong. The decision is whether a verified Google email is allowed to take over an existing local account.',
    o:['Link automatically when Google says email_verified is true. One account, two ways in.',
       'Refuse and tell them to sign in with their password first, then link Google from the profile page.',
       'Link automatically, and email the account owner that Google was linked.'],
    r:2, why:'Option 0 is safe only because we require email_verified, but a silent link is invisible to the owner; option 1 is the strictest and the most annoying. The notification makes the link auditable without adding a step.' },

  { id:'Q5', t:'How far does this turn go?',
    ctx:'The button in web/src/features/auth/pages.tsx is a demo mock today: on login it signs in the first DEMO_ACCOUNTS entry, on register it fills the form with a random email. Pasting GOOGLE_CLIENT_ID into .env changes nothing at all right now.',
    o:['Full slice: backend route, user linking, session issuance, real button, tests. I supply the credentials when you ask.',
       'Backend only: the route and its tests. The web button stays mock until later.',
       'Console walkthrough only: tell me exactly what to click and which values to set, no code yet.'],
    r:0, why:'A half-wired OAuth is the state we are already in, and it is the state that misleads — the button looks like it works. One slice end to end is also the only version that can be tested.' },

  { id:'Q6', t:'Should the same domain also get wired into email and CORS this turn?',
    ctx:'The domain unblocks two other unset things: MAIL_FROM for Resend (email OTP currently goes to the application log, or out as onboarding@resend.dev which only Resend accepts to your own address) and WEB_ORIGIN, which is still http://localhost:5173.',
    o:['No — OAuth only this turn, keep the change small',
       'Yes — document all three in .env.example and the deploy notes, but change no defaults',
       'Yes, and set the real values now (needs the Resend DKIM/SPF records verified first)'],
    r:1, why:'Documenting costs nothing and the three settings fail in confusingly similar ways when the domain is half-applied. Setting real values waits on DNS you may not have added yet.' }
]});

answer('oauth1', {
  Q1:[2, ''],
  Q2:[0, ''],
  Q3:[0, ''],
  Q4:[2, ''],
  Q5:[0, ''],
  Q6:[1, 'Will change this at deployment time'],
});

round({
  id: 'resend-domain',
  title: 'Resend — configuring the verified sending domain',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Which name should FundFusion send mail from?',
      ctx: 'Paste the actual domain in the comment box — I do not have it yet. Resend verifies a domain by asking you to publish an MX record and an SPF TXT record on the sending name, plus a DKIM TXT at resend._domainkey. That MX record is the deciding detail: if the root domain already receives mail (Google Workspace, Zoho, anything), adding Resend’s MX there fights the existing one. Code side this is one line — MAIL_FROM in api/.env. email.module.ts already falls back to onboarding@resend.dev and warns loudly whenever MAIL_FROM is unset.',
      o: [
        'A send-only subdomain: noreply@mail.<domain>',
        'A send-only subdomain: noreply@send.<domain>',
        'The root domain directly: noreply@<domain>',
      ],
      r: 0,
      why: 'A dedicated subdomain keeps transactional reputation separate from whatever the root domain does, and its MX record cannot collide with inbound mail on the root. mail. is the conventional spelling and the one Resend suggests first. Only pick the root if the domain receives no mail at all and never will.',
    },
    {
      id: 'Q2',
      t: 'Which Resend region should the domain be created in?',
      ctx: 'Chosen once, when the domain is added, and not changeable afterwards without re-verifying. It sets where the send API call is handled. Customers are in India.',
      o: [
        'ap-northeast-1 (Tokyo) — closest to India',
        'us-east-1 (N. Virginia) — Resend’s default',
        'eu-west-1 (Ireland)',
      ],
      r: 0,
      why: 'Tokyo is the nearest region Resend offers to India, so the OTP send call has the shortest round trip from an India-hosted API. The difference is small but it is free, and the choice is awkward to reverse.',
    },
    {
      id: 'Q3',
      t: 'Add a DMARC record while you are in the DNS panel?',
      ctx: 'Not required for Resend to verify. It is one more TXT record at _dmarc.<sending name>. Gmail and Yahoo require DMARC for bulk senders and increasingly weigh it for everyone; a sign-in OTP that lands in spam is a locked-out customer.',
      o: [
        'Yes — p=none now, tighten later once mail is flowing',
        'Yes — p=quarantine straight away',
        'No — skip it for v1',
      ],
      r: 0,
      why: 'p=none asks receivers to report without rejecting anything, so it cannot break delivery while the domain is new. Tightening to quarantine is a one-line edit once you have seen a week of clean sends.',
    },
  ],
});

answer('resend-domain', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, ''],
});

round({
  id: 'resend-domain-2',
  title: 'Resend — the one thing still missing: the domain itself',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'What is the domain you bought?',
      ctx: 'Round resend-domain settled the shape — noreply@mail.<domain>, Tokyo, DMARC p=none — but the comment box came back empty, so I still do not have the name. Two candidates appear in the repo, both only as hardcoded demo strings in the web UI (support@fundfusion.io in the marketing and profile pages, a fundfusion.dev referral link in ops-pages.tsx). Neither proves what you actually registered, and guessing wrong puts a sender in api/.env that Resend will never verify. If it is neither, pick Other and type it in the comment.',
      o: [
        'fundfusion.io  →  MAIL_FROM="FundFusion <noreply@mail.fundfusion.io>"',
        'fundfusion.dev  →  MAIL_FROM="FundFusion <noreply@mail.fundfusion.dev>"',
      ],
      r: 0,
      why: 'Only a lean guess: fundfusion.io is the one the UI already treats as the real contact domain (support@fundfusion.io appears in the marketing page, the customer profile page and the pay links), while fundfusion.dev shows up once in a mock referral link. Correct me in the comment if you bought something else.',
    },
  ],
});

round({
  id: 'recharge-sandbox-and-ui-2026-12-17',
  title: 'Recharge: the sandbox integration, and the screen you asked me to build',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The A1Topup sandbox token — do you have one that works?',
      ctx: 'There is no A1TOPUP_TOKEN anywhere on this machine: not in api/.env, not in engine/.env, and the repo has only .env.example with the field blank. The token supplied on 2026-12-15 answered "Authentication fail! Invalid token" on every read-only probe against both the /sandbox and /recharge prefixes — the same string the host returns for a token invented for the test, so it is parsed and rejected, not ignored. The client was due to supply the real one on 2026-12-16, which was yesterday. Without a token I can point the config at the sandbox and wire everything, but I cannot run a single real call, so "integrated against the sandbox" would still mean "integrated against the mock". The sandbox needs no IP whitelist and moves no real money, so one working token unblocks the whole thing: docs/vendor/a1topup/probe.sh is one curl.',
      o: [
        'I have a token — I will paste it, you put it in api/.env and probe',
        'No token yet — chase the client, and meanwhile build the UI against the mock',
        'No token yet — build the UI against the mock and do not chase anyone',
      ],
      r: 0,
      why: 'A working token is the only thing that turns a documented contract into an observed one. The Rooter integration found two wire-shape assumptions wrong purely by probing, and this adapter has never once spoken to A1Topup. Everything else I can build either way, so the token is the only item on this page that is genuinely blocked.',
    },
    {
      id: 'Q2',
      t: 'How does the recharge screen show "₹299 ≈ 3.27 USDT" before the customer taps pay?',
      ctx: 'This is the one gap between the finished backend and a screen, and it decides what I build. A gift card screen never does arithmetic: GET /v1/store/catalogue hands back a server-computed usdtAmount for every pack, as a string. A recharge has no catalogue and no packs — the customer types any amount they like — and POST /v1/recharge/orders requires a shownUsdt figure, which it then compares against its own computation within a 50bps band. Nothing on the server today converts an arbitrary rupee amount into USDT for a screen. The web has no decimal library on purpose, and PRD 5.1 says a JavaScript number never holds money; every float division in web/ today sits in a demo mock with a hardcoded rate of 91.5 or 84.25, including the UtilityFlow screen this work replaces.',
      o: [
        'Add GET /v1/recharge/quote?amountInr=299 — the server returns the rupee amount, the rate and the USDT figure as strings, and the screen displays them untouched',
        'Add a decimal library to web/ and divide in the browser against the wallet rate',
        'Offer only fixed amounts (99, 199, 299, 499...), each quoted by the server in one call',
      ],
      r: 0,
      why: 'Option 1 is about forty lines beside the existing operators route, reuses the exact referenceRate the purchase path already compares against, and keeps the money rule intact — the browser never divides, it only prints what the server computed. Option 2 would be the first money arithmetic in the browser in this codebase, and it would be in the one screen where a wrong figure is a wrong debit. Option 3 is the cheapest, but A1Topup has no plan catalogue, so the presets would be our invention and a customer who wants to put 250 on a phone could not.',
    },
    {
      id: 'Q3',
      t: 'What does the customer look at while a recharge is still pending?',
      ctx: 'A recharge is not instant and cannot be made instant. A1Topup can answer Pending, their callback carries no signature so it is believed about nothing, and a 30-second sweep calling /status is the only thing that settles the order. Meanwhile the customer\'s USDT sits LOCKED — debited from spendable, not yet spent. So there is a real window, usually around a minute, where the honest answer is "we do not know yet". The gift card screen holds the shopper in a modal polling every 2 seconds, which works because a voucher lands in about a second and the modal has a code to reveal at the end. A recharge has no code and a longer wait.',
      o: [
        'Keep them on a receipt screen that polls and updates itself, with the money shown as held, and let them leave whenever they want',
        'Close the flow immediately and show the pending recharge as a row in a history list they can check',
        'Hold them in a blocking modal until it resolves, like the gift card flow',
      ],
      r: 0,
      why: 'Option 1 tells the truth without trapping anyone: the held funds are named as held rather than silently missing from the balance, and someone who does not want to watch a spinner for a minute can walk away and come back. Option 3 is the gift card pattern, but a blocking modal over a wait that can exceed a minute reads as a hang, and the one thing worse than waiting is believing it broke and recharging again.',
    },
    {
      id: 'Q4',
      t: 'Where does a customer find a recharge they made last week?',
      ctx: 'Gift cards have a dedicated screen at /customer/gift-cards/orders, reached from the gift card page. Recharge orders live in their own table with their own statuses, and GET /v1/recharge/orders already serves them paged. The question is only whether they get their own screen or fold into something that exists. Worth noting the wallet activity feed is built from ledger journals, so a pending recharge — which deliberately writes no journal until it settles — would be invisible there until the moment it resolves.',
      o: [
        'Its own screen at /customer/utilities/recharges, linked from the recharge page, mirroring gift card orders',
        'Fold recharges into the wallet activity feed alongside everything else',
        'No history screen for now — the receipt is the only place a recharge appears',
      ],
      r: 0,
      why: 'Its own screen matches the pattern already in the app and dodges the pending-invisibility problem entirely, because it reads the order table rather than the ledger. Folding into wallet activity sounds tidier but would show a recharge only after it settled, which is exactly the period a customer most wants to look it up.',
    },
  ],
});

answer('recharge-sandbox-and-ui-2026-12-17', {
  Q1: [0, 'Token supplied 2026-12-17 and it works: /sandbox/balance answers 10000.00 from this non-whitelisted machine. Sandbox needs no whitelist, as the vendor documented. Eight sandbox recharges placed the same day.'],
});

round({
  id: 'recharge-sandbox-observed-2026-12-17',
  title: 'The sandbox answered, and one thing it says contradicts the vendor guide',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The sandbox never tells us our own cost. What should a successful recharge do when the commission block is missing?',
      ctx: 'I sent commission=1 with format=json on every call. The vendor guide says that adds commission, debited and balance to the response. Not one of the eight recharges came back with any of them — not from /api, not from /status, not for mobile, not for DTH, and not in the comma-separated form either. Every body carries exactly six fields. This is load bearing: debited IS our cost, and the COMPLETED journal splits the locked USDT into EXTERNAL (the cost) plus REVENUE (the remainder). With no debited there is nothing to split on, so RechargeSettlementService writes no journal, holds the order at PROCESSING and leaves the money LOCKED. That is right for a one-off gap and a permanent hang when the field never comes — so against this sandbox, every successful recharge locks a customer\'s funds forever. The mock always returns a debited, which is why 76 tests pass against a shape this host does not produce. My read is that the sandbox is a stub with no float to take a commission from, and that live does return the block — but live is behind release gate 5.4.4 and cannot be checked.',
      o: [
        'Treat a missing figure as zero commission: cost = the full amount, REVENUE leg is zero, the order completes and the gap is logged loudly for reconciliation',
        'Re-read a few times, then settle at zero commission and flag the order for an admin',
        'Leave it exactly as it is — funds stay locked and an admin resolves each one by hand',
      ],
      r: 0,
      why: 'Option 1 never overstates anything: the customer paid the amount, their phone got the amount, and we simply book no margin on it. The journal balances, the order completes, and understated revenue is recoverable later as a compensating entry — which the money rules already treat as the normal way to correct a ledger. Option 3 is what happens today, and on this sandbox it means no recharge can ever be tested end to end, with every test customer\'s funds stuck. The thing I would not do is guess a commission rate: a made-up margin in a real journal is worse than a missing one.',
    },
    {
      id: 'Q2',
      t: 'Should a "Transaction not found" read-back refund straight away, or wait first?',
      ctx: 'Asking /status for an orderid the vendor never saw answers Failure with Transaction not found and txid "0". That string is not in the adapter\'s fault list, so it is read as a genuine rejection and the customer is refunded. That is correct when the submission never reached A1Topup. It is wrong in one narrow window: if a submission is still in flight, or has reached them but is not yet recorded, the sweep reads "not found", refunds the customer, and the recharge lands afterwards. The customer keeps the money and gets the recharge. The design document names this exact outcome as the single most expensive mistake available here, and the three-phase claim exists to prevent it.',
      o: [
        'Wait: treat "Transaction not found" as a fault for the first few minutes after submission, keeping funds locked, and only refund once it has stayed unknown past that',
        'Refund straight away, as it does now — the window is narrow and the sweep only runs 30 seconds after submission',
        'Never refund on it: hold at MANUAL_REVIEW and let an admin decide every time',
      ],
      r: 0,
      why: 'A grace period costs a customer a few more minutes of held funds in the rare case where the order genuinely never arrived, and it removes the one path that can pay twice. The asymmetry decides it: waiting too long is an inconvenience, refunding too early is money gone. Option 3 is safe and does not scale — it makes an admin the settling path for an ordinary vendor hiccup.',
    },
    {
      id: 'Q3',
      t: 'The sandbox accepts any operator code at all. Does that change anything for you?',
      ctx: 'I sent operatorcode=ZZZ, which is not a code A1Topup publishes, and the sandbox answered Success. It validates nothing about the operator. Two consequences. First, the sandbox cannot confirm that our 11 codes are the ones A1Topup actually expects, so a typo in operators.ts would pass every sandbox test and only surface on live, as a recharge delivered to the wrong product with no error from anyone. Second, this makes observed what the vendor file previously only warned about, and it is the main reason the 88 electricity codes were left out. Our own table is the only guard that exists.',
      o: [
        'Noted, no action — the 11 codes came straight from the guide and the table is small enough to eyeball',
        'Have me re-verify all 11 codes against the vendor guide character by character before the UI ships',
        'Ask the client or A1Topup support to confirm the 11 codes in writing',
      ],
      r: 1,
      why: 'A second pass over 11 short strings is cheap and it is the only check available before live, since neither the sandbox nor any catalogue endpoint will do it for us. I would not call it noted-no-action: the failure mode is silent and lands on a real customer, and the sandbox has now proven it will not catch it. Written confirmation from the vendor would be better still, but it depends on someone answering.',
    },
  ],
});

answer('recharge-sandbox-observed-2026-12-17', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [1, ''],
});

round({
  id: 'recharge-ui-shape-2026-12-17',
  title: 'Still open from earlier: the three things that decide what the recharge screen is',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'How does the recharge screen show "₹299 ≈ 3.27 USDT" before the customer taps pay?',
      ctx: 'Carried over unanswered from round recharge-sandbox-and-ui-2026-12-17 Q2. This is the one gap between the finished backend and a screen, and nothing can be built until it is settled. A gift card screen never does arithmetic: GET /v1/store/catalogue hands back a server-computed usdtAmount per pack as a string. A recharge has no catalogue and no packs — the customer types any amount — and POST /v1/recharge/orders requires a shownUsdt it then checks within 50bps. Nothing on the server today converts an arbitrary rupee amount into USDT for a screen. The web has no decimal library on purpose, and PRD 5.1 says a JavaScript number never holds money; every float division in web/ today sits in a demo mock with a hardcoded rate of 91.5 or 84.25, including the UtilityFlow screen this work replaces.',
      o: [
        'Add GET /v1/recharge/quote?amountInr=299 — the server returns the amount, the rate and the USDT figure as strings, and the screen prints them untouched',
        'Add a decimal library to web/ and divide in the browser against the wallet rate',
        'Offer only fixed amounts (99, 199, 299, 499...), each quoted by the server in one call',
      ],
      r: 0,
      why: 'Option 1 is about forty lines beside the existing operators route, reuses the exact referenceRate the purchase path already compares against, and keeps the money rule intact — the browser never divides, it only prints what the server computed. Option 2 would be the first money arithmetic in the browser in this codebase, in the one screen where a wrong figure is a wrong debit. Option 3 is cheapest but A1Topup has no plan catalogue, so the presets would be our invention and a customer wanting to put 250 on a phone could not.',
    },
    {
      id: 'Q2',
      t: 'What does the customer look at while a recharge is still pending?',
      ctx: 'Carried over unanswered from the same round, Q3 — and the sandbox has since made it sharper. The vendor guide says a pending recharge resolves in about a minute; I watched two sit Pending for over four minutes before settling. So the waiting window is longer than the design assumed. Meanwhile the customer\'s USDT is LOCKED — debited from spendable, not yet spent — and a 30-second sweep calling /status is the only thing that settles it, because the vendor\'s callback carries no signature and is believed about nothing. The gift card screen holds the shopper in a modal polling every 2 seconds, which works because a voucher lands in about a second and there is a code to reveal at the end. A recharge has no code and a much longer wait.',
      o: [
        'Keep them on a receipt screen that polls and updates itself, with the money shown as held, and let them leave whenever they want',
        'Close the flow immediately and show the pending recharge as a row in a history list they can check',
        'Hold them in a blocking modal until it resolves, like the gift card flow',
      ],
      r: 0,
      why: 'Option 1 tells the truth without trapping anyone: held funds are named as held rather than silently missing from the balance, and someone who does not want to watch a spinner can walk away and come back. Option 3 was already the weakest and the four-minute observation settles it — a blocking modal over that wait reads as a hang, and the one thing worse than waiting is believing it broke and recharging again.',
    },
    {
      id: 'Q3',
      t: 'Where does a customer find a recharge they made last week?',
      ctx: 'Carried over unanswered from the same round, Q4. Gift cards have a dedicated screen at /customer/gift-cards/orders. Recharge orders live in their own table with their own statuses, and GET /v1/recharge/orders already serves them paged. The question is only whether they get their own screen or fold into something that exists. Worth noting the wallet activity feed is built from ledger journals, so a pending recharge — which deliberately writes no journal until it settles — would be invisible there until the moment it resolves.',
      o: [
        'Its own screen at /customer/utilities/recharges, linked from the recharge page, mirroring gift card orders',
        'Fold recharges into the wallet activity feed alongside everything else',
        'No history screen for now — the receipt is the only place a recharge appears',
      ],
      r: 0,
      why: 'Its own screen matches the pattern already in the app and dodges the pending-invisibility problem entirely, because it reads the order table rather than the ledger. Folding into wallet activity sounds tidier but would show a recharge only after it settled, which is exactly the period a customer most wants to look it up.',
    },
  ],
});

round({
  id: 'recharge-plans-and-operator-detect-2026-12-17',
  title: 'Tap a number, get the operator and its plans — what I found, and what it needs from you',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The plan APIs need a second set of credentials we do not have. Can you get them?',
      ctx: 'You were right and our vendor file was wrong: it recorded "A1Topup has no catalogue endpoint", which is why today\'s screen makes a customer type a free amount. Four endpoints do exist and I probed all four — they are live and they validate their parameters, while a nonsense path 404s. But they are on a DIFFERENT HOST with DIFFERENT AUTH: https://a1planapi.com/planapi/*, taking username and pwd, not the token=... that business.a1topup.com takes. Our working recharge token answers "Authentication fail" against them. Same vendor though: the misspelling "Paramenter is missing" is identical on both hosts. There is also no sandbox prefix documented for the plan host, so unlike the recharge sandbox this may only exist in live — though every one of these four calls is a read that moves no money.',
      o: [
        'Yes — I will get the a1planapi username and pwd from A1Topup',
        'Build it now against a mock behind the same seam, and wire the real credentials when they arrive',
        'Hold the whole thing until the credentials are in hand',
      ],
      r: 0,
      why: 'Nothing here can be verified without them, and we have just been burnt once by exactly that: the recharge adapter shipped on 2026-12-15 tested only against a mock, and the first real probe found the sandbox never returns a commission block — which would have locked every customer\'s funds forever. A mock encodes what the guide says; only a credential shows what the vendor does. Option 2 is the honest fallback and is what I would do in parallel, not instead.',
    },
    {
      id: 'Q2',
      t: 'Tapping a number cannot detect a DTH operator. Keep the manual picker for DTH?',
      ctx: 'This is the part of your request that the vendor cannot do as described. operatorCircleFetch takes mobileno — a 10-digit Indian mobile number — and answers with the mobile operator and telecom circle. A DTH subscriber is not a phone number: Tata Play issues a Subscriber ID, Sun Direct a Smart card number, Dish TV a Viewing card number, and nothing maps those to a brand. There is no dthOperatorFetch. So "tap the number, we work out who it is" is a mobile-only feature, and for DTH the customer must still tap their provider first — after which dthPlanFetch can absolutely show that provider\'s channel packs.',
      o: [
        'Yes — auto-detect for mobile, keep the operator picker for DTH, then fetch packs',
        'Show the operator picker on both, with mobile pre-selecting the detected one',
        'Mobile only for now; leave DTH exactly as it is with a free amount',
      ],
      r: 1,
      why: 'Option 1 and 2 cost the same to build and differ in one respect that matters: whether the customer can overrule the detection. Number portability means detection is occasionally wrong, and a wrong operator is a recharge delivered to the wrong network with no error from anyone. Pre-selecting rather than deciding keeps the speed you asked for while leaving the customer the last word — and it makes mobile and DTH one screen instead of two.',
    },
    {
      id: 'Q3',
      t: 'Does the free-form amount box stay, now that there are plans to tap?',
      ctx: 'Worth settling before I build, because it decides whether the amount field survives. The recharge endpoint itself has not changed: POST /v1/recharge/orders still takes a rupee amount, so tapping a plan would simply fill that amount in. Plans are a selection aid, not a new money path — which is the good news, because nothing about the ledger, the journals or the idempotency changes. The catch is that third-party plan feeds go stale: the price a plan costs is reliable, what the operator gives you for it is the operator\'s to change, and we would be reprinting A1Topup\'s copy of it.',
      o: [
        'Keep both — tap a plan to fill the amount, or type any amount you like',
        'Plans only — a customer picks from what the operator sells and nothing else',
        'Plans only for mobile, free amount for DTH',
      ],
      r: 0,
      why: 'Keeping the box costs nothing: it already exists, it already validates, and it is the only way to put an odd amount on a phone — a ₹20 top-up to make a call tonight is a real thing people do, and no plan list contains it. Removing it would also make us wholly dependent on a feed we cannot verify, so a plan API outage would take recharge down with it rather than degrading to what works today.',
    },
    {
      id: 'Q4',
      t: 'Should I also show the special offers that apply to one specific number?',
      ctx: 'rofferCheck is the fourth endpoint and you did not ask for it, so I am flagging rather than assuming. It returns the offers A1Topup says that one subscriber qualifies for — operator-specific promotional rates, checked live against the number rather than the generic plan list. It is the same credential and the same shape of call as the others, so it is nearly free once Q1 is answered. The reason to hesitate: it is a promise about a price made on the operator\'s behalf, and if the offer does not apply when the recharge lands, the customer paid for something they did not get.',
      o: [
        'Not now — generic plans only, and revisit once plans are proven against the live host',
        'Yes — show them in their own section, clearly labelled as operator offers',
        'Yes — merge them into the main plan list',
      ],
      r: 0,
      why: 'Plans first, offers second. Everything in Q1 to Q3 is unproven against the live host and this adds a second unverified surface on top, on the one screen where a wrong price is a wrong debit. I would not merge them into the plan list in any case — an offer that applies to one number and not the next looks identical to an ordinary plan once it is in the same list, and that is how a customer comes to believe a price they were never promised.',
    },
  ],
});

round({
  id: 'display-numbers-2026-12-18',
  title: 'Readable display numbers instead of UUIDs, in every panel',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'What shape should a display number take?',
      ctx: 'Today almost every primary key in the schema is uuid().defaultRandom() — user, p2p_order, withdrawal, deposit, transfer, dispute, support_ticket, ledger_transaction, recharge_order, payment_method, settlement, wallet_account, notification, audit_log and the store tables. Roughly twenty tables. Nothing in the schema carries a human-readable reference: ledger_transaction.reference exists and looks promising, but posting.service.ts fills it with another randomUUID(), so it is a second UUID rather than a reference number. Two of the three shapes below cost very different amounts, so this answer decides the size of the work.',
      o: [
        'ORD-7K2M9XQP — eight characters worked out from the row\'s own UUID, with a type prefix. Nothing new is stored.',
        'ORD-1042 — a counter per entity type, stored in a new column, seeded at a number you choose.',
        '#1042 — a bare counter, with the type coming from the screen you are on.',
        'Worked-out code for most things, a stored counter only for orders, withdrawals, deposits, disputes and tickets.',
      ],
      r: 0,
      why: 'Option 1 is the nicer thing to read aloud, and it is also a migration, a backfill and an insert-path change on about twenty tables, plus a rule every future table has to remember. Option 0 needs no migration at all and covers every ID on day one, including the ones on screens that do not exist yet. The part that makes this safe to pick first: the display value comes out of one function, so if you later decide orders deserve a real counter, the source behind that function changes and not a single screen does. That is option 3 arrived at in the right order, rather than paid for upfront. I would not pick option 2 in any case — the same bare #1042 appearing on an order on one screen and a withdrawal on another is the kind of thing support reads back to the wrong customer.',
    },
    {
      id: 'Q2',
      t: 'Which IDs get a display number?',
      ctx: 'The UI is a mix. Some screens render real UUIDs from the API — AdminWithdrawalsSection.tsx already apologises for it with w.id.slice(0, 8), and AdminUsersPage.tsx prints the whole User ID with select-all. Other screens are the client-side demo mock kept by the 2026-11-28 decision, and those already invent short ids of their own: AdminDisputesPage shows disp.id, AdminSettlementsPage shows s.id, and both come from lib/demo-data.ts rather than from a database.',
      o: [
        'Every ID that reaches a screen, demo screens included, so one shape is used everywhere.',
        'Real backend entities now. Demo screens already read short, so leave their ids alone.',
        'Only the money entities: orders, withdrawals, deposits, transfers, disputes.',
      ],
      r: 1,
      why: 'The demo screens are the only ones that already look the way you are asking for — they are short because somebody typed them by hand. Rewriting them buys nothing you can see and churns the mock fixtures that several tests read. What I would do inside option 1 is make the demo ids follow the same prefix convention, so a person moving between a real screen and a mock one cannot tell which is which. Option 2 leaves a user ID and a ticket number as the only raw UUIDs on the platform, which is the inconsistency you asked to remove.',
    },
    {
      id: 'Q3',
      t: 'Is the display number worked out on the server or in the browser?',
      ctx: 'This matters more than it looks, because an order number does not only appear on a screen. The notifications module sends messages about orders, ops-pages.tsx builds receipts, and withdrawals produce admin review entries. If the browser invents the short number, the server cannot put the same string in an email.',
      o: [
        'Server. Every response gains a displayId next to id, and notifications and receipts use the same string.',
        'Browser. One formatter in web/src/lib, no API change at all.',
        'Both, from a shared convention: the API adds it where it sends messages, the browser formats the rest.',
      ],
      r: 0,
      why: 'The one thing worse than a UUID on screen is two different short numbers for the same order — one in the panel and one in the email about it. Option 1 is genuinely less work right now and guarantees that outcome the moment the first notification mentions an order. Option 2 is the same bug with extra steps, because a convention held in two codebases is a convention until someone edits one of them. The server cost is small: the read services already map rows into response shapes, so this is one added field per shape, not a rewrite.',
    },
    {
      id: 'Q4',
      t: 'Does the real UUID disappear from the screens entirely?',
      ctx: 'Support and engineering use the UUID for things the display number cannot do: grepping API logs, matching an audit_log row, reading a database directly during an incident. AdminUsersPage.tsx currently prints the full User ID with a select-all span, which looks like somebody already needed exactly that.',
      o: [
        'Display number is what you see. The full UUID stays copyable on detail screens and in admin.',
        'Display number only. The UUID never appears in the UI again.',
        'Display number everywhere, with the UUID in small text under it on admin screens only.',
      ],
      r: 0,
      why: 'Option 1 reads best and costs you the first incident where somebody has a number from a screenshot and no way to find the row behind it. Option 0 gets the whole visual benefit you asked for — the UUID is not in the reading path, it is behind a copy action — and keeps the key that logs and audit rows are actually written against. Option 2 is option 1 for customers and clutter for admins, which is the wrong way round: admins are the people who need the long key.',
    },
    {
      id: 'Q5',
      t: 'Can somebody search or paste a display number back in?',
      ctx: 'This is the question that decides whether the number is useful or only decorative. A customer reads ORD-7K2M9XQP off their screen to support. If nothing accepts it, support has to ask them for something else, and the number was decoration. With the worked-out code from Q1 option 0, the first bytes of the UUID can be reconstructed from the code, so a lookup is a prefix match on the id — cheap, and indexable. With a stored counter it is an ordinary unique column.',
      o: [
        'Yes. Admin search and the single-record endpoints take a display number as well as a UUID.',
        'Not now. It is a label only, and admin still searches by email, name or UUID.',
      ],
      r: 0,
      why: 'You asked for this so numbers are readable, and the main thing anybody does with a readable number is say it to another person who then has to find it. Option 1 is a smaller change and leaves the gap where support asks a customer to read out a UUID anyway — the problem you are trying to close. It is worth saying what this does not become: the display number must never be the key a join, a foreign key or an Idempotency-Key is written against. It is a way in, and the UUID stays the identity.',
    },
    {
      id: 'Q6',
      t: 'Do URLs change too?',
      ctx: 'Routes like /customer/orders/<uuid> and every @Param(\'id\') in the controllers take a UUID today, and notifications/notification.controller.ts enforces it with ParseUUIDPipe. Changing URLs is separate from changing what is printed on the page.',
      o: [
        'No. Only visible text changes. URLs and request bodies stay on UUIDs.',
        'Yes. URLs carry the display number as well, so a pasted link reads cleanly.',
      ],
      r: 0,
      why: 'Nobody reads a URL aloud, and the address bar is not where the big ugly ID was bothering you. Option 1 means every path param learns a second key format, including the ones guarded by ParseUUIDPipe, and it creates two URLs for the same record that both have to keep working. If Q5 is yes, a person with a number already has a way in through search, which is the need option 1 was trying to serve.',
    },
  ],
});

answer('display-numbers-2026-12-18', {
  Q1: [0, 'ORD7K2M9XQP — remove the hyphen as well'],
  Q2: [1, ''],
  Q3: [0, ''],
  Q4: [0, ''],
  Q5: [0, ''],
  Q6: [0, ''],
});

round({
  id: 'display-numbers-leak-2026-12-18',
  title: 'Does the UUID stop crossing the boundary?',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Should the UUID stop reaching the browser at all?',
      ctx: 'Your Q4 and Q6 answers keep the UUID on the wire — copyable on detail screens, and still the key in every URL and request body. Your leak worry points the other way. Both are defensible, but they are not both true at once, so this one supersedes whichever way it goes. Worth weighing: p2p/order-feed.service.ts:261-265 already refuses an order to anyone who is not a party to it, and every @Param(\'id\') in p2p.controller.ts passes user.sub down to a service that checks. Holding a UUID buys an attacker a 403.',
      o: [
        'No. Keep it on the wire as decided. A v4 UUID carries no timestamp, no counter and no volume, so there is nothing in it to leak.',
        'Yes, Stripe pattern. A stored public id becomes the only identifier the browser ever sees, in responses, URLs and bodies. The UUID never crosses the boundary.',
      ],
      r: 0,
      why: 'Option 1 is the stronger position in the abstract and a large bill in practice: a column and a backfill on about twenty tables, every path param taught a second key, ParseUUIDPipe replaced, and a second lookup on every write path forever. What it buys is protection against an attacker who holds an ID — and an attacker holding an ID already gets a 403 from the ownership check. Stripe pays that bill because their IDs appear in customer support tickets, partner integrations and webhook payloads crossing company boundaries; yours appear in your own panels. I would spend the same effort on Q3 instead, which protects the records rather than the key to them.',
    },
    {
      id: 'Q2',
      t: 'If the UUID stays, should the display code still be worked out from it?',
      ctx: 'Only matters if Q1 is "no". ORD7K2M9XQP as agreed is a slice of the row\'s UUID, so Q5\'s lookup resolves it by prefix-matching the id — which narrows the space a guesser works in from 122 bits to the 40 behind the code. That is still around a trillion values, so not enumerable at any rate a rate limiter would miss, but it is a real reduction and you should pick it rather than inherit it.',
      o: [
        'Keep it worked out from the UUID. No migration, and the full UUID sits in the same response anyway, so the code reveals nothing that was not already there.',
        'Store a random code instead, unrelated to the UUID. One column per table, but the code says nothing about the key.',
      ],
      r: 0,
      why: 'The 40-bit argument only bites if the code travels somewhere the UUID does not. Under Q1 option 0 it never does — every response carrying ORD7K2M9XQP carries the whole UUID beside it, so a guesser who has the code already has the key and gained nothing. Option 1 is the right answer in exactly one case: Q1 is "no" today but you expect it to become "yes" later, and you would rather not backfill twice. If that is the real position, say so and I would rather do Q1 option 1 properly now than build the half of it that stores a column and still ships the UUID.',
    },
    {
      id: 'Q3',
      t: 'Should I audit every @Param(\'id\') endpoint for an ownership check while I am in here?',
      ctx: 'This is the part that actually answers "is this a data leak". The p2p controller is clean — I read it. There are eleven other controllers with id parameters: store (thirteen of them), disputes, payment, recharge, notifications, and admin-withdrawal. A single endpoint that loads by id without checking who is asking is a real leak whatever the identifier looks like, and it is the only finding here that would be worth fixing today.',
      o: [
        'Yes. Read every one, report what I find, and fix anything missing a check.',
        'Yes, but report only. I decide what gets fixed.',
        'No. Stay on the display numbers.',
      ],
      r: 1,
      why: 'Option 0 and 1 cost the same to find and differ on what happens next, which is the part I should not decide alone: a missing ownership check is sometimes a bug and sometimes a deliberate shared-read, and the admin and merchant endpoints are exactly where that line is blurry. Reading them is cheap and I would do it in the same pass. Option 2 leaves the question you raised unanswered — your instinct that something here is a leak is worth testing properly, and the identifier is not where it would be.',
    },
  ],
});

answer('display-numbers-leak-2026-12-18', {
  Q1: [0, ''],
  Q2: [1, 'Store a random code, unrelated to the UUID'],
  Q3: [1, 'Report only'],
});

round({
  id: 'display-numbers-build-2026-12-18',
  title: 'How the stored display code gets built',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Which way do you want the stored code built?',
      ctx: 'Your Q2 answer means a stored column, so the question is now where the code comes from. Three shapes, costed against this codebase: about twenty tables need the column, and roughly forty insert sites exist across the services.',
      o: [
        'A — a column per table, filled by the application at every insert site.',
        'B — one central display_code(code, entity_type, entity_id) mapping table. One migration, but a join on every read and a second write on every insert.',
        'C — a column per table with a Postgres DEFAULT calling a shared display_code(prefix) function. No insert path changes at all.',
      ],
      r: 2,
      why: 'C is A\'s shape without A\'s failure mode. Under A the generator is correct and the forty call sites are the risk: a new table ships with nothing in the column and nobody finds out until a screen renders blank, which is the kind of bug that reaches production because it is invisible in review. Under C the database fills the column before the application is involved, so forgetting is not possible — and the same function does the backfill, so the migration and the steady state share one definition of what a code is. B trades twenty one-line column additions for a join on every read forever, which is the wrong direction on the one axis that compounds.',
    },
    {
      id: 'Q2',
      t: 'Eight characters, or ten?',
      ctx: 'ORD7K2M9XQP as agreed is eight Crockford base32 characters, which is 40 bits. Expected collisions are about n squared over 2N, so a table holding a million rows expects roughly 0.45 collisions across its whole life, and one holding a hundred thousand expects 0.005. A collision is not corruption: the unique index refuses the insert, the transaction rolls back, and the Idempotency-Key makes the retry safe. Ten characters is 50 bits and makes the number effectively zero.',
      o: [
        'Eight, as agreed. ORD7K2M9XQP.',
        'Ten, and stop thinking about collisions. ORD7K2M9XQPTB.',
      ],
      r: 0,
      why: 'Under one expected collision per million rows, over the lifetime of the table, is not a rate worth two extra characters on every screen — and the two characters are the whole point of the exercise. The reason I would not go to ten defensively: the failure mode is already safe. A refused insert inside a money transaction rolls back cleanly and the retry succeeds, which is the behaviour the idempotency rules in PRD section 5 already guarantee for every money mutation. Pick ten if you expect a single table past about ten million rows in v1, where the expected count crosses one in a way that stops being theoretical.',
    },
    {
      id: 'Q3',
      t: 'What are the prefixes?',
      ctx: 'One per entity type, fixed length so the code is unambiguous to parse back. These are my proposals, and the ones a customer reads aloud matter more than the internal ones. ORD p2p order, WDR withdrawal, DEP deposit, TRF transfer, DSP dispute, TKT support ticket, USR user, TXN ledger transaction, RCH recharge order, GFT gift card order, VLT vault card, SRC gift card sourcing, PAY payment method, STL settlement, ACC wallet account, NTF notification, AUD audit log.',
      o: [
        'Those are fine.',
        'Those are fine, but I want to change some — I will say which.',
        'Use two letters, not three, for a shorter code.',
      ],
      r: 0,
      why: 'Three letters is the length at which a prefix is still readable as a word rather than a code — ORD and WDR say what they are, OR and WD do not. It also leaves room: two letters across seventeen entity types already forces pairs like VT and VL that nobody will keep straight, and v1 is not the last time a table gets added. Option 1 is the one to take if any of these appear in something a customer keeps, like a receipt or an email, where I would rather use your wording than mine.',
    },
  ],
});

round({
  id: 'admin-pricing-and-capabilities-r1-2026-12-18',
  title: 'Admin-set USDT buy/sell price, user directory by role, and per-user capability control',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'When an admin has typed a buy price and a sell price, what happens to the CoinDCX feed?',
      ctx: 'Today RateService.quote(side) takes the feed mid rate and applies rate.markupBps symmetrically (+markup on BUY, -markup on SELL). There is already an admin override, but it is a single mid value, held in process memory only: it is lost on restart, is not per-side, is not audited, and is not in the settings registry. Your ask replaces one mid+markup with two explicit prices, so the feed needs a defined job.',
      o: [
        'Override when set, feed when cleared: typed prices win while they exist; clearing them hands pricing back to feed +/- markup. The feed keeps running underneath as the reference rate stored on every quote snapshot.',
        'Manual only: the two typed prices are the single source of truth for P2P. The feed becomes display/reference only and never prices an order.',
        'Keep mid+markup, but let the admin set a different markup per side instead of absolute prices.',
      ],
      r: 0,
      why: 'Option 0 is the only one where a stale admin price is recoverable. With option 1, a price typed on Tuesday still prices Friday orders if nobody comes back to it, and the platform is mispriced every night the market moves. Option 2 is closest to what already exists but is not what you asked for. Option 0 also keeps PRD section 7 intact: the pluggable provider, the reference rate on the quote snapshot, and the fail-closed deviation bound all stay.',
    },
    {
      id: 'Q2',
      t: 'Whose buy and whose sell? "Buy price" and "sell price" are ambiguous and getting it backwards inverts the spread.',
      ctx: 'The quote table already stores side as BUY or SELL from the customer\'s point of view: side BUY currently prices at mid x (1 + markup), i.e. the customer pays more.',
      o: [
        'Customer perspective: BUY PRICE is what a customer pays per USDT (the higher number); SELL PRICE is what a customer receives per USDT (the lower number).',
        'Platform perspective: BUY PRICE is what the platform pays to buy USDT from a customer (the lower number); SELL PRICE is what the platform charges (the higher number).',
      ],
      r: 0,
      why: 'Option 0 matches the side enum already written on every quote and order in the database, so no existing row changes meaning. Option 1 would make the admin screen read the opposite way round from the order list on the next tab, which is exactly how a spread gets typed in backwards.',
    },
    {
      id: 'Q3',
      t: 'Should the platform refuse a crossed spread (sell price above buy price)?',
      ctx: 'With two independent numbers there is nothing stopping sell = 92 and buy = 90. Every round trip through the platform then loses money, and nothing in the current code would notice.',
      o: [
        'Refuse on save: sell price must be less than or equal to buy price, checked when either number is stored.',
        'Allow it but show a loud warning on the admin screen.',
        'No check; the admin\'s numbers are final.',
      ],
      r: 0,
      why: 'This registry already refuses out-of-bound numbers before storing them, on the stated principle that a typo reaching a real customer is caught before it is stored, not after. A crossed spread is that typo in its most expensive form.',
    },
    {
      id: 'Q4',
      t: 'Does PRD section 7\'s deviation bound apply to these typed prices?',
      ctx: 'PRD section 7: "On a breach the system fails closed and reports pricing as unavailable. The same bound applies to an admin\'s typed input." rate.maxDeviationBps defaults to 2000 bps (20%). The bound exists so a bad tick of Rs 1,000 cannot promise Rs 97,000 on a 100 USDT sell.',
      o: [
        'Yes, unchanged: a typed price more than rate.maxDeviationBps from the feed mid (or the last known good mid if the feed is down) is refused at save time with the reason shown.',
        'Bound warns only: the admin sees how far off the number is and can confirm it anyway.',
        'No bound on typed prices; the bound guards feed ticks only.',
      ],
      r: 0,
      why: 'PRD section 7 states this as a rule, not a preference, and it is the one check that stops a slipped decimal point from pricing real orders. Option 1 weakens it to a dialog that gets clicked through. If you want a deliberate off-market price, the honest route is to raise rate.maxDeviationBps with a reason, which is itself audited.',
    },
    {
      id: 'Q5',
      t: 'On "user panel can see all the users irrespective of their roles" -- is this the right reading?',
      ctx: 'GET /v1/admin/users already selects from the user table with no role filter, so merchants, support and admins are already in the list. What the row does not carry is the role itself, so on screen a merchant is indistinguishable from a customer, and there is no way to filter by role.',
      o: [
        'Yes: add each user\'s roles to the row and a role filter (Customer / Merchant / Support / Admin) alongside the existing status filter.',
        'No: non-admin users should also be able to browse a directory of platform users.',
        'Yes, and also show the merchant desk name and desk status inline for users who are merchants.',
      ],
      r: 0,
      why: 'Option 0 closes the only real gap: the data is already all there, the role is simply not shown. Option 1 would publish one customer\'s identity to another and is not something this PRD contemplates, so flag it if that is genuinely what you meant. Option 2 is option 0 plus a join that may be better served by the existing merchants page.',
    },
    {
      id: 'Q6',
      t: 'What should "see all the capability of each user" actually show?',
      ctx: 'There is no read endpoint for a user\'s capabilities today. The admin screen has a dropdown of all 8 capability keys and can write a grant or a deny, but it cannot show you what is currently in force, so an admin places a hold without being able to see the holds already there. The engine computes effective = (role grants union user grants) minus user denies.',
      o: [
        'Every capability key with: effective yes/no, where that came from (role grant, user ALLOW, or user DENY), the reason typed, who set it, and when it expires.',
        'Just the list of effective capability keys, the same shape GET /v1/auth/me already returns for the signed-in user.',
      ],
      r: 0,
      why: 'Option 1 tells an admin that WITHDRAW is off but not whether that is a risk hold somebody placed on Tuesday or simply a role that never had it, and those two call for opposite actions. Option 0 is the difference between a readout and something you can act on.',
    },
    {
      id: 'Q7',
      t: 'How does an admin lift a capability hold once it is placed?',
      ctx: 'This is a genuine hole, not a new feature. user_capability is unique on (user, capability, EFFECT), deliberately, so that a DENY cannot be silently overwritten by an ALLOW. The consequence is that writing an ALLOW does not remove the DENY, and deny always wins -- so today a risk hold can be placed and can never be lifted through any API. The service supports an expiry but the DTO does not expose it.',
      o: [
        'Both: a revoke that deletes the override row (mandatory reason, audited), and an optional expiry when placing a hold so temporary holds lapse on their own.',
        'Revoke only: delete the override row with a mandatory reason.',
        'Expiry only: every hold is placed with an expiry and lapses; nothing is ever deleted.',
      ],
      r: 0,
      why: 'Revoke is required either way, or "handle the capability" is write-only. Expiry costs almost nothing because the column, the filter and the service parameter are already written and tested -- only the DTO and the form field are missing -- and the schema comment already argues that a deny without an expiry quietly becomes permanent. Option 2 alone cannot lift a hold placed yesterday.',
    },
  ],
});

answer('display-numbers-build-2026-12-18', {
  Q1: [2, ''],
  Q2: [1, 'Ten characters'],
  Q3: [0, ''],
});

answer('admin-pricing-and-capabilities-r1-2026-12-18', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [0, ''],
  Q5: [0, ''],
  Q6: [0, ''],
  Q7: [0, ''],
});

round({
  id: 'pwreset1',
  title: 'Forgot password: build it, or keep the dead end?',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Does v1 get a working self-service password reset?',
      ctx: 'Today /forgot-password is a notice screen: "Email OTP password reset is disabled", pointing at Google sign-in or the support desk. Nothing is wired behind it — no route, no service method. The parts that would feed it already exist: the RESET_PASSWORD OTP purpose, its email template, and a working Resend email sender. The PRD never mentions password reset either way, so this is an open call, not a scope breach. Note there is no OTP screen in this flow at all right now, so the resend + 30s cooldown you just asked for has nothing to attach to until this is built.',
      o: [
        'Build it now: request a code by email, verify it, set a new password',
        'Keep the dead end — support desk rotates access by hand',
        'Defer to phase 2 with the store work',
      ],
      r: 0,
      why: 'Every piece is already in place, and a password login with no recovery path means any forgotten password becomes a support ticket against a money account. It is roughly the login flow again with a password field at the end.',
    },
    {
      id: 'Q2',
      t: 'If built, what does the screen look like?',
      ctx: 'Two shapes. Either the reset reuses the OTP screen you have been looking at (email, 6 boxes, resend with the 30s cooldown) and asks for the new password on a second step, or it is one page that takes email, code and new password together.',
      o: [
        'Two steps, reusing the OTP screen and its resend cooldown',
        'One page: email + code + new password together',
      ],
      r: 0,
      why: 'It matches what a person has already been taught by sign-in and registration, and the resend behaviour comes for free instead of being written a second time.',
    },
    {
      id: 'Q3',
      t: 'What happens when a Google-created account asks to reset?',
      ctx: 'A Google account has no password hash at all. The login route already answers these plainly: "That account signs in with Google. Use the Google button." The reset route has the same choice, and the same tension — plain is kinder, generic leaks less about which addresses exist.',
      o: [
        'Say plainly it is a Google account and send them to the button',
        'Let them set a password, turning it into a hybrid account',
        'Stay generic: always "if that address has an account, a code is on its way"',
      ],
      r: 0,
      why: 'Login already gives this exact answer, so the oracle exists either way and matching it avoids sending someone round a reset loop that can never finish.',
    },
    {
      id: 'Q4',
      t: 'Does a completed reset end the other sessions?',
      ctx: 'A reset is what someone does after losing control of a password. Any refresh token issued before it is a session that may belong to whoever took it.',
      o: [
        'Yes — revoke every session, the new password signs in fresh',
        'No — leave existing sessions running',
      ],
      r: 0,
      why: 'Otherwise the reset fixes the lock and leaves the intruder inside, on an account that moves money.',
    },
  ],
});

answer('pwreset1', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [0, ''],
});

round({
  id: 'display-ids-execution-blockers-2026-12-18',
  title: 'Two blockers found while building',
  settled: true,
  qs: [
    {
      id: 'Q1',
      t: 'Two sessions are sharing one test database. How should I proceed?',
      ctx: 'pg_stat_activity on fundfusion_test shows PID 27052 mid-TRUNCATE and 26999 idle inside a user_capability insert, neither of them mine — a sibling worktree (store-slice2-topups or sell-and-withdraw-proof) is running the api suite. The suite reset() takes ACCESS EXCLUSIVE on 28 tables, so two runs cannot both work. That one fact explains the four failing suites (all beforeEach hook timeouts), reset() climbing from 1.1s to 6.6s past the 5s limit, and a 40P01 deadlock that killed my probe.',
      o: [
        'Wait for the other session to finish, then verify and continue',
        'Give this worktree its own database (fundfusion_test_displayids)',
        'Carry on and accept noisy results',
      ],
      r: 0,
      why: 'Asked and answered in the chat rather than here, against the standing rule — recorded after the fact so the decision log stays complete.',
    },
    {
      id: 'Q2',
      t: 'The web suite is already red on this branch. What should that mean for Task 9?',
      ctx: '13 failed files, 39 failed tests, 339 passed, before any web change of mine — the only web files added were the new CopyableId pair. Task 9 modifies four of the already-failing files: AdminUsersPage, AdminOrdersPage, AdminDisputesPage and GiftCardsPage. Its planned "suite green" gate can therefore never be met on this branch.',
      o: [
        'Differential gate — do not make it worse',
        'Fix the 39 pre-existing failures first',
        'Skip Task 9 and ship backend only',
      ],
      r: 0,
      why: 'Same note as Q1: asked in the chat, recorded here afterwards.',
    },
  ],
});

answer('display-ids-execution-blockers-2026-12-18', {
  Q1: [0, 'Wait for the other session to finish'],
  Q2: [0, 'Differential gate - do not make it worse'],
});

/* Repair, 2026-12-18 — the page went blank below round 57.

   Same fault as the 2026-12-15 repair above, reintroduced by me:
   `display-ids-execution-blockers-2026-12-18` was written with
   `settled: true`. The renderer treats `settled` as a note *string*
   (`if (r.settled) ... esc(r.settled)`, and `esc` is `s => s.replace(...)`),
   so a boolean clears the truthiness guard and then throws
   `s.replace is not a function`, killing the rest of `ROUNDS.forEach`.

   The existing sweep could not catch it: that sweep runs where it sits in the
   file, and this round is appended a thousand lines below it. Since the file
   is append-only, the sweep is repeated here so it covers every round declared
   so far — including any boolean typed in before the next one is added. */
ROUNDS.forEach((r) => {
  if (r.settled && typeof r.settled !== 'string') delete r.settled;
});

round({
  id: 'giftcards-stash-conflict-2026-12-18',
  title: 'A stash pop left AdminGiftCardsPage.tsx conflicted, and it blocks the last display-id site',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'How should AdminGiftCardsPage.tsx be resolved?',
      ctx: 'A `git stash pop` in the main checkout left four files unmerged. Three were free: resend-email-sender.ts had no hunks at all, and AdminModal.tsx and admin-adapter.ts each had one hunk whose STASHED side was empty, so taking HEAD lost nothing — those three are resolved and staged. AdminGiftCardsPage.tsx is different: 17 hunks, 16 of them carrying real stashed content, about 565 lines in total (a 188-line filters block, a 147-line void-card modal, a 101-line table section, a stock-loading flow). HEAD does NOT contain any of it — grep for "LOAD STOCK", "VOID A CARD (rule 19)", "Load voucher stock" and "Void this card" returns 0 against HEAD. Suggestive: admin-vault.test.tsx currently fails 13 of its 14 tests, and AdminModal.test.tsx renders a modal titled exactly "Void this card" — so the tests look like they expect the STASHED version, not HEAD\'s. I am not resolving this one: picking wrong either deletes your in-flight UI work or reverts the branch.',
      o: [
        'Keep the stashed side — it is the newer work, and the failing vault tests expect it',
        'Keep HEAD — the stash is stale, drop it (the stash entry stays in `git stash list` either way)',
        'Leave it conflicted; I will resolve it myself',
      ],
      r: 0,
      why: 'The evidence points at the stash being newer, not stale: HEAD has none of those four strings, and admin-vault.test.tsx fails 13 of 14 while AdminModal.test.tsx already renders a "Void this card" modal that HEAD\'s page cannot produce. That is the shape of tests committed ahead of a UI that is still sitting in the stash. I am recommending rather than doing it because the cost of being wrong is asymmetric — option 1 discards 565 lines of your work, and nothing I can read tells me for certain which side you meant to keep.',
    },
    {
      id: 'Q2',
      t: 'The last display-id render site lives in that same file. Do it now or after?',
      ctx: 'AdminGiftCardsPage.tsx:1119 still shows `card.soldOrderId.slice(0, 8)` — the one remaining truncated uuid on a real API-backed screen. Making it show a GFT code needs two halves: a new vault-card to sold-order projection in the api (vault.service.ts, unconflicted and free to edit), and the one-line render change in the conflicted file. Hunk 4 of the conflict is a 101-line block around the table cells, which is very likely the same region.',
      o: [
        'After you resolve Q1 — the render edit would land in a region being rewritten',
        'Do the api half now so only a one-line web change remains afterwards',
        'Drop it — a truncated uuid on the admin vault list is good enough',
      ],
      r: 0,
      why: 'Editing a file mid-conflict in the exact region a 101-line hunk is rewriting means my change is either clobbered by your resolution or becomes a third thing to merge. Option 1 is tempting but adds an api field nothing reads until the web half lands, which is the speculative kind of change I would rather not leave behind if Q1 goes a way that reshapes that table. Option 2 is defensible if the vault list is admin-only and rarely read — say so and I will close it out.',
    },
  ],
});

answer('giftcards-stash-conflict-2026-12-18', {
  Q1: [0, 'Keep the stashed side'],
  Q2: [0, 'After Q1 is resolved'],
});

/* Note, 2026-12-18 — resolving Q1 hunk-by-hunk did NOT work.

   Taking the stashed side of each of the 17 hunks produced invalid JSX
   (`AdminModal has no corresponding closing tag`): the two sides had diverged
   structurally, so an interleaving of them composes into neither. The file was
   taken whole from the stash instead — `git checkout stash@{0} -- <path>`,
   2909 lines, identical in stash@{0}, {1} and {2}.

   The evidence behind the recommendation held: admin-vault.test.tsx went from
   13 of 14 failing to passing, admin-giftcards-held.test.tsx from 2 of 8 to
   passing, and the whole web suite from 39 failures to 25. The stash was
   indeed the newer side.

   Worth knowing: those stashes read `WIP on feat/store-slice3-vault`, so this
   work was written on a different branch and popped onto feat/v1-integration. */
round({
  id: "cf-spa-routing-1",
  title: "Cloudflare Workers SPA Refresh 404",
  settled: "Frontend uses React Router BrowserRouter in web/src/App.tsx and is hosted on Cloudflare Workers Static Assets (blue-snow-bc59.codegeek7733.workers.dev). Repo currently has no wrangler config file.",
  qs: [
    {
      id: "Q1",
      t: "Where is Cloudflare Workers configured to deploy from?",
      ctx: "To fix 404 on refresh, Cloudflare needs not_found_handling: 'single-page-application' in a wrangler config file placed in the deploy root directory. (Worker name assumed: blue-snow-bc59.)",
      o: [
        "web/ (Root directory is set to web)",
        "Repo root / (assets directory is ./web/dist)",
        "I deploy manually or via Cloudflare Dashboard without a repo config"
      ],
      r: 0,
      why: "web/ is the standalone Vite app root, so keeping wrangler.jsonc inside web/ keeps deployment config scoped to the frontend."
    },
    {
      id: "Q2",
      t: "Which Wrangler config format should I add?",
      ctx: "Both formats support the exact same assets.not_found_handling setting.",
      o: [
        "wrangler.jsonc",
        "wrangler.toml"
      ],
      r: 0,
      why: "wrangler.jsonc is Cloudflare's current default format for Workers."
    }
  ]
});
answer("cf-spa-routing-1", {
  Q1: [2, "i upload. the build in the cloudflare"],
  Q2: [0, "i dont know"]
});

round({
  id: '2fa-deferred-r1',
  title: 'Deferred 2FA setup (Sell / Withdraw popup & Security tab)',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Which roles skip TOTP during first-time onboarding?',
      ctx: 'Today RequireAuth (App.tsx:116), VerifyOtpPage, and GoogleSignInButton redirect every unenrolled user to /enrol. Admins have PRD §9.4 mandatory TOTP, and merchant signup currently runs openDesk() right after /enrol.',
      o: [
        'Customers skip; Merchants & Admins keep TOTP at onboarding',
        'Customers & Merchants skip; Admins keep TOTP mandatory',
        'Everyone skips at onboarding (including Admins)',
      ],
      r: 0,
      why: 'Matches PRD §9.4 for admins and keeps the existing 3-step merchant desk activation intact while removing friction for all customers.',
    },
    {
      id: 'Q2',
      t: 'How should the backend MoneyGateGuard treat the new 2FA options?',
      ctx: 'Today MoneyGateGuard and hd-wallet.service.ts return 403 on /v1/wallet/*, /v1/p2p/*, deposit address, gift cards, and recharge whenever mfaEnrolledAt is null.',
      o: [
        'Allow browsing, buy, and deposit with verified email; gate Sell/Withdraw/Allowlist on any configured factor (EMAIL_OTP, TOTP, or PASSCODE)',
        'Replace mfaEnrolledAt with "any configured factor (EMAIL_OTP, TOTP, or PASSCODE)" on MoneyGateGuard for all money routes',
        'Keep MoneyGateGuard requiring TOTP only (UI-only change)',
      ],
      r: 0,
      why: 'If customers skip 2FA at onboarding, they must be able to view their dashboard, wallet, and buy/deposit without 403 errors — while sensitive outflows (sell, withdraw, allowlist) strictly require a configured factor server-side.',
    },
    {
      id: 'Q3',
      t: 'What format should the Passcode option use?',
      ctx: 'The codebase has no passcode column today. We would store a bcrypt hash on the user table with a failed-attempt lockout (same pattern as login/OTP).',
      o: [
        '6-digit numeric PIN (bcrypt-hashed, lockout after 5 wrong tries)',
        '4-digit numeric PIN (bcrypt-hashed, lockout after 5 wrong tries)',
        '6-digit PIN + required confirm step during setup',
      ],
      r: 0,
      why: 'Matches the existing 6-digit OtpPinInput UI component and gives 100x stronger entropy than 4 digits. We will include a confirm step during setup either way.',
    },
    {
      id: 'Q4',
      t: 'Should the risk banner popup on Sell & Withdrawal be dismissible?',
      ctx: 'When an unconfigured user lands on /customer/sell or /customer/wallet/withdraw, the risk popup appears.',
      o: [
        'Dismissible with "Later" (shows a compact inline warning banner and re-opens popup on next visit or submit)',
        'Hard blocking modal with only the 3 setup options and a "Go Back" button',
      ],
      r: 0,
      why: 'Users can still inspect rates and balances on the page, feel reminded by the persistent inline banner, and cannot actually submit sell/withdraw until a factor is configured.',
    },
    {
      id: 'Q5',
      t: 'Should Sell confirmation also ask for the chosen 2FA factor, or only Withdraw & Allowlist?',
      ctx: 'Today Withdraw and Allowlist already verify a 6-digit TOTP code on the backend; P2P Sell order confirm does not ask for a 2FA code.',
      o: [
        'Require chosen factor (OTP / TOTP / Passcode) on Withdraw, Allowlist, AND Sell confirm',
        'Require chosen factor on Withdraw & Allowlist; Sell only requires having a factor configured',
      ],
      r: 1,
      why: 'Withdraw and Allowlist already have the code input and server verification ready; adding a fresh factor step on Sell is cleaner if kept minimal unless you want per-sell verification.',
    },
    {
      id: 'Q6',
      t: 'Where should the Security preference setting appear?',
      ctx: 'Your screenshots show User Center → Security tab (CustomerProfilePage.tsx). There is also a legacy /customer/security route (AccountLive in ops-pages.tsx).',
      o: [
        'Update User Center → Security tab (matching screenshot) and wire /customer/security to the same Security component / tab',
        'Update User Center → Security tab only',
      ],
      r: 0,
      why: 'Both entry points stay consistent and real instead of leaving /customer/security showing an outdated TOTP-only card.',
    },
  ],
});

answer('2fa-deferred-r1', {
  Q1: [1, ''],
  Q2: [0, ''],
  Q3: [0, ''],
  Q4: [1, ''],
  Q5: [1, 'both screen when user tap/slide sell/withdrawl button if not configured show the plain simple user intitutive banner so user select an option and complete that configration and proceed.'],
  Q6: [0, ''],
});
round({
  id: "R_ROOTER_DISCOUNT_UI_20261221",
  title: "Gift Card & Game Top-Up Discount % Display",
  settled: [],
  qs: [
    {
      id: "Q1",
      t: "Which UI should show Rooter's raw discount % (rooter_discount_percent)?",
      ctx: "api/src/store/store.controller.spec.ts explicitly blocks discount_percent from customer endpoints. On a Rs 2,500 card where Rooter gives 6% off (Rs 2,350), a 1% margin makes the customer pay Rs 2,373.50 — which is really 5.06% off, not 6%. Showing Rooter's raw % to customers exposes your margin and does not match the price next to it.",
      o: [
        "Admin Panel only shows Rooter's raw %; Customer UI shows real customer discount from (faceValue - priceInr) / faceValue",
        "Show Rooter's raw discount % on Customer UI too (updates API serializer & store.controller.spec.ts)",
        "Customer UI shows Rooter's raw % only when priceInr < faceValueInr"
      ],
      r: 0,
      why: "Keeps your margin private, preserves the existing store.controller.spec.ts leak guards, and ensures every customer discount badge matches the exact rupee price shown."
    },
    {
      id: "Q2",
      t: "On packs where the customer pays at or above face value (e.g. Google Play Rs 10 priced at Rs 10.05 because Rooter's -0.5% is smaller than the 1% margin), what should the badge show?",
      ctx: "Showing a discount badge next to Rs 10.05 for a Rs 10 card looks like a pricing bug to customers.",
      o: [
        "Hide the badge whenever priceInr >= faceValueInr (or rounded discount is 0%)",
        "Still show Rooter's discount % (e.g. 0.5% OFF) next to Rs 10.05"
      ],
      r: 0,
      why: "Never confuses or misleads a customer into expecting a discount on a pack that costs more than face value."
    },
    {
      id: "Q3",
      t: "Where should the discount % badge appear?",
      ctx: "Currently neither GiftCardsPage.tsx nor GameTopupPage.tsx shows any discount badge, even though faceValueInr and priceInr are already returned for every pack.",
      o: [
        "Both product grid cards ('Up to X% OFF') and pack buttons ('X% OFF' + strikethrough face value)",
        "Pack selector buttons only (no badge on product grid cards)"
      ],
      r: 0,
      why: "Customers see the saving while browsing and confirm the exact pack discount before buying."
    }
  ]
});

round({
  id: 'email-logo-20261221',
  title: 'Email Template Logo',
  settled: [
    'api/src/notifications/email-templates.ts already renders web/public/rootp2p-email-logo.jpg (128x128 cropped icon of the same artwork, no text) at 40x40px next to the HTML RootP2P / P2P Liquidity text.',
    'The uploaded image (1254x1254) matches web/public/rootp2p-logo.jpg (same orange circuit background and white R mark, with "Root P2P" text below).',
    'APP_URL, WEB_URL, and LOGO_URL are not set in api/.env, so email-templates.ts currently defaults to https://rootp2p.app/rootp2p-email-logo.jpg.',
    'ResendEmailSender currently sends only from, to, subject, text, and html — no inline CID attachments.'
  ],
  qs: [
    {
      id: 'Q1',
      t: 'Which version of the logo should appear in the email header?',
      ctx: 'The template currently displays a 40x40px cropped icon (no text) beside the HTML "RootP2P / P2P Liquidity" wordmark, matching web/src/components/brand/Logo.tsx. At 40x40px, the baked-in "Root P2P" text from the full image would be too small to read and would duplicate the HTML text.',
      o: [
        'Keep the cropped icon (no text) at 40x40px beside the HTML RootP2P text',
        'Use the full uploaded logo (with "Root P2P" text) larger and remove the HTML text',
        'Put the full uploaded logo (with "Root P2P" text) inside the 40x40px slot and keep the HTML text'
      ],
      r: 0,
      why: 'The cropped icon stays crisp at 40x40px and matches the web app header.'
    },
    {
      id: 'Q2',
      t: 'How should the email deliver the logo image?',
      ctx: 'Right now the template uses a remote URL (https://rootp2p.app/rootp2p-email-logo.jpg), which breaks if that URL is not live or if a mail client blocks external images. api/Dockerfile also does not copy web/public/.',
      o: [
        'Inline CID attachment via Resend (bundle the resized JPEG in api/ and attach it)',
        'Keep the remote URL and rely on APP_URL / LOGO_URL being hosted and set in env',
        'Embed as a base64 data URI directly in the HTML'
      ],
      r: 0,
      why: 'Inline CID attachments render reliably in Gmail, Apple Mail, Outlook, and dev without needing an external host. Base64 data URIs are blocked by Gmail.'
    },
    {
      id: 'Q3',
      t: 'What should the default domain fallback be in email-templates.ts?',
      ctx: 'email-templates.ts defaults APP_URL to https://rootp2p.app, while api/.env MAIL_FROM and supportEmail use rootp2p.com and a few customer UI strings use rootp2p.io.',
      o: [
        'Leave the default as https://rootp2p.app and override via APP_URL / LOGO_URL in env',
        'Change the default APP_URL to https://rootp2p.com',
        'Change the default APP_URL to https://rootp2p.io'
      ],
      r: 0,
      why: 'Keeping config in env avoids hardcoding a wrong domain across environments.'
    }
  ]
});

answer('email-logo-20261221', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, 'https://app.rootp2p.com']
});

round({
  id: 'utility-tiles-live-2026-12-22',
  title: 'Turning the six DEMO utility tiles live — what A1Topup actually sells',
  settled: [
    'A1Topup publishes nine service categories: mobile prepaid (6 codes), DTH (5), postpaid (6), landline (3), electricity (~70 boards), gas (5), FASTag (14 banks), insurance (2) and a Google Play voucher. Re-confirmed 2026-12-22 against https://a1topup.com/api/recharge-api-integration, independently of our own transcription.',
    'Broadband, water and credit-card bill payment appear nowhere in that list. Three of the six DEMO tiles — Broadband/Wi-Fi, Water Utility, Credit Card Bill — therefore have no provider behind them at all.',
    'Only mobile prepaid and DTH are transcribed into api/src/recharge/operators.ts (11 codes, verified byte-for-byte 2026-12-17). Gas (MG, AG, GG, IG, HPCLGC), postpaid and landline codes are written down in docs/vendor/a1topup/OBSERVED-API.md but not in the table. Electricity (~70) and FASTag (14) are not transcribed anywhere.',
    'The sandbox validates no operator code: operatorcode=ZZZ returns Success (OBSERVED-API.md:93). The operators.ts table is the only guard that exists against paying the wrong biller.',
    'A1Topup’s recharge API has no bill fetch. Mobile and DTH were chosen precisely because the customer picks the amount; electricity, gas, FASTag and credit card are amounts the customer must already know. Bill fetch is a separate paid product (a1planapi.com, from ₹499/month, e-KYC required).',
    'The /api endpoint takes value1 and value2 for biller-dependent fields — gas bill group, landline STD code. The current UtilityFlow mock collects neither.',
    'PRD §3 keeps utilities out of v1, and the 2026-11-28 decision allows these screens only as client-side demo mock with no backend route, table or migration. Making any tile live crosses that line.'
  ],
  qs: [
    {
      id: 'Q1',
      t: 'Three of the six tiles have no provider at all. What happens to Broadband, Water and Credit Card Bill?',
      ctx: 'A1Topup does not sell them. Keeping a DEMO badge on a tile that can never go live with the current vendor is different from keeping one on a tile that is merely waiting its turn — the first is a promise we have no way to keep.',
      o: [
        'Remove the three tiles entirely; they advertise something we cannot sell',
        'Keep them as DEMO indefinitely under the 2026-11-28 UI exception',
        'Keep them and source a second provider (BBPS aggregator) for those categories'
      ],
      r: 0,
      why: 'A tile a customer can tap is a claim. The other three at least have a vendor path; these do not, and leaving them implies a roadmap nobody has committed to. Option 3 is a real answer but it is a new vendor, new contract and new KYC — a decision in its own right, not a side effect of this one.'
    },
    {
      id: 'Q2',
      t: 'Of the three A1Topup does sell — Electricity, Piped Gas, FASTag — which go live, given none has a bill fetch?',
      ctx: 'Each needs the customer to already know the amount owed, which is the exact property that kept them out of the mobile/DTH slice. Gas is the cheapest to build: five codes, already written down, and the tile’s named billers (MGL, IGL, Gujarat Gas) map onto MG, IG and GG. Electricity is ~70 untranscribed boards and FASTag 14 untranscribed banks, each one a hand-copied code with no catalogue endpoint to check it against and a vendor that accepts any string.',
      o: [
        'None of them until the ₹499/month plan API is bought, so a bill can be fetched rather than typed',
        'Piped Gas only — five codes, already recorded, smallest surface',
        'Gas and Electricity, transcribing the ~70 boards',
        'All three'
      ],
      r: 0,
      why: 'Asking a customer to type what they owe is how money reaches the right biller for the wrong amount, with no refund path — a recharge is irreversible the moment it leaves. The ₹499/month product removes that entire class of error for less than the commission on a handful of bills, and it is the same vendor family, so it is one KYC rather than two. If the answer is 1, the gas tile is the one to build first.'
    },
    {
      id: 'Q3',
      t: 'Making any utility tile live contradicts PRD §3. Does the PRD get amended, or is this an exception?',
      ctx: 'CLAUDE.md states the scope boundary as a hard rule: utilities are not in v1, do not build them, do not leave routes or tables lying around. The 2026-11-28 decision carved out UI-only mock. Mobile and DTH already went live under the 2026-12-05 phase-2 decision, which amended the position for those two services specifically — not for utilities generally.',
      o: [
        'Amend the PRD with a phase-2 decision doc naming exactly which tiles go live, as 2026-12-05 did for mobile and DTH',
        'Treat it as an exception and record it only in the decision log',
        'Leave the PRD alone; these are recharges, not utilities, so §3 does not bite'
      ],
      r: 0,
      why: 'The 2026-12-05 precedent is the right shape and it worked: a dated decision doc naming the services, so the next person reading §3 finds the amendment beside it. Option 3 is wordplay — an electricity bill is the thing §3 names.'
    },
    {
      id: 'Q4',
      t: 'Where does the operator code table for a new category come from?',
      ctx: 'operators.ts is the only thing standing between a typo and money sent to the wrong board, because the vendor validates nothing. The 11 current codes were verified byte-for-byte against the vendor’s published page. Electricity would add ~70 rows, each a chance to mistype.',
      o: [
        'Transcribe from the vendor page, then verify byte-for-byte in a test that reads the published list',
        'Transcribe by hand and review it once',
        'Accept any code the customer’s biller dropdown supplies, without a table'
      ],
      r: 0,
      why: 'The 2026-12-17 check caught nothing only because the table was small and already right; at 70 rows the odds change. Whatever is transcribed needs the same byte-for-byte guard the 11 codes got, or the table stops being a guard at all.'
    }
  ]
});

round({
  id: 'r-2026-12-22-rooter-branches',
  title: 'Which rooter branch we build on, and what moves across',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Which branch is the working branch from here?',
      ctx:
        'Facts from git: feat/rooter (tip 26bfcf0, 22 Dec 08:38) already contains every commit that is on fix/rooter — the merge base between them IS fix/rooter’s tip (502dde4, 21 Dec 01:44), plus 18 more commits, including the merge of origin/feat/recharge_UI. Nothing exists on fix/rooter that is missing from feat/rooter. Also checked after a fresh fetch: origin/fix/rooter is still 502dde4 and origin/feat/UI_Enhacement is 502dde4 too, so nothing you pushed to the older branch is missing either. The catch: feat/rooter has never been pushed — it exists only on this machine, with no upstream.',
      o: [
        'Work on feat/rooter from now on, and push it to origin so it is backed up',
        'Work on feat/rooter but leave it local for now (do not push)',
        'Keep working on fix/rooter and merge feat/rooter into it instead',
      ],
      r: 0,
      why:
        'feat/rooter is strictly ahead of fix/rooter, so moving to it loses nothing and gains the 18 commits (recharge UI, gift cards, rooter submit-queue docs). Option 2 leaves a day of work living on one laptop only. Option 3 ends with the same tree but a backwards-looking branch name, and fix/rooter is the branch you already pushed, so merging into it muddles the two again.',
    },
    {
      id: 'Q2',
      t: 'The uncommitted operator brand chip: carry it over, or drop it?',
      ctx:
        'Your working tree has uncommitted work that exists on NO branch: a new web/src/features/recharge/OperatorBrandMark.tsx (+ its test), wired into RechargePage and RechargeHistoryPage. But feat/rooter already solved the same thing its own way: operatorBadge(name) at RechargePage.tsx:78, matched on the operator NAME string, used only in the picker. OperatorBrandMark is keyed on the operator CODE (the vendor’s stable vocabulary) and is shared by the picker, the history rows and the receipt. RechargeHistoryPage is byte-identical on both branches so that half moves cleanly either way; only the picker chip collides.',
      o: [
        'Carry OperatorBrandMark over and retire operatorBadge — one code-keyed chip everywhere',
        'Keep feat/rooter’s operatorBadge in the picker; use OperatorBrandMark only in history + receipt',
        'Drop the uncommitted brand-mark work and keep feat/rooter exactly as it is',
      ],
      r: 0,
      why:
        'Name matching breaks the moment a display name is reworded (and "Vi" vs Vodafone/Idea needs two colours off two codes, which a name test cannot give you). The code-keyed component is the correct owner, and it is already used in three places. Option 2 leaves two brand tables disagreeing about Jio’s colour (#0A2885 vs #E40000). Option 3 throws away work that is not committed anywhere — it would be gone for good.',
    },
    {
      id: 'Q3',
      t: 'prod-v1 has a gift-card commit that is on no rooter branch. Want it?',
      ctx:
        '82cd896 "fix(gift-cards): copy button on each voucher field" (+49/-31 in GiftCardsPage.tsx) sits on your local fix/prod-v1-voucher-copy, one commit ahead of origin/prod-v1, and is not in feat/rooter. prod-v1 is a separate production line, and feat/rooter’s GiftCardsPage has since moved 363 lines away from fix/rooter’s, so this is a cherry-pick that may want hand-merging.',
      o: [
        'Leave it on prod-v1 for now — deal with it when that line merges',
        'Cherry-pick it onto feat/rooter now and resolve whatever conflicts come up',
      ],
      r: 0,
      why:
        'It is a different release line, it is not lost (it is committed), and picking it now means hand-resolving against a heavily rewritten GiftCardsPage for a button you can port in one minute later if the rewrite did not already cover it.',
    },
  ],
});

answer('r-2026-12-22-rooter-branches', {
  Q1: [0, 'add the rechage ui all changes as well'],
  Q2: [0, ''],
  Q3: [0, ''],
});

answer('utility-tiles-live-2026-12-22', {
  Q1: [0, 'Removed 2026-12-22. Broadband/Wi-Fi, Water Utility and Credit Card Bill are gone from the utilities hub, the bill-payment modal, the promo carousel and the marketing FAQ copy that promised them. A1Topup publishes no biller for any of the three, so the tiles were advertising something we have no way to sell.']
});

round({
  id: 'r-2026-12-22-rooter-aftermath',
  title: 'Two things found while moving onto feat/rooter',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'feat/rooter has 33 failing tests that were already there. Fix now?',
      ctx:
        'I proved these are not mine: I stashed my edits, ran the same 7 files on untouched feat/rooter, and got the identical 33 failures (same test names, diffed to be sure). GiftCardsPage.test.tsx cannot find the text "Five Hundred" (10 tests), and RechargePage.test.tsx + recharge-route.test.tsx fail on things like a button named "BSNL Top-up". The pages on this branch were rewritten and their tests were not moved with them. tsc --noEmit is clean, and my own work added 13 passing tests.',
      o: [
        'Fix the 33 failures now, before any new feature work on this branch',
        'Leave them; tell me what each one is first, then I decide',
        'Leave them for now — they are known, carry on with features',
      ],
      r: 0,
      why:
        'A branch you just made the trunk of your work, with 33 red tests, cannot tell you whether the next change broke something. Most look like tests lagging a UI rewrite rather than real product bugs, so this is probably a short job — but until it is done every later test run is noise.',
    },
    {
      id: 'Q2',
      t: 'Eight files changed in your working folder that are not mine. Yours?',
      ctx:
        'While I was working, these picked up edits I did not make: CustomerDashboard.tsx, UtilitiesHubPage.tsx, BillPaymentModal.tsx, FullServicesMenu.tsx, PromoBannerCard.tsx, QuickUtilitiesSection.tsx, LandingPage.tsx and Pages.tsx. They read as one deliberate copy pass — dropping broadband and water from the utilities wording and putting DTH in its place. I left every one of them untouched and uncommitted. My three commits contain only my own files.',
      o: [
        'Mine — leave them alone, I will commit them myself',
        'Mine — commit them for me on feat/rooter as a copy/scope change',
        'Not mine, I did not make those — investigate where they came from',
      ],
      r: 0,
      why:
        'They are coherent product-copy decisions about what v1 actually sells, which is your call and not a change I should sign. If option 3 is the answer, say so quickly — something else writing into this folder while I work would need sorting out before anything else.',
    },
  ],
});

round({
  id: 'rooter-live-test-2026-12-23',
  title: 'Rooter live test — the engine is up, but it is not fixed',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Fix the CleverTap popup first, or let you place an order into the current paused engine?',
      ctx:
        'The watch engine is already running on :8001 with a visible browser (PID 11360, started 18:38 IST, running exactly the code at HEAD). But it will not buy anything right now: purchases are PAUSED and 0 of 5 accounts are healthy. The reason is in the database, not a guess. Four orders between 18:57 and 19:01 IST all died the same way — AUTOMATION_EXCEPTION on the pack click, Playwright timing out after 12.5s with this in the call log: "<ct-web-popup-imageonly> from <div id=\'wzrkImageOnlyDiv\'> subtree intercepts pointer events". That is a CleverTap marketing popup covering the page. Three failures in a row tripped the circuit-breaker on Accounts #1, #2 and #3 (each holds Rs 105), the pool went empty, and the engine paused itself. The cooldowns expired around 19:02 IST but nothing has re-run a health check since, so they are all still flagged unhealthy. rooter_client.py has handle_popup_and_banners(), but it only knows "No, stay on this site" and a generic banner close button — it has never heard of #wzrkImageOnlyDiv. So the last three commits did their job (they proved no money left the wallet and failed over cleanly instead of parking for review), but the thing that actually interrupts the checkout is still there, untouched. Placing an order now reproduces nothing new: it just parks in QUEUED_PAUSED behind the two already sitting there.',
      o: [
        'Fix handle_popup_and_banners to kill the CleverTap overlay, then resume and test',
        'Resume and health-check now, let me place one order and watch it fail live',
        'Just resume and health-check — I want the two paused orders to drain first',
      ],
      r: 0,
      why:
        'Option 1 is the only one that changes the outcome. We already have the failure captured four times over with the exact DOM node named, so watching it a fifth time costs real money for no new information. The fix is small and sits in one function. Note that option 2 or 3 will also release the two orders already stuck in QUEUED_PAUSED — that is Rs 9.95 each of real money moving the moment you resume, so pick those only if you want that to happen.',
    },
    {
      id: 'Q2',
      t: 'Accounts #4 and #5 have no session file. Leave them out of this test?',
      ctx:
        'Accounts #1 to #3 each hold Rs 105 and have a session file on disk. Accounts #4 and the reserve #5 show "Session file missing" and a Rs 0 balance, and have not been health-checked since 22 Dec 20:40. The alert history shows the failover walking down to the reserve and finding nothing there, which is what escalated a bad checkout into ALL 5 ACCOUNTS EXHAUSTED and the auto-pause.',
      o: [
        'Leave them — three accounts is plenty for one test order',
        'I will import cookies for #4 and #5 before we test',
      ],
      r: 0,
      why:
        'One order needs one account. Their only effect on this test is making the exhausted-pool alert louder than it needs to be. Worth filling in before a real run, not before this one.',
    },
  ],
});

answer('rooter-live-test-2026-12-23', {
  Q1: [1, 'Not now — close the headful browser and test in Docker instead. (Chose to test, but in the container, not the visible local browser.)'],
  Q2: [0, 'Leave them — three accounts is plenty for one test order.'],
});

round({
  id: 'frozen-orders-2026-12-24',
  title: 'Six frozen orders holding real money — how do I clear them?',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'ORD_8ABA228D95A7 has a real Rooter order id. Fetch its voucher, or refund it?',
      ctx:
        'You asked me to clear the frozen orders. I have not, because this one is not safe to guess at. It sits in MANUAL_REVIEW with the message "Payment clicked but final voucher confirmation was ambiguous", it captured NO voucher code — but it DOES carry a Rooter provider order id, MO_4162083_4993342. That id only exists because Rooter actually created the order, so the Rs 9.95 almost certainly left the wallet and a voucher is sitting in that Rooter account unclaimed. The engine also wrote "Held pending manual review" against Account #1 for it. Marking it failed would refund your customer Rs 10.05 while we keep paying Rooter Rs 9.95 for a code nobody collects — a real loss, twice over.',
      o: [
        'I will open Rooter order history, find MO_4162083_4993342 and give you the code to deliver',
        'Refund it anyway — write off the Rs 9.95, I do not want to chase it',
        'Leave it frozen for now, I will deal with it later',
      ],
      r: 0,
      why:
        'The code exists and is worth more than the effort of one lookup. Once you paste it I can settle the order properly: customer gets the card, ledger balances, nothing written off. Option 2 is a clean but needless loss.',
    },
    {
      id: 'Q2',
      t: 'The other three MANUAL_REVIEW orders have no Rooter order id at all. Fail and refund them?',
      ctx:
        'ORD_2EE7081E1862, ORD_CECF2F602E45 and ORD_65A9A70F7C2D are the same ambiguous-confirmation case, but all three have no provider order id and no voucher code — so there is no evidence Rooter ever created an order for them. The engine still deducted Rs 9.95 from its own counter for each as a held amount, and your customer is out Rs 10.05 each. The matching receipt screenshot for one of them shows the product page with "Pay via wallet" still on screen and the wallet untouched, which reads as a payment that never went through.',
      o: [
        'Fail and refund all three, and release the engine holds',
        'Check Rooter history for all three first, then decide each one',
        'Leave them frozen',
      ],
      r: 1,
      why:
        'I lean to checking first only because you will already be in Rooter order history for Q1 — three more glances is cheap, and it turns a reasonable inference into a fact before money moves. If the history is empty for all three, say so and I will do option 1 immediately.',
    },
    {
      id: 'Q3',
      t: 'Two older orders are stuck in PENDING with no engine record anywhere. Refund?',
      ctx:
        'GFTZ8DKQ3H9AM and GFTCN9EW8TZF4 (Rs 10.05 each, debited 18:56 IST on 23 Dec) are the orphans I flagged earlier. They were created against the local .data-local database during the afternoon watch run, the container engine returned 404 for both, and the API stopped polling at 19:02 without resolving either. They exist in no engine database now. The ledger shows the debit and no reversal, so Rs 20.10 is held against two orders that cannot ever complete.',
      o: [
        'Fail and refund both — they can never complete',
        'Leave them',
      ],
      r: 0,
      why:
        'Unlike Q1 and Q2 there is no ambiguity here: no engine holds a record, so nothing was ever bought and no voucher exists to collect. The money is simply stranded. This is the one group I would clear without checking anything.',
    },
    {
      id: 'Q4',
      t: 'The engine thinks an account has Rs 65 when the real Rooter wallet shows Rs 535. Resync?',
      ctx:
        'Not something you asked about, but it will bite again. Your own screenshots show the live Rooter wallet at Rs 495.94 and Rs 535.74. The engine records Accounts #1 to #3 at Rs 85.10, Rs 65.20 and Rs 65.20. The engine keeps its own counter, seeded by hand and decremented per order, and never reads the real balance back. That gap is what triggered yesterday evening\'s "ALL 5 ACCOUNTS EXHAUSTED" pause for a Rs 9.95 order: the pool was declared empty while the actual wallet had hundreds in it. (If those are three separate Rooter logins with genuinely different wallets, this is wrong and I would rather know.)',
      o: [
        'Yes — make the health check read the live wallet balance back into the engine',
        'Just let me set the three balances by hand for now',
        'Those are different logins with different wallets — nothing to fix',
      ],
      r: 0,
      why:
        'A hand-set counter drifts every time anything happens outside the engine, and each drift costs you a false pause and a stalled queue. The health check already opens the page and reads the wallet, so the number is right there — it just is not being stored.',
    },
  ],
});

answer('frozen-orders-2026-12-24', {
  Q1: [1, 'Refund it anyway — write off the Rs 9.95, do not chase the voucher.'],
  Q2: [1, 'Check Rooter history for all three first, then decide each one.'],
  Q3: [0, 'Fail and refund both — they can never complete.'],
  Q4: [0, 'Yes — make the health check read the live wallet balance back into the engine.'],
});

round({
  id: 'rooter-concurrency-root-cause-2026-12-24',
  title: 'Rooter: why concurrent orders get held, and what to do about throughput',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'One login is now one checkout. Do you want real concurrency back — which needs distinct Rooter logins?',
      ctx:
        'Found the cause of the held orders. Accounts #1, #2 and #3 are not three accounts: all three session files carry an identical user_auth cookie, so they are one Rooter login, one wallet, one checkout. Commit 796b433 knew this and stopped them buying in parallel. Commit e57cc93 then removed that guard while fixing a separate balance-pooling bug — it kept the money pooling and dropped the session exclusivity — so max_concurrent_checkouts=3 has been running three simultaneous checkouts against one Rooter user ever since. Rooter keeps one checkout per user, so the losing ones get reset to the product page with no code, no order id and no error, which the client can only call an ambiguous MANUAL_REVIEW. The order history matches exactly: all 11 MANUAL_REVIEW orders are Google Play, all in concurrent batches, and the share of orders held climbs from 9% with no overlapping order to 100% at six. I have restored the guard. That makes orders accurate but caps real throughput at one order at a time (~80s each) until you import genuinely separate Rooter accounts.',
      o: [
        'Import 2-4 distinct Rooter logins for #2-#5, so the pool is genuinely parallel',
        'Accept one-at-a-time for now — correctness matters more than throughput today',
        'Lift the guard again and accept the held orders',
      ],
      r: 0,
      why:
        'Option 1 is the only one that buys throughput without buying held orders. The pool has always been one account wearing five hats; the five slots are built and waiting, they just need five real logins. Option 2 is a perfectly reasonable interim — at current volume one order per 80s is likely plenty — but it should be a choice, not a surprise. Option 3 trades a held customer order, with their money locked and an admin guessing, for throughput that does not actually exist.',
    },
    {
      id: 'Q2',
      t: 'Nothing submits an order until the 60-second sweep picks it up. Kick it at purchase time?',
      ctx:
        'A customer pays, the row is written PENDING, and then nothing happens until the next pollStoreOrders tick, which runs every 60 seconds and takes up to 20 rows. So a purchase waits up to a full minute before the engine even hears about it, on top of the ~80s the browser takes. It also means orders placed minutes apart get submitted in one burst — which is precisely the simultaneity that Q1 turns into held orders. The clock submits rather than the purchase path by deliberate design (a crash between the journal and the submit stays recoverable), and that reasoning is sound; a kick after commit would be additive, leaving the sweep as the safety net it already is.',
      o: [
        'Kick settlement right after the purchase commits, keep the sweep as the net',
        'Shorten the sweep to 15s instead',
        'Leave it — a minute is acceptable',
      ],
      r: 0,
      why:
        'Option 1 removes the whole delay rather than shrinking it, and keeps the crash-recovery property the design was built around. Option 2 restores four chances a minute to submit an order the webhook has already settled, which is the thing the interval was lengthened to stop. Worth noting the burst problem is now harmless on its own, since the allocator serialises the shared login — but the latency is real either way.',
    },
    {
      id: 'Q3',
      t: 'BROWSER_PACE_MULTIPLIER is 2.5, which stretches every single wait. Measure it down?',
      ctx:
        'The .env sets BROWSER_PACE_MULTIPLIER=2.5, and _ms() multiplies every timeout and every settle pause by it. The post-pay confirm window becomes 112s instead of 45s, the settle pause after the Pay click becomes 7s instead of 2.8s, and each receipt poll becomes 4.5s instead of 1.8s. A successful order currently takes 75-90s. The multiplier exists for a real reason — a confirm window that ends early turns a successful purchase into MANUAL_REVIEW — so lowering it blind is how you buy back the held orders you just fixed. But 2.5 appears to have been set by feel rather than measured, and it is the second-largest slice of delivery time after the sweep.',
      o: [
        'Measure actual step timings on the next few orders, then set it from data',
        'Drop it to 1.5 now and watch',
        'Leave it at 2.5 — speed is not worth the risk',
      ],
      r: 0,
      why:
        'The failure mode of guessing low is an ambiguous MANUAL_REVIEW with a customer\'s money held, which is exactly what this whole round is about — so this is the one knob not to eyeball. The engine already records duration_seconds per order and the client knows which loop iteration produced the code; a handful of orders at 2.5 would say what the real headroom is.',
    },
    {
      id: 'Q4',
      t: 'The "Live pricing is temporarily unavailable" banner is not Rooter. Chase it separately?',
      ctx:
        'You mentioned a temp banner in the flow. It is the one at GiftCardsPage.tsx:1301, and its condition is reachability === OK && selectedPack && !rateAvailable — so Rooter is reachable and the catalogue is fine; what is missing is usdtAmount on the pack, which comes from CatalogueService.indicativeRate(). That calls RateService.indicative(), which throws if the feed returns a non-positive mid or the tick falls outside the deviation bound, and catalogue.service.ts swallows the throw and returns null. So the banner means the USDT/INR rate feed is failing or out of bounds, and buying is correctly paused. It is a separate fault from everything else in this round, and it blocks checkout completely.',
      o: [
        'Yes — treat the rate feed as its own investigation, it blocks all buying',
        'Fold it into this round and fix it now',
        'Known and expected locally, ignore it',
      ],
      r: 0,
      why:
        'It has nothing to do with the fulfilment engine and a different thing is broken — the rate feed or the manual override. It deserves its own trace rather than being appended to a concurrency fix. But it is more urgent than anything else here, because it stops every purchase before the engine is ever reached.',
    },
  ],
});

round({
  id: 'recharge-plan-api-2026-12-24',
  title: 'The plan API credentials arrived — and the sandbox means we did not need them to start',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Where do the a1planapi credentials go, and do we start on the sandbox first?',
      ctx: 'You said the plan credentials are in hand. They are not in api/.env yet — the only A1Topup secret there is A1TOPUP_TOKEN, which is the recharge host and answers "Authentication fail" on the plan host. Separately, I found something the last round did not know: a1planapi.com publishes a PUBLIC sandbox at /sandbox_api/ with its own username=sandbox&pwd=sandbox123. I probed all eight of its endpoints today, from a machine that is not whitelisted, and they answer. It even validates properly — unlike the recharge sandbox, which answered Success to operatorcode=ZZZ and so proved nothing. So the whole plan feature can be built and tested before your credential is touched. What your credential is actually needed for: the live wire shape, the daily hit cost, and circleList/operatorList, which the sandbox does not serve.',
      o: [
        'Build and test against /sandbox_api, then point one env switch at live once the credential is in api/.env as A1PLAN_USERNAME and A1PLAN_PWD',
        'Put the credential in now and build straight against live — every call here is a read that moves no money',
        'Sandbox only for this pass; do not add the live switch at all yet',
      ],
      r: 0,
      why: 'Option 0 is the same shape the recharge adapter already has — a base-URL switch between sandbox and live — so it costs nothing new and keeps the credential out of the development loop entirely. Option 1 is tempting because these are reads, but planFetch is charged per hit against your wallet and against a daily quota, so building against live means paying for every test run and burning quota on retries. The sandbox is the free loop; live is where you confirm the shape once.',
    },
    {
      id: 'Q2',
      t: 'DTH auto-detection turns out to exist. Do you want it?',
      ctx: 'I told you last round that tapping a DTH number cannot find the operator, because nothing maps a viewing card to a brand. That was wrong and I am correcting it. dthOperatorCheck takes a dthnumber and answers the brand — I probed it and a card number came back as AIRTEL DTH, DthOpCode ATV. There is more: dthInfoCheck returns the subscriber name and their CURRENT DTH balance (it answered Balance 278.25), and dthBasicInfo returns the name and registered address. So the DTH screen can show "Milind, Airtel Digital TV, balance Rs 278.25" before the customer picks an amount. The cost is one extra vendor call per number typed, against the daily quota.',
      o: [
        'Auto-detect brand and show name plus current balance, with the picker still there to overrule it',
        'Auto-detect the brand only — skip the balance and name lookup',
        'No DTH detection; keep the manual picker exactly as it is today',
      ],
      r: 0,
      why: 'The balance is the thing that makes the screen worth building. "Your Airtel DTH has Rs 278" is the reason a person was going to recharge in the first place, and it is the one piece of information our screen cannot derive and the vendor can. Keeping the picker is the same reasoning you accepted for mobile last round: detection is occasionally wrong, and the customer must keep the last word.',
    },
    {
      id: 'Q3',
      t: 'DTH plan prices do not exist on this API. What goes on the DTH screen?',
      ctx: 'This one is a genuine gap, not a correction. dthPlanFetch returns a summary with no prices in it at all — I called it for all five operators and got the identical body each time: a list of languages and how many packs exist in each (Hindi: 12, Telugu: 9, English: 7). No pack names, no rupee figures. The vendor documentation shows the same shape, so this is probably not a sandbox limitation. Mobile is completely different: planFetch returns real plans with real prices and descriptions, grouped under headings like Recommended Packs and Truly Unlimited. So mobile gets a plan list and DTH cannot have one from this vendor.',
      o: [
        'Mobile gets the plan list; DTH keeps the free amount box, with the detected balance shown above it',
        'Show the DTH language/pack-count summary as-is, so the screen is not empty',
        'Hold the mobile plan list too, until DTH can have one, so both screens stay identical',
      ],
      r: 0,
      why: 'A language list with no prices and no pack names does not help anyone choose an amount, and putting it on screen implies a catalogue we cannot deliver. The DTH balance from Q2 is the useful number and it arrives from a different call. I would not hold mobile back for symmetry: the two services already differ in what the number means and what the vendor knows about it, and mobile plan lists are the part of your original request that this vendor can actually serve.',
    },
    {
      id: 'Q4',
      t: 'Plan fetch is charged per hit. Do we cache plan lists, and for how long?',
      ctx: 'New constraint I did not know last round. planFetch costs a flat paisa amount per successful hit, debited from the A1Topup wallet, plus one hit against a daily quota (the sandbox plan shows 2000/day; your real plan will differ — usageStatus reports the real figure and is a free call). Without caching, every customer who types a number costs money, and so does every retry, every back-button and every refresh. A plan list for one operator in one circle is the same for every customer in that circle, so there are roughly 6 operators x 30 circles of distinct answers rather than one per customer.',
      o: [
        'Cache per operator+circle for 24 hours, served from our side, refreshed on first request after expiry',
        'Cache for 1 hour — fresher, roughly 24x the vendor cost',
        'No cache; call the vendor on every request and watch the quota',
      ],
      r: 0,
      why: 'Operator prepaid plans change on the order of weeks, not hours, so an hour of freshness buys nothing real and costs 24 times as much. A day is also what makes the quota safe arithmetic rather than a gamble: 180 operator-circle pairs refreshed daily is 180 hits, against a quota in the thousands, no matter how many customers arrive. The free-amount box from the last round is what protects us if a cached price has gone stale — a customer can always type the figure they actually want.',
    },
    {
      id: 'Q5',
      t: 'Should usageStatus be on the admin panel?',
      ctx: 'usageStatus returns the plan name, billing cycle, end date, daily hit limit and hits left today. It is a free call that does not consume quota, and the vendor documentation says to check it as often as you like. The reason to care: the day the plan expires or the daily quota runs out, plan fetch starts failing and the failure looks exactly like a vendor outage from inside our logs. The recharge /balance float has the same character and the same problem, and no screen shows it either.',
      o: [
        'Yes — one small A1Topup panel showing the recharge float balance and the plan quota together',
        'Not a screen, but an alert when hits left drops below 10 percent or the plan expires within 3 days',
        'Neither for now — this is operations, and it can wait until recharge is live',
      ],
      r: 0,
      why: 'The float balance is already an unsolved version of this problem — Low Balance is a failure mode that reads as an operator fault and is really an ops fault — so this is one panel answering two questions, not a new piece of work. Option 1 is the better end state and I would build it second, because an alert needs a threshold and a delivery channel, and the panel needs neither.',
    },
  ],
});

answer('recharge-plan-api-2026-12-24', {
  Q1: [0],
  Q2: [0],
  Q3: [0],
  Q4: [1, 'cache for every 2 hours put this in env in hours'],
  Q5: [0],
});

round({
  id: 'a1plan-full-surface-2026-12-25',
  title: 'The rest of the A1plan surface — what to build',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Bill fetch is the big one. Lookup only, or a real bill-pay product?',
      ctx: `I probed the vendor this morning. Your live A1plan credential works: plan Starter, 5500 hits a day, 5462 left, runs to 2027-01-24. The endpoint surface splits three ways. Free in the sandbox and already built: operatorCircleFetch, planFetch, dthOperatorCheck, dthInfoCheck. Free in the sandbox and NOT built: rofferCheck, dthBasicInfo, dthPlanFetch. Live only but free: operatorList and circleList, both of which answered. Live only and billed straight off your wallet per call, with no sandbox at all: electricityBillFetch, postpaidBillFetch, fastagBillFetch. The reason none of the bill ones exist is PRD section 3, which puts utilities out of v1, and CLAUDE.md tells every agent not to leave routes for them lying around. Here is the part that changes the question: the A1Topup RECHARGE host already accepts these same biller codes on its ordinary /api call, with value1 and value2 for biller-specific fields like a landline STD code. So fetch-the-bill and pay-the-bill are both reachable today. operatorList names 71 electricity boards, 9 postpaid and landline operators, and 15 FASTag issuers.`,
      o: [
        'Only the in-scope reads now — R-Offer, the DTH extras, operator and circle reference. Leave bill fetch alone until utilities are a decided product',
        'Bill fetch as lookup-only routes now. Customer sees what they owe; no way to pay it yet. PRD section 3 gets amended',
        'The whole utilities product: bill fetch plus payment through the existing recharge order machinery. PRD section 3 gets amended, built one category at a time',
        'Everything the vendor sells, KYC and verification endpoints included',
      ],
      r: 2,
      why: `Option 1 is the one I would argue against hardest. A bill fetch call is a direct wallet debit, so it costs you real money every time, and it hands a customer a figure they cannot act on. You pay to show someone a number and then show them a dead end. Option 0 is safe and is what the PRD says today, but it is not what you asked for and it leaves the three bill endpoints exactly where they have been for a month. Option 2 is the one that is coherent: the money path already exists, the recharge order machinery already locks funds, settles and refunds, and a biller is just another operator code going through it. It is a project rather than a slice, so I would do electricity first because it is the biggest table and the clearest need, then postpaid, then FASTag. Option 3 drags in KYC, which is the verification tiers PRD section 3 excludes for reasons that have nothing to do with this vendor, and I would keep that a separate conversation.`,
    },
    {
      id: 'Q2',
      t: 'R-Offer Check — show a customer the offers that are theirs alone?',
      ctx: `rofferCheck takes an operator code and a mobile number and answers that specific subscriber offers, read live from HLR. I called it in the sandbox and it answered two: 29 rupees for 2GB over 2 days, 99 rupees for 5GB over 7 days. This is different from the plan list in a way that matters for cost. A plan list is the same for everyone in a circle, which is why we cache it per operator and circle for two hours and pay the vendor roughly once per pair per window. An R-Offer is one person offer, so it cannot be cached across customers at all, and every lookup is a fresh hit against the 5500 daily quota.`,
      o: [
        'Show them automatically next to the plan list, under a heading like Offers for your number',
        'Only when the customer taps Check my offers, so a hit is spent when someone actually wants one',
        'Skip R-Offer entirely',
      ],
      r: 1,
      why: `The quota is comfortable at 5500 and a detect already costs one hit per number typed, so this is not about whether you can afford it today. It is that this is the one call whose cost grows one-for-one with traffic and never amortises, so it is the first thing that breaks on a good day. A tap ties the spend to intent and it also makes a better screen: a prominent Check my offers that returns two personal prices reads as something for them, whereas a third list sitting under two others gets ignored. If you would rather it be automatic I would still ship the tap first and watch the hit count for a week.`,
    },
    {
      id: 'Q3',
      t: 'The vendor now publishes its own operator and circle tables. Do we switch to them?',
      ctx: `operatorList and circleList are new, free, and do not count against the daily quota. I pulled both just now with your credential: 106 operators across mobile, DTH, electricity, postpaid and FASTag, and 31 circles. Our mobile and DTH codes match the vendor exactly, which is the first time our hand-transcribed table has been confirmed against the source. The reason to be careful: operators.ts is currently the only guard we have, because the A1Topup recharge sandbox accepts operatorcode ZZZ and answers Success, so a wrong code is a recharge paid to the wrong product with no error from anyone.`,
      o: [
        'Keep operators.ts as the authority, and add a startup check against operatorList that logs any drift',
        'Replace operators.ts with the vendor list, fetched and cached',
        'Both: keep operators.ts, and also expose the vendor list on an admin route for reference',
      ],
      r: 0,
      why: `A hardcoded table is reviewable in a diff and a fetched one is not, and this is the table that decides where money goes. If the vendor ever answers a changed or truncated list, option 1 would quietly start selling whatever arrived. The startup check gives you the real benefit of the new endpoint, which is being told when our table and theirs disagree, without handing a remote list authority over the money path. That said, if Q1 goes to option 2, the 71 electricity boards are a different case: 71 rows copied by hand is 71 chances to mistype a code that pays the wrong board, so I would fetch those at build time and commit the generated file, which keeps the diff and loses the typing.`,
    },
    {
      id: 'Q4',
      t: 'The DTH screen can know more than it does. How much more?',
      ctx: `We call dthInfoCheck, which gives the subscriber name and their current balance with the DTH operator. Two neighbours exist. dthInfoWithLastRecharge is documented as the same call plus the date of their last recharge, at the same cost, one hit. dthBasicInfo is a separate call that adds the registered address, and I confirmed it in the sandbox: it answered a name, a masked registered mobile number and an address. That one is a second hit per number.`,
      o: [
        'Swap dthInfoCheck for dthInfoWithLastRecharge — same cost, one more useful field',
        'That swap, plus dthBasicInfo for the address and registered mobile',
        'Leave the DTH screen as it is',
      ],
      r: 0,
      why: `Last recharged on 3 December sits naturally beside balance 278 rupees and helps someone judge whether they are about to run out. It costs nothing extra because it replaces a call rather than adding one, so there is no reason not to take it. The address is different. It is the one field here that is personal data rather than account state, it costs a second hit on every DTH number typed, and I cannot think of what a customer does with their own address on a recharge screen. If it is wanted for fraud checks later that is a real reason, but it is an admin reason and belongs on an admin screen, not this one.`,
    },
    {
      id: 'Q5',
      t: 'If bill fetch gets built, may I spend a few rupees learning its real shape?',
      ctx: `Only relevant if Q1 goes to option 1 or 2. The three bill endpoints are not in the sandbox at all, and the vendor is explicit that they are billed per call straight off the wallet. So unlike every other endpoint here, there is no free way to find out what they actually return. We have the documented shape, and the documented shape has been wrong before on this vendor: the A1Topup integration guide shows a commission block in its response that has never once arrived, and relying on it is why successful recharges currently hang at PROCESSING.`,
      o: [
        'Probe each of the three once against live, write the observed shapes into the vendor file, and build from those',
        'Build from the published documentation only and discover the real shape in production',
        'Hold bill fetch until the vendor supplies a sandbox for it',
      ],
      r: 0,
      why: `Three calls is a handful of rupees and it buys the one thing documentation on this vendor has repeatedly failed to give us, which is what the wire actually carries. The commission block is the precedent and it is not a cheap one: a field the guide promised and the host never sent is the reason money sits locked today. I would probe electricity first with a real consumer number if you have one, since a bill fetch against a number that does not exist tells us the error shape but not the success shape, and the success shape is the one the code has to parse.`,
    },
  ],
});

answer('a1plan-full-surface-2026-12-25', {
  Q1: [2, 'Ignore the PRD now. Build all the available api in the vendor side and integrate it also they should be recharged from A1topup'],
  Q2: [1],
  Q3: [0, 'how many times we fetch the operator a day we fetch'],
  Q4: [0, 'also include plan api as well. https://a1planapi.com/planapi/dthPlanFetch?username=demo&pwd=demo&operatorcode=ATV'],
  Q5: [0, 'hit any apis from A1 plan nonoe stops you'],
});

round({
  id: 'plan-list-scroll-2026-12-25',
  title: 'How the plan list should scroll',
  settled: true,
  qs: [
    {
      id: 'Q1',
      t: 'Should the plan list get its own scrollbar back, or keep scrolling with the page?',
      ctx: `Your screenshot shows the header stopped at the top with the list running under it, which is what the sticky header does today, so I want to be sure which part is wrong before I touch it. Two rounds ago the list had its own inner scroll — a fixed 26rem box with its own scrollbar — and you asked me to remove it, saying the plan list should not scroll but the screen should, and that once the tab header reached the top the plans should scroll. I built that as a sticky header: the whole page scrolls, the header stops when it reaches the top, and the plans keep going underneath it. Now you have said the upper tab should stop and the list should start scrolling, and that I already did that and then removed it. The thing I did and removed is the inner scrollbar. So either the sticky header is not actually holding on your screen and this is a bug I should chase, or it is holding and you want the inner scroll box back on top of it.`,
      o: [
        'It is working — the header holds and the page scrolls. Nothing to change',
        'Put the inner scroll box back: the list gets its own scrollbar in a fixed-height area, and the page behind it stops moving',
        'The header is NOT holding on my screen — it scrolls away. Treat it as a bug',
      ],
      r: 0,
      why: `I would leave it as it is, and the screenshot is my reason: the header is parked at the top of the card and the list has scrolled to 185 underneath it, which is the behaviour you asked for. An inner scroll box costs something real — it puts a second scrollbar inside a page that already scrolls, so a flick near the plans moves one thing and a flick near the edge moves another, and on a phone that is the kind of difference people feel as the screen being stuck. It also caps the plan area at a fixed height, which wastes space on a tall screen and crowds it on a short one, and it is what the infinite scroll would then have to watch instead of the page. If the header is genuinely scrolling away on your screen, pick the third option rather than the second — that is a bug with a cause worth finding, not something to paper over with a scroll box.`,
    },
  ],
});

answer('plan-list-scroll-2026-12-25', {
  Q1: [
    1,
    'When the top header comes to the very top it stays fixed there, and if the plan list is bigger than the screen the list starts scrolling inside itself. When it reaches the end and we scroll back to the top of the list, we carry on and the header comes down again.',
  ],
});

round({
  id: 'upi-scan-and-pay-2026-12-25',
  title: 'UPI scan and pay — which rail actually pays the shop',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Four of the five pieces are reachable today. Which rail pushes the rupees to the payee?',
      ctx: `I audited what this feature actually needs against what exists. VPA verify is already built and live: POST /api/v1/wallet/payment-methods/validate-upi calls a real lookup, returns the payee's account name, and fails soft to "unavailable" on a timeout — payment-method.service.ts, with its own spec. QR parse needs no backend and no vendor at all; a UPI QR is a upi://pay?pa=&pn=&am= URI and parsing it is local string work. The quote is the rate engine you already have, the same one /v1/recharge/quote uses. So the only piece with nothing behind it is the payment itself, and it is the whole feature: somebody has to put rupees into a stranger's bank account. Three ways in. First, a payout vendor: A1Topup already debits your wallet to pay 71 electricity boards and 15 FASTag issuers, and if they also sell DMT or UPI payout then scan-and-pay is a second adapter behind the port the bill flow already uses — I would ask them the same way I asked about the bill endpoints. Second, the merchant rail, which is what PRD section 18 names as this feature's re-entry path: "sell-side with a third-party payee, INR denomination already exists". The customer sells USDT, the escrow and the matching engine run exactly as they do today, and the only change is that the merchant pays the shop's VPA instead of the customer's own account. Third, a licensed PSP of your own, which is the RBI payment-aggregator conversation the whole no-INR-custody design was built to avoid.`,
      o: [
        'The merchant rail — sell-side with a third-party payee, reusing the escrow and matching engine',
        'Ask A1Topup for DMT / UPI payout first, and build it as a second adapter behind the recharge port if they sell it',
        'A licensed PSP of our own',
        'Shelve the feature and keep the screens on mock',
      ],
      r: 1,
      why: `Option 1 costs one email and could collapse the whole feature into work you have already done twice. The bill flow is the proof: locking USDT, settling, refunding a denial and reconciling against a third-party INR fulfiller is machinery that exists and has been debugged. If they sell a payout endpoint, scan-and-pay is a biller code with a VPA in it. Ask before designing anything. Option 0 is where I would go if they do not, and it is the PRD's own stated path, but it has one hard problem I want you to see before choosing it: settlement proof. Today the INR recipient confirms, because the recipient is a platform user who can see their own bank. A shop is not a user and will never confirm anything, so the only evidence is the merchant's word plus a UTR — which is exactly the dispute shape section 6 was designed to avoid. It is solvable, but it is a real design round, not a slice. Option 2 changes what kind of company this is. Option 3 is honest and is what the PRD says today, and I would rather you reject it deliberately than drift past it.`,
    },
    {
      id: 'Q2',
      t: 'If it goes on the merchant rail: who confirms the shop was actually paid?',
      ctx: `Only relevant if Q1 is option 0. Every settlement in the engine today ends with the INR recipient pressing confirm, and the UTR is evidence rather than proof. Section 16 records why: with no PSP there is no callback, and the recipient is the only party who can see their own bank. A shop breaks that. It is not a user, it has no screen, and the customer standing at the counter can see the shop's own confirmation — the beep, the printed slip — but the platform cannot.`,
      o: [
        'The customer confirms: they are standing there and can see the shop was paid',
        'The merchant submits the UTR and the customer confirms against it, same two-sided shape as today',
        'Auto-release on a timer once the merchant submits a UTR, with disputes as the only brake',
      ],
      r: 0,
      why: `Option 0 keeps the invariant that the party who can see the money confirms it, which is the one rule that has kept the dispute surface small. The customer at the counter genuinely can see it, so nothing is being assumed. Option 1 adds a UTR step that proves less than it looks: a UTR shows a transfer happened, not that it reached this shop for this order, and collecting it invites the merchant to treat submission as release. Option 2 is the one I would argue hardest against — a timer that releases escrow without anyone seeing the money is how a merchant who did not pay gets paid, and the customer discovers it after the fact.`,
    },
    {
      id: 'Q3',
      t: 'Scope: an arbitrary shop QR, or only payees you can verify?',
      ctx: `A UPI QR can carry a VPA, an amount, a merchant code and a signature. Static shop QRs usually carry only the VPA, so the customer types the amount. The verify lookup already returns the payee's registered account name, which is the one check available before money moves, and it is advisory — it tells you the VPA resolves to someone, not that they are the shop whose counter you are at.`,
      o: [
        'Any VPA the lookup resolves, showing the resolved name prominently before confirm',
        'Only signed merchant QRs, refusing static personal VPAs',
        'Any VPA, with no name check',
      ],
      r: 0,
      why: `The resolved name is the only fraud control available at the point of payment and it is a good one — a QR sticker swapped on a shop counter shows a stranger's name, and a customer who is told "paying to RAJESH K" before confirming will catch what no backend check can. Option 1 sounds safer and mostly means the feature does not work: most small shops use static personal or basic merchant VPAs. Option 2 throws away a check you already paid to build.`,
    },
  ],
});

round({
  id: 'merchant-tier-commission-2026-12-25',
  title: 'Merchant tiers and commission — is there a flow here at all?',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The desk screen advertised "Gold 1.50%". Who pays that, and out of what?',
      ctx: `I built every other item on the merchant list and stopped at this one, because it is not an undecided number — it describes a direction of money the design says does not happen. PRD section 16 records it plainly: on a sell the merchant's margin is their own spread, realised in rupees bank-to-bank outside the system, and the platform never sees those rupees so it cannot pay a cut of them. On a buy the flow runs the other way: the merchant pays the platform a USDT fee, which is already in the settlement journal and already reported as platformFeesPaidUsdt on the earnings screen. So a 1.50% commission credited to a desk has no payer, no account and no posting rule, and the ledger has no revenue account it could come from. I have replaced the badge with the desk's settled volume, which is true and which the engine already computes. What I cannot invent is whether you want the thing the badge implied.`,
      o: [
        'Nothing to build — the merchant already earns their spread, and the row showing settled volume is the honest version',
        'A real tier system: the platform pays desks a rebate out of its own fee revenue, rates by tier, posted to the ledger',
        'Tiers that change the fee a desk pays rather than paying anything out — a better desk pays less on buys',
        'Keep the idea but park it; revisit after mainnet',
      ],
      r: 2,
      why: `Option 2 is the one that fits the money model without inventing a flow. The platform already collects a USDT fee from merchants on buys, so discounting that fee for a desk that settles more is a lever you genuinely hold: it needs one rate table and a change at the one place the fee is computed, no new revenue account, and nothing to fund. It also rewards the behaviour you actually want, which is volume and reliability. Option 1 is the version most people mean by "commission", and it is a real business decision rather than an engineering one: paying a rebate out of fee revenue means deciding what fraction of your own income you give back, and I would want that number from you rather than a default. Option 0 is honest and is what is deployed right now, and if tiers are a growth idea rather than a commitment I would rather ship nothing than ship a badge. Option 3 is the same as option 0 with a promise attached, and promises in a UI are what produced "Gold 1.50%" in the first place.`,
    },
    {
      id: 'Q2',
      t: 'If there are tiers, what decides which one a desk is in?',
      ctx: `Only relevant if Q1 is option 1 or 2. The engine already computes, per desk and without any new tables: completed trades, settled USDT, settled INR, and platform fees paid. What it does not compute is anything about reliability — disputes resolved against a desk are counted by the dispute tracker for the auto-pause, but that count is not exposed as a desk statistic.`,
      o: [
        'Settled volume over a rolling window — the number you already have',
        'Volume plus a clean-dispute requirement, so a high-volume desk that defaults does not keep its tier',
        'Manual: an admin sets a desk tier, no formula',
      ],
      r: 1,
      why: `Volume alone rewards the wrong desk eventually. A desk can run high volume and still be the one your support team spends its week on, and a tier is a public signal as much as a discount — giving your best rate to a desk with defaults against it is a message to the other desks about what you reward. The dispute tracker already counts defaults for the auto-pause, so the input exists; it needs exposing, not building. Option 0 is simpler and I would accept it as a first version if you want tiers shipped quickly. Option 2 does not scale past the first dozen desks and turns a rate into a negotiation, which is exactly what a published tier table exists to prevent.`,
    },
  ],
});

round({
  id: 'profilemock1',
  title: 'Profile — the last two mock rows',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Anti-Phishing Code: build it, or take the row out?',
      ctx: 'The row shows ROOT-SAFE-92 for every account and the modal saves to React state only. There is no column, no route, and no email carries a per-user code — the modal itself says "if an email does not contain this exact code, it is fraudulent", which today is a promise no email can keep. The PRD never mentions anti-phishing.',
      o: [
        'Take the row out of Security now. It is a safety claim nothing backs, and a fake one is worse than none.',
        'Build it fully: anti_phishing_code column, a PATCH route, and print the code in every transactional email template.',
        'Keep the row but disable it and label it "coming soon".',
      ],
      r: 0,
      why: 'Same reasoning that removed the invented referral commission: a security promise with nothing behind it teaches the customer to trust an email that has no code in it. Option 1 is real work I can do — it needs the email templates changed too, or the code means nothing.',
    },
    {
      id: 'Q2',
      t: 'Device Management row: link to the real Sessions page, or rebuild the modal on live data?',
      ctx: 'The profile modal lists a hardcoded Chrome/Windows and Safari/iPhone and "terminates" them in local state. A full, live device screen already exists at /customer/sessions (GET /auth/sessions, sign out one, sign out others).',
      o: [
        'Row shows the real device count and opens /customer/sessions. One screen owns devices; the fake modal goes.',
        'Keep the modal in the profile and wire it to the same API, so the user never leaves the page.',
      ],
      r: 0,
      why: 'The live screen already does everything the modal pretended to do, including signing out a single device. Two copies of the same screen drift apart.',
    },
  ],
});

/* Third time: `plan-list-scroll-2026-12-25` (round 71) was declared with
   `settled: true`, a thousand lines below the sweep that exists to catch
   exactly that. `esc(true)` throws `s.replace is not a function` inside
   `ROUNDS.forEach`, so round 71 and every round after it — the UPI round,
   the merchant-tier round, this profile round — rendered as blank space at
   the bottom of the page.

   The file is append-only, so the sweep is repeated once more, here, below
   every round declared so far. */
ROUNDS.forEach((r) => {
  if (r.settled && typeof r.settled !== 'string') delete r.settled;
});

answer('profilemock1', {
  Q1: [1, ''],
  Q2: [0, ''],
});

round({
  id: 'homemock1',
  title: 'Home — the search modal and the Live badges',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The "Search gift vouchers, bills, recharges" modal: put it on the real catalogue, or strip it back to a plain shortcut list?',
      ctx: 'web/src/features/customer/components/SearchTokenModal.tsx holds a 17-row hardcoded SEARCH_CATALOG and never calls an API. It invents numbers — "5% Cashback" for Amazon, "4% Cashback" for Flipkart, "Rs 91.45" for USDT — and it invents products: Bitcoin P2P Trading, Ethereum P2P Swaps, FASTag, Piped Cooking Gas, Request Money. The platform trades USDT only. A brand the vault actually stocks today does not appear unless it happens to be one of the seven typed into that array. The dashboard already fetches the real catalogue for the Popular Vouchers tiles (queryKey ["store","catalogue"]), so the data is in the cache already and costs nothing extra to read, and fetchPlatformRates() serves a real buy/sell price that is null when no price is set.',
      o: [
        'Rewire it: gift rows come from fetchCatalogue(), the USDT row from fetchPlatformRates() (and the row hides when the rate is null), bills rows from the real biller/operator list. Rows for things we do not sell — Bitcoin, Ethereum, Request Money — go.',
        'Keep it a static shortcut list, but delete every invented number and every product we do not sell. It becomes an honest navigation menu, not a product search.',
        'Take the search bar off the home page until there is something real to search.',
      ],
      r: 0,
      why: 'A search box that returns Bitcoin and a 5% cashback we never promised is a sales claim, not a UI stub — the same reason the invented referral commission came out. Option 0 is cheap here specifically because the catalogue query is already in flight on this screen; the modal reads the cache. Option 1 is the honest minimum and I would take it if you want this closed in one commit. Option 2 throws away a search the design clearly wants.',
    },
    {
      id: 'Q2',
      t: 'The green "Live" badge on the four bill-pay tiles is a hardcoded literal. Keep it, drop it, or derive it?',
      ctx: 'In QuickUtilitiesSection.tsx all four tiles carry live: true in the source. As of today that is true: Mobile and DTH hit GET v1/recharge/operators + quote + orders, Electricity hits GET v1/recharge/billers + bill, Game Topup reads the store catalogue and places real orders. So the badge is not lying — it is just a constant. The live: false branch that would print "Preview" is dead code no tile reaches. Separately docs/UI-API-STATUS.md (dated 2026-12-17) still lists /customer/utilities/electricity as mock; the bill routes landed after that doc was written.',
      o: [
        'Leave the badge as design, delete the dead "Preview" branch, and correct the stale electricity line in docs/UI-API-STATUS.md.',
        'Drop the Live badges. A word that appears identically on every tile tells the customer nothing; keep only the HOT badge on Game Topup.',
        'Derive it per tile from its own operator/catalogue query, so a tile greys to "Preview" when its vendor feed is down.',
      ],
      r: 0,
      why: 'The badge is truthful now, so there is no integrity problem to fix — the real bug is the doc that still calls electricity mock. Option 1 is a fair design argument and I would not push back if you want it. Option 2 adds four vendor-feed probes to the first paint of the home screen to decorate a 8.5px pill, and a feed blip would then tell the customer a working page is a preview.',
    },
  ],
});

answer('homemock1', {
  Q1: [0, ''],
  Q2: [1, 'Keep only the HOT badge on Game Topup.'],
});

round({
  id: 'aboutmodal1',
  title: 'About modal — the version string and what is left of the claims',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Three claims in the About modal were false. I have corrected them. Confirm, or pick differently.',
      ctx: 'Already changed, pending your word: (a) "Every USDT order is backed by automated smart contracts" — there is no contract anywhere in api/ or engine/; escrow is a double-entry lock, AVAILABLE to LOCKED, in Postgres. It now says the platform locks the seller\'s USDT and neither side can move it, which is what the support FAQ already told customers. (b) "TRC20, BEP20, ERC20, UPI" — the chain client knows BSC_MAINNET and BSC_TESTNET and nothing else, so it now reads "BEP20 (BSC), UPI". (c) "AES-256 GCM + Multi-Sig" — zero hits for multi-sig in the codebase; the Multi-Sig half is gone. The same smart-contract sentence was also on the profile page\'s feature list and is corrected there too.',
      o: [
        'Correct. Keep all three as changed.',
        'Correct, and go further: drop the whole spec table (Architecture / Networks / Security / Support). A customer does not read it and every row is a claim to maintain.',
        'Revert — these lines are aspirational marketing and the client wants them as they were.',
      ],
      r: 0,
      why: 'A custody claim is the one thing a money app cannot be loose about: "backed by smart contracts" tells a customer their funds are enforced by code nobody can override, when in fact the platform can and does move them — that is the same reasoning that took out the anti-phishing code. Option 1 is a real alternative and tempting, because "AES-256 GCM" as a whole-platform Security Standard is still a stretch: that cipher seals gift-card codes at rest (api/src/store/secret-box.ts) and nothing else.',
    },
    {
      id: 'Q2',
      t: 'The version reads "v2.4.0 (Build 2026.11)". web/package.json says 0.0.0. Where should the real one come from?',
      ctx: 'Nothing sets 2.4.0 — it is typed into InfoModals.tsx. Vite can inject the package version and the build commit at build time with `define`, which costs one line in vite.config.ts and makes the line true on every deploy. The version in package.json would then need to actually be bumped, which it never has been.',
      o: [
        'Inject it: `define` the package version and the short git SHA at build time, and print "v<version> (<sha>)". Bump package.json when you cut a release.',
        'Print the build commit alone — "Build 4f2a9c1" — so a support ticket can name exactly what the customer is running without anyone maintaining a version number.',
        'Drop the line. A customer has no use for a version string on a web app that is always the latest.',
      ],
      r: 1,
      why: 'The reason to show a build at all is a support ticket: "what are you running?" A commit SHA answers that exactly and needs nobody to remember to bump anything, which is the failure mode option 0 already has — 2.4.0 was typed once and never touched again. Option 0 is right if you intend to publish release notes customers can match a number against. Option 2 is honest but throws away the support value.',
    },
    {
      id: 'Q3',
      t: 'Two claims left in the modal depend on business facts I cannot read from the code. What is true?',
      ctx: '"...gift vouchers at 0% extra fee" — the engine computes a platformFeeUsdt on every P2P quote and settles it as its own ledger leg, and vouchers are sold at a margin off face value. "24/7 Live Arbitrators" — disputes are resolved by an admin through the dispute routes; nothing in the code says anyone is on at 3am. "Hybrid Decentralized Rails" as the Architecture row I cannot judge either way; it does not describe anything in this codebase.',
      o: [
        'Fee line goes (we do charge), arbitrator line becomes "Disputes reviewed by our team", Architecture row goes.',
        'All three stay — they are marketing copy on a marketing screen, and the client approved this wording.',
        'Fee line stays because the fee is inside the quoted rate rather than added on top; fix only the arbitrator and architecture lines.',
      ],
      r: 0,
      why: 'Option 2 is the one I would believe if you tell me the fee is baked into the rate — "0% extra fee" is then defensible, and it is a normal thing for an exchange to say. I cannot tell from the code which it is, so I am recommending the conservative reading. "24/7" is the one I would not keep either way: it is a staffing promise, and the first customer who waits nine hours for a dispute screenshots it.',
    },
  ],
});

answer('aboutmodal1', {
  Q1: [0, 'Correct. Keep all three corrections as changed.'],
  Q2: [0, 'go with first but now it should be 0 only — version comes from package.json, which is 0.0.0, so the modal reads v0.0.0 (<sha>) until a release is cut.'],
  Q3: [1, 'All three stay — marketing copy on a marketing screen, client approved the wording.'],
});

round({
  id: 'qr-scan-primary-2026-12-26',
  title: 'Scan becomes the primary pay flow, and what the merchant receives',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'What should "send the QR picture to the merchant" actually mean?',
      ctx: `Today the merchant sees one text line — the shop's VPA — at MerchantOrderDetailPage.tsx:195, and retypes it into their own UPI app. The catch: parseUpiQr deliberately drops every parameter it does not read, so the VPA alone cannot rebuild a signed merchant QR (mc, tr, sign). A QR regenerated from the VPA scans as a plain person-to-person transfer, not a merchant payment — different limits, and possibly a different soundbox announcement, which is the exact thing the customer is meant to read back against the payer name.`,
      o: [
        'Regenerate a QR from the VPA on the merchant order screen. qrcode.react is already a dependency, so this is front-end only — no migration, no upload, no storage. Lossy: loses the merchant signature.',
        'Store the exact raw QR payload with the order and regenerate the identical QR for the merchant. One small migration (a payload column on order_payment_instruction), still no image storage, and the merchant scans byte-for-byte what the customer scanned.',
        'Capture the actual camera frame as an image, upload it to MinIO, and serve it to the merchant. Reuses the evidence ObjectStore, but needs a new upload path, a new merchant-facing route and its own access control.',
        'I meant the other direction — let the customer pick a QR photo from their phone gallery and decode it, instead of only the live camera. Nothing new goes to the merchant.',
      ],
      r: 1,
      why: `Option 1 gets you the real thing for the least work. The payload is a short string the customer already sent us, so storing it costs one nullable column and regenerating the QR is pure front-end — and the merchant then scans precisely the QR on the shop counter, signature and all. Option 0 looks cheapest but quietly changes what the payment IS, and that undermines the name-readback the design leans on. Option 2 stores a photo to solve a problem a 60-character string already solves, and drags in upload limits, authz and a second thing that can be stale or unreadable. Option 3 is a good feature and I would happily build it, but it answers a different question than the one your sentence asked, so I have listed it in case I read you wrong.`,
    },
    {
      id: 'Q2',
      t: 'Should the camera start by itself when the scan page opens?',
      ctx: `Right now the viewfinder shows "Camera is off" and waits for a "Use camera" tap. Making scan primary normally means the page opens straight into a live viewfinder, the way GPay and PhonePe do — but that fires the browser permission prompt the instant the page loads.`,
      o: [
        'Keep the explicit "Use camera" button. No surprise permission prompt, but scan is still a tap behind paste.',
        'Auto-start the camera on open. The page IS the scanner; the permission prompt appears immediately and is remembered after the first grant.',
      ],
      r: 1,
      why: `If scan is the primary flow then the page should already be scanning — a viewfinder you have to switch on is not primary, it is a feature. The permission prompt is a one-time cost per browser and every UPI app your customers already use pays it the same way. Worth knowing: getUserMedia only runs in a secure context, so this works on localhost and in production over HTTPS, but silently fails if anyone opens the dev server over a LAN IP. That makes Q4 matter more, not less.`,
    },
    {
      id: 'Q3',
      t: 'Where does the paste field go once it is demoted?',
      ctx: `You asked for it behind an icon, hidden unless explicitly wanted. There are a few spots for that icon, and they differ in how discoverable it stays.`,
      o: [
        'A keyboard icon in the page header that opens a bottom sheet with the field. Out of the way, always reachable, matches how UPI apps hide "enter UPI ID".',
        'A small "Enter UPI ID manually" link tucked under the viewfinder. Still visible, so slightly less hidden than you asked.',
        'Its own route (/customer/pay/enter) reached from an icon. Cleanest separation, but a whole screen for a one-field form.',
      ],
      r: 0,
      why: `A header icon plus a sheet keeps the scanner full-bleed and uninterrupted while leaving the manual path one tap away for the desktop case and for a damaged QR. Option 1 is the safest for discoverability but it is not really hidden, which is what you asked for. Option 2 is more structure than a single text input earns, and it also throws away the viewfinder while you type, so a customer who opens it by mistake has to navigate back.`,
    },
    {
      id: 'Q4',
      t: 'What happens when the camera is unavailable — no webcam, permission denied, insecure origin?',
      ctx: `Once paste is hidden behind an icon, a customer whose camera will not start can be left staring at a dead viewfinder with no obvious way forward. The page already catches this and shows "Camera access is not available. Paste the QR text instead." — but under your change the paste field it points at is no longer on screen.`,
      o: [
        'Detect the failure and reveal the paste field inline automatically, without touching the icon. The customer never hits a dead end.',
        'Show the error with a button that opens the same paste sheet the icon opens. One extra tap, one code path for the sheet.',
        'Show the error only. The icon is already there to be found.',
      ],
      r: 0,
      why: `A customer who cannot scan still needs to pay, and a desktop user hits this every single time — this is not a rare error branch, it is the entire non-mobile experience. Revealing the field in place is the one option where they are never stuck. Option 1 is defensible and keeps a single sheet implementation, so I would accept it if you prefer the tighter code; option 2 is how support tickets get made.`,
    },
  ],
});

answer('merchant-tier-commission-2026-12-25', {
  Q1: [2, ''],
  Q2: [1, ''],
});

answer('qr-scan-primary-2026-12-26', {
  Q1: [1, ''],
  Q2: [
    1,
    'Keep it like PhonePe does — we open, or tap the scan icon, and it opens the camera full size with a box.',
  ],
  Q3: [0, ''],
  Q4: [1, ''],
});

round({
  id: 'giftcard-three-tier-2026-12-31',
  title: 'Gift card fulfilment chain — inventory → router → merchant',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'The chain you described is already built. Is the real ask "turn it on and finish the wiring", or something different?',
      ctx: `Today an order walks exactly the path you described. purchase.service.ts:337 asks, in order: can our own vault serve it (admin inventory, /admin/gift-cards/inventory), can the Rooter provider serve it (router catalogue, /admin/gift-cards/router), and if neither can, it broadcasts the order to merchant desks (sourcing.service.ts, desk screen at /merchant/gift-card-desk). Only merchants an admin has granted GIFT_CARD_SOURCE in Admin -> Users see that feed; the capability is granted to no role by default, desk by desk. The desk bonds USDT, pastes the code, and we hand the code to the customer.`,
      o: [
        'It is the same thing. Finish it: turn tier 3 on, add the missing nav link to the desk, and prove the whole chain end to end.',
        'Mostly the same, but I want changes to how it behaves. I will describe them.',
        'Different from what I meant. The chain I want is not this one.',
      ],
      r: 0,
      why: `I traced the three hops and the admin-configures-merchants part in code, and they match your description point for point. The real gaps are small and listed in Q2 and Q3. Rebuilding would throw away a tested ledger path (bonds, refunds, complaint window) for nothing.`,
    },
    {
      id: 'Q2',
      t: 'Tier 3 ships switched OFF. Turn it on now, or leave it off until you pick the desks?',
      ctx: `The platform setting giftcard.tier3Enabled defaults to 0. While it is 0, an order no vault and no router can serve is refused and nothing is charged — the merchant hop never happens. The comment in platform-settings.ts says it ships off deliberately, because turning it on starts locking customer money against a promise from a desk.`,
      o: [
        'Turn it on in staging only, after at least one desk holds GIFT_CARD_SOURCE. Production stays off until you say so.',
        'Turn it on everywhere now.',
        'Leave it off. I only want the wiring and the screens ready.',
      ],
      r: 0,
      why: `The switch is already built, so this is a decision, not work. Staging-first lets you watch a real order walk all three hops before any customer money is locked against a desk that may not deliver.`,
    },
    {
      id: 'Q3',
      t: 'The router accepts an order, then fails to deliver. Should it fall back to a merchant desk?',
      ctx: `Right now the merchant hop is only tried at the moment of purchase, when the router has no stock. If the router takes the order and then reports FAILED, settlement.service.ts refunds the customer in full and stops. Your description says the order goes to merchants when the router "responds with not found" — which this case arguably is, just later.`,
      o: [
        'Keep the refund. A failure after the router took the order is a different situation and a clean refund is the honest answer.',
        'Fall back: on a router failure, broadcast the order to the desks instead of refunding, and only refund if no desk takes it.',
        'Fall back only when the router failure code says the card was unavailable, not for every failure.',
      ],
      r: 0,
      why: `A refund is already correct, already tested, and already returns the exact USDT that was debited. A fallback means holding a customer's money through a second clock after the first one failed, and the failure codes we get back are not reliable enough to tell "out of stock" from "we broke". If you want it, option 2 is honest about the cost; option 2 also needs a new idempotency boundary so a late COMPLETED from the router cannot land on an order a desk has already sourced.`,
    },
    {
      id: 'Q4',
      t: 'A sourcing desk is a full merchant today. Should it be gift-card only?',
      ctx: `You said the configured merchant sees "only this gift card order". Today a desk you grant GIFT_CARD_SOURCE is still an ordinary merchant: it keeps the whole merchant panel — P2P available orders, active orders, settlements, withdrawals. The capability only adds the gift card feed on top. Separately, the gift card desk screen exists at /merchant/gift-card-desk but no link to it appears in the merchant side nav, so nobody can actually reach it by clicking.`,
      o: [
        'Add the nav link, shown only to desks that hold the capability. A gift card desk stays a normal merchant otherwise.',
        'Add the nav link, and also hide the P2P screens from a desk configured for gift cards. Gift cards only.',
        'Make it a separate merchant type in the admin, with its own panel.',
      ],
      r: 0,
      why: `Option 1 is one small change and matches how the rest of the panel already gates screens. Option 2 means a merchant can no longer do both jobs, which you may not want — most desks with float are useful on P2P too. Option 3 is a new role, new admin screens and new tests for a distinction one capability flag already makes.`,
    },
  ],
});

answer('giftcard-three-tier-2026-12-31', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [2, 'and not broadcast to all merchant admin will configure this broadcast to specific merchant'],
  Q4: [0, ''],
});

round({
  id: 'giftcard-three-tier-r2-2026-12-31',
  title: 'Gift card chain — targeting the broadcast, and the late router failure',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'You said the broadcast must not go to all merchants. Which of these is the targeting you mean?',
      ctx: `Today a sourcing order is shown to every desk that holds GIFT_CARD_SOURCE, and the first one to tap Accept wins the race (sourcing.service.ts feed + accept). That capability is already granted desk by desk by an admin in Admin -> Users and is granted to no role, so "only merchants the admin picked" is already true at the panel level. Your comment may mean that, or it may mean a narrower routing per brand or per order.`,
      o: [
        'The capability list is the targeting. An admin grants GIFT_CARD_SOURCE to the desks they trust and every one of them sees the feed. Nothing new to build.',
        'Per brand. The admin assigns brands (Amazon, Flipkart, ...) to each desk, and a sourcing order is only shown to desks assigned that brand.',
        'Per order. When an order needs sourcing, an admin picks which desk or desks it goes to, and only they see it.',
      ],
      r: 0,
      why: `Option 1 is what the code already does and it matches "admin configures specific merchants" word for word. Option 2 is a real feature with real value — a desk that only deals in Amazon should not see Flipkart jobs — and costs a desk/brand table, an admin screen and a filter on the feed. Option 3 puts a human in the middle of a four-minute clock: the order sits unseen until an admin notices it, which is how these orders expire and refund. If you want narrowing, I would take option 2.`,
    },
    {
      id: 'Q2',
      t: 'Which router failures should fall back to the desks?',
      ctx: `You chose "fall back only when the failure code says the card was unavailable". The engine reports one of about 27 codes. These are the ones that plainly mean "this card could not be bought": OUT_OF_STOCK, PACK_NOT_FOUND, CHECKOUT_NOT_FOUND, CHECKOUT_DISABLED, CUSTOM_INPUT_UNAVAILABLE. These mean something else broke on our side or the router's and the card may well be fine: PAYMENT_FAILED, SESSION_EXPIRED, AUTOMATION_EXCEPTION, INSUFFICIENT_FOR_ORDER (our engine float ran out), CONFIRMATION_TIMEOUT.`,
      o: [
        'The five availability codes fall back. Everything else refunds exactly as it does today.',
        'The five availability codes plus INSUFFICIENT_OR_DISABLED and WRONG_PACK_OR_PRICE_MISMATCH, which usually also mean we cannot buy that pack.',
        'Anything that reached FAILED falls back. Simpler to reason about, no list to maintain.',
      ],
      r: 0,
      why: `A short list of codes that unambiguously mean "no card" keeps the fallback honest. The wider list in option 2 mixes in price drift, which a desk cannot fix and which should refund so the customer re-buys at a real price. Option 3 would send a customer into a second wait because our own engine ran out of float, which is our problem, not theirs.`,
    },
    {
      id: 'Q3',
      t: 'On a late fallback the customer has already paid. Ask them again, or just do it?',
      ctx: `At purchase time we never source without asking: an out-of-stock card returns SOURCING_AVAILABLE, nothing is charged, and the customer taps yes to accept the wait. A router failure happens minutes later — their money is already locked and they are watching a progress screen. Falling back starts a second clock of up to the accept window plus the delivery window on money they have already parted with.`,
      o: [
        'Ask. Hold the order, show the same "we can source this, about N minutes" prompt on the order screen, and fall back only if they say yes. Refund immediately if they say no or do not answer within the accept window.',
        'Just do it. They already agreed to buy this card; move the order to SOURCING and tell them we are finding it, with a cancel button.',
        'Just do it, and skip the prompt only when the extra wait is short. Ask when it is long.',
      ],
      r: 0,
      why: `The consent at purchase was consent to a charge for a card in stock, not to a wait that had not happened yet — and the whole tier-3 design was built around asking first. Option 2 is faster and defensible since a cancel button is always there, but a customer who wanted their money back now has to find it. Option 3 adds a threshold setting and two code paths for one question.`,
    },
  ],
});

answer('giftcard-three-tier-r2-2026-12-31', {
  Q1: [0, ''],
  Q2: [2, ''],
  Q3: [
    1,
    'No second prompt. Show a friendly status: inventory first, then Rooter, and when Rooter fails with a reason in the backend it falls back to the merchant desks. The customer sees "your money is safe, you will receive the code in about N minutes." The merchant desk window is 15 minutes, then refund.',
  ],
});

round({
  id: 'giftcard-three-tier-r3-2026-12-31',
  title: 'Gift card chain — how the router-failure fallback gets built',
  settled: false,
  qs: [
    {
      id: 'Q1',
      t: 'Where does the fallback happen?',
      ctx: `settlement.service.ts has exactly one refund point, fail(). Both ways a router order dies reach it: the poll that reads back FAILED, and a create call the engine refuses outright. Today fail() posts LOCKED -> AVAILABLE, stamps the order FAILED and emails "purchase failed". The fallback has to replace that, and the question is whether it replaces it in place or later.`,
      o: [
        'In fail(), in the same transaction. Instead of refunding, leave the money LOCKED, move the order to SOURCING, write the sourcing row with a 15-minute deadline and send the friendly notification. The money never moves and the order keeps its id.',
        'Refund first, then re-place the order through the normal purchase path with sourcing: true.',
        'Mark it FAILED as today, and let a background job pick up recently-failed orders and broadcast them.',
      ],
      r: 0,
      why: `Option 1 is the only one where the customer's money stays put. Option 2 unlocks and re-locks it, mints a second order with a second id and re-prices at whatever the rate is now — the customer agreed to a number and would be charged a different one. Option 3 has the same re-pricing problem plus a window where the screen says "failed, refunded" before it says "finding a seller". Option 1 also reuses the sourcing row insert purchase.service.ts already does, so the desk feed needs no change at all.`,
    },
    {
      id: 'Q2',
      t: 'Your 15 minutes — is that the whole merchant stage, or just the delivery part?',
      ctx: `Tier 3 runs two clocks today, both admin settings: tier3AcceptWindowSec (240s) is how long desks have to take the job, tier3DeliverWindowSec (300s) is how long the winning desk has to buy the card and paste the code. They add up to 9 minutes today. Running out of either cancels the order and refunds in full. "The merchant desk window would be 15 min" can mean the pair should add to 15, or that delivery alone becomes 15.`,
      o: [
        'The pair adds to 15. Accept 5 minutes, deliver 10 minutes. The customer is quoted ~15 and refunded at 15 at the latest.',
        'Delivery alone becomes 15, on top of the existing 4-minute accept window. Worst case ~19 minutes.',
        'One flat 15-minute clock for fallback orders, separate from the two that purchase-time sourcing uses.',
      ],
      r: 0,
      why: `Option 1 makes 15 the number the customer is told and the number at which their money comes back, which is what "after this it would be refunded" reads like. These are admin settings, so you can retune both without a deploy. Option 3 means a third clock and a second cancel path in the sweep for a promise that is already expressible with the two we have.`,
    },
    {
      id: 'Q3',
      t: 'The router fails, a desk sources the card, and then the router reports COMPLETED after all. What then?',
      ctx: `This is real: the engine posts a signed terminal callback whenever it finishes, and a create call that timed out on our side may still have gone through on theirs. Once the order moves to SOURCING the poller stops visiting it, but the callback arrives on its own and lands in the same settle path. If nothing guards it, the order gets completed a second time — the customer is charged once but we have paid for two cards, and whichever code is written second overwrites the first.`,
      o: [
        'Guard it: a terminal provider report on a SOURCING order moves the order to MANUAL_REVIEW and notifies the admin. We may genuinely hold two cards and a human should decide which the customer gets and what happens to the other.',
        'Ignore it. The order is the desks now; drop any later provider report on the floor.',
        'Let the provider win: cancel the sourcing, release the desk bond, deliver the router code.',
      ],
      r: 0,
      why: `A router COMPLETED means a card we paid for exists. Option 2 throws it away silently — we are out of pocket with no record a human will ever see. Option 3 sounds tidy but it races the desk: if the desk has already delivered, the customer has a code, and cancelling under it punishes a desk that did its job on time. MANUAL_REVIEW already exists, already has an admin screen, and is exactly the "we cannot decide this automatically" state.`,
    },
  ],
});

answer('giftcard-three-tier-r3-2026-12-31', {
  Q1: [0, ''],
  Q2: [0, ''],
  Q3: [0, 'I want to understand all the scenarios and reasons when Rooter falls back to merchant sourcing'],
});
