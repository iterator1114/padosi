import { and, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import {
  reports,
  userBlocks,
  users,
  type ReportContentType,
  type ReportReason,
} from '@/platform/db/schema.js';
import { newId } from '@/platform/ids.js';

/** Only this module writes reports, moderation items and blocks. Reads posts, comments and memberships. */

/**
 * The reported thing's colony and author, as the reporter can see it (RLS: their colonies).
 * A person counts when they are a member of one of the reporter's colonies.
 */
export async function target(tx: Tx, type: ReportContentType, id: string) {
  const q =
    type === 'post'
      ? sql`SELECT neighbourhood_id, author_id FROM posts WHERE id = ${id} AND status <> 'removed'`
      : type === 'comment'
        ? sql`SELECT neighbourhood_id, author_id FROM post_comments WHERE id = ${id} AND status <> 'removed'`
        : sql`SELECT neighbourhood_id, user_id AS author_id FROM memberships
              WHERE user_id = ${id} AND neighbourhood_id = ANY (app_nbhd_ids())
              ORDER BY (status = 'verified') DESC LIMIT 1`;
  const r = await tx.execute<{ neighbourhood_id: string; author_id: string }>(q);
  return r.rows[0];
}

export async function findReport(tx: Tx, reporterId: string, type: ReportContentType, id: string) {
  const [row] = await tx
    .select({ id: reports.id })
    .from(reports)
    .where(and(eq(reports.reporterId, reporterId), eq(reports.contentType, type), eq(reports.contentId, id)));
  return row;
}

/**
 * Adds one report to the open review of this thing, opening one if needed. The most urgent reason
 * wins and sets the deadline. Staff mode.
 */
export async function addToReview(
  tx: Tx,
  t: { type: ReportContentType; id: string; neighbourhoodId: string | null },
  reason: ReportReason,
  slaHours: number,
): Promise<string> {
  const r = await tx.execute<{ id: string }>(sql`
    INSERT INTO moderation_items (id, content_type, content_id, neighbourhood_id, top_reason, report_count, due_at)
    VALUES (${newId()}, ${t.type}, ${t.id}, ${t.neighbourhoodId}, ${reason}, 1,
            now() + make_interval(hours => ${slaHours}))
    ON CONFLICT (content_type, content_id) WHERE status = 'open' DO UPDATE SET
      report_count = moderation_items.report_count + 1,
      top_reason = CASE WHEN EXCLUDED.due_at < moderation_items.due_at
                        THEN EXCLUDED.top_reason ELSE moderation_items.top_reason END,
      due_at = LEAST(moderation_items.due_at, EXCLUDED.due_at)
    RETURNING id`);
  return r.rows[0]!.id;
}

export async function insertReport(tx: Tx, row: typeof reports.$inferInsert) {
  await tx.insert(reports).values(row);
}

export async function userExists(tx: Tx, id: string): Promise<boolean> {
  const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, id));
  return Boolean(u);
}

export async function block(tx: Tx, blockerId: string, blockedId: string) {
  await tx.insert(userBlocks).values({ blockerId, blockedId }).onConflictDoNothing();
}

export async function unblock(tx: Tx, blockerId: string, blockedId: string) {
  await tx
    .delete(userBlocks)
    .where(and(eq(userBlocks.blockerId, blockerId), eq(userBlocks.blockedId, blockedId)));
}

export async function myBlocks(tx: Tx, blockerId: string) {
  return tx
    .select({ userId: userBlocks.blockedId, name: users.name, blockedAt: userBlocks.createdAt })
    .from(userBlocks)
    .leftJoin(users, eq(users.id, userBlocks.blockedId))
    .where(eq(userBlocks.blockerId, blockerId))
    .orderBy(desc(userBlocks.createdAt));
}

/** Reports on the user, their posts and their comments (one per reporter per thing). Staff mode. */
export async function reportsAgainst(tx: Tx, userId: string): Promise<number> {
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from reports r
    where (r.content_type = 'user' and r.content_id = ${userId})
       or (r.content_type = 'post' and r.content_id in (select id from posts where author_id = ${userId}))
       or (r.content_type = 'comment' and r.content_id in (select id from post_comments where author_id = ${userId}))`);
  return Number(rows.rows[0]?.n ?? 0);
}
