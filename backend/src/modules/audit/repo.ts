import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import type { ActorKind } from './rules.js';

type Local = { en: string; hi?: string };

export type Filters = {
  actor?: ActorKind | { id: string };
  actions?: ({ prefix: string } | { exact: string })[];
  /** Rows about these targets, or flags with this key. */
  targets?: { ids: string[]; idEnd?: string; flagKey?: string };
  from?: Date;
};

export type AuditRow = {
  id: string;
  at: Date;
  actor_id: string | null;
  actor_type: 'user' | 'admin' | 'system';
  actor_name: string | null;
  staff_role: string | null;
  is_rwa: boolean;
  action: string;
  target_type: string | null;
  target_id: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  ip: string | null;
};

const isTeam = sql`EXISTS (SELECT 1 FROM staff s WHERE s.user_id = a.actor_id)`;
const isRwa = sql`EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = a.actor_id AND cardinality(m.admin_roles) > 0)`;

function where(f: Filters): SQL {
  const parts: SQL[] = [sql`true`];
  if (f.actor === 'system') parts.push(sql`a.actor_type = 'system'`);
  else if (f.actor === 'team') parts.push(isTeam);
  else if (f.actor === 'rwa') parts.push(sql`${isRwa} AND NOT ${isTeam}`);
  else if (f.actor === 'resident')
    parts.push(sql`a.actor_type <> 'system' AND NOT ${isRwa} AND NOT ${isTeam}`);
  else if (f.actor) parts.push(sql`a.actor_id = ${f.actor.id}`);

  if (f.actions?.length)
    parts.push(
      sql`(${sql.join(
        f.actions.map((p) =>
          'prefix' in p
            ? sql`a.action LIKE ${p.prefix.replace(/[\\%_]/g, '\\$&') + '%'}`
            : sql`a.action = ${p.exact}`,
        ),
        sql` OR `,
      )})`,
    );

  if (f.targets) {
    const any: SQL[] = [sql`false`];
    if (f.targets.ids.length)
      any.push(
        sql`a.target_id IN (${sql.join(
          f.targets.ids.map((i) => sql`${i}`),
          sql`, `,
        )})`,
      );
    if (f.targets.idEnd) any.push(sql`a.target_id::text LIKE ${'%' + f.targets.idEnd}`);
    if (f.targets.flagKey)
      any.push(sql`(a.target_type = 'feature_flag' AND a.after->>'key' = ${f.targets.flagKey})`);
    parts.push(sql`(${sql.join(any, sql` OR `)})`);
  }
  if (f.from) parts.push(sql`a.at >= ${f.from.toISOString()}`);
  return sql.join(parts, sql` AND `);
}

export async function search(tx: Tx, f: Filters, limit: number, after?: { at: Date; id: string }) {
  const r = await tx.execute<AuditRow>(sql`
    SELECT a.id, a.at, a.actor_id, a.actor_type, u.name AS actor_name,
           (SELECT s.role FROM staff s WHERE s.user_id = a.actor_id) AS staff_role,
           ${isRwa} AS is_rwa,
           a.action, a.target_type, a.target_id, a.before, a.after, a.reason, host(a.ip) AS ip
    FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    WHERE ${where(f)}
      ${after ? sql`AND (a.at, a.id) < (${after.at.toISOString()}::timestamptz, ${after.id}::uuid)` : sql``}
    ORDER BY a.at DESC, a.id DESC
    LIMIT ${limit}`);
  return r.rows.map((x) => ({ ...x, at: new Date(x.at) }));
}

export async function count(tx: Tx, f: Filters) {
  const r = await tx.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM audit_log a WHERE ${where(f)}`,
  );
  return r.rows[0]?.n ?? 0;
}

const list = (ids: string[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Targets the console names by a person. */
export async function people(tx: Tx, ids: string[]) {
  if (ids.length === 0) return [];
  const r = await tx.execute<{
    id: string;
    name: string | null;
    user_id: string;
    neighbourhood_id: string | null;
  }>(sql`
    SELECT u.id, u.name, u.id AS user_id, NULL::uuid AS neighbourhood_id FROM users u WHERE u.id IN (${list(ids)})
    UNION ALL
    SELECT m.id, u.name, m.user_id, m.neighbourhood_id FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.id IN (${list(ids)})
    UNION ALL
    SELECT c.id, u.name, c.user_id, c.neighbourhood_id FROM rwa_claims c JOIN users u ON u.id = c.user_id
    WHERE c.id IN (${list(ids)})
    UNION ALL
    SELECT d.id, u.name, d.user_id, d.neighbourhood_id FROM verification_documents d JOIN users u ON u.id = d.user_id
    WHERE d.id IN (${list(ids)})`);
  return r.rows;
}

/** Posts, comments, notices and complaints: their colony, through a function only the team may use. */
export async function contentColonies(tx: Tx, ids: string[]) {
  if (ids.length === 0) return [];
  const r = await tx.execute<{ id: string; neighbourhood_id: string; number: number | null }>(
    sql`SELECT id, neighbourhood_id, number FROM audit_target_colonies(ARRAY[${list(ids)}]::uuid[])`,
  );
  return r.rows;
}

/** Names of colonies and cities. */
export async function placeNames(tx: Tx, ids: string[]) {
  if (ids.length === 0) return new Map<string, Local>();
  const r = await tx.execute<{ id: string; name: Local }>(sql`
    SELECT n.id, p.name FROM neighbourhoods n JOIN places p ON p.id = n.place_id WHERE n.id IN (${list(ids)})
    UNION ALL
    SELECT p.id, p.name FROM places p WHERE p.id IN (${list(ids)})`);
  return new Map(r.rows.map((x) => [x.id, x.name]));
}

/** "User, colony or ID": people and colonies whose name matches. */
export async function findByName(tx: Tx, q: string) {
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const r = await tx.execute<{ id: string }>(sql`
    SELECT id FROM (
      SELECT u.id FROM users u WHERE u.name ILIKE ${like}
      UNION ALL
      SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.name ILIKE ${like}
      UNION ALL
      SELECT n.id FROM neighbourhoods n JOIN places p ON p.id = n.place_id
      WHERE p.name->>'en' ILIKE ${like} OR p.name->>'hi' ILIKE ${like}
    ) x LIMIT 500`);
  return r.rows.map((x) => x.id);
}

/** CON-13 "Who": today's Padosi team, for the picker. */
export async function team(tx: Tx) {
  const r = await tx.execute<{ id: string; name: string | null; role: string }>(sql`
    SELECT s.user_id AS id, u.name, s.role FROM staff s JOIN users u ON u.id = s.user_id
    WHERE s.ended_at IS NULL ORDER BY u.name NULLS LAST`);
  return r.rows;
}
