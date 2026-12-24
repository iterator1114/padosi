import { and, count, desc, eq, gt, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { DbOrTx, Tx } from '@/platform/db/client.js';
import { notificationPrefs, notifications, pushTickets, type PushStatus } from '@/platform/db/schema.js';
import { URGENT_CATEGORIES } from './templates.js';

/** Only this module touches these tables. */

export type NewNotification = typeof notifications.$inferInsert;

/**
 * A retried event inserts nothing: (user_id, dedupe_key) is unique. Returns the rows that are new.
 * In chunks, so a big fan-out stays under Postgres's limit of 65,535 parameters per statement.
 */
export async function insertMany(tx: Tx, rows: NewNotification[]) {
  const out: (typeof notifications.$inferSelect)[] = [];
  for (let i = 0; i < rows.length; i += 1000)
    out.push(
      ...(await tx
        .insert(notifications)
        .values(rows.slice(i, i + 1000))
        .onConflictDoNothing()
        .returning()),
    );
  return out;
}

/** Rows of this event still waiting for a push: new ones, and ones a failed earlier try left behind. */
export function pendingPush(tx: Tx, dedupeKey: string, userIds: string[]) {
  return tx
    .select()
    .from(notifications)
    .where(
      and(
        inArray(notifications.userId, userIds),
        eq(notifications.dedupeKey, dedupeKey),
        eq(notifications.pushStatus, 'pending'),
      ),
    );
}

export async function setPushStatus(tx: Tx, ids: string[], status: PushStatus): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(notifications)
    .set({ pushStatus: status, ...(status === 'sent' ? { pushedAt: new Date() } : {}) })
    .where(inArray(notifications.id, ids));
}

export function prefsOf(tx: Tx, userIds: string[]) {
  return tx.select().from(notificationPrefs).where(inArray(notificationPrefs.userId, userIds));
}

/** Pushes that count towards the daily cap, per user, in the last 24 hours. */
export async function pushedLastDay(tx: Tx, userIds: string[]): Promise<Map<string, number>> {
  const rows = await tx
    .select({ userId: notifications.userId, n: count() })
    .from(notifications)
    .where(
      and(
        inArray(notifications.userId, userIds),
        eq(notifications.pushStatus, 'sent'),
        gt(notifications.pushedAt, sql`now() - interval '24 hours'`),
        notInArray(notifications.category, [...URGENT_CATEGORIES]),
      ),
    )
    .groupBy(notifications.userId);
  return new Map(rows.map((r) => [r.userId, Number(r.n)]));
}

export async function insertTickets(tx: Tx, rows: { ticketId: string; sessionId: string }[]): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(pushTickets).values(rows).onConflictDoNothing();
}

// ---------------------------------------------------------------- inbox (RLS: the user's own rows)

export function page(db: DbOrTx, userId: string, before: string | undefined, limit: number) {
  return db
    .select({
      id: notifications.id,
      type: notifications.type,
      category: notifications.category,
      title: notifications.title,
      body: notifications.body,
      deeplink: notifications.deeplink,
      data: notifications.data,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), before ? lt(notifications.id, before) : undefined))
    .orderBy(desc(notifications.id))
    .limit(limit);
}

export async function unreadCount(db: DbOrTx, userId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(row?.n ?? 0);
}

export async function markRead(db: DbOrTx, userId: string, ids: string[] | 'all'): Promise<void> {
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
        ids === 'all' ? undefined : inArray(notifications.id, ids),
      ),
    );
}

export async function getPrefs(db: DbOrTx, userId: string) {
  const [row] = await db
    .select()
    .from(notificationPrefs)
    .where(eq(notificationPrefs.userId, userId))
    .limit(1);
  return row;
}

export async function upsertPrefs(
  db: DbOrTx,
  userId: string,
  p: { categories: Record<string, boolean>; quietFrom: string; quietTo: string },
): Promise<void> {
  await db
    .insert(notificationPrefs)
    .values({ userId, ...p })
    .onConflictDoUpdate({ target: notificationPrefs.userId, set: p });
}

// ---------------------------------------------------------------- jobs (staff mode)

/** Tickets old enough for Expo to have a receipt (about 15 minutes), oldest first. */
export function ticketsToCheck(tx: Tx, limit: number) {
  return tx
    .select()
    .from(pushTickets)
    .where(lt(pushTickets.createdAt, sql`now() - interval '15 minutes'`))
    .orderBy(pushTickets.createdAt)
    .limit(limit);
}

export async function deleteTickets(tx: Tx, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.delete(pushTickets).where(inArray(pushTickets.ticketId, ids));
}

/** Expo forgets receipts after 24 hours; nothing left to learn from these. */
export async function deleteStaleTickets(tx: Tx): Promise<number> {
  const r = await tx.delete(pushTickets).where(lt(pushTickets.createdAt, sql`now() - interval '24 hours'`));
  return r.rowCount ?? 0;
}

export async function deleteOldNotifications(tx: Tx, days: number): Promise<number> {
  const r = await tx
    .delete(notifications)
    .where(lt(notifications.createdAt, sql`now() - make_interval(days => ${days})`));
  return r.rowCount ?? 0;
}
