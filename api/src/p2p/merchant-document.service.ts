import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CapabilityService } from '../capability/capability.service';
import * as schema from '../db/schema';
import { DRIZZLE } from '../ledger/account.service';
import type { ObjectStore } from '../storage/object-store';

type Db = NodePgDatabase<typeof schema>;

/**
 * What this service needs from `ObjectStore` — `put` and `signedUrl` only,
 * as a structural type rather than the concrete class, the same way
 * `PayService` takes it. The concrete class carries an `S3Client` that no
 * test wants to build.
 */
type DocumentStore = Pick<ObjectStore, 'put' | 'signedUrl'>;

export type MerchantDocumentKind = 'AADHAAR' | 'BANK_PASSBOOK';

export const MERCHANT_DOCUMENT_KINDS: MerchantDocumentKind[] = [
  'AADHAAR',
  'BANK_PASSBOOK',
];

export interface UploadedDocumentFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

export interface MerchantDocumentStatus {
  status: string;
  /** Why the last review refused it, when it did. */
  reviewNote: string | null;
  aadhaarUploadedAt: string | null;
  bankPassbookUploadedAt: string | null;
  /** Both documents in and an admin satisfied — what the desk unlocks on. */
  tradingUnlocked: boolean;
  /**
   * Short-lived signed URLs for the desk's own images, null when nothing
   * has been uploaded for that kind.
   *
   * Only the admin could open these, so a merchant who uploaded a blurred
   * passbook and was refused could not see which image the admin had been
   * looking at. They are the uploader's own documents; the TTL is the same
   * five minutes the review screen gets, because the risk is the URL
   * leaking, not who holds it.
   */
  aadhaarUrl: string | null;
  bankPassbookUrl: string | null;
}

export interface PendingDesk {
  merchantProfileId: string;
  deskName: string;
  userId: string;
  submittedAt: string;
}

export interface DeskDocuments {
  deskName: string;
  status: string;
  aadhaarUrl: string | null;
  bankPassbookUrl: string | null;
}

/**
 * 5 minutes, matching payment evidence: long enough for an admin to look,
 * short enough that a copied URL is not a standing leak of someone's
 * Aadhaar card.
 */
const DOCUMENT_URL_TTL_SECONDS = 5 * 60;

/** The two capabilities a desk needs to trade, held shut until it is cleared. */
const TRADING_CAPABILITIES = ['P2P_BUY', 'P2P_SELL'] as const;

const LOCK_REASON = 'Identity documents not yet verified.';

/**
 * Merchant document verification (decided 2026-12-29).
 *
 * A desk uploads an Aadhaar image and a bank passbook image; an admin looks
 * at both and approves or refuses. Until that happens the desk holds a DENY
 * on `P2P_BUY` and `P2P_SELL`, which is the seam `MerchantService.open()`
 * always named for vetting and which `EligibilityService` already consults
 * on every accept and every feed offer. No second gate is introduced: a
 * rule checked in two places is a rule that will disagree with itself.
 *
 * The images never cross the boundary as bytes. They go into the object
 * store and come back only as a signed URL with a short TTL.
 */
@Injectable()
export class MerchantDocumentService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly capabilities: CapabilityService,
    private readonly objectStore?: DocumentStore,
  ) {}

  private store(): DocumentStore {
    if (!this.objectStore) {
      throw new Error(
        'MerchantDocumentService: ObjectStore is not configured.',
      );
    }
    return this.objectStore;
  }

  /** Deterministic, so a re-upload overwrites rather than orphaning bytes. */
  private key(merchantProfileId: string, kind: MerchantDocumentKind): string {
    return `merchant-documents/${merchantProfileId}/${kind}`;
  }

  private async profileFor(userId: string) {
    const [row] = await this.db
      .select({
        id: schema.merchantProfile.id,
        deskName: schema.merchantProfile.deskName,
        status: schema.merchantProfile.status,
        reviewNote: schema.merchantProfile.reviewNote,
      })
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.userId, userId))
      .limit(1);

    if (!row) {
      throw new NotFoundException('This account has no merchant desk.');
    }
    return row;
  }

  async upload(
    userId: string,
    kind: MerchantDocumentKind,
    file: UploadedDocumentFile | undefined,
  ): Promise<MerchantDocumentStatus> {
    if (!MERCHANT_DOCUMENT_KINDS.includes(kind)) {
      throw new BadRequestException(
        `Unknown document type. Upload one of ${MERCHANT_DOCUMENT_KINDS.join(' or ')}.`,
      );
    }
    if (!file) {
      throw new BadRequestException('Attach an image to continue.');
    }

    const profile = await this.profileFor(userId);
    const key = this.key(profile.id, kind);

    try {
      await this.store().put(key, file.buffer, file.mimetype);
    } catch {
      // `ObjectStore.put` refuses a wrong content type or an oversized file
      // with a plain `Error` carrying storage-layer wording. Translate it
      // rather than let it surface as a 500.
      throw new BadRequestException(
        'That file could not be used. Upload a PNG, JPEG or WEBP image under 5 MB.',
      );
    }

    await this.db
      .insert(schema.merchantDocument)
      .values({
        merchantProfileId: profile.id,
        kind,
        objectKey: key,
        contentType: file.mimetype,
        byteSize: file.size,
      })
      .onConflictDoUpdate({
        target: [
          schema.merchantDocument.merchantProfileId,
          schema.merchantDocument.kind,
        ],
        set: {
          objectKey: key,
          contentType: file.mimetype,
          byteSize: file.size,
          uploadedAt: new Date(),
        },
      });

    await this.maybeSubmitForReview(profile.id, profile.status);
    return this.mine(userId);
  }

  /**
   * Both documents in moves the desk into the admin's queue — but only from
   * a state that is actually waiting. A desk already ACTIVE replacing a
   * stale passbook must not knock itself back into review, which would stop
   * a trading desk on a housekeeping upload.
   */
  private async maybeSubmitForReview(
    merchantProfileId: string,
    currentStatus: string,
  ): Promise<void> {
    if (currentStatus === 'ACTIVE' || currentStatus === 'APPROVED') return;

    const present = await this.db
      .select({ kind: schema.merchantDocument.kind })
      .from(schema.merchantDocument)
      .where(eq(schema.merchantDocument.merchantProfileId, merchantProfileId));

    if (present.length < MERCHANT_DOCUMENT_KINDS.length) return;

    await this.db
      .update(schema.merchantProfile)
      .set({ status: 'UNDER_REVIEW', reviewNote: null, updatedAt: new Date() })
      .where(eq(schema.merchantProfile.id, merchantProfileId));
  }

  async mine(userId: string): Promise<MerchantDocumentStatus> {
    const profile = await this.profileFor(userId);
    const rows = await this.db
      .select({
        kind: schema.merchantDocument.kind,
        objectKey: schema.merchantDocument.objectKey,
        uploadedAt: schema.merchantDocument.uploadedAt,
      })
      .from(schema.merchantDocument)
      .where(eq(schema.merchantDocument.merchantProfileId, profile.id));

    const at = (kind: MerchantDocumentKind) =>
      rows.find((r) => r.kind === kind)?.uploadedAt?.toISOString() ?? null;
    const url = async (kind: MerchantDocumentKind) => {
      const row = rows.find((r) => r.kind === kind);
      return row
        ? await this.store().signedUrl(row.objectKey, DOCUMENT_URL_TTL_SECONDS)
        : null;
    };

    return {
      status: profile.status,
      reviewNote: profile.reviewNote,
      aadhaarUploadedAt: at('AADHAAR'),
      bankPassbookUploadedAt: at('BANK_PASSBOOK'),
      aadhaarUrl: await url('AADHAAR'),
      bankPassbookUrl: await url('BANK_PASSBOOK'),
      tradingUnlocked: profile.status === 'ACTIVE',
    };
  }

  /** The admin work list: desks that have submitted and are waiting. */
  async queue(): Promise<PendingDesk[]> {
    const rows = await this.db
      .select({
        merchantProfileId: schema.merchantProfile.id,
        deskName: schema.merchantProfile.deskName,
        userId: schema.merchantProfile.userId,
        submittedAt: schema.merchantProfile.updatedAt,
      })
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.status, 'UNDER_REVIEW'))
      .orderBy(desc(schema.merchantProfile.updatedAt));

    return rows.map((r) => ({
      merchantProfileId: r.merchantProfileId,
      deskName: r.deskName,
      userId: r.userId,
      submittedAt: r.submittedAt.toISOString(),
    }));
  }

  async documentsFor(merchantProfileId: string): Promise<DeskDocuments> {
    const [profile] = await this.db
      .select({
        deskName: schema.merchantProfile.deskName,
        status: schema.merchantProfile.status,
      })
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.id, merchantProfileId))
      .limit(1);

    if (!profile) throw new NotFoundException('No such merchant desk.');

    const rows = await this.db
      .select({
        kind: schema.merchantDocument.kind,
        objectKey: schema.merchantDocument.objectKey,
      })
      .from(schema.merchantDocument)
      .where(eq(schema.merchantDocument.merchantProfileId, merchantProfileId));

    const sign = async (kind: MerchantDocumentKind) => {
      const row = rows.find((r) => r.kind === kind);
      return row
        ? await this.store().signedUrl(row.objectKey, DOCUMENT_URL_TTL_SECONDS)
        : null;
    };

    return {
      deskName: profile.deskName,
      status: profile.status,
      aadhaarUrl: await sign('AADHAAR'),
      bankPassbookUrl: await sign('BANK_PASSBOOK'),
    };
  }

  /**
   * The decision. Approving lifts both denies, which is a deletion rather
   * than a grant — the role already carries the capability, the DENY was
   * merely sitting on top of it. Refusing leaves them exactly where they
   * are and writes down why.
   */
  async review(
    adminUserId: string,
    merchantProfileId: string,
    decision: 'APPROVE' | 'REJECT',
    reason: string,
  ): Promise<{ status: string }> {
    const [profile] = await this.db
      .select({
        id: schema.merchantProfile.id,
        userId: schema.merchantProfile.userId,
        status: schema.merchantProfile.status,
      })
      .from(schema.merchantProfile)
      .where(eq(schema.merchantProfile.id, merchantProfileId))
      .limit(1);

    if (!profile) throw new NotFoundException('No such merchant desk.');

    const note = reason?.trim() ?? '';
    if (decision === 'REJECT' && !note) {
      throw new BadRequestException(
        'A rejection needs a reason. A merchant who cannot read why cannot fix it.',
      );
    }

    if (decision === 'APPROVE') {
      const documents = await this.db
        .select({ kind: schema.merchantDocument.kind })
        .from(schema.merchantDocument)
        .where(
          and(
            eq(schema.merchantDocument.merchantProfileId, merchantProfileId),
            inArray(schema.merchantDocument.kind, MERCHANT_DOCUMENT_KINDS),
          ),
        );
      if (documents.length < MERCHANT_DOCUMENT_KINDS.length) {
        throw new ForbiddenException(
          'This desk has not submitted both documents yet.',
        );
      }

      await this.db
        .update(schema.merchantProfile)
        .set({
          status: 'ACTIVE',
          reviewedAt: new Date(),
          reviewedBy: adminUserId,
          reviewNote: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.merchantProfile.id, merchantProfileId));

      // Deleting an override that is already gone is success, so approving
      // a desk twice is harmless.
      for (const capability of TRADING_CAPABILITIES) {
        await this.capabilities.revoke(profile.userId, capability, 'DENY');
      }
      return { status: 'ACTIVE' };
    }

    await this.db
      .update(schema.merchantProfile)
      .set({
        status: 'REJECTED',
        reviewedAt: new Date(),
        reviewedBy: adminUserId,
        reviewNote: note,
        updatedAt: new Date(),
      })
      .where(eq(schema.merchantProfile.id, merchantProfileId));

    // Re-assert the hold rather than assume it survived: a desk that was
    // approved and is now being refused has no deny left to rely on.
    for (const capability of TRADING_CAPABILITIES) {
      await this.capabilities.deny(profile.userId, capability, {
        actorId: adminUserId,
        reason: LOCK_REASON,
      });
    }
    return { status: 'REJECTED' };
  }
}

export { LOCK_REASON, TRADING_CAPABILITIES };
