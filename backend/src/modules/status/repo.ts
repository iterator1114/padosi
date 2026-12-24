import { sql } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import { STATUS_RULES } from './rules.js';
import type { StatusKind, StatusState } from './schemas.js';

export type StatusRow = {
  id: string;
  neighbourhood_id: string;
  kind: StatusKind;
  state: StatusState;
  eta: Date | null;
  note: string | null;
  by_rwa: boolean;
  closed_at: Date | null;
  updated_at: Date;
  expires_at: Date;
};

export type StatusView = StatusRow & { confirm_count: number; i_confirmed: boolean };

const COLS = sql`s.id, s.neighbourhood_id, s.kind, s.state, s.eta, s.note, s.by_rwa, s.closed_at,
  s.updated_at, s.expires_at`;

const date = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string));
function fix<T extends StatusRow>(r: T): T {
  return {
    ...r,
    eta: date(r.eta),
    closed_at: date(r.closed_at),
    updated_at: new Date(r.updated_at),
    expires_at: new Date(r.expires_at),
  };
}

/** The user's verified homes in the colony: household id (the flat, else the person) and RWA roles. */
export async function myHomes(tx: Tx, userId: string, neighbourhoodId: string) {
  const r = await tx.execute<{ household_id: string; admin_roles: string[] }>(sql`
    SELECT coalesce(unit_id, user_id) AS household_id, admin_roles FROM memberships
    WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId} AND status = 'verified'
    ORDER BY verified_at`);
  return r.rows;
}

/** One report at a time per colony and kind, so two updates never open two rows. */
export async function lockKind(tx: Tx, neighbourhoodId: string, kind: StatusKind) {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`status:${neighbourhoodId}:${kind}`}, 0))`,
  );
}

export async function openFor(tx: Tx, neighbourhoodId: string, kind: StatusKind) {
  const r = await tx.execute<StatusRow>(sql`
    SELECT ${COLS} FROM status_updates s
    WHERE s.neighbourhood_id = ${neighbourhoodId} AND s.kind = ${kind}
      AND s.closed_at IS NULL AND s.expires_at > now()
    ORDER BY s.updated_at DESC LIMIT 1`);
  return r.rows[0] ? fix(r.rows[0]) : null;
}

export async function get(tx: Tx, id: string) {
  const r = await tx.execute<StatusRow>(sql`SELECT ${COLS} FROM status_updates s WHERE s.id = ${id}`);
  return r.rows[0] ? fix(r.rows[0]) : null;
}

export async function insert(
  tx: Tx,
  v: {
    id: string;
    neighbourhoodId: string;
    kind: StatusKind;
    state: StatusState;
    eta: Date | null;
    note: string | null;
    userId: string;
    byRwa: boolean;
    closed: boolean;
    expiresAt: Date;
  },
) {
  await tx.execute(sql`
    INSERT INTO status_updates (id, neighbourhood_id, kind, state, eta, note, created_by, updated_by, by_rwa,
      closed_at, expires_at)
    VALUES (${v.id}, ${v.neighbourhoodId}, ${v.kind}, ${v.state}, ${v.eta?.toISOString() ?? null},
      ${v.note}, ${v.userId}, ${v.userId}, ${v.byRwa}, ${v.closed ? sql`now()` : null},
      ${v.expiresAt.toISOString()})`);
}

/** A later report on the open row. `eta` and `note` replace the old ones only when sent. */
export async function merge(
  tx: Tx,
  id: string,
  v: {
    state: StatusState;
    eta: Date | null | undefined;
    note: string | null | undefined;
    userId: string;
    byRwa: boolean;
    close: boolean;
    expiresAt: Date;
  },
) {
  await tx.execute(sql`
    UPDATE status_updates SET
      state = ${v.state},
      eta = ${v.close ? null : v.eta === undefined ? sql`eta` : (v.eta?.toISOString() ?? null)},
      note = ${v.note === undefined ? sql`note` : v.note},
      updated_by = ${v.userId},
      by_rwa = ${v.byRwa},
      closed_at = ${v.close ? sql`now()` : null},
      expires_at = ${v.expiresAt.toISOString()}
    WHERE id = ${id}`);
}

export async function addEvent(
  tx: Tx,
  v: {
    id: string;
    statusId: string;
    neighbourhoodId: string;
    kind: StatusKind;
    state: StatusState;
    userId: string;
    byRwa: boolean;
  },
) {
  await tx.execute(sql`
    INSERT INTO status_events (id, status_id, neighbourhood_id, kind, state, user_id, by_rwa)
    VALUES (${v.id}, ${v.statusId}, ${v.neighbourhoodId}, ${v.kind}, ${v.state}, ${v.userId}, ${v.byRwa})`);
}

export async function countRecent(tx: Tx, userId: string) {
  const r = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM status_events
    WHERE user_id = ${userId} AND created_at > now() - interval '24 hours'`);
  return r.rows[0]?.n ?? 0;
}

/** Counts the household once; a second vote from the same flat changes nothing. */
export async function confirm(
  tx: Tx,
  v: { statusId: string; householdId: string; userId: string; neighbourhoodId: string },
) {
  await tx.execute(sql`
    INSERT INTO status_confirmations (status_id, household_id, user_id, neighbourhood_id)
    VALUES (${v.statusId}, ${v.householdId}, ${v.userId}, ${v.neighbourhoodId})
    ON CONFLICT DO NOTHING`);
}

export async function confirmCount(tx: Tx, statusId: string) {
  const r = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM status_confirmations WHERE status_id = ${statusId}`);
  return r.rows[0]?.n ?? 0;
}

/** Latest row per kind that has not expired, problems first. */
export async function current(
  tx: Tx,
  neighbourhoodId: string,
  households: string[],
  kind: StatusKind | undefined,
): Promise<StatusView[]> {
  const mine = households.length
    ? sql`EXISTS (SELECT 1 FROM status_confirmations c WHERE c.status_id = s.id
        AND c.household_id IN (${sql.join(
          households.map((h) => sql`${h}::uuid`),
          sql`, `,
        )}))`
    : sql`false`;
  const r = await tx.execute<StatusView>(sql`
    SELECT * FROM (
      SELECT DISTINCT ON (s.kind) ${COLS},
        (SELECT count(*)::int FROM status_confirmations c WHERE c.status_id = s.id) AS confirm_count,
        ${mine} AS i_confirmed
      FROM status_updates s
      WHERE s.neighbourhood_id = ${neighbourhoodId} AND s.expires_at > now()
        ${kind ? sql`AND s.kind = ${kind}` : sql``}
      ORDER BY s.kind, s.updated_at DESC
    ) x
    ORDER BY (x.state = 'issue') DESC, x.updated_at DESC`);
  return r.rows.map(fix);
}

export async function history(tx: Tx, neighbourhoodId: string, kind: StatusKind | undefined) {
  const r = await tx.execute<{
    kind: StatusKind;
    state: StatusState;
    by_rwa: boolean;
    created_at: string;
  }>(sql`
    SELECT kind, state, by_rwa, created_at FROM status_events
    WHERE neighbourhood_id = ${neighbourhoodId}
      AND created_at > now() - make_interval(days => ${STATUS_RULES.historyDays})
      ${kind ? sql`AND kind = ${kind}` : sql``}
    ORDER BY created_at DESC
    LIMIT ${STATUS_RULES.historyLimit}`);
  return r.rows.map((h) => ({ ...h, created_at: new Date(h.created_at) }));
}

export async function following(tx: Tx, userId: string, neighbourhoodId: string) {
  const r = await tx.execute<{ kind: StatusKind }>(sql`
    SELECT kind FROM status_follows WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId}
    ORDER BY kind`);
  return r.rows.map((f) => f.kind);
}

export async function setFollows(tx: Tx, userId: string, neighbourhoodId: string, kinds: StatusKind[]) {
  await tx.execute(sql`
    DELETE FROM status_follows WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId}`);
  for (const kind of kinds)
    await tx.execute(sql`
      INSERT INTO status_follows (user_id, neighbourhood_id, kind) VALUES (${userId}, ${neighbourhoodId}, ${kind})`);
}

/** Followers of a kind who are still verified in the colony. Staff mode (worker). */
export async function followers(tx: Tx, neighbourhoodId: string, kind: StatusKind) {
  const r = await tx.execute<{ user_id: string }>(sql`
    SELECT DISTINCT f.user_id FROM status_follows f
    JOIN memberships m ON m.user_id = f.user_id AND m.neighbourhood_id = f.neighbourhood_id
      AND m.status = 'verified'
    WHERE f.neighbourhood_id = ${neighbourhoodId} AND f.kind = ${kind}`);
  return r.rows.map((f) => f.user_id);
}
