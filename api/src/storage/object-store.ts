import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Payment evidence storage (UPI QR Pay, PRD §3 scope line, Task 1 brief).
 *
 * Speaks only the plain S3 API through `@aws-sdk/client-s3` and
 * `@aws-sdk/s3-request-presigner` — never a vendor SDK — so the service
 * behind it (MinIO locally, any S3-compatible host in production) can be
 * swapped without touching this file. `forcePathStyle: true` is what lets a
 * local endpoint like `http://localhost:9000` work at all: virtual-hosted
 * style addressing (`bucket.endpoint`) does not resolve for a bucket that is
 * not a real DNS name.
 *
 * Access control and retention for the objects this writes are Task 6's
 * problem — this class only puts bytes and signs a time-limited URL to read
 * them back. It deliberately has no "make public" path: the evidence this
 * stores is personal data (a payment screenshot), and a signed URL with a
 * caller-chosen TTL is the only way out.
 */

export interface ObjectStoreConfig {
  endpoint: string;
  bucket: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** The only content types payment evidence may be uploaded as. */
export const ALLOWED_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;
export type AllowedContentType = (typeof ALLOWED_CONTENT_TYPES)[number];

/** 5 MB — a phone screenshot comfortably clears this; a video does not. */
export const MAX_OBJECT_BYTES = 5 * 1024 * 1024;

export class ObjectStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  /**
   * `client` is an injection seam for tests only — production code never
   * passes it and always gets a real `S3Client` built from `config`.
   */
  constructor(config: ObjectStoreConfig, client?: S3Client) {
    if (!config.endpoint.trim()) {
      throw new Error('ObjectStore needs S3_ENDPOINT');
    }
    if (!config.bucket.trim()) {
      throw new Error('ObjectStore needs S3_BUCKET');
    }
    if (!config.accessKeyId.trim()) {
      throw new Error('ObjectStore needs S3_ACCESS_KEY (accessKeyId)');
    }
    if (!config.secretAccessKey.trim()) {
      throw new Error('ObjectStore needs S3_SECRET_KEY (secretAccessKey)');
    }

    this.bucket = config.bucket;
    this.client =
      client ??
      new S3Client({
        endpoint: config.endpoint,
        region: config.region ?? 'us-east-1',
        forcePathStyle: true,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    if (!ALLOWED_CONTENT_TYPES.includes(contentType as AllowedContentType)) {
      throw new Error(
        `unsupported content type "${contentType}" — only ${ALLOWED_CONTENT_TYPES.join(', ')} are accepted`,
      );
    }
    if (body.byteLength > MAX_OBJECT_BYTES) {
      throw new Error(
        `object exceeds the ${MAX_OBJECT_BYTES} byte (5 MB) limit`,
      );
    }

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async signedUrl(key: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: ttlSeconds },
    );
  }
}
