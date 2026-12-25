import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DbOrTx, Tx } from '@/platform/db/client.js';
import {
  foundingRequests,
  memberships,
  neighbourhoods,
  places,
  units,
  vouchRequests,
} from '@/platform/db/schema.js';

const OPEN_COLONY = ['pilot', 'live'] as const;
const OPEN_MEMBERSHIP = ['pending', 'verified'] as const;

const parent = alias(places, 'parent');
const grandparent = alias(places, 'grandparent');
const block = alias(places, 'block');

/** Every word must appear in the colony, area or city name (either language). */
export function searchColonies(db: DbOrTx, words: string[], limit: number) {
  const haystack = sql`concat_ws(' ', ${places.name}->>'en', ${places.name}->>'hi',
    ${parent.name}->>'en', ${parent.name}->>'hi', ${grandparent.name}->>'en', ${grandparent.name}->>'hi')`;
  return db
    .select({
      id: neighbourhoods.id,
      name: places.name,
      parent: { level: parent.level, name: parent.name },
      grandparent: { level: grandparent.level, name: grandparent.name },
    })
    .from(neighbourhoods)
    .innerJoin(places, eq(places.id, neighbourhoods.placeId))
    .leftJoin(parent, eq(parent.id, places.parentId))
    .leftJoin(grandparent, eq(grandparent.id, parent.parentId))
    .where(
      and(
        inArray(neighbourhoods.status, [...OPEN_COLONY]),
        ...words.map((w) => sql`${haystack} ilike ${`%${w.replace(/[\\%_]/g, '\\$&')}%`}`),
      ),
    )
    .orderBy(sql`${places.name}->>'en'`, neighbourhoods.id)
    .limit(limit);
}

/** The user's pending or verified home, with names for the screens. RLS: needs app.user_id. */
export function listHomes(tx: Tx, userId: string) {
  return tx
    .select({
      id: memberships.id,
      neighbourhoodId: memberships.neighbourhoodId,
      role: memberships.role,
      adminRoles: memberships.adminRoles,
      status: memberships.status,
      createdAt: memberships.createdAt,
      unitLabel: units.label,
      block: block.name,
      name: places.name,
      parent: { level: parent.level, name: parent.name },
      grandparent: { level: grandparent.level, name: grandparent.name },
    })
    .from(memberships)
    .innerJoin(neighbourhoods, eq(neighbourhoods.id, memberships.neighbourhoodId))
    .innerJoin(places, eq(places.id, neighbourhoods.placeId))
    .leftJoin(parent, eq(parent.id, places.parentId))
    .leftJoin(grandparent, eq(grandparent.id, parent.parentId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .leftJoin(block, eq(block.id, units.blockPlaceId))
    .where(and(eq(memberships.userId, userId), inArray(memberships.status, [...OPEN_MEMBERSHIP])))
    .orderBy(memberships.createdAt);
}

/** Totals only. RLS: the transaction must be scoped to these colonies. */
export function colonyTotals(tx: Tx, ids: string[]) {
  return tx
    .select({
      id: memberships.neighbourhoodId,
      families: sql<number>`count(distinct ${memberships.unitId})::int`,
      rwaActive: sql<boolean>`bool_or(cardinality(${memberships.adminRoles}) > 0)`,
    })
    .from(memberships)
    .where(and(inArray(memberships.neighbourhoodId, ids), eq(memberships.status, 'verified')))
    .groupBy(memberships.neighbourhoodId);
}

export async function getOpenColony(db: DbOrTx, id: string) {
  const [row] = await db
    .select({ id: neighbourhoods.id, placeId: neighbourhoods.placeId, inviteCode: neighbourhoods.inviteCode })
    .from(neighbourhoods)
    .where(and(eq(neighbourhoods.id, id), inArray(neighbourhoods.status, [...OPEN_COLONY])))
    .limit(1);
  return row;
}

export function listBlocks(db: DbOrTx, colonyPlaceId: string) {
  return db
    .select({ id: places.id, name: places.name })
    .from(places)
    .where(and(eq(places.parentId, colonyPlaceId), eq(places.level, 'block')));
}

/** RLS: the transaction must be scoped to this colony. */
export function listUnits(tx: Tx, neighbourhoodId: string, blockId: string | null) {
  return tx
    .select({ id: units.id, label: units.label })
    .from(units)
    .where(
      and(
        eq(units.neighbourhoodId, neighbourhoodId),
        blockId ? eq(units.blockPlaceId, blockId) : isNull(units.blockPlaceId),
      ),
    );
}

/** False when the user already has an open membership (unique index). */
export async function insertMembership(tx: Tx, m: typeof memberships.$inferInsert): Promise<boolean> {
  const rows = await tx.insert(memberships).values(m).onConflictDoNothing().returning({ id: memberships.id });
  return rows.length === 1;
}

/** The verified resident who shared this invite ref, in this colony. RLS: scope to the colony. */
export async function inviter(tx: Tx, neighbourhoodId: string, ref: string) {
  const [row] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.neighbourhoodId, neighbourhoodId),
        eq(memberships.inviteRef, ref),
        eq(memberships.status, 'verified'),
      ),
    )
    .limit(1);
  return row?.userId ?? null;
}

/** The user's verified home with its invite ref, made on first use. RLS: needs app.user_id. */
export async function myInvite(tx: Tx, userId: string) {
  const r = await tx.execute<{
    id: string;
    neighbourhood_id: string;
    invite_ref: string | null;
    invite_code: string;
    name: { en: string; hi?: string };
  }>(sql`
    SELECT m.id, m.neighbourhood_id, m.invite_ref, n.invite_code, p.name
    FROM memberships m JOIN neighbourhoods n ON n.id = m.neighbourhood_id JOIN places p ON p.id = n.place_id
    WHERE m.user_id = ${userId} AND m.status = 'verified'
    LIMIT 1`);
  const row = r.rows[0];
  if (!row || row.invite_ref) return row ?? null;
  const made = await tx.execute<{ invite_ref: string }>(sql`
    UPDATE memberships SET invite_ref = new_invite_code()
    WHERE id = ${row.id} AND invite_ref IS NULL RETURNING invite_ref`);
  if (made.rows[0]) return { ...row, invite_ref: made.rows[0].invite_ref };
  // Another request made it first.
  const again = await tx.execute<{ invite_ref: string }>(
    sql`SELECT invite_ref FROM memberships WHERE id = ${row.id}`,
  );
  return { ...row, invite_ref: again.rows[0]!.invite_ref };
}

/** Neighbours who joined from this user's link. RLS: scope to the colony. */
export async function invitedCount(tx: Tx, neighbourhoodId: string, userId: string) {
  const r = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM memberships
    WHERE neighbourhood_id = ${neighbourhoodId} AND invited_by = ${userId}
      AND status IN ('pending', 'verified')`);
  return r.rows[0]?.n ?? 0;
}

export async function getOpenMembership(tx: Tx, userId: string, id: string) {
  const [row] = await tx
    .select({ id: memberships.id, status: memberships.status, neighbourhoodId: memberships.neighbourhoodId })
    .from(memberships)
    .where(
      and(
        eq(memberships.id, id),
        eq(memberships.userId, userId),
        inArray(memberships.status, [...OPEN_MEMBERSHIP]),
      ),
    )
    .for('update');
  return row;
}

export async function endMembership(tx: Tx, id: string): Promise<void> {
  await tx.update(memberships).set({ status: 'ended', endedAt: new Date() }).where(eq(memberships.id, id));
}

export function openFoundingRequests(tx: Tx, userId: string) {
  return tx
    .select({ id: foundingRequests.id, name: foundingRequests.name, pincode: foundingRequests.pincode })
    .from(foundingRequests)
    .where(and(eq(foundingRequests.userId, userId), eq(foundingRequests.status, 'new')));
}

export async function insertFoundingRequest(
  tx: Tx,
  r: typeof foundingRequests.$inferInsert,
): Promise<boolean> {
  const rows = await tx
    .insert(foundingRequests)
    .values(r)
    .onConflictDoNothing()
    .returning({ id: foundingRequests.id });
  return rows.length === 1;
}

/** Colony name with area and city. */
export async function colonyHeader(db: DbOrTx, id: string) {
  const [row] = await db
    .select({
      id: neighbourhoods.id,
      name: places.name,
      parent: { level: parent.level, name: parent.name },
      grandparent: { level: grandparent.level, name: grandparent.name },
    })
    .from(neighbourhoods)
    .innerJoin(places, eq(places.id, neighbourhoods.placeId))
    .leftJoin(parent, eq(parent.id, places.parentId))
    .leftJoin(grandparent, eq(grandparent.id, parent.parentId))
    .where(eq(neighbourhoods.id, id))
    .limit(1);
  return row;
}

/** Verified members by role. RLS: scope to the colony. */
export async function memberCounts(tx: Tx, neighbourhoodId: string) {
  const [row] = await tx
    .select({
      families: sql<number>`count(distinct ${memberships.unitId})::int`,
      people: sql<number>`count(*)::int`,
      owners: sql<number>`count(distinct ${memberships.unitId}) filter (where ${memberships.role} = 'owner')::int`,
      tenants: sql<number>`count(distinct ${memberships.unitId}) filter (where ${memberships.role} = 'tenant')::int`,
    })
    .from(memberships)
    .where(and(eq(memberships.neighbourhoodId, neighbourhoodId), eq(memberships.status, 'verified')));
  return row ?? { families: 0, people: 0, owners: 0, tenants: 0 };
}

/** The user's admin roles in this colony; empty if not a verified admin. RLS: needs app.user_id. */
export async function adminRoles(tx: Tx, userId: string, neighbourhoodId: string): Promise<string[]> {
  const [row] = await tx
    .select({ roles: memberships.adminRoles })
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.neighbourhoodId, neighbourhoodId),
        eq(memberships.status, 'verified'),
      ),
    )
    .limit(1);
  return row?.roles ?? [];
}

/** A verified home, locked, if it belongs to this colony. RLS: scope the transaction to the colony. */
export async function lockVerified(tx: Tx, neighbourhoodId: string, id: string) {
  const [row] = await tx
    .select({
      id: memberships.id,
      userId: memberships.userId,
      neighbourhoodId: memberships.neighbourhoodId,
      status: memberships.status,
      adminRoles: memberships.adminRoles,
      role: memberships.role,
      unitId: memberships.unitId,
    })
    .from(memberships)
    .where(and(eq(memberships.id, id), eq(memberships.neighbourhoodId, neighbourhoodId)))
    .for('update');
  return row;
}

/** Other verified RWA admins of the colony, locked so two step-downs cannot both pass. */
export async function otherAdmins(tx: Tx, neighbourhoodId: string, exceptId: string) {
  const rows = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.neighbourhoodId, neighbourhoodId),
        eq(memberships.status, 'verified'),
        ne(memberships.id, exceptId),
        sql`cardinality(${memberships.adminRoles}) > 0`,
      ),
    )
    .for('update');
  return rows.length;
}

/** Move-out or removal (BR-06): the home ends now, with its RWA roles. */
export async function finishMembership(tx: Tx, id: string, decidedBy: string, reason: string | null) {
  const rows = await tx
    .update(memberships)
    .set({ status: 'ended', endedAt: new Date(), adminRoles: [], decidedBy, decisionReason: reason })
    .where(and(eq(memberships.id, id), eq(memberships.status, 'verified')))
    .returning({ id: memberships.id });
  return rows.length === 1;
}

/** Their open vouch requests, asked of them as a neighbour, can no longer be answered. */
export async function closeVouchesAskedOf(tx: Tx, membershipId: string) {
  await tx
    .update(vouchRequests)
    .set({ status: 'expired', decidedAt: new Date() })
    .where(and(eq(vouchRequests.voucherMembershipId, membershipId), eq(vouchRequests.status, 'sent')));
}
