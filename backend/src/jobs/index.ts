import { and, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { Container } from '@/platform/container.js';
import { idempotencyKeys, outbox, processedEvents, sessions } from '@/platform/db/schema.js';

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

  // Lean v1 jobs added by their modules: 'monthly-invoices' (1st, 06:00 IST), 'payment-reminders' (daily),
  // 'razorpay-reconciliation' (02:00 IST), 'audit-log-partitions' (monthly).
};
