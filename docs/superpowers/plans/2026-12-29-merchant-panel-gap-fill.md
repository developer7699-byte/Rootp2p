# Merchant Panel Gap Fill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the four remaining merchant-panel gaps: real settlement and withdrawal lists instead of a browser regex, a header that reads the desk's real name and status instead of a permanent "LIVE", and support contacts that come from configuration.

**Architecture:** Two of these are genuinely missing routes over tables that already exist (`settlement` is already merchant-scoped; `withdrawal` hangs off the wallet account). The other two are pure wiring — the data is already served and simply not read. Nothing here needs a migration.

**Tech Stack:** NestJS, Drizzle ORM, PostgreSQL, React + TanStack Query, Jest.

**Spec:** This plan, from the audit in `docs/MERCHANT-PANEL-ADULTERATION.md` (findings A5, A6, B2, C2, C3).

## Global Constraints

- Money crosses the boundary as **strings**. `settlement.grossInr`/`feeInr`/`netInr` are `NUMERIC(20,2)`; `withdrawal.amount`/`fee` are `NUMERIC(38,18)`. No JavaScript `number` holds any of them, and no total is summed in the browser.
- Each route is scoped to the caller. A merchant passes no desk id and no account id — the server derives both from the session, as `MerchantStatsService.forUser` already does.
- Commit messages: one line, conventional-commit shaped, **no** `Co-Authored-By` trailer.

## Testing posture

**Focused proof only — do not over-test.** Assert the behaviour this plan adds and
nothing the database, the DTO pipe or an existing service already guarantees. One
or two tests per task is the target, not a matrix.

---

### Task 1: Merchant settlements route

**Files:**
- Create: `api/src/p2p/merchant-settlement.service.ts`
- Modify: `api/src/p2p/p2p.controller.ts`, `api/src/p2p/p2p.module.ts`
- Test: `api/src/p2p/merchant-settlement.service.spec.ts`

**Interfaces:**
- Produces: `GET /v1/p2p/merchant/settlements`

```ts
interface MerchantSettlement {
  id: string;
  grossInr: string;
  feeInr: string;
  netInr: string;
  status: string;
  createdAt: string;
}
forUser(userId: string): Promise<MerchantSettlement[]>;   // newest first
```

Joins `settlement` to `merchant_profile` on `merchantId` and filters by `merchant_profile.userId`. No id is accepted from the client.

- [ ] **Step 1: Write the failing tests**

```ts
it('returns this desk settlements newest first', async () => { /* ... */ });

// Review Focus 1
it('returns an empty list for a desk that has settled nothing', async () => {
  expect(await settlements.forUser(freshMerchantId)).toEqual([]);
});

// Review Focus 2
it('never returns another desk settlements', async () => {
  await seedSettlementFor(otherProfileId);
  expect(await settlements.forUser(merchantUserId)).toEqual([]);
});

it('returns money as strings at full scale', async () => {
  const [row] = await settlements.forUser(merchantUserId);
  expect(row.netInr).toBe('1234.50');
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd api && npx jest src/p2p/merchant-settlement.service.spec.ts`

- [ ] **Step 3: Implement the service and the route**
- [ ] **Step 4: Run and watch them pass**
- [ ] **Step 5: Commit**

```bash
git add api/src/p2p
git commit -m "feat(merchant): list this desk settlements"
```

---

### Task 2: Wallet withdrawals route

**Files:**
- Modify: `api/src/wallet/v1/withdrawal.service.ts` (add `forUser`)
- Modify: `api/src/wallet/v1/wallet-v1.controller.ts`
- Test: `api/src/wallet/v1/withdrawal.service.spec.ts`

**Interfaces:**
- Produces: `GET /v1/wallet/withdrawals`

```ts
interface WithdrawalRow {
  id: string; displayId: string; amount: string; fee: string;
  address: string; status: string; createdAt: string;
}
forUser(userId: string): Promise<WithdrawalRow[]>;   // newest first, every status
```

A read behind the controller's class-level `@RequiresMoneyGate()`. It must **not** carry `@RequiresSecurityFactor()` — reading your own withdrawal history moves nothing, and gating it would repeat the mistake fixed in `HdWalletService` on 2026-12-29.

- [ ] **Step 1: Write the failing tests**

```ts
it('returns this account withdrawals newest first', async () => { /* ... */ });

// Review Focus 5
it('includes every status', async () => {
  await seedWithdrawals(['QUEUED', 'APPROVED', 'SENT', 'REJECTED']);
  expect((await withdrawals.forUser(userId)).map(w => w.status).sort())
    .toEqual(['APPROVED', 'QUEUED', 'REJECTED', 'SENT']);
});

it('never returns another account withdrawals', async () => { /* ... */ });
```

- [ ] **Step 2: Run them and watch them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run the wallet suite**

Run: `cd api && npx jest src/wallet`

- [ ] **Step 5: Commit**

```bash
git add api/src/wallet
git commit -m "feat(wallet): list a user own withdrawals"
```

---

### Task 3: Real settlements and withdrawals screens, real header

**Files:**
- Modify: `web/src/features/merchant/merchant-orders-adapter.ts` (`fetchMerchantSettlements`)
- Modify: `web/src/features/customer/wallet-adapter.ts` (`fetchWithdrawals`)
- Modify: `web/src/features/merchant/MerchantWalletPage.tsx` (drop the regex at lines 51–58)
- Modify: `web/src/layouts/MobileSimulatorLayout.tsx` (lines 441–455)
- Test: `web/src/features/merchant/merchant-wallet.test.tsx`, `web/src/layouts/merchant-header.test.tsx`

`MerchantWalletPage` stops deriving its two other modes by regex over wallet activity and reads the two new routes instead. The header stops rendering the static string `Merchant Desk` and the static `LIVE` badge: it calls `fetchDesk` and shows the real `deskName`, with the pill reflecting `status` and the buy/sell pause flags.

- [ ] **Step 1: Write the failing tests**

```tsx
// Review Focus 3
it('does not say LIVE for a paused desk', async () => { /* ... */ });
it('shows the desk real name', async () => { /* ... */ });

// Review Focus 4
it('shows a skeleton rather than a placeholder name while the desk loads', async () => { /* ... */ });

it('renders settlements from the settlements route, not filtered activity', async () => { /* ... */ });
it('renders withdrawals from the withdrawals route', async () => { /* ... */ });
```

- [ ] **Step 2: Run them and watch them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run both suites**

Run: `cd web && npx vitest run src/features/merchant src/layouts`

- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "feat(merchant): real settlements, withdrawals and desk header"
```

---

### Task 4: Support contacts from configuration

**Files:**
- Modify: `api/src/config/platform.config.ts`
- Modify: `api/src/v1/v1.controller.ts` (extend the existing public config route)
- Modify: `web/src/features/merchant/MerchantProfilePage.tsx` (lines 334, 472–506)
- Test: `api/src/config/platform.config.spec.ts`

`support@rootp2p.com`, `t.me/Rootp2pofficial` and `x.com/ROOTP2P` are inline literals in a page today. Move them to `platformConfig()` beside `platformName`, serve them on the config route the login screen already fetches, and read them in the profile page. Drop the fixed `24/7 Desk` label unless a real support window is configured — a promise nothing keeps is worse than no label.

- [ ] **Step 1: Write the failing test**

```ts
it('serves the support contacts from configuration', () => {
  expect(platformConfig().support.email).toBe(process.env.SUPPORT_EMAIL);
});
```

- [ ] **Step 2: Run it and watch it fail**
- [ ] **Step 3: Implement, and add the three keys to `.env.example`**
- [ ] **Step 4: Run the config and merchant suites**
- [ ] **Step 5: Commit**

```bash
git add api web .env.example
git commit -m "chore(merchant): move support contacts into configuration"
```
