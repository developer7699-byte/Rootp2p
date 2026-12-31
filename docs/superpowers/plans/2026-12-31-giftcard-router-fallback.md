# Gift Card Router → Desk Fallback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A gift card order the vault and the router cannot serve reaches approved merchant desks instead of being refused — including a router order that fails after it was accepted.

**Architecture:** The three-tier chain already exists. One branch is added to `StoreSettlementService.fail()`: instead of posting the refund journal, leave the money `LOCKED`, move the order to `SOURCING` and write the sourcing row the desk feed already reads. A guard stops a late provider report from completing an order a desk now owns. The two tier-3 clocks are retuned to 15 minutes total, and the desk screen gains a nav link gated on `GIFT_CARD_SOURCE`.

**Tech Stack:** NestJS, Drizzle ORM, PostgreSQL, Jest (api); React, React Router, Vitest (web).

**Spec:** `docs/superpowers/specs/2026-12-31-giftcard-router-fallback-design.md`

## Global Constraints

- The ledger is the only truth. No code writes a balance column; every movement is a balanced journal (CLAUDE.md money rule 1).
- Every money operation is atomic, idempotent and auditable (rule 2).
- USDT is `NUMERIC(38,18)`, INR is `NUMERIC(20,2)`; money crosses boundaries as strings and is computed with a decimal library. A JavaScript `number` never holds money (rule 3).
- Never mock PostgreSQL in a ledger test. Use `makeTestDb()` from `api/src/ledger/test-db` (rule 4).
- PRD §6.9: a timeout returns funds to where they started and never advances them to anyone's benefit. A missed clock is not a penalty — the desk's bond returns untouched.
- A product that asks for a player UID goes to the router and nowhere else: not the vault, not the desks (PRD rule 13).
- `giftcard.tier3Enabled` stays `0` in production. Staging only.
- Commit messages: one line, conventional-commit shaped, **never** a `Co-Authored-By` trailer.

## Review Focus

- **Custom-amount voucher failing at the router** (`packId` is null, `isCustom`): must broadcast like any other voucher rather than throwing on a null pack. → Task 1.
- **Poll and callback racing on the same failed order**: exactly one sourcing row and one status change. `gift_card_sourcing.order_id` is unique and the order row is read `FOR UPDATE`. → Task 1.
- **An order that already carries a sourcing row reaching `fail()`**: must not insert a second and must not throw a unique violation out of the settle transaction. → Task 1.
- **`MANUAL_REVIEW` resolving to `FAILED` later**: falls back like any other `FAILED`, with the money still `LOCKED` from purchase. → Task 1.
- **An unapproved merchant must never see or take a fallback broadcast**: both `feed` and `accept` refuse without `GIFT_CARD_SOURCE`, and an order created by the fallback path is gated identically to one created at purchase. → Task 1.
- **`GIFT_CARD_SOURCE` revoked from the only desk after a broadcast**: the order must still expire on its clock and refund in full, never hang in `SOURCING`. → Task 3.

---

### Task 1: A router failure broadcasts to the desks instead of refunding

**Files:**
- Modify: `api/src/store/settlement.service.ts` (constructor ~line 76; `fail()` ~line 520)
- Modify: `api/src/store/store.module.ts:251-270` (the `StoreSettlementService` factory)
- Test: `api/src/store/settlement.service.spec.ts` (harness at ~line 315; new `describe('router failure falls back to the desks')`)

**Test helpers:** the spec file already has `fund`, `buyOrder`, `buyTopup`, `rowFor`, `journalCount`, `journalLegs`, `notificationFor` and `balances.balances(accountId)` (returns `{ AVAILABLE, LOCKED }`). Use them; do not invent new ones. The admin-approval test needs a `SourcingService`, which this spec does not yet construct — build one the way `sourcing.spec.ts:160-180` does.

**Interfaces:**
- Consumes: `CapabilityService.can` / `.anyoneHolds` (`api/src/capability/capability.service.ts`), `SettingsReader.integer` (`api/src/settings/platform-settings.ts`), `schema.giftCardSourcing`.
- Produces: `StoreSettlementService` constructor gains two trailing parameters **after** `callbackUrl`: `capabilities: CapabilityService`, `settings: SettingsReader = fixedSettings()`. Every later task and every existing spec constructs it with this signature.

- [ ] **Step 1: Write the failing tests** in `settlement.service.spec.ts`, in a new `describe('router failure falls back to the desks')`. Construct the service with `new CapabilityService(t.db)` and `fixedSettings({ 'giftcard.tier3Enabled': 1, 'giftcard.tier3AcceptWindowSec': 300 })` — pin the window rather than leaning on the default, which Task 3 changes, and grant `GIFT_CARD_SOURCE` to a seeded desk user before each.

```ts
it('broadcasts instead of refunding when the router fails', async () => {
  // buy a non-UID voucher, then settle against a FAILED provider read
  expect(order.status).toBe('SOURCING')
  expect((await balances.balances(accountId)).LOCKED).toBe(USDT)   // unchanged
  expect(await journalCount(`giftcard-failed:${order.id}`)).toBe(0)
  const [row] = await t.db.select().from(schema.giftCardSourcing)
  expect(row.orderId).toBe(order.id)
  expect(row.acceptDeadlineAt.getTime()).toBe(now + 300_000)
})

it('tells the customer their money is safe', async () => {
  expect(notification.title).toBe('Finding a seller for your gift card')
  expect(notification.body).toMatch(/money is safe/i)
})

it('refunds a top-up rather than sourcing it', async () => {
  // order carries a gaming_uid
  expect(order.status).toBe('FAILED')
  expect((await balances.balances(accountId)).AVAILABLE).toBe(USDT)
})

it('refunds when tier 3 is off', async () => { /* fixedSettings tier3Enabled: 0 */ })
it('refunds when no desk holds GIFT_CARD_SOURCE', async () => { /* no grant */ })
it('broadcasts a custom-amount voucher whose packId is null', async () => { /* isCustom order */ })
it('writes one sourcing row when two settles race the same failed order', async () => {
  await Promise.all([settlement.advance(order.id), settlement.advance(order.id)])
  expect(rows).toHaveLength(1)
})
it('does not insert a second sourcing row for an order that already has one', async () => { /* purchase-time SOURCING order reaching fail() */ })
it('falls back from MANUAL_REVIEW that later resolves to FAILED', async () => { /* hold, then FAILED */ })

it('shows the fallback broadcast only to desks the admin approved', async () => {
  const stranger = await seedUser(t.pool, 'nobody@example.test')   // no GIFT_CARD_SOURCE
  await expect(sourcing.feed(stranger, now)).rejects.toThrow(/not approved/i)
  await expect(sourcing.accept(sourcingId, stranger, 'k', now)).rejects.toThrow(/not approved/i)
  await expect(sourcing.feed(deskId, now)).resolves.toHaveLength(1)   // the approved desk does see it
})
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npm test --workspace api -- settlement.service.spec --runInBand`
Expected: FAIL — the constructor takes six arguments, and `fail()` refunds.

- [ ] **Step 3: Add the two dependencies**

Append `capabilities: CapabilityService` and `settings: SettingsReader = fixedSettings()` to the `StoreSettlementService` constructor after `callbackUrl`, and pass `capabilities` and `settings` in the `store.module.ts` factory, which already injects both for `SourcingService` (`store.module.ts:215-226`). Update the four existing spec harnesses that construct the service.

- [ ] **Step 4: Implement the fallback in `fail()`**

Add `private async maySource(row: GiftCardOrder, tx: Db): Promise<boolean>` returning false when `row.gamingUid !== null`, when `await this.settings.integer('giftcard.tier3Enabled') < 1`, when `!(await this.capabilities.anyoneHolds('GIFT_CARD_SOURCE', tx))`, or when a `gift_card_sourcing` row already exists for `row.id`. When it returns true, `fail()` posts no journal; it sets `status: 'SOURCING'` and the provider's `errorCode` on the order, inserts the sourcing row with `acceptDeadlineAt = now + giftcard.tier3AcceptWindowSec * 1000`, and posts the notification. All inside the caller's `tx`, as the existing refund is.

The money stays where purchase put it. Do not post a compensating journal and do not touch `LOCKED`.

- [ ] **Step 5: Run the tests**

Run: `npm test --workspace api -- settlement.service.spec --runInBand`
Expected: PASS, including the pre-existing `describe('FAILED')` and `describe('game top-ups')` blocks.

- [ ] **Step 6: Commit**

```bash
git add api/src/store/settlement.service.ts api/src/store/store.module.ts api/src/store/settlement.service.spec.ts
git commit -m "feat(store): fall back to merchant desks when the router fails"
```

---

### Task 2: A late router report never completes an order a desk owns

**Files:**
- Modify: `api/src/store/settlement.service.ts` (`advance()` terminal check ~line 108, `apply()` ~line 249)
- Test: `api/src/store/settlement.service.spec.ts` (new `describe('a late provider report on a sourced order')`)

**Interfaces:**
- Consumes: Task 1's `SOURCING` orders and constructor signature.
- Produces: nothing later tasks depend on.

- [ ] **Step 1: Write the failing tests**

```ts
it('holds for a human when the router completes an order already sourcing', async () => {
  // order is SOURCING (Task 1), provider now reports COMPLETED with a code
  expect(order.status).toBe('MANUAL_REVIEW')
  expect(await journalCount(`giftcard-complete:${order.id}`)).toBe(0)
  expect(order.secretCiphertext).toBeNull()   // the router's code is not written over the desk's
})

it('holds for a human when the router reports FAILED twice', async () => {
  expect(order.status).toBe('MANUAL_REVIEW')   // never a second broadcast
})

it('leaves the sourcing row alone so the desk keeps its claim', async () => {
  expect(sourcing.status).toBe('ACCEPTED')
  expect(sourcing.bondReleasedAt).toBeNull()
})
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npm test --workspace api -- settlement.service.spec -t "late provider report" --runInBand`
Expected: FAIL — `apply()` completes the order.

- [ ] **Step 3: Implement the guard**

In `apply()`, before the switch: when `row.status === 'SOURCING'` and the observed state is terminal (`COMPLETED` or `FAILED`), route to the existing `hold()` with the observed `deliveryType` instead. Leave `PENDING`/`PROCESSING` reports falling through to `statusOnly` as they do now. Do not add `SOURCING` to `TERMINAL` or `NOT_TERMINAL` — the poller must keep ignoring it and the sourcing sweep owns the clocks.

- [ ] **Step 4: Run the tests**

Run: `npm test --workspace api -- settlement.service.spec --runInBand`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add api/src/store/settlement.service.ts api/src/store/settlement.service.spec.ts
git commit -m "fix(store): hold a sourced order the router later reports on"
```

---

### Task 3: The merchant stage is 15 minutes

**Files:**
- Modify: `api/src/settings/platform-settings.ts:317` (`giftcard.tier3AcceptWindowSec` default) and `:331` (`giftcard.tier3DeliverWindowSec` default)
- Modify: `api/src/store/tier3-offer.spec.ts:236`
- Test: `api/src/store/sourcing.spec.ts` (new case in the existing sweep describe)

**Interfaces:**
- Consumes: nothing.
- Produces: accept window `300`, deliver window `600`. Task 1's deadline assertion (`now + 300_000`) uses the accept window.

- [ ] **Step 1: Write the failing tests**

```ts
// tier3-offer.spec.ts — the figure the customer is quoted
expect(body.etaSeconds).toBe(900)
expect(body.message).toMatch(/about 15 minutes/)

// sourcing.spec.ts — the capability going away must not strand the order
it('cancels and refunds a broadcast order whose only desk lost the capability', async () => {
  await capabilities.deny(deskId, 'GIFT_CARD_SOURCE', { actorId: adminId, reason: 'test' })
  await sourcing.sweep(t0 + 900_001)
  expect(order.status).toBe('CANCELLED')
  expect((await balances.balances(accountId)).AVAILABLE).toBe(USDT)
})
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npm test --workspace api -- tier3-offer sourcing.spec --runInBand`
Expected: FAIL — `etaSeconds` is 540.

- [ ] **Step 3: Change the two defaults** to `300` and `600`, and update both `description` strings to say five and ten minutes.

- [ ] **Step 4: Run the gift card suite**

Run: `npm test --workspace api -- store --runInBand`
Expected: PASS — any other spec that pinned 240/300/540 is updated to 300/600/900 in the same change.

- [ ] **Step 5: Commit**

```bash
git add api/src/settings/platform-settings.ts api/src/store/
git commit -m "feat(store): give the merchant desks fifteen minutes"
```

---

### Task 4: An approved desk can reach the gift card desk

**Files:**
- Modify: `web/src/lib/auth.ts:5-30` (`SessionUser`)
- Modify: `web/src/layouts/DeskLayout.tsx:73-88` (`merchantLinks`)
- Modify: `web/src/layouts/MerchantLayout.tsx`
- Test: Create `web/src/layouts/merchant-nav.test.tsx`

**Interfaces:**
- Consumes: `useAuth()` from `web/src/lib/auth`; `/auth/me` already returns `capabilities` (`api/src/v1/v1.service.ts:934`) — the type simply does not declare it.
- Produces: `merchantLinksFor(user: SessionUser | null): [string, string][]`, exported from `DeskLayout.tsx`.

- [ ] **Step 1: Write the failing test** in `web/src/layouts/merchant-nav.test.tsx`

```tsx
it('shows the gift card desk to a desk that holds the capability', () => {
  const links = merchantLinksFor({ ...merchant, capabilities: ['GIFT_CARD_SOURCE'] })
  expect(links).toContainEqual(['/merchant/gift-card-desk', 'Gift card desk'])
})

it('hides it from a merchant without the capability', () => {
  expect(merchantLinksFor({ ...merchant, capabilities: [] })).not.toContainEqual(
    ['/merchant/gift-card-desk', 'Gift card desk'],
  )
})

it('hides it when the session has no capabilities at all', () => {
  expect(merchantLinksFor(null)).toHaveLength(merchantLinks.length)
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npm test --workspace web -- merchant-nav`
Expected: FAIL — `merchantLinksFor` is not exported.

- [ ] **Step 3: Implement**

Add `capabilities?: string[]` to `SessionUser`. Export `merchantLinksFor` from `DeskLayout.tsx`, returning `merchantLinks` with `['/merchant/gift-card-desk', 'Gift card desk']` appended after `['/merchant/orders', 'All orders']` when `user?.capabilities?.includes('GIFT_CARD_SOURCE')`. `MerchantLayout` calls it with the session user instead of passing the constant.

- [ ] **Step 4: Run the web suite**

Run: `npm test --workspace web && npm run typecheck:web`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/auth.ts web/src/layouts/
git commit -m "feat(merchant): link the gift card desk for approved desks"
```

---

### Task 5: The whole chain, proven end to end

**Files:**
- Test: Create `api/src/store/three-tier-chain.spec.ts`

**Interfaces:**
- Consumes: everything above. Real PostgreSQL via `makeTestDb()`.
- Produces: nothing.

- [ ] **Step 1: Write the three-tier test**

```ts
it('serves from the vault when we hold the card', async () => {
  expect(order.status).toBe('COMPLETED')
  expect(providerCalls).toHaveLength(0)         // the router is never asked
})

it('buys from the router when the vault is empty', async () => {
  expect(order.status).toBe('COMPLETED')
  expect(await vaultCardCount()).toBe(0)
})

it('reaches a desk when the vault is empty and the router fails', async () => {
  expect(order.status).toBe('SOURCING')
  await sourcing.accept(sourcingId, deskId, `accept:${sourcingId}`, now)
  await sourcing.deliver(sourcingId, deskId, { code: 'AMZN-TEST-CODE' }, `deliver:${sourcingId}`, now)
  expect(order.status).toBe('COMPLETED')
  expect((await balances.balances(accountId)).LOCKED).toBe('0.000000000000000000')
})

it('refunds in full when no desk takes it within fifteen minutes', async () => {
  await sourcing.sweep(now + 900_001)
  expect((await balances.balances(accountId)).AVAILABLE).toBe(USDT)
})
```

- [ ] **Step 2: Run it**

Run: `npm test --workspace api -- three-tier-chain --runInBand`
Expected: PASS — every behaviour it asserts was built in Tasks 1 to 4.

- [ ] **Step 3: Run the full gates**

Run: `npm test && npm run typecheck && npm run lint && npm run typecheck:web`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add api/src/store/three-tier-chain.spec.ts
git commit -m "test(store): prove the vault, router and desk chain end to end"
```

- [ ] **Step 5: Turn tier 3 on in staging only**

In the staging admin panel, grant `GIFT_CARD_SOURCE` to at least one desk (Admin → Users), then set `giftcard.tier3Enabled` to `1` (Admin → Settings). Verify the desk now sees the gift card desk link and an out-of-stock order appears on its feed. **Production stays at `0`** — do not change it.
