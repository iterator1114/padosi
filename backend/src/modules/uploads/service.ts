import { and, eq, gt, sql } from 'drizzle-orm';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { uploads } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import type { Bucket, ObjectStorage } from '@/platform/providers/storage.js';
import { extensionFor, UPLOAD_RULES, type UploadInput, type UploadPurposeName } from './schemas.js';

/** Upload and view links work for 5 minutes. */
export const LINK_TTL_S = 5 * 60;
/** Upload links a user can ask for in 24 hours. */
const DAILY_MAX = 20;
/** A file must be used within a day of uploading it; after that the cleanup job removes it. */
const ATTACH_WITHIN_MS = 24 * 60 * 60 * 1000;

export interface AttachedFile {
  uploadId: string;
  bucket: Bucket;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
}

/**
 * Upload links (POST /v1/uploads). Other modules call `attach` when a request uses the file;
 * from then on that module owns the file and deletes it when it is done with it.
 */
export class UploadService {
  constructor(private readonly c: Container) {}

  async create(auth: AuthContext, input: UploadInput) {
    const storage = this.storage();
    const rule = UPLOAD_RULES[input.purpose];
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const [recent] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(uploads)
        .where(and(eq(uploads.userId, auth.userId), gt(uploads.createdAt, sql`now() - interval '24 hours'`)));
      if (recent!.n >= DAILY_MAX)
        throw new AppError('RATE_LIMITED', `At most ${DAILY_MAX} uploads in 24 hours.`);

      const id = newId();
      const key = `${rule.folder}/${auth.userId}/${id}.${extensionFor(input.purpose, input.content_type)}`;
      await tx.insert(uploads).values({
        id,
        userId: auth.userId,
        purpose: input.purpose,
        bucket: rule.bucket,
        objectKey: key,
        contentType: input.content_type,
        sizeBytes: input.size,
      });
      const url = await storage.uploadUrl(
        rule.bucket,
        key,
        { contentType: input.content_type, size: input.size },
        LINK_TTL_S,
      );
      return {
        upload_id: id,
        upload_url: url,
        method: 'PUT' as const,
        headers: { 'Content-Type': input.content_type },
        expires_at: new Date(Date.now() + LINK_TTL_S * 1000).toISOString(),
      };
    });
  }

  /**
   * Marks the user's upload as used by a request. Checks that the file really is in storage with
   * the size and type the app declared. Call inside the user's own transaction (RLS: app.user_id).
   */
  async attach(tx: Tx, userId: string, uploadId: string, purpose: UploadPurposeName): Promise<AttachedFile> {
    const storage = this.storage();
    const [u] = await tx
      .select()
      .from(uploads)
      .where(and(eq(uploads.id, uploadId), eq(uploads.userId, userId)))
      .for('update');
    const bad = (message: string) =>
      new AppError('VALIDATION_FAILED', message, { issues: [{ path: 'upload_id', message }] });
    if (!u || u.purpose !== purpose) throw bad('No such upload.');
    if (u.status !== 'waiting') throw bad('This file was already used. Upload it again.');
    if (Date.now() - u.createdAt.getTime() > ATTACH_WITHIN_MS)
      throw bad('This upload is too old. Upload again.');

    const stored = await storage.head(u.bucket, u.objectKey);
    if (!stored) throw bad('The file has not been uploaded yet.');
    if (stored.size !== u.sizeBytes || (stored.contentType && stored.contentType !== u.contentType))
      throw bad('The uploaded file does not match. Upload it again.');

    await tx.update(uploads).set({ status: 'attached', attachedAt: new Date() }).where(eq(uploads.id, u.id));
    return {
      uploadId: u.id,
      bucket: u.bucket,
      objectKey: u.objectKey,
      contentType: u.contentType,
      sizeBytes: u.sizeBytes,
    };
  }

  /** A 5-minute link to look at a private file. */
  async viewUrl(bucket: Bucket, key: string, filename?: string) {
    return {
      url: await this.storage().viewUrl(bucket, key, LINK_TTL_S, filename),
      expires_at: new Date(Date.now() + LINK_TTL_S * 1000).toISOString(),
    };
  }

  /** Removes a file from storage. Best effort: a failure is logged, the cleanup job tries again. */
  async deleteFile(bucket: Bucket, key: string): Promise<boolean> {
    try {
      await this.storage().delete(bucket, key);
      return true;
    } catch (err) {
      this.c.log.warn({ err, bucket }, 'could not delete file from storage');
      return false;
    }
  }

  private storage(): ObjectStorage {
    if (!this.c.storage) throw new AppError('UPSTREAM_UNAVAILABLE', 'Uploads are not set up on this server.');
    return this.c.storage;
  }
}
