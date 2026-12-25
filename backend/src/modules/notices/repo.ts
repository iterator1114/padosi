import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DbOrTx, Tx } from '@/platform/db/client.js';
import {
  type LocalText,
  type NoticeCategory,
  type NoticePriority,
  type NoticeScope,
  noticeReads,
  notices,
  type NoticeAttachment,
} from '@/platform/db/schema.js';

/** Only this module writes these tables. Reads memberships, units and places of the colony. */

export type NoticeRow = typeof notices.$inferSelect;
export type NewNotice = typeof notices.$inferInsert;

/** A uuid[] literal. Ids come from validated input or the database, so they are always plain uuids. */
const uuidArray = (ids: readonly string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;

/**
 * Which verified memberships (alias m, joined to units as u) a notice goes to.
 * "Owners only" means people who joined as owner; family members and tenants are left out.
 */
export function audienceSql(scope: NoticeScope, blockIds: readonly string[]): SQL {
  switch (scope) {
    case 'all':
      return sql`true`;
    case 'blocks':
      return sql`u.block_place_id = ANY (${uuidArray(blockIds)})`;
    case 'owners':
      return sql`m.role = 'owner'`;
    case 'tenants':
      return sql`m.role = 'tenant'`;
  }
}

/** The user's verified homes in this colony (usually one). RLS: own rows. */
export async function myHomes(tx: Tx, userId: string, neighbourhoodId: string) {
  const r = await tx.execute<{
    unit_id: string | null;
    block_id: string | null;
    role: string;
    admin_roles: string[];
  }>(sql`
    SELECT m.unit_id, u.block_place_id AS block_id, m.role, m.admin_roles
    FROM memberships m LEFT JOIN units u ON u.id = m.unit_id
    WHERE m.user_id = ${userId} AND m.neighbourhood_id = ${neighbourhoodId} AND m.status = 'verified'
    ORDER BY m.verified_at NULLS LAST`);
  return r.rows;
}

/** Block ids that really are blocks of this colony. */
export async function colonyBlockIds(db: DbOrTx, neighbourhoodId: string, ids: readonly string[]) {
  if (ids.length === 0) return [];
  const r = await db.execute<{ id: string }>(sql`
    SELECT p.id FROM places p JOIN neighbourhoods n ON p.parent_id = n.place_id
    WHERE n.id = ${neighbourhoodId} AND p.level = 'block' AND p.id = ANY (${uuidArray(ids)})`);
  return r.rows.map((x) => x.id);
}

export async function colonyName(db: DbOrTx, neighbourhoodId: string): Promise<LocalText | null> {
  const r = await db.execute<{ name: LocalText }>(sql`
    SELECT p.name FROM neighbourhoods n JOIN places p ON p.id = n.place_id WHERE n.id = ${neighbourhoodId}`);
  return r.rows[0]?.name ?? null;
}

/** Homes and people an audience reaches right now. RLS: scope to the colony. */
export async function reach(
  tx: Tx,
  neighbourhoodId: string,
  scope: NoticeScope,
  blockIds: readonly string[],
) {
  const r = await tx.execute<{ families: number; people: number }>(sql`
    SELECT count(DISTINCT m.unit_id)::int AS families, count(DISTINCT m.user_id)::int AS people
    FROM memberships m JOIN units u ON u.id = m.unit_id
    WHERE m.neighbourhood_id = ${neighbourhoodId} AND m.status = 'verified' AND ${audienceSql(scope, blockIds)}`);
  return r.rows[0] ?? { families: 0, people: 0 };
}

/** Fixes the homes a notice was sent to. Returns how many. */
export async function snapshotRecipients(tx: Tx, n: NoticeRow): Promise<number> {
  const r = await tx.execute(sql`
    INSERT INTO notice_recipients (notice_id, neighbourhood_id, unit_id, block_place_id)
    SELECT DISTINCT ${n.id}::uuid, ${n.neighbourhoodId}::uuid, u.id, u.block_place_id
    FROM memberships m JOIN units u ON u.id = m.unit_id
    WHERE m.neighbourhood_id = ${n.neighbourhoodId} AND m.status = 'verified'
      AND ${audienceSql(n.audienceScope, n.audienceBlockIds)}
    ON CONFLICT DO NOTHING`);
  return r.rowCount ?? 0;
}

/** Everyone a notice goes to now, except its author. Staff mode (worker). */
export async function audienceUserIds(tx: Tx, n: NoticeRow): Promise<string[]> {
  const r = await tx.execute<{ user_id: string }>(sql`
    SELECT DISTINCT m.user_id FROM memberships m JOIN units u ON u.id = m.unit_id
    WHERE m.neighbourhood_id = ${n.neighbourhoodId} AND m.status = 'verified'
      AND m.user_id <> ${n.authorId} AND ${audienceSql(n.audienceScope, n.audienceBlockIds)}`);
  return r.rows.map((x) => x.user_id);
}

export async function insert(tx: Tx, row: NewNotice) {
  const [n] = await tx.insert(notices).values(row).returning();
  return n!;
}

export async function get(db: DbOrTx, id: string) {
  const [n] = await db
    .select()
    .from(notices)
    .where(and(eq(notices.id, id), sql`${notices.deletedAt} IS NULL`))
    .limit(1);
  return n;
}

export async function getForUpdate(tx: Tx, id: string) {
  const [n] = await tx
    .select()
    .from(notices)
    .where(and(eq(notices.id, id), sql`${notices.deletedAt} IS NULL`))
    .for('update');
  return n;
}

export async function update(tx: Tx, id: string, set: Partial<NewNotice>) {
  const [n] = await tx.update(notices).set(set).where(eq(notices.id, id)).returning();
  return n!;
}

export async function markRead(tx: Tx, n: NoticeRow, userId: string, unitId: string | null) {
  await tx
    .insert(noticeReads)
    .values({ noticeId: n.id, userId, neighbourhoodId: n.neighbourhoodId, unitId })
    .onConflictDoNothing();
}

export async function hasRead(tx: Tx, noticeId: string, userId: string) {
  const [r] = await tx
    .select({ one: sql`1` })
    .from(noticeReads)
    .where(and(eq(noticeReads.noticeId, noticeId), eq(noticeReads.userId, userId)))
    .limit(1);
  return Boolean(r);
}

export async function isRecipient(tx: Tx, noticeId: string, unitId: string) {
  const r = await tx.execute(sql`
    SELECT 1 FROM notice_recipients WHERE notice_id = ${noticeId} AND unit_id = ${unitId}`);
  return (r.rowCount ?? 0) > 0;
}

/** Homes sent to, and homes where someone read it. */
export async function stats(tx: Tx, noticeId: string) {
  const r = await tx.execute<{ total: number; read: number }>(sql`
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM notice_reads r WHERE r.notice_id = x.notice_id AND r.unit_id = x.unit_id))::int AS read
    FROM notice_recipients x WHERE x.notice_id = ${noticeId}`);
  return r.rows[0] ?? { total: 0, read: 0 };
}

export async function byBlock(tx: Tx, noticeId: string) {
  const r = await tx.execute<{
    block_id: string | null;
    block: LocalText | null;
    total: number;
    read: number;
  }>(sql`
    SELECT x.block_place_id AS block_id, p.name AS block, count(*)::int AS total,
      count(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM notice_reads r WHERE r.notice_id = x.notice_id AND r.unit_id = x.unit_id))::int AS read
    FROM notice_recipients x LEFT JOIN places p ON p.id = x.block_place_id
    WHERE x.notice_id = ${noticeId}
    GROUP BY x.block_place_id, p.name`);
  return r.rows;
}

/** Homes nobody has read it in, with one resident's name (the owner if there is one). */
export async function unreadHomes(tx: Tx, noticeId: string, limit: number) {
  const r = await tx.execute<{
    unit_id: string;
    unit_label: string;
    block: LocalText | null;
    name: string | null;
  }>(sql`
    SELECT x.unit_id, u.label AS unit_label, p.name AS block,
      (SELECT us.name FROM memberships m JOIN users us ON us.id = m.user_id
        WHERE m.unit_id = x.unit_id AND m.status = 'verified'
        ORDER BY (m.role = 'owner') DESC, m.verified_at NULLS LAST LIMIT 1) AS name
    FROM notice_recipients x
      JOIN units u ON u.id = x.unit_id
      LEFT JOIN places p ON p.id = x.block_place_id
    WHERE x.notice_id = ${noticeId}
      AND NOT EXISTS (SELECT 1 FROM notice_reads r WHERE r.notice_id = x.notice_id AND r.unit_id = x.unit_id)
    ORDER BY p.name->>'en' NULLS LAST, u.label
    LIMIT ${limit}`);
  return r.rows;
}

/** App reminder: everyone living in a home that has not read it, except the author. Staff mode. */
export async function unreadUserIds(tx: Tx, n: NoticeRow): Promise<string[]> {
  const r = await tx.execute<{ user_id: string }>(sql`
    SELECT DISTINCT m.user_id FROM notice_recipients x
      JOIN memberships m ON m.unit_id = x.unit_id AND m.status = 'verified'
    WHERE x.notice_id = ${n.id} AND m.user_id <> ${n.authorId}
      AND NOT EXISTS (SELECT 1 FROM notice_reads r WHERE r.notice_id = x.notice_id AND r.unit_id = x.unit_id)`);
  return r.rows.map((x) => x.user_id);
}

export type SmsTarget = { user_id: string; phone_enc: Buffer; locale: string };

/**
 * Urgent SMS: one person per home that has not read it (the owner first), who has not had this
 * SMS yet and has not turned notices off. Staff mode.
 */
export async function smsTargets(tx: Tx, n: NoticeRow): Promise<SmsTarget[]> {
  const r = await tx.execute<SmsTarget>(sql`
    SELECT DISTINCT ON (x.unit_id) us.id AS user_id, us.phone_enc, us.locale
    FROM notice_recipients x
      JOIN memberships m ON m.unit_id = x.unit_id AND m.status = 'verified'
      JOIN users us ON us.id = m.user_id AND us.deleted_at IS NULL AND us.status = 'active'
    WHERE x.notice_id = ${n.id} AND m.user_id <> ${n.authorId}
      AND NOT EXISTS (SELECT 1 FROM notice_reads r WHERE r.notice_id = x.notice_id AND r.unit_id = x.unit_id)
      AND NOT EXISTS (SELECT 1 FROM sms_messages s WHERE s.notice_id = x.notice_id AND s.user_id = m.user_id)
      AND COALESCE((SELECT (p.categories->>'notices')::boolean FROM notification_prefs p
                    WHERE p.user_id = m.user_id), true)
    ORDER BY x.unit_id, (m.role = 'owner') DESC, m.verified_at NULLS LAST, m.user_id`);
  return r.rows;
}

// ---------------------------------------------------------------- lists

export type FeedRow = {
  id: string;
  title: string;
  priority: NoticePriority;
  category: NoticeCategory;
  pinned: boolean;
  published_at: Date | string;
  read: boolean;
  total: number;
  read_units: number;
};

/** Who may see a notice in the residents' list: everyone for an admin, else by their homes. */
export interface Viewer {
  userId: string;
  admin: boolean;
  blockIds: string[];
  owner: boolean;
  tenant: boolean;
}

const visibleTo = (v: Viewer): SQL =>
  v.admin
    ? sql`true`
    : sql`(n.audience_scope = 'all'
        OR (n.audience_scope = 'blocks' AND n.audience_block_ids && ${uuidArray(v.blockIds)})
        OR (n.audience_scope = 'owners' AND ${v.owner})
        OR (n.audience_scope = 'tenants' AND ${v.tenant}))`;

const statsCols = sql`
  (SELECT count(*) FROM notice_recipients x WHERE x.notice_id = n.id)::int AS total,
  (SELECT count(*) FROM notice_recipients x WHERE x.notice_id = n.id AND EXISTS (
    SELECT 1 FROM notice_reads r WHERE r.notice_id = x.notice_id AND r.unit_id = x.unit_id))::int AS read_units`;

/** Live, published notices this viewer may see. `pinned` true = the pinned block; false = the rest. */
export async function feed(
  tx: Tx,
  neighbourhoodId: string,
  v: Viewer,
  opts: {
    pinned: boolean;
    priority?: NoticePriority | undefined;
    category?: NoticeCategory | undefined;
    after?: { at: string; id: string } | undefined;
    limit: number;
  },
) {
  const r = await tx.execute<FeedRow>(sql`
    SELECT n.id, n.title, n.priority, n.category, n.pinned, n.published_at,
      EXISTS (SELECT 1 FROM notice_reads r WHERE r.notice_id = n.id AND r.user_id = ${v.userId}) AS read,
      ${statsCols}
    FROM notices n
    WHERE n.neighbourhood_id = ${neighbourhoodId} AND n.status = 'published' AND n.deleted_at IS NULL
      AND (n.expires_at IS NULL OR n.expires_at > now())
      AND n.pinned = ${opts.pinned}
      AND ${visibleTo(v)}
      ${opts.priority ? sql`AND n.priority = ${opts.priority}` : sql``}
      ${opts.category ? sql`AND n.category = ${opts.category}` : sql``}
      ${opts.after ? sql`AND (n.published_at, n.id) < (${opts.after.at}::timestamptz, ${opts.after.id}::uuid)` : sql``}
    ORDER BY n.published_at DESC, n.id DESC
    LIMIT ${opts.limit}`);
  return r.rows;
}

export type AdminRow = FeedRow & {
  status: 'draft' | 'published';
  expires_at: Date | string | null;
  updated_at: Date | string;
  sort_at: Date | string;
};

/** Every notice of the colony for its admins (RWA-07), drafts included. */
export async function adminList(
  tx: Tx,
  neighbourhoodId: string,
  opts: {
    status?: 'draft' | 'published' | undefined;
    after?: { at: string; id: string } | undefined;
    limit: number;
  },
) {
  const r = await tx.execute<AdminRow>(sql`
    SELECT n.id, n.title, n.priority, n.category, n.pinned, n.status, n.published_at, n.expires_at,
      n.updated_at, coalesce(n.published_at, n.updated_at) AS sort_at, false AS read,
      ${statsCols}
    FROM notices n
    WHERE n.neighbourhood_id = ${neighbourhoodId} AND n.deleted_at IS NULL
      ${opts.status ? sql`AND n.status = ${opts.status}` : sql``}
      ${opts.after ? sql`AND (coalesce(n.published_at, n.updated_at), n.id) < (${opts.after.at}::timestamptz, ${opts.after.id}::uuid)` : sql``}
    ORDER BY coalesce(n.published_at, n.updated_at) DESC, n.id DESC
    LIMIT ${opts.limit}`);
  return r.rows;
}

/** The newest sent notice, for the dashboard card. */
export async function latest(tx: Tx, neighbourhoodId: string) {
  const r = await tx.execute<
    { id: string; title: string; priority: NoticePriority; published_at: Date | string } & {
      total: number;
      read_units: number;
    }
  >(sql`
    SELECT n.id, n.title, n.priority, n.published_at, ${statsCols}
    FROM notices n
    WHERE n.neighbourhood_id = ${neighbourhoodId} AND n.status = 'published' AND n.deleted_at IS NULL
    ORDER BY n.published_at DESC, n.id DESC LIMIT 1`);
  return r.rows[0] ?? null;
}

export type { NoticeAttachment };
