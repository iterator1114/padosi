import { sql } from 'drizzle-orm';
import type { Db, Tx } from '@/platform/db/client.js';

type Local = { en: string; hi?: string };

export type DefRow = { key: string; description: Local; locked: boolean; created_at: Date };
export type RuleRow = {
  key: string;
  scope: string;
  scope_id: string;
  enabled: boolean;
  updated_at: Date;
  updated_by: string | null;
};

export async function defs(db: Db | Tx) {
  const r = await db.execute<DefRow>(
    sql`SELECT key, description, locked, created_at FROM feature_flag_defs ORDER BY created_at, key`,
  );
  return r.rows.map((x) => ({ ...x, created_at: new Date(x.created_at) }));
}

export async function def(tx: Tx, key: string) {
  const r = await tx.execute<DefRow>(
    sql`SELECT key, description, locked, created_at FROM feature_flag_defs WHERE key = ${key}`,
  );
  return r.rows[0] ? { ...r.rows[0], created_at: new Date(r.rows[0].created_at) } : null;
}

export async function rules(db: Db | Tx, key?: string) {
  const r = await db.execute<RuleRow>(sql`
    SELECT f.key, f.scope, f.scope_id, f.enabled, f.updated_at, u.name AS updated_by
    FROM feature_flags f LEFT JOIN users u ON u.id = f.updated_by
    ${key ? sql`WHERE f.key = ${key}` : sql``}`);
  return r.rows.map((x) => ({ ...x, updated_at: new Date(x.updated_at) }));
}

export async function insertDef(tx: Tx, d: { key: string; description: Local; by: string }) {
  const r = await tx.execute(sql`
    INSERT INTO feature_flag_defs (key, description, created_by)
    VALUES (${d.key}, ${JSON.stringify(d.description)}::jsonb, ${d.by})
    ON CONFLICT (key) DO NOTHING RETURNING key`);
  return r.rows.length > 0;
}

export async function setRule(
  tx: Tx,
  r: { key: string; scope: string; scopeId: string; enabled: boolean; by: string },
) {
  await tx.execute(sql`
    INSERT INTO feature_flags (key, scope, scope_id, enabled, updated_by)
    VALUES (${r.key}, ${r.scope}, ${r.scopeId}, ${r.enabled}, ${r.by})
    ON CONFLICT (key, scope, scope_id)
    DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`);
}

export async function removeRule(tx: Tx, r: { key: string; scope: string; scopeId: string }) {
  await tx.execute(
    sql`DELETE FROM feature_flags WHERE key = ${r.key} AND scope = ${r.scope} AND scope_id = ${r.scopeId}`,
  );
}

/** Serialises changes to one flag, so "before" in the audit log is what was really replaced. */
export async function lockFlag(tx: Tx, key: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'flag:' + key}, 0))`);
}

export type ColonyRow = {
  id: string;
  name: Local;
  status: string;
  city_id: string | null;
  city: Local | null;
};

/** Colonies with their city: the place above them whose level is city. */
const colonySelect = sql`
  WITH RECURSIVE up AS (
    SELECT n.id AS nbhd_id, p.id, p.parent_id, p.level, p.name, 0 AS depth
    FROM neighbourhoods n JOIN places p ON p.id = n.place_id
    UNION ALL
    SELECT up.nbhd_id, p.id, p.parent_id, p.level, p.name, up.depth + 1
    FROM up JOIN places p ON p.id = up.parent_id WHERE up.depth < 6
  )
  SELECT n.id, own.name, n.status, city.id AS city_id, city.name AS city
  FROM neighbourhoods n
  JOIN places own ON own.id = n.place_id
  LEFT JOIN LATERAL (
    SELECT up.id, up.name FROM up WHERE up.nbhd_id = n.id AND up.level = 'city' ORDER BY up.depth LIMIT 1
  ) city ON true`;

/** Pilot and live colonies: who a flag can reach. */
export async function colonies(db: Db | Tx) {
  const r = await db.execute<ColonyRow>(
    sql`${colonySelect} WHERE n.status IN ('pilot', 'live') ORDER BY own.name->>'en'`,
  );
  return r.rows;
}

export async function colony(db: Db | Tx, id: string) {
  const r = await db.execute<ColonyRow>(sql`${colonySelect} WHERE n.id = ${id}`);
  return r.rows[0] ?? null;
}

export async function city(tx: Tx, id: string) {
  const r = await tx.execute<{ id: string; name: Local }>(
    sql`SELECT id, name FROM places WHERE id = ${id} AND level = 'city'`,
  );
  return r.rows[0] ?? null;
}

/** Names for rules that point at a city or colony. */
export async function placeNames(tx: Tx, ids: string[]) {
  if (ids.length === 0) return new Map<string, Local>();
  const r = await tx.execute<{ id: string; name: Local }>(sql`
    SELECT n.id::text AS id, p.name FROM neighbourhoods n JOIN places p ON p.id = n.place_id
    WHERE n.id::text IN (${sql.join(
      ids.map((i) => sql`${i}`),
      sql`, `,
    )})
    UNION ALL
    SELECT p.id::text, p.name FROM places p
    WHERE p.level = 'city' AND p.id::text IN (${sql.join(
      ids.map((i) => sql`${i}`),
      sql`, `,
    )})`);
  return new Map(r.rows.map((x) => [x.id, x.name]));
}
