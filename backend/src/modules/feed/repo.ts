import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import {
  type LocalText,
  type PostCategory,
  postComments,
  type PostFile,
  postReactions,
  posts,
  type ReactionType,
} from '@/platform/db/schema.js';
import type { CursorKey } from './rules.js';

/** Only this module writes posts, comments and reactions. Reads memberships, units, places, users, blocks. */

export type PostRow = typeof posts.$inferSelect;
export type CommentRow = typeof postComments.$inferSelect;

/** Hides people blocked by the viewer, and people who blocked the viewer (alias of the author column). */
function notBlocked(viewerId: string, authorColumn: SQL): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM user_blocks b
    WHERE (b.blocker_id = ${viewerId} AND b.blocked_id = ${authorColumn})
       OR (b.blocked_id = ${viewerId} AND b.blocker_id = ${authorColumn}))`;
}

/** The author's name, block and RWA roles in the colony of the row (alias x with author_id, neighbourhood_id). */
const AUTHOR = sql`
  LEFT JOIN users au ON au.id = x.author_id
  LEFT JOIN LATERAL (
    SELECT bp.name AS block, m.admin_roles, m.status <> 'verified' AS former
    FROM memberships m
    LEFT JOIN units un ON un.id = m.unit_id
    LEFT JOIN places bp ON bp.id = un.block_place_id
    WHERE m.user_id = x.author_id AND m.neighbourhood_id = x.neighbourhood_id
    ORDER BY (m.status = 'verified') DESC, m.verified_at DESC NULLS LAST
    LIMIT 1) am ON true`;

export type AuthorCols = {
  author_name: string | null;
  author_block: LocalText | null;
  author_roles: string[] | null;
  /** The author's home here has ended (moved out or removed): "Former resident". */
  author_former: boolean | null;
};

export type FeedRow = AuthorCols & {
  id: string;
  neighbourhood_id: string;
  author_id: string;
  category: PostCategory;
  body: string;
  media: PostFile[];
  voice: PostFile | null;
  helpful_count: number;
  thanks_count: number;
  comment_count: number;
  edited_at: Date | null;
  created_at: Date;
  my_reaction: ReactionType | null;
};

/** The viewer's verified homes in this colony. RLS: own rows. */
export async function myHomes(tx: Tx, userId: string, neighbourhoodId: string) {
  const r = await tx.execute<{ admin_roles: string[]; verified_at: Date | null }>(sql`
    SELECT admin_roles, verified_at FROM memberships
    WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId} AND status = 'verified'`);
  return r.rows.map((h) => ({ ...h, verified_at: h.verified_at ? new Date(h.verified_at) : null }));
}

/** Active posts of the colony, newest first, without blocked people. */
export async function feed(
  tx: Tx,
  neighbourhoodId: string,
  viewerId: string,
  opts: { category?: PostCategory; after?: CursorKey; limit: number },
): Promise<FeedRow[]> {
  const r = await tx.execute<FeedRow>(sql`
    SELECT ${withViewer(viewerId)}
    FROM posts x ${AUTHOR}
    WHERE x.neighbourhood_id = ${neighbourhoodId} AND x.status = 'active'
      AND ${notBlocked(viewerId, sql`x.author_id`)}
      ${opts.category ? sql`AND x.category = ${opts.category}` : sql``}
      ${opts.after ? sql`AND (x.created_at, x.id) < (${opts.after.at.toISOString()}::timestamptz, ${opts.after.id}::uuid)` : sql``}
    ORDER BY x.created_at DESC, x.id DESC
    LIMIT ${opts.limit}`);
  return r.rows.map(fixDates);
}

/** One post with author and the viewer's reaction, or undefined. Includes hidden and removed ones. */
export async function getView(
  tx: Tx,
  id: string,
  viewerId: string,
): Promise<(FeedRow & { status: string }) | undefined> {
  const r = await tx.execute<FeedRow & { status: string }>(sql`
    SELECT ${withViewer(viewerId)}, x.status
    FROM posts x ${AUTHOR}
    WHERE x.id = ${id}`);
  const row = r.rows[0];
  return row ? { ...fixDates(row), status: row.status } : undefined;
}

export async function isBlockedBetween(tx: Tx, a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const r = await tx.execute<{ yes: boolean }>(sql`SELECT NOT ${notBlocked(a, sql`${b}::uuid`)} AS yes`);
  return Boolean(r.rows[0]?.yes);
}

export async function get(tx: Tx, id: string): Promise<PostRow | undefined> {
  const [row] = await tx.select().from(posts).where(eq(posts.id, id));
  return row;
}

export async function insert(tx: Tx, row: typeof posts.$inferInsert) {
  await tx.insert(posts).values(row);
}

export async function update(tx: Tx, id: string, changes: Partial<typeof posts.$inferInsert>) {
  await tx.update(posts).set(changes).where(eq(posts.id, id));
}

/** Posts (or comments) this user wrote in the last 24 hours, deleted ones too. */
export async function countRecent(tx: Tx, kind: 'post' | 'comment', userId: string): Promise<number> {
  const table = kind === 'post' ? sql`posts` : sql`post_comments`;
  const r = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM ${table}
    WHERE author_id = ${userId} AND created_at > now() - interval '24 hours'`);
  return r.rows[0]?.n ?? 0;
}

// ---------------------------------------------------------------- comments

export type CommentViewRow = AuthorCols & {
  id: string;
  post_id: string;
  author_id: string;
  parent_id: string | null;
  body: string;
  created_at: Date;
};

const COMMENT_COLS = sql`x.id, x.post_id, x.author_id, x.parent_id, x.body, x.created_at,
  au.name AS author_name, am.block AS author_block, am.admin_roles AS author_roles, am.former AS author_former`;

/** Top-level comments, oldest first, after the cursor. */
export async function topComments(
  tx: Tx,
  postId: string,
  viewerId: string,
  after: CursorKey | undefined,
  limit: number,
): Promise<CommentViewRow[]> {
  const r = await tx.execute<CommentViewRow>(sql`
    SELECT ${COMMENT_COLS} FROM post_comments x ${AUTHOR}
    WHERE x.post_id = ${postId} AND x.parent_id IS NULL AND x.status = 'active'
      AND ${notBlocked(viewerId, sql`x.author_id`)}
      ${after ? sql`AND (x.created_at, x.id) > (${after.at.toISOString()}::timestamptz, ${after.id}::uuid)` : sql``}
    ORDER BY x.created_at, x.id
    LIMIT ${limit}`);
  return r.rows.map(fixDates);
}

/** Replies under these comments, oldest first, at most `perParent` each. */
export async function replies(
  tx: Tx,
  parentIds: readonly string[],
  viewerId: string,
  perParent: number,
): Promise<CommentViewRow[]> {
  if (parentIds.length === 0) return [];
  const r = await tx.execute<CommentViewRow>(sql`
    SELECT * FROM (
      SELECT ${COMMENT_COLS}, row_number() OVER (PARTITION BY x.parent_id ORDER BY x.created_at, x.id) AS n
      FROM post_comments x ${AUTHOR}
      WHERE x.parent_id = ANY (${`{${parentIds.join(',')}}`}::uuid[]) AND x.status = 'active'
        AND ${notBlocked(viewerId, sql`x.author_id`)}) t
    WHERE n <= ${perParent}
    ORDER BY created_at, id`);
  return r.rows.map(fixDates);
}

export async function getComment(tx: Tx, id: string, forUpdate = false): Promise<CommentRow | undefined> {
  const q = tx.select().from(postComments).where(eq(postComments.id, id));
  const [row] = forUpdate ? await q.for('update') : await q;
  return row;
}

export async function insertComment(tx: Tx, row: typeof postComments.$inferInsert) {
  await tx.insert(postComments).values(row);
}

export async function removeComment(tx: Tx, id: string, by: string) {
  await tx.update(postComments).set({ status: 'removed', removedBy: by }).where(eq(postComments.id, id));
}

/** Keeps posts.comment_count right; returns the new count. */
export async function recountComments(tx: Tx, postId: string): Promise<number> {
  const r = await tx.execute<{ comment_count: number }>(sql`
    UPDATE posts SET comment_count = (
      SELECT count(*) FROM post_comments c
      WHERE c.post_id = ${postId} AND c.status = 'active'
        AND (c.parent_id IS NULL OR EXISTS (
          SELECT 1 FROM post_comments p WHERE p.id = c.parent_id AND p.status = 'active')))
    WHERE id = ${postId} RETURNING comment_count`);
  return r.rows[0]?.comment_count ?? 0;
}

// ---------------------------------------------------------------- reactions

export async function setReaction(
  tx: Tx,
  post: Pick<PostRow, 'id' | 'neighbourhoodId'>,
  userId: string,
  type: ReactionType,
) {
  await tx
    .insert(postReactions)
    .values({ postId: post.id, userId, neighbourhoodId: post.neighbourhoodId, type })
    .onConflictDoUpdate({ target: [postReactions.postId, postReactions.userId], set: { type } });
}

export async function deleteReaction(tx: Tx, postId: string, userId: string) {
  await tx
    .delete(postReactions)
    .where(and(eq(postReactions.postId, postId), eq(postReactions.userId, userId)));
}

/** Keeps the two counters right; returns them with the user's reaction. */
export async function recountReactions(tx: Tx, postId: string, userId: string) {
  const r = await tx.execute<{
    helpful_count: number;
    thanks_count: number;
    my_reaction: ReactionType | null;
  }>(sql`
    WITH c AS (
      UPDATE posts SET
        helpful_count = (SELECT count(*) FROM post_reactions WHERE post_id = ${postId} AND type = 'helpful'),
        thanks_count = (SELECT count(*) FROM post_reactions WHERE post_id = ${postId} AND type = 'thanks')
      WHERE id = ${postId} RETURNING helpful_count, thanks_count)
    SELECT c.helpful_count, c.thanks_count,
      (SELECT type FROM post_reactions WHERE post_id = ${postId} AND user_id = ${userId}) AS my_reaction
    FROM c`);
  return r.rows[0] ?? { helpful_count: 0, thanks_count: 0, my_reaction: null };
}

// ---------------------------------------------------------------- worker

/** Who to tell about a new comment: the post's author, and for a reply the comment it answers. */
export async function commentContext(tx: Tx, commentId: string) {
  const r = await tx.execute<{
    post_id: string;
    commenter_id: string;
    commenter_name: string | null;
    post_author_id: string;
    parent_id: string | null;
    parent_author_id: string | null;
  }>(sql`
    SELECT c.post_id, c.author_id AS commenter_id, u.name AS commenter_name,
           p.author_id AS post_author_id, c.parent_id, pc.author_id AS parent_author_id
    FROM post_comments c
    JOIN posts p ON p.id = c.post_id AND p.status = 'active'
    JOIN users u ON u.id = c.author_id
    LEFT JOIN post_comments pc ON pc.id = c.parent_id
    WHERE c.id = ${commentId} AND c.status = 'active'`);
  return r.rows[0];
}

function withViewer(viewerId: string): SQL {
  return sql`
  x.id, x.neighbourhood_id, x.author_id, x.category, x.body, x.media, x.voice,
  x.helpful_count, x.thanks_count, x.comment_count, x.edited_at, x.created_at,
  au.name AS author_name, am.block AS author_block, am.admin_roles AS author_roles, am.former AS author_former,
  (SELECT r.type FROM post_reactions r WHERE r.post_id = x.id AND r.user_id = ${viewerId}) AS my_reaction`;
}

/** Raw rows give timestamps as strings. */
function fixDates<T extends { created_at: Date; edited_at?: Date | null }>(row: T): T {
  return {
    ...row,
    created_at: new Date(row.created_at),
    ...('edited_at' in row ? { edited_at: row.edited_at ? new Date(row.edited_at) : null } : {}),
  };
}
