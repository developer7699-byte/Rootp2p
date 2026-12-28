# Merchant Document Verification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new merchant desk cannot buy or sell until it has uploaded an Aadhaar image and a bank passbook image and an admin has approved both.

**Architecture:** The gate is a `DENY` in the capability registry, which `MerchantService.open()`'s docblock already names as the designed home for vetting and which `EligibilityService` already consults on every accept and every feed offer. No new gate is introduced anywhere. Images go to the existing `ObjectStore` (S3/MinIO) that UPI QR Pay evidence already uses, and leave only as time-limited signed URLs. Review reuses the `StaffGuard`/`AdminGuard` split that `AdminWithdrawalController` established: staff may read the queue, only SUPER_ADMIN may decide.

**Tech Stack:** NestJS, Drizzle ORM, PostgreSQL, `@aws-sdk/client-s3`, React + TanStack Query, Jest.

**Spec:** This plan. The product decisions it encodes were taken in session on 2026-12-29: admin must approve (not upload-alone); existing desks are grandfathered.

## Global Constraints

- Money is never touched by this feature. No ledger write, no balance read, no `Idempotency-Key` route.
- Images are personal data. They leave the server **only** as a signed URL with a caller-chosen TTL — never as bytes on a JSON route, never on a public URL. `ObjectStore` has no "make public" path and must not gain one.
- `ALLOWED_CONTENT_TYPES` is `image/png`, `image/jpeg`, `image/webp`; `MAX_OBJECT_BYTES` is `5 * 1024 * 1024`. Both already exist in `api/src/storage/object-store.ts` — import them, do not restate the values.
- Never mock PostgreSQL in a test that asserts a capability decision or a status transition. Use the real test database, as every `*.spec.ts` in `api/src` does.
- Commit messages: one line, conventional-commit shaped, **no** `Co-Authored-By` trailer.
- Existing desks are grandfathered: the migration creates **no** `user_capability` DENY rows. Only `MerchantService.open()` writes them, so only desks opened after this ships are gated.

## Testing posture

**Focused proof only — do not over-test.** This feature's correctness lives in three
assertions, and those are the ones worth writing:

1. A new desk cannot be offered or accept an order until an admin approves it.
2. Approval lifts the lock; rejection does not, and records why.
3. An existing desk is untouched by the deploy.

Write those. Everything else — content-type refusals, missing-file handling, unknown
enum values — is already enforced by `ObjectStore`, the DTO pipe, or a database
constraint, and re-asserting it in a service test proves the framework works, not
that this feature does. Add a test beyond the three only when you change behaviour
a constraint does not already own.

---

### Task 1: Capability revoke

Lifting a DENY cannot be done with `grant()`. `user_capability` is unique on `(userId, capability, effect)`, so an ALLOW row and a DENY row coexist and `effective()` subtracts denies last — the DENY row must be **deleted**.

**Files:**
- Modify: `api/src/capability/capability.service.ts`
- Test: `api/src/capability/capability.service.spec.ts`

**Interfaces:**
- Produces: `CapabilityService.revoke(userId: string, key: CapabilityKey, effect: 'ALLOW' | 'DENY'): Promise<void>`

- [ ] **Step 1: Write the failing test**

```ts
it('lifts a deny so the role grant applies again', async () => {
  await capabilities.deny(userId, 'P2P_BUY', { actorId: null, reason: 'docs pending' });
  expect(await capabilities.can(userId, 'P2P_BUY')).toBe(false);

  await capabilities.revoke(userId, 'P2P_BUY', 'DENY');

  expect(await capabilities.can(userId, 'P2P_BUY')).toBe(true);
});

it('is silent when there is no such override to lift', async () => {
  await expect(capabilities.revoke(userId, 'P2P_SELL', 'DENY')).resolves.toBeUndefined();
});
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `cd api && npx jest src/capability/capability.service.spec.ts -t 'lifts a deny'`
Expected: FAIL — `capabilities.revoke is not a function`.

- [ ] **Step 3: Implement `revoke` in `capability.service.ts`**

A single `delete` on `schema.userCapability` matching all three of `userId`, `capability` and `effect`. Deleting nothing is success, not an error — a caller lifting a hold that already expired is not a fault.

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd api && npx jest src/capability/capability.service.spec.ts`
Expected: PASS, whole file.

- [ ] **Step 5: Commit**

```bash
git add api/src/capability/capability.service.ts api/src/capability/capability.service.spec.ts
git commit -m "feat(capability): add revoke to lift an override"
```

---

### Task 2: Schema, migration and the document service

**Files:**
- Modify: `api/src/db/schema/enums.ts` (add `merchantDocumentKind`)
- Modify: `api/src/db/schema/identity.ts` (add `merchantDocument`; add review columns to `merchantProfile`)
- Create: `api/drizzle/0044_merchant_documents.sql`
- Create: `api/src/p2p/merchant-document.service.ts`
- Test: `api/src/p2p/merchant-document.service.spec.ts`

**Interfaces:**
- Consumes: `CapabilityService.revoke` (Task 1); `ObjectStore.put`, `ObjectStore.signedUrl`, `ALLOWED_CONTENT_TYPES`, `MAX_OBJECT_BYTES` from `api/src/storage/object-store.ts`.
- Produces:

```ts
export type MerchantDocumentKind = 'AADHAAR' | 'BANK_PASSBOOK';

export interface MerchantDocumentStatus {
  status: string;              // merchant_profile.status
  reviewNote: string | null;   // why it was rejected, when it was
  aadhaarUploadedAt: string | null;
  bankPassbookUploadedAt: string | null;
  /** Both present and the desk cleared — what the UI unlocks on. */
  tradingUnlocked: boolean;
}

class MerchantDocumentService {
  upload(userId: string, kind: MerchantDocumentKind, file: { buffer: Buffer; mimetype: string; size: number } | undefined): Promise<MerchantDocumentStatus>;
  mine(userId: string): Promise<MerchantDocumentStatus>;
}
```

Schema shape — `merchant_document`: `id` uuid pk, `merchantProfileId` uuid not null references `merchant_profile` on delete cascade, `kind` `merchant_document_kind` not null, `objectKey` text not null, `contentType` text not null, `byteSize` integer not null, `uploadedAt` timestamptz not null default now(); **unique on `(merchantProfileId, kind)`** so a re-upload replaces rather than accumulates.

`merchant_profile` gains: `reviewedAt` timestamptz null, `reviewedBy` uuid null references `user(id)`, `reviewNote` text null.

Object key format: `merchant-documents/{merchantProfileId}/{kind}` — deterministic, so an overwrite replaces the bytes and no orphan is left behind.

- [ ] **Step 1: Write the failing tests**

```ts
it('stores the image and records it against the desk', async () => {
  const s = await docs.upload(merchantUserId, 'AADHAAR', pngFile());
  expect(s.aadhaarUploadedAt).not.toBeNull();
  expect(s.bankPassbookUploadedAt).toBeNull();
});

// Review Focus 3
it('leaves the desk locked until both documents are in', async () => {
  await docs.upload(merchantUserId, 'AADHAAR', pngFile());
  const s = await docs.mine(merchantUserId);
  expect(s.status).toBe('APPLIED');
  expect(s.tradingUnlocked).toBe(false);
});

it('moves the desk to UNDER_REVIEW once both are in', async () => {
  await docs.upload(merchantUserId, 'AADHAAR', pngFile());
  const s = await docs.upload(merchantUserId, 'BANK_PASSBOOK', pngFile());
  expect(s.status).toBe('UNDER_REVIEW');
  expect(s.tradingUnlocked).toBe(false);
});

// Review Focus 1
it('replaces a document on re-upload rather than keeping two', async () => {
  await docs.upload(merchantUserId, 'AADHAAR', pngFile());
  await docs.upload(merchantUserId, 'AADHAAR', pngFile());
  const { rows } = await t.pool.query(
    `SELECT count(*)::int AS n FROM merchant_document WHERE kind = 'AADHAAR'`,
  );
  expect(rows[0].n).toBe(1);
});

it('refuses an upload from an account with no desk', async () => {
  await expect(docs.upload(strangerId, 'AADHAAR', pngFile())).rejects.toThrow(/desk/i);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd api && npx jest src/p2p/merchant-document.service.spec.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the schema additions and the migration**

Hand-write `api/drizzle/0044_merchant_documents.sql` to match the Drizzle definitions (the repo's migrations are checked in, not generated at deploy). Create the enum, the table, the unique index, and the three `merchant_profile` columns. Add **no** `user_capability` rows — grandfathering is the absence of a backfill.

- [ ] **Step 4: Apply the migration to both databases**

Run: `cd api && npm run migrate && MIGRATE_TARGET=test npm run migrate`
Expected: both report the new migration applied.

- [ ] **Step 5: Implement `MerchantDocumentService`**

`upload` resolves the caller's `merchant_profile` (404 if none), rejects a missing file, puts the bytes under the deterministic key, upserts the row on the unique pair, and — only when both kinds are present and the desk is not already `APPROVED` or `ACTIVE` — sets `status = 'UNDER_REVIEW'` and clears `reviewNote`. `ObjectStore.put` already enforces content type and size; let its error surface as a `BadRequestException` rather than re-checking the values here.

- [ ] **Step 6: Run the tests and watch them pass**

Run: `cd api && npx jest src/p2p/merchant-document.service.spec.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add api/src/db/schema api/drizzle/0044_merchant_documents.sql api/src/p2p/merchant-document.service.ts api/src/p2p/merchant-document.service.spec.ts
git commit -m "feat(merchant): store aadhaar and passbook documents against a desk"
```

---

### Task 3: Lock a new desk at open, and the merchant's own routes

**Files:**
- Modify: `api/src/p2p/merchant.service.ts` (`open`)
- Modify: `api/src/p2p/p2p.controller.ts` (two routes)
- Modify: `api/src/p2p/p2p.module.ts` (provide `MerchantDocumentService`)
- Test: `api/src/p2p/merchant.service.spec.ts`, `api/src/p2p/merchant-document.routes.spec.ts`

**Interfaces:**
- Consumes: `MerchantDocumentService` (Task 2), `CapabilityService.deny` (existing).
- Produces: `POST /v1/p2p/merchant/documents/:kind` (multipart, field name `file`), `GET /v1/p2p/merchant/documents`.

`open()` changes: insert with `status: 'APPLIED'` (not `'ACTIVE'`), and after granting the MERCHANT role, `deny` both `P2P_BUY` and `P2P_SELL` with reason `'Identity documents not yet verified.'` and `actorId: null`. The role grant stays — the DENY is what holds it shut, so approval is one deletion rather than a re-grant.

- [ ] **Step 1: Write the failing tests**

```ts
it('opens a new desk locked until its documents are cleared', async () => {
  const desk = await merchants.open(freshUserId, 'Fresh Desk');
  expect(desk.status).toBe('APPLIED');
  expect(await capabilities.can(freshUserId, 'P2P_BUY')).toBe(false);
  expect(await capabilities.can(freshUserId, 'P2P_SELL')).toBe(false);
});
```

```ts
// Review Focus 2 — route level, through the real interceptor
it('refuses a PDF passbook with a readable message', async () => {
  await request(app.getHttpServer())
    .post('/v1/p2p/merchant/documents/BANK_PASSBOOK')
    .set('Authorization', bearer)
    .attach('file', Buffer.from('%PDF-1.4'), { filename: 'p.pdf', contentType: 'application/pdf' })
    .expect(400);
});

it('refuses an unknown document kind', async () => {
  await request(app.getHttpServer())
    .post('/v1/p2p/merchant/documents/PASSPORT')
    .set('Authorization', bearer)
    .attach('file', pngBytes(), { filename: 'a.png', contentType: 'image/png' })
    .expect(400);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd api && npx jest src/p2p/merchant.service.spec.ts src/p2p/merchant-document.routes.spec.ts`
Expected: FAIL — desk opens `ACTIVE`, routes 404.

- [ ] **Step 3: Implement the lock and the two routes**

Copy the multipart shape from `api/src/pay/pay.controller.ts:92` verbatim — `@ApiConsumes('multipart/form-data')` plus `@UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_OBJECT_BYTES } }))`. Validate `:kind` against the two enum values in the handler and throw `BadRequestException` otherwise. Both routes sit behind the controller's existing `V1AuthGuard`; neither requires a security factor — uploading a document is not moving money.

- [ ] **Step 4: Run the tests and watch them pass**

Run: `cd api && npx jest src/p2p`
Expected: PASS, whole directory — this is the task most likely to disturb a neighbour.

- [ ] **Step 5: Commit**

```bash
git add api/src/p2p
git commit -m "feat(merchant): lock a new desk until its documents are verified"
```

---

### Task 4: The admin review desk

**Files:**
- Create: `api/src/p2p/admin-merchant-review.controller.ts`
- Modify: `api/src/p2p/merchant-document.service.ts` (queue, documentsFor, review)
- Modify: `api/src/p2p/p2p.module.ts`
- Test: `api/src/p2p/merchant-document-review.spec.ts`

**Interfaces:**
- Consumes: `CapabilityService.revoke` (Task 1), `MerchantDocumentService` (Task 2), `StaffGuard`/`RequiresStaff` and `AdminGuard`/`RequiresAdmin` from `api/src/auth/v1/`.
- Produces:

```ts
interface PendingDesk { merchantProfileId: string; deskName: string; userId: string; submittedAt: string }
interface DeskDocuments { aadhaarUrl: string | null; bankPassbookUrl: string | null; deskName: string; status: string }

queue(): Promise<PendingDesk[]>;
documentsFor(merchantProfileId: string, ttlSeconds: number): Promise<DeskDocuments>;
review(adminUserId: string, merchantProfileId: string, decision: 'APPROVE' | 'REJECT', reason: string): Promise<{ status: string }>;
```

Routes, mirroring `AdminWithdrawalController`'s split exactly:
- `GET /v1/admin/merchants/documents/queue` — `StaffGuard` + `@RequiresStaff()`. Reading a queue decides nothing.
- `GET /v1/admin/merchants/:merchantProfileId/documents` — `StaffGuard` + `@RequiresStaff()`. Signed URLs, TTL 300 seconds.
- `POST /v1/admin/merchants/:merchantProfileId/review` — `AdminGuard` + `@RequiresAdmin()`. Only SUPER_ADMIN decides who may trade.

`review` on `APPROVE`: set `status = 'ACTIVE'`, `reviewedAt`, `reviewedBy`, `reviewNote = null`, and `revoke(userId, 'P2P_BUY', 'DENY')` and the same for `P2P_SELL`. On `REJECT`: set `status = 'REJECTED'` and `reviewNote = reason`, leave both denies in place. A blank reason on a rejection is a `BadRequestException` — a merchant who cannot read why cannot fix it.

- [ ] **Step 1: Write the failing tests**

```ts
it('unlocks trading when an admin approves', async () => {
  await submitBothDocuments(merchantUserId);
  await review.review(adminId, profileId, 'APPROVE', 'documents legible');
  expect(await capabilities.can(merchantUserId, 'P2P_BUY')).toBe(true);
  expect(await capabilities.can(merchantUserId, 'P2P_SELL')).toBe(true);
});

it('keeps trading locked and records why on a rejection', async () => {
  await submitBothDocuments(merchantUserId);
  await review.review(adminId, profileId, 'REJECT', 'passbook is unreadable');
  expect(await capabilities.can(merchantUserId, 'P2P_BUY')).toBe(false);
  expect((await docs.mine(merchantUserId)).reviewNote).toBe('passbook is unreadable');
});

it('refuses a rejection with no reason', async () => {
  await submitBothDocuments(merchantUserId);
  await expect(review.review(adminId, profileId, 'REJECT', '  ')).rejects.toThrow(/reason/i);
});

// Review Focus 4
it('is idempotent on an already-approved desk', async () => {
  await submitBothDocuments(merchantUserId);
  await review.review(adminId, profileId, 'APPROVE', 'ok');
  await review.review(adminId, profileId, 'APPROVE', 'ok again');
  expect(await capabilities.can(merchantUserId, 'P2P_BUY')).toBe(true);
});

it('admits SUPPORT to the queue but not to the decision', async () => {
  await request(app.getHttpServer()).get('/v1/admin/merchants/documents/queue')
    .set('Authorization', supportBearer).expect(200);
  await request(app.getHttpServer()).post(`/v1/admin/merchants/${profileId}/review`)
    .set('Authorization', supportBearer).send({ decision: 'APPROVE', reason: 'x' }).expect(403);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd api && npx jest src/p2p/merchant-document-review.spec.ts`
Expected: FAIL — `review` is not a function.

- [ ] **Step 3: Implement the three service methods and the controller**

- [ ] **Step 4: Run the tests and watch them pass**

Run: `cd api && npx jest src/p2p && cd .. && cd api && npx jest src/capability`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add api/src/p2p
git commit -m "feat(merchant): admin review desk for merchant documents"
```

---

### Task 5: Merchant upload UI

**Files:**
- Create: `web/src/features/merchant/merchant-documents-adapter.ts`
- Rewrite: `web/src/features/merchant/components/MerchantKycModal.tsx` → real upload (keep the filename; the dashboard already imports it)
- Modify: `web/src/features/merchant/MerchantDashboardPage.tsx` (locked banner; real verified badge)
- Test: `web/src/features/merchant/merchant-documents.test.tsx`

**Interfaces:**
- Consumes: `GET /v1/p2p/merchant/documents`, `POST /v1/p2p/merchant/documents/:kind` (Task 3).
- Produces: `fetchMerchantDocuments()`, `uploadMerchantDocument(kind, file)` — multipart, so it uses its own `fetch` like `uploadQrPaymentEvidence` does, not `api()`.

The modal becomes two file pickers with a thumbnail preview, an upload button per document, and a status line. It is **not** closable while the desk is locked — the current one is optional and dismissible, which is what let it be ignored. Delete the fake "verified" success state: the modal shows `UNDER_REVIEW` after both uploads and says an admin is checking.

`MerchantDashboardPage` changes: the unconditional `✓` and `Verified Desk` pill (lines 107 and 116) become conditional on `status === 'ACTIVE'`; a locked desk gets a banner reading the rejection note when there is one.

- [ ] **Step 1: Write the failing tests**

```tsx
it('shows the desk as locked and blocks dismissal until both documents are in', async () => { /* ... */ });
it('shows the rejection reason and allows a re-upload', async () => { /* ... */ });
it('does not show the verified badge on a desk under review', async () => { /* ... */ });
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd web && npx vitest run src/features/merchant/merchant-documents.test.tsx`

- [ ] **Step 3: Implement the adapter, the modal and the dashboard changes**

- [ ] **Step 4: Run the merchant suite**

Run: `cd web && npx vitest run src/features/merchant`
Expected: PASS — including the existing dashboard tests, which assert the old badge and will need updating with it.

- [ ] **Step 5: Commit**

```bash
git add web/src/features/merchant
git commit -m "feat(merchant): upload identity documents from the desk"
```

---

### Task 6: Admin review UI

**Files:**
- Modify: `web/src/features/admin/AdminMerchantsPage.tsx`
- Modify: `web/src/features/admin/admin-adapter.ts`
- Test: `web/src/features/admin/admin-merchant-review.test.tsx`

**Interfaces:**
- Consumes: the three routes from Task 4.
- Produces: `fetchMerchantDocQueue()`, `fetchMerchantDocs(id)`, `reviewMerchantDocs(id, decision, reason)`.

A pending-desks list, and per desk the two images rendered from their signed URLs with Approve and Reject buttons. Reject opens a reason field and refuses to submit it empty.

- [ ] **Step 1: Write the failing tests**

```tsx
it('lists desks waiting for review', async () => { /* ... */ });
it('will not submit a rejection without a reason', async () => { /* ... */ });
it('removes a desk from the queue once decided', async () => { /* ... */ });
```

- [ ] **Step 2: Run them and watch them fail**

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the admin suite**

Run: `cd web && npx vitest run src/features/admin`

- [ ] **Step 5: Commit**

```bash
git add web/src/features/admin
git commit -m "feat(admin): review merchant identity documents"
```

---

### Task 7: End-to-end proof and docs

**Files:**
- Test: `api/src/p2p/merchant-document-gate.e2e.spec.ts`
- Modify: `docs/UI-API-STATUS.md` (its merchant section is stale and wrong already)

- [ ] **Step 1: Write the end-to-end test**

```ts
it('a new desk cannot be offered an order until it is approved', async () => {
  const deskUser = await openFreshDesk();
  await fundDesk(deskUser);                      // bond is not the thing under test
  expect(await feed.forMerchant(deskUser)).toEqual([]);   // locked: nothing offered

  await submitBothDocuments(deskUser);
  expect(await feed.forMerchant(deskUser)).toEqual([]);   // under review: still nothing

  await review.review(adminId, profileId, 'APPROVE', 'ok');
  expect((await feed.forMerchant(deskUser)).length).toBeGreaterThan(0);
});

it('a desk that existed before this shipped keeps trading', async () => {
  const legacy = await seedDeskDirectly({ status: 'ACTIVE' }); // no DENY rows
  expect(await capabilities.can(legacy, 'P2P_BUY')).toBe(true);
});
```

- [ ] **Step 2: Run it and watch it fail, then pass once Tasks 1–4 are in**

Run: `cd api && npx jest src/p2p/merchant-document-gate.e2e.spec.ts`

- [ ] **Step 3: Run the whole backend suite and the typecheck**

Run: `cd api && npx jest && npm run typecheck && npm run lint`
Expected: PASS. One pre-existing `tsc` error in `src/chain/viem-chain.client.spec.ts:221` (`maxBytes`) is unrelated to this work and is not introduced here.

- [ ] **Step 4: Commit**

```bash
git add api docs
git commit -m "test(merchant): prove the document gate end to end"
```
