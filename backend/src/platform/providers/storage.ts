import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '@/config/env.js';

/** Logical buckets. Each maps to a private R2 bucket from the environment. */
export type Bucket = 'documents';

export interface StoredObject {
  size: number;
  contentType: string | null;
}

/**
 * Files go straight from the app to storage with a short-lived signed link; they never pass
 * through the API. Buckets are private: reading is also a short-lived signed link.
 */
export interface ObjectStorage {
  /** A PUT link that only accepts this exact content type and size. */
  uploadUrl(
    bucket: Bucket,
    key: string,
    file: { contentType: string; size: number },
    ttlS: number,
  ): Promise<string>;
  /** A GET link. `filename` makes the browser show it with that name. */
  viewUrl(bucket: Bucket, key: string, ttlS: number, filename?: string): Promise<string>;
  /** null when nothing was uploaded under this key. */
  head(bucket: Bucket, key: string): Promise<StoredObject | null>;
  delete(bucket: Bucket, key: string): Promise<void>;
}

export class R2Storage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly buckets: Record<Bucket, string>;

  constructor(cfg: {
    accountId: string;
    accessKeyId: string;
    secretAccessKey: string;
    endpoint?: string | undefined;
    buckets: Record<Bucket, string>;
  }) {
    this.buckets = cfg.buckets;
    this.client = new S3Client({
      region: 'auto',
      endpoint: cfg.endpoint ?? `https://${cfg.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      // Without these the SDK adds checksum headers to signed links that phones and browsers do not send.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 2,
    });
  }

  uploadUrl(bucket: Bucket, key: string, file: { contentType: string; size: number }, ttlS: number) {
    const cmd = new PutObjectCommand({
      Bucket: this.buckets[bucket],
      Key: key,
      ContentType: file.contentType,
      ContentLength: file.size,
    });
    // Signed as headers, so a different type or size is refused by storage itself.
    return getSignedUrl(this.client, cmd, {
      expiresIn: ttlS,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
  }

  viewUrl(bucket: Bucket, key: string, ttlS: number, filename?: string) {
    const cmd = new GetObjectCommand({
      Bucket: this.buckets[bucket],
      Key: key,
      ...(filename ? { ResponseContentDisposition: `inline; filename="${filename.replace(/"/g, '')}"` } : {}),
    });
    return getSignedUrl(this.client, cmd, { expiresIn: ttlS });
  }

  async head(bucket: Bucket, key: string): Promise<StoredObject | null> {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.buckets[bucket], Key: key }));
      return { size: r.ContentLength ?? 0, contentType: r.ContentType ?? null };
    } catch (err) {
      if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404) return null;
      throw err;
    }
  }

  async delete(bucket: Bucket, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.buckets[bucket], Key: key }));
  }
}

/** For tests: keeps objects in memory and hands out fake links. */
export class MemoryStorage implements ObjectStorage {
  readonly objects = new Map<string, StoredObject>();

  uploadUrl(bucket: Bucket, key: string) {
    return Promise.resolve(`https://storage.test/${bucket}/${key}?put`);
  }
  viewUrl(bucket: Bucket, key: string) {
    return Promise.resolve(`https://storage.test/${bucket}/${key}?get`);
  }
  head(bucket: Bucket, key: string) {
    return Promise.resolve(this.objects.get(`${bucket}/${key}`) ?? null);
  }
  delete(bucket: Bucket, key: string) {
    this.objects.delete(`${bucket}/${key}`);
    return Promise.resolve();
  }
  /** What the app would do with the upload link. */
  put(bucket: Bucket, key: string, obj: StoredObject) {
    this.objects.set(`${bucket}/${key}`, obj);
  }
}

/** null when R2 is not configured: upload routes then answer UPSTREAM_UNAVAILABLE. */
export function createStorage(env: Env): ObjectStorage | null {
  if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_DOCUMENTS_BUCKET)
    return null;
  return new R2Storage({
    accountId: env.R2_ACCOUNT_ID,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    endpoint: env.R2_ENDPOINT,
    buckets: { documents: env.R2_DOCUMENTS_BUCKET },
  });
}
