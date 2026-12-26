import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import type { Category, CursorKey, Priority, Status } from './rules.js';

export type StoredFile = {
  upload_id: string;
  bucket: 'documents';
  object_key: string;
  content_type: string;
  size_bytes: number;
};

export type TicketRow = {
  id: string;
  neighbourhood_id: string;
  number: number;
  raised_by: string;
  category: Category;
  description: string;
  location_text: string | null;
  visibility: 'public' | 'private';
  priority: Priority;
  status: Status;
  photos: StoredFile[];
  assignee_name: string | null;
  assignee_role: string | null;
  sla_due_at: Date;
  seen_at: Date | null;
  resolved_at: Date | null;
  escalated_at: Date | null;
  affected_count: number;
  created_at: Date;
  raiser_name: string | null;
  raiser_flat: string | null;
  me_too: boolean;
};

export type EventRow = {
  id: string;
  kind: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_roles: string[] | null;
  status: string | null;
  note: string | null;
  assignee: string | null;
  photos: StoredFile[];
  created_at: Date;
};

const dates = <T extends Record<string, unknown>>(row: T, keys: string[]): T => {
  const out: Record<string, unknown> = { ...row };
  for (const k of keys) if (out[k] != null) out[k] = new Date(out[k] as string);
  return out as T;
};
const TICKET_DATES = ['sla_due_at', 'seen_at', 'resolved_at', 'escalated_at', 'created_at'];

/** The user's verified home in this colony, with RWA roles. null = not a verified member. */
export async function viewer(tx: Tx, userId: string, neighbourhoodId: string) {
  const r = await tx.execute<{ unit_id: string | null; admin_roles: string[] }>(sql`
    SELECT unit_id, admin_roles FROM memberships
    WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId} AND status = 'verified'
    LIMIT 1`);
  return r.rows[0] ?? null;
}

/** "#214": the next number in this colony. Serialised per colony by an advisory lock. */
export async function nextNumber(tx: Tx, neighbourhoodId: string): Promise<number> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'tickets:' + neighbourhoodId}, 0))`);
  const r = await tx.execute<{ n: number }>(sql`
    SELECT coalesce(max(number), 0)::int + 1 AS n FROM tickets WHERE neighbourhood_id = ${neighbourhoodId}`);
  return r.rows[0]!.n;
}

export async function insert(
  tx: Tx,
  t: {
    id: string;
    neighbourhoodId: string;
    number: number;
    raisedBy: string;
    unitId: string | null;
    category: Category;
    description: string;
    locationText: string | null;
    visibility: 'public' | 'private';
    priority: Priority;
    photos: StoredFile[];
    slaDueAt: Date;
    createdAt: Date;
  },
) {
  await tx.execute(sql`
    INSERT INTO tickets (id, neighbourhood_id, number, raised_by, unit_id, category, description, location_text,
                         visibility, priority, photos, sla_due_at, created_at)
    VALUES (${t.id}, ${t.neighbourhoodId}, ${t.number}, ${t.raisedBy}, ${t.unitId}, ${t.category},
            ${t.description}, ${t.locationText}, ${t.visibility}, ${t.priority}, ${JSON.stringify(t.photos)}::jsonb,
            ${t.slaDueAt}, ${t.createdAt})`);
}

export async function addEvent(
  tx: Tx,
  e: {
    id: string;
    ticketId: string;
    neighbourhoodId: string;
    kind: string;
    actorId: string | null;
    status?: string | null;
    note?: string | null;
    assignee?: string | null;
    photos?: StoredFile[];
  },
) {
  await tx.execute(sql`
    INSERT INTO ticket_events (id, ticket_id, neighbourhood_id, kind, actor_id, status, note, assignee, photos)
    VALUES (${e.id}, ${e.ticketId}, ${e.neighbourhoodId}, ${e.kind}, ${e.actorId}, ${e.status ?? null},
            ${e.note ?? null}, ${e.assignee ?? null}, ${JSON.stringify(e.photos ?? [])}::jsonb)`);
}

/** Complaints raised by this user in the last 24 hours. */
export async function countRecent(tx: Tx, userId: string) {
  const r = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM tickets WHERE raised_by = ${userId} AND created_at > now() - interval '24 hours'`);
  return r.rows[0]?.n ?? 0;
}

/** Residents see public complaints and their own; RWA admins see all. */
const visibleTo = (viewerId: string, admin: boolean): SQL =>
  admin ? sql`true` : sql`(t.visibility = 'public' OR t.raised_by = ${viewerId})`;

export async function similar(
  tx: Tx,
  o: {
    neighbourhoodId: string;
    category: Category;
    exceptId: string;
    viewerId: string;
    admin: boolean;
    hours: number;
  },
) {
  const r = await tx.execute<{ id: string; number: number; description: string }>(sql`
    SELECT t.id, t.number, t.description FROM tickets t
    WHERE t.neighbourhood_id = ${o.neighbourhoodId} AND t.category = ${o.category} AND t.id <> ${o.exceptId}
      AND t.status IN ('open', 'in_progress') AND t.created_at > now() - make_interval(hours => ${o.hours})
      AND ${visibleTo(o.viewerId, o.admin)}
    ORDER BY t.created_at DESC LIMIT 3`);
  return r.rows;
}

const SELECT_TICKET = (viewerId: string) => sql`
  t.id, t.neighbourhood_id, t.number, t.raised_by, t.category, t.description, t.location_text, t.visibility,
  t.priority, t.status, t.photos, t.assignee_name, t.assignee_role, t.sla_due_at, t.seen_at, t.resolved_at,
  t.escalated_at, t.affected_count, t.created_at,
  ru.name AS raiser_name, un.label AS raiser_flat,
  EXISTS (SELECT 1 FROM ticket_upvotes v WHERE v.ticket_id = t.id AND v.user_id = ${viewerId}) AS me_too`;
const JOIN_RAISER = sql`
  JOIN users ru ON ru.id = t.raised_by
  LEFT JOIN units un ON un.id = t.unit_id`;

export interface ListFilter {
  neighbourhoodId: string;
  viewerId: string;
  admin: boolean;
  mine: boolean;
  status?: 'open' | 'in_progress' | 'resolved';
  category?: Category;
  assignee?: string;
  sort: 'newest' | 'overdue';
  after?: CursorKey;
  limit: number;
}

const statusIs = (s: ListFilter['status']): SQL =>
  s === 'resolved' ? sql`t.status IN ('resolved', 'closed')` : sql`t.status = ${s}`;

function scopeWhere(f: ListFilter): SQL {
  return sql.join(
    [
      sql`t.neighbourhood_id = ${f.neighbourhoodId}`,
      visibleTo(f.viewerId, f.admin),
      f.mine ? sql`t.raised_by = ${f.viewerId}` : undefined,
      f.category ? sql`t.category = ${f.category}` : undefined,
      f.assignee ? sql`t.assignee_name = ${f.assignee}` : undefined,
    ].filter((x): x is SQL => x !== undefined),
    sql` AND `,
  );
}

export async function list(tx: Tx, f: ListFilter): Promise<TicketRow[]> {
  const overdue = f.sort === 'overdue';
  const cursor = f.after
    ? overdue
      ? sql`AND (t.sla_due_at, t.id) > (${f.after.at}, ${f.after.id}::uuid)`
      : sql`AND (t.created_at, t.id) < (${f.after.at}, ${f.after.id}::uuid)`
    : sql``;
  const order = overdue ? sql`t.sla_due_at ASC, t.id ASC` : sql`t.created_at DESC, t.id DESC`;
  const r = await tx.execute<TicketRow>(sql`
    SELECT ${SELECT_TICKET(f.viewerId)} FROM tickets t ${JOIN_RAISER}
    WHERE ${scopeWhere(f)} ${f.status ? sql`AND ${statusIs(f.status)}` : sql``} ${cursor}
    ORDER BY ${order} LIMIT ${f.limit}`);
  return r.rows.map((x) => dates(x, TICKET_DATES));
}

export async function counts(tx: Tx, f: ListFilter) {
  const r = await tx.execute<{ open: number; in_progress: number; resolved: number }>(sql`
    SELECT count(*) FILTER (WHERE t.status = 'open')::int AS open,
           count(*) FILTER (WHERE t.status = 'in_progress')::int AS in_progress,
           count(*) FILTER (WHERE t.status IN ('resolved', 'closed'))::int AS resolved
    FROM tickets t WHERE ${scopeWhere(f)}`);
  return r.rows[0] ?? { open: 0, in_progress: 0, resolved: 0 };
}

export async function assignees(tx: Tx, neighbourhoodId: string) {
  // Each name once, with the role it was last given.
  const r = await tx.execute<{ name: string; role: string | null }>(sql`
    SELECT name, role FROM (
      SELECT DISTINCT ON (assignee_name) assignee_name AS name, assignee_role AS role, updated_at
      FROM tickets
      WHERE neighbourhood_id = ${neighbourhoodId} AND assignee_name IS NOT NULL
      ORDER BY assignee_name, updated_at DESC
    ) a ORDER BY updated_at DESC LIMIT 50`);
  return r.rows;
}

/** A complaint with its raiser, as this viewer sees it. Locked when `lock`. */
export async function get(
  tx: Tx,
  id: string,
  viewerId: string,
  lock = false,
): Promise<TicketRow | undefined> {
  const r = await tx.execute<TicketRow>(sql`
    SELECT ${SELECT_TICKET(viewerId)} FROM tickets t ${JOIN_RAISER}
    WHERE t.id = ${id} ${lock ? sql`FOR UPDATE OF t` : sql``}`);
  const row = r.rows[0];
  return row ? dates(row, TICKET_DATES) : undefined;
}

export async function events(tx: Tx, ticketId: string, neighbourhoodId: string): Promise<EventRow[]> {
  const r = await tx.execute<EventRow>(sql`
    SELECT e.id, e.kind, e.actor_id, u.name AS actor_name, m.admin_roles AS actor_roles, e.status, e.note,
           e.assignee, e.photos, e.created_at
    FROM ticket_events e
    LEFT JOIN users u ON u.id = e.actor_id
    LEFT JOIN LATERAL (
      SELECT admin_roles FROM memberships
      WHERE user_id = e.actor_id AND neighbourhood_id = ${neighbourhoodId}
      ORDER BY (status = 'verified') DESC, verified_at DESC NULLS LAST LIMIT 1) m ON true
    WHERE e.ticket_id = ${ticketId}
    ORDER BY e.created_at, e.id`);
  return r.rows.map((x) => dates(x, ['created_at']));
}

export async function markSeen(tx: Tx, id: string) {
  const r = await tx.execute(sql`UPDATE tickets SET seen_at = now() WHERE id = ${id} AND seen_at IS NULL`);
  return (r.rowCount ?? 0) > 0;
}

export async function update(
  tx: Tx,
  id: string,
  s: {
    status?: Status;
    assigneeName?: string | null;
    assigneeRole?: string | null;
    priority?: Priority;
    slaDueAt?: Date;
    resolvedAt?: Date | null;
    closedAt?: Date | null;
    escalatedAt?: Date | null;
    reopen?: boolean;
  },
) {
  const sets: SQL[] = [];
  if (s.status !== undefined) sets.push(sql`status = ${s.status}`);
  if (s.assigneeName !== undefined) sets.push(sql`assignee_name = ${s.assigneeName}`);
  if (s.assigneeRole !== undefined) sets.push(sql`assignee_role = ${s.assigneeRole}`);
  if (s.priority !== undefined) sets.push(sql`priority = ${s.priority}`);
  if (s.slaDueAt !== undefined) sets.push(sql`sla_due_at = ${s.slaDueAt}`);
  if (s.resolvedAt !== undefined) sets.push(sql`resolved_at = ${s.resolvedAt}`);
  if (s.closedAt !== undefined) sets.push(sql`closed_at = ${s.closedAt}`);
  if (s.escalatedAt !== undefined) sets.push(sql`escalated_at = ${s.escalatedAt}`);
  if (s.reopen) sets.push(sql`reopen_count = reopen_count + 1`);
  if (sets.length === 0) return;
  await tx.execute(sql`UPDATE tickets SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`);
}

/** "Me too" on or off; returns the new count. */
export async function setUpvote(
  tx: Tx,
  t: { id: string; neighbourhoodId: string },
  userId: string,
  on: boolean,
) {
  if (on)
    await tx.execute(sql`
      INSERT INTO ticket_upvotes (ticket_id, user_id, neighbourhood_id)
      VALUES (${t.id}, ${userId}, ${t.neighbourhoodId}) ON CONFLICT DO NOTHING`);
  else await tx.execute(sql`DELETE FROM ticket_upvotes WHERE ticket_id = ${t.id} AND user_id = ${userId}`);
  const r = await tx.execute<{ n: number }>(sql`
    UPDATE tickets SET affected_count = 1 + (SELECT count(*) FROM ticket_upvotes WHERE ticket_id = ${t.id})
    WHERE id = ${t.id} RETURNING affected_count AS n`);
  return r.rows[0]!.n;
}

/** Who hears about updates: the raiser and everyone who said "Me too". */
export async function followers(tx: Tx, ticketId: string) {
  const r = await tx.execute<{ user_id: string }>(sql`
    SELECT raised_by AS user_id FROM tickets WHERE id = ${ticketId}
    UNION SELECT user_id FROM ticket_upvotes WHERE ticket_id = ${ticketId}`);
  return r.rows.map((x) => x.user_id);
}

export async function report(tx: Tx, neighbourhoodId: string, from: Date, to: Date) {
  const r = await tx.execute<{
    category: Category;
    total: number;
    open: number;
    resolved: number;
    timed: number;
    hours: number | null;
  }>(
    sql`
    SELECT category, count(*)::int AS total,
           count(*) FILTER (WHERE status IN ('open', 'in_progress'))::int AS open,
           count(*) FILTER (WHERE status IN ('resolved', 'closed'))::int AS resolved,
           count(*) FILTER (WHERE resolved_at IS NOT NULL)::int AS timed,
           sum(extract(epoch FROM resolved_at - created_at) / 3600)
             FILTER (WHERE resolved_at IS NOT NULL)::float AS hours
    FROM tickets
    WHERE neighbourhood_id = ${neighbourhoodId} AND created_at >= ${from} AND created_at < ${to}
    GROUP BY category ORDER BY count(*) DESC, category`,
  );
  return r.rows;
}

/** Dashboard card: open (incl. in progress) and overdue. */
export async function dashboardCounts(tx: Tx, neighbourhoodId: string) {
  const r = await tx.execute<{ open: number; overdue: number }>(sql`
    SELECT count(*)::int AS open, count(*) FILTER (WHERE sla_due_at < now())::int AS overdue
    FROM tickets WHERE neighbourhood_id = ${neighbourhoodId} AND status IN ('open', 'in_progress')`);
  return r.rows[0] ?? { open: 0, overdue: 0 };
}

// ---------------------------------------------------------------- jobs (staff mode)

export async function overdueToEscalate(tx: Tx, limit: number) {
  const r = await tx.execute<{
    id: string;
    neighbourhood_id: string;
    number: number;
    category: Category;
    raised_by: string;
  }>(sql`
    SELECT t.id, t.neighbourhood_id, t.number, t.category, t.raised_by FROM tickets t
    JOIN neighbourhoods n ON n.id = t.neighbourhood_id AND n.status IN ('pilot', 'live')
    WHERE t.status IN ('open', 'in_progress') AND t.escalated_at IS NULL AND t.sla_due_at < now()
    ORDER BY t.sla_due_at LIMIT ${limit}
    FOR UPDATE OF t SKIP LOCKED`);
  return r.rows;
}

/** Whom an escalation goes to: the President; without one, the Secretary; else every admin. */
export async function escalationTarget(tx: Tx, neighbourhoodId: string) {
  const r = await tx.execute<{ user_id: string; name: string | null; admin_roles: string[] }>(sql`
    SELECT m.user_id, u.name, m.admin_roles FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.neighbourhood_id = ${neighbourhoodId} AND m.status = 'verified' AND cardinality(m.admin_roles) > 0`);
  const rows = r.rows;
  for (const role of ['president', 'secretary'])
    if (rows.some((x) => x.admin_roles.includes(role)))
      return { role, people: rows.filter((x) => x.admin_roles.includes(role)) };
  return { role: null, people: rows };
}

export async function resolvedToClose(tx: Tx, hours: number, limit: number) {
  const r = await tx.execute<{
    id: string;
    neighbourhood_id: string;
    raised_by: string;
    created_at: string;
  }>(sql`
    SELECT id, neighbourhood_id, raised_by, created_at FROM tickets
    WHERE status = 'resolved' AND resolved_at < now() - make_interval(hours => ${hours})
    ORDER BY resolved_at LIMIT ${limit}
    FOR UPDATE SKIP LOCKED`);
  return r.rows;
}
