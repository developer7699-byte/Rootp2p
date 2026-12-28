# Merchant Reviews and Rating Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a settled P2P order the customer may rate the merchant once, and the merchant's dashboard shows a real mean rating and a real completion rate instead of a dash.

**Architecture:** A `merchant_review` row is keyed by order, so "one rating per trade" is a unique constraint rather than application logic. Aggregation lives in the existing `MerchantStatsService`, which already computes every other desk figure from `p2p_order` joined to `merchant_assignment` — rating and completion join the same query rather than opening a second endpoint. Completion rate needs no new table at all: it is COMPLETED over assigned, both already recorded.

**Tech Stack:** NestJS, Drizzle ORM, PostgreSQL, React + TanStack Query, Jest.

**Spec:** This plan. Decided in session on 2026-12-29: build both rating and completion rate rather than dropping the tiles.

## Global Constraints

- A rating is not money. No `Idempotency-Key`, no ledger write.
- The rating is an integer 1–5. Validate at the DTO boundary with `@Min(1) @Max(5) @IsInt()`; a check constraint in the migration backs it so a direct writer cannot bypass it.
- Only the **customer party** of a **COMPLETED** order may rate it, and only once. Both are enforced in SQL, not only in the service.
- `averageRating` crosses the application boundary as a **string** formatted to two places by PostgreSQL (`to_char(avg(...), 'FM9.00')`), exactly as `api/src/feedback/feedback.service.ts:77` already does it. A JavaScript `number` never formats it.
- Commit messages: one line, conventional-commit shaped, **no** `Co-Authored-By` trailer.

## Testing posture

**Focused proof only — do not over-test.** Assert the behaviour this plan adds and
nothing the database, the DTO pipe or an existing service already guarantees. One
or two tests per task is the target, not a matrix.

---

### Task 1: The review table and service

**Files:**
- Modify: `api/src/db/schema/p2p.ts` (add `merchantReview`)
- Create: `api/drizzle/0045_merchant_review.sql`
- Create: `api/src/p2p/merchant-review.service.ts`
- Modify: `api/src/p2p/p2p.controller.ts`, `api/src/p2p/p2p.module.ts`
- Test: `api/src/p2p/merchant-review.service.spec.ts`

**Interfaces:**
- Produces:

```ts
interface SubmitReview { orderId: string; rating: number; comment?: string }
class MerchantReviewService {
  submit(customerUserId: string, input: SubmitReview): Promise<{ id: string }>;
  /** Null when this order is not rateable by this caller, so the UI can hide the prompt. */
  rateable(customerUserId: string, orderId: string): Promise<boolean>;
}
```

Route: `POST /v1/p2p/orders/:orderId/review`, body `{ rating, comment? }`, behind the controller's existing `V1AuthGuard`.

Table `merchant_review`: `id` uuid pk, `orderId` uuid **not null unique** references `p2p_order`, `merchantUserId` uuid not null references `user`, `raterUserId` uuid not null references `user`, `rating` integer not null, `comment` text null, `createdAt` timestamptz not null default now(). Migration adds `CHECK (rating BETWEEN 1 AND 5)`.

- [ ] **Step 1: Write the failing tests**

```ts
it('records a rating from the customer on a completed order', async () => {
  const { id } = await reviews.submit(customerId, { orderId, rating: 5 });
  expect(id).toBeTruthy();
});

// Review Focus 2
it('refuses a second rating on the same order', async () => {
  await reviews.submit(customerId, { orderId, rating: 5 });
  await expect(reviews.submit(customerId, { orderId, rating: 1 })).rejects.toThrow(/already/i);
});

// Review Focus 3
it('refuses a merchant rating their own order', async () => {
  await expect(reviews.submit(merchantUserId, { orderId, rating: 5 })).rejects.toThrow(/customer/i);
});

// Review Focus 4
it('refuses a rating on an order that is not completed', async () => {
  await expect(reviews.submit(customerId, { orderId: disputedOrderId, rating: 5 }))
    .rejects.toThrow(/completed/i);
});

it('refuses a rating outside 1 to 5 at the database too', async () => {
  await expect(
    t.pool.query(`INSERT INTO merchant_review (order_id, merchant_user_id, rater_user_id, rating)
                  VALUES ($1,$2,$3,9)`, [orderId, merchantUserId, customerId]),
  ).rejects.toThrow();
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd api && npx jest src/p2p/merchant-review.service.spec.ts`

- [ ] **Step 3: Write the schema, the migration, apply it**

Run after writing: `cd api && npm run migrate && MIGRATE_TARGET=test npm run migrate`

- [ ] **Step 4: Implement `MerchantReviewService` and the route**

`submit` loads the order with its assignment in one query, refuses unless `status = 'COMPLETED'`, refuses unless the caller is the order's customer (not the assigned merchant), and maps the unique violation to a `ConflictException` using the existing helper in `api/src/db/pg-errors.ts` rather than string-matching the driver message.

- [ ] **Step 5: Run the tests and watch them pass**

Run: `cd api && npx jest src/p2p/merchant-review.service.spec.ts`

- [ ] **Step 6: Commit**

```bash
git add api/src/db/schema/p2p.ts api/drizzle/0045_merchant_review.sql api/src/p2p
git commit -m "feat(p2p): let a customer rate a settled order once"
```

---

### Task 2: Rating and completion in merchant stats

**Files:**
- Modify: `api/src/p2p/merchant-stats.service.ts`
- Test: `api/src/p2p/merchant-stats.service.spec.ts`

**Interfaces:**
- Consumes: `merchant_review` (Task 1).
- Produces: `MerchantStats` gains three fields —

```ts
averageRating: string | null;   // 'FM9.00', null when never rated
ratingCount: number;
completionRate: string | null;  // 'FM990.0' percent, null when never assigned
```

Completion rate is `COMPLETED assignments / all assignments`. The existing query already filters to `status = 'COMPLETED'`, so the denominator needs a second aggregate over unfiltered assignments — compute both in one pass with `filter (where ...)`, the way `todaySettledUsdt` already does, rather than adding a second round trip.

- [ ] **Step 1: Write the failing tests**

```ts
// Review Focus 1
it('reports no rating rather than zero for a desk nobody has rated', async () => {
  const s = await stats.forUser(merchantUserId);
  expect(s.averageRating).toBeNull();
  expect(s.ratingCount).toBe(0);
});

it('reports the mean rating as a two-place string', async () => {
  await rate(order1, 5); await rate(order2, 4);
  expect((await stats.forUser(merchantUserId)).averageRating).toBe('4.50');
});

// Review Focus 5
it('reports no completion rate for a desk that was never assigned an order', async () => {
  expect((await stats.forUser(freshMerchantId)).completionRate).toBeNull();
});

it('reports completion as completed over assigned', async () => {
  // 3 assigned, 2 completed
  expect((await stats.forUser(merchantUserId)).completionRate).toBe('66.7');
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd api && npx jest src/p2p/merchant-stats.service.spec.ts`

- [ ] **Step 3: Extend the query and the return shape**

- [ ] **Step 4: Run the tests and watch them pass**

- [ ] **Step 5: Commit**

```bash
git add api/src/p2p/merchant-stats.service.ts api/src/p2p/merchant-stats.service.spec.ts
git commit -m "feat(merchant): add rating and completion rate to desk stats"
```

---

### Task 3: The customer's rating prompt

**Files:**
- Modify: `web/src/features/customer/orders-adapter.ts` (add `submitReview`)
- Modify: `web/src/features/customer/CustomerOrderDetailPage.tsx`
- Test: `web/src/features/customer/order-review.test.tsx`

A five-star control and an optional comment on a COMPLETED order the caller was the customer of. Once submitted it is replaced by the stars given — there is no edit, because the unique constraint means a second submit cannot succeed and offering an edit would lie.

- [ ] **Step 1: Write the failing tests**

```tsx
it('offers a rating prompt on a completed order', async () => { /* ... */ });
it('does not offer one on an order still in flight', async () => { /* ... */ });
it('shows the rating given and no further prompt once submitted', async () => { /* ... */ });
```

- [ ] **Step 2: Run them and watch them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run the customer suite**

Run: `cd web && npx vitest run src/features/customer`

- [ ] **Step 5: Commit**

```bash
git add web/src/features/customer
git commit -m "feat(customer): rate the merchant after a settled order"
```

---

### Task 4: Real rating and completion on the merchant dashboard

**Files:**
- Modify: `web/src/features/merchant/merchant-orders-adapter.ts` (`MerchantStats` type)
- Modify: `web/src/features/merchant/MerchantDashboardPage.tsx`
- Test: `web/src/features/merchant/merchant-dashboard.test.tsx`

The dashboard must now call `fetchMerchantStats` — today it does not, which is why Today Volume reads a dash. Replace the `NA` constants at lines 110 (rating), 299 (today volume), 309 (today net fee) and 333 (completion) with the real fields. A null rating renders "No ratings yet", not `0.00`.

- [ ] **Step 1: Write the failing tests**

```tsx
it('shows the real mean rating', async () => { /* ... */ });
it('shows "No ratings yet" rather than a zero for an unrated desk', async () => { /* ... */ });
it('shows the real completion rate', async () => { /* ... */ });
```

- [ ] **Step 2: Run them and watch them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run the merchant suite**

Run: `cd web && npx vitest run src/features/merchant`

- [ ] **Step 5: Commit**

```bash
git add web/src/features/merchant
git commit -m "feat(merchant): show real rating and completion on the dashboard"
```
