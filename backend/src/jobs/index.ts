import { and, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { ComplaintService } from '@/modules/complaints/service.js';
import { EssentialsService } from '@/modules/essentials/service.js';
import { NoticeSmsService } from '@/modules/notices/sms.js';
import { NotificationService } from '@/modules/notifications/service.js';
import type { Container } from '@/platform/container.js';
import {
  idempotencyKeys,
  outbox,
  processedEvents,
  sessions,
  uploads,
  verificationDocuments,
} from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';

export type Job = (c: Container) => Promise<{ affected: number }>;

const ago = (interval: string) => sql`now() - ${interval}::interval`;

/**
 * Scheduled jobs. In AWS, EventBridge Scheduler runs `node dist/main/jobs.js <name>` as an ECS task.
 * Every job must be safe to run twice.
 */
export const jobs: Record<string, Job> = {
  'cleanup-idempotency-keys': async (c) => {
    const r = await c.db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, ago('24 hours')));
    return { affected: r.rowCount ?? 0 };
  },

  'cleanup-outbox': async (c) => {
    const r = await c.db
      .delete(outbox)
      .where(and(isNotNull(outbox.publishedAt), lt(outbox.publishedAt, ago('7 days'))));
    return { affected: r.rowCount ?? 0 };
  },

  'cleanup-processed-events': async (c) => {
    const r = await c.db.delete(processedEvents).where(lt(processedEvents.processedAt, ago('14 days')));
    return { affected: r.rowCount ?? 0 };
  },

  'cleanup-sessions': async (c) => {
    const r = await c.db
      .delete(sessions)
      .where(or(lt(sessions.revokedAt, ago('30 days')), lt(sessions.expiresAt, ago('30 days'))));
    return { affected: r.rowCount ?? 0 };
  },

  // BR-03: a join request nobody verified in 30 days expires; the user can join again. Run daily.
  'expire-pending-memberships': async (c) => {
    const r = await c.db.execute<{ n: number }>(sql`select expire_pending_memberships('30 days') as n`);
    return { affected: Number(r.rows[0]?.n ?? 0) };
  },

  // Removes files nobody used within 24 hours, and decided documents whose delete failed earlier. Run hourly.
  'cleanup-uploads': async (c) => {
    const storage = c.storage;
    if (!storage) return { affected: 0 };
    const system = { userId: null, nbhdIds: [], staff: true };
    const BATCH = 500;
    const found = await withTenantTx(c.db, system, async (tx) => ({
      unused: await tx
        .select({ id: uploads.id, bucket: uploads.bucket, key: uploads.objectKey })
        .from(uploads)
        .where(and(eq(uploads.status, 'waiting'), lt(uploads.createdAt, ago('24 hours'))))
        .limit(BATCH),
      decided: await tx
        .select({
          id: verificationDocuments.id,
          bucket: verificationDocuments.bucket,
          key: verificationDocuments.objectKey,
        })
        .from(verificationDocuments)
        .where(
          and(ne(verificationDocuments.status, 'submitted'), isNull(verificationDocuments.fileDeletedAt)),
        )
        .limit(BATCH),
    }));

    const remove = async (rows: { id: string; bucket: 'documents'; key: string }[]) => {
      const done: string[] = [];
      for (const r of rows) {
        try {
          await storage.delete(r.bucket, r.key);
          done.push(r.id);
        } catch (err) {
          c.log.warn({ err }, 'cleanup-uploads: delete failed, next run retries');
        }
      }
      return done;
    };
    const unused = await remove(found.unused);
    const decided = await remove(found.decided);

    await withTenantTx(c.db, system, async (tx) => {
      if (unused.length)
        await tx
          .update(uploads)
          .set({ status: 'deleted', deletedAt: new Date() })
          .where(inArray(uploads.id, unused));
      if (decided.length)
        await tx
          .update(verificationDocuments)
          .set({ fileDeletedAt: new Date() })
          .where(inArray(verificationDocuments.id, decided));
    });
    return { affected: unused.length + decided.length };
  },

  // Removes tokens of phones that uninstalled the app (Expo push receipts). Run every 15 minutes.
  'check-push-receipts': (c) => new NotificationService(c).checkReceipts(),

  // Timings board: "Water supply at 6:30 am" 30 minutes before. Run every 5 minutes.
  'timing-reminders': (c) => new EssentialsService(c).sendReminders(),

  // BE-67: complaints past their time limit go to the President, once. Run every 15 minutes.
  'escalate-complaints': (c) => new ComplaintService(c).escalate(),

  // Resolved complaints nobody confirmed in 72 hours close. Run hourly.
  'close-resolved-complaints': (c) => new ComplaintService(c).autoClose(),

  // BR-20: urgent notices still unread 24 hours after sending get one SMS per home. Run hourly.
  'urgent-notice-sms': (c) => new NoticeSmsService(c).autoUrgent(),

  // Notice SMS with no delivery report in SMS_RECEIPT_WAIT_S, or failed: the fallback vendor. Run every minute.
  'sms-fallback': (c) => new NoticeSmsService(c).fallback(),

  // Inbox keeps 90 days. Run daily.
  'cleanup-notifications': (c) => new NotificationService(c).cleanup(),

  // Lean v1 jobs added by their modules: 'monthly-invoices' (1st, 06:00 IST), 'payment-reminders' (daily),
  // 'razorpay-reconciliation' (02:00 IST), 'audit-log-partitions' (monthly).
};
