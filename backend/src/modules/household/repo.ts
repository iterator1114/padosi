import { and, eq, sql } from 'drizzle-orm';
import type { DbOrTx, Tx } from '@/platform/db/client.js';
import {
  householdInvites,
  memberships,
  type HouseholdRelation,
  type LocalText,
} from '@/platform/db/schema.js';

export type Home = {
  id: string;
  neighbourhood_id: string;
  unit_id: string | null;
  role: 'owner' | 'tenant' | 'family';
};

/** The user's verified home. RLS: needs app.user_id. */
export async function verifiedHome(tx: Tx, userId: string): Promise<Home | null> {
  const r = await tx.execute<Home>(sql`
    SELECT id, neighbourhood_id, unit_id, role FROM memberships
    WHERE user_id = ${userId} AND status = 'verified'
    LIMIT 1`);
  return r.rows[0] ?? null;
}

/** The same home, locked so an invite cannot be made while it ends. RLS: scope to the colony. */
export async function lockHome(tx: Tx, id: string) {
  const [row] = await tx
    .select({ status: memberships.status, role: memberships.role })
    .from(memberships)
    .where(eq(memberships.id, id))
    .for('update');
  return row;
}

/** Flat label and colony name, for the screen and the WhatsApp message. RLS: scope to the colony. */
export async function flat(tx: Tx, unitId: string) {
  const r = await tx.execute<{ unit_label: string; block: LocalText | null; colony: LocalText }>(sql`
    SELECT u.label AS unit_label, b.name AS block, p.name AS colony
    FROM units u
    JOIN neighbourhoods n ON n.id = u.neighbourhood_id
    JOIN places p ON p.id = n.place_id
    LEFT JOIN places b ON b.id = u.block_place_id
    WHERE u.id = ${unitId}`);
  return r.rows[0] ?? null;
}

/** Everyone verified in the flat, with the relation from the invite they joined with. RLS: scope to the colony. */
export async function members(tx: Tx, unitId: string) {
  const r = await tx.execute<{
    id: string;
    user_id: string;
    name: string | null;
    role: 'owner' | 'tenant' | 'family';
    relation: HouseholdRelation | null;
    senior: boolean | null;
  }>(sql`
    SELECT m.id, m.user_id, u.name, m.role, i.relation, i.senior
    FROM memberships m
    JOIN users u ON u.id = m.user_id
    LEFT JOIN household_invites i ON i.accepted_membership_id = m.id
    WHERE m.unit_id = ${unitId} AND m.status = 'verified'
    ORDER BY CASE m.role WHEN 'family' THEN 1 ELSE 0 END, m.verified_at NULLS FIRST, m.created_at, m.id`);
  return r.rows;
}

/** Invites that still work. RLS: scope to the colony. */
export function openInvites(tx: Tx, unitId: string) {
  return tx
    .select({
      id: householdInvites.id,
      code: householdInvites.code,
      name: householdInvites.name,
      relation: householdInvites.relation,
      senior: householdInvites.senior,
      expiresAt: householdInvites.expiresAt,
    })
    .from(householdInvites)
    .where(
      and(
        eq(householdInvites.unitId, unitId),
        eq(householdInvites.status, 'open'),
        sql`${householdInvites.expiresAt} > now()`,
      ),
    )
    .orderBy(householdInvites.createdAt, householdInvites.id);
}

export async function insertInvite(tx: Tx, i: typeof householdInvites.$inferInsert) {
  await tx.insert(householdInvites).values(i);
}

/** Which colony a code belongs to; works for someone not in the colony yet. */
export async function colonyOfCode(db: DbOrTx, code: string): Promise<string | null> {
  const r = await db.execute<{ id: string | null }>(sql`SELECT household_invite_colony(${code}) AS id`);
  return r.rows[0]?.id ?? null;
}

/** The invite with what the link page shows. RLS: scope to the colony. */
export async function inviteByCode(tx: Tx, code: string, lock: boolean) {
  const r = await tx.execute<{
    id: string;
    neighbourhood_id: string;
    unit_id: string;
    membership_id: string;
    invited_by: string;
    inviter_name: string | null;
    name: string;
    relation: HouseholdRelation;
    senior: boolean;
    status: 'open' | 'accepted' | 'cancelled';
    expires_at: Date | string;
    colony_open: boolean;
  }>(sql`
    SELECT i.id, i.neighbourhood_id, i.unit_id, i.membership_id, i.invited_by, u.name AS inviter_name,
      i.name, i.relation, i.senior, i.status, i.expires_at, n.status IN ('pilot', 'live') AS colony_open
    FROM household_invites i
    JOIN users u ON u.id = i.invited_by
    JOIN neighbourhoods n ON n.id = i.neighbourhood_id
    WHERE i.code = ${code}
    ${lock ? sql`FOR UPDATE OF i` : sql``}`);
  return r.rows[0] ?? null;
}

/** False when the user already has an open home (unique index). */
export async function insertMembership(tx: Tx, m: typeof memberships.$inferInsert): Promise<boolean> {
  const rows = await tx.insert(memberships).values(m).onConflictDoNothing().returning({ id: memberships.id });
  return rows.length === 1;
}

export async function markAccepted(tx: Tx, id: string, userId: string, membershipId: string) {
  await tx
    .update(householdInvites)
    .set({
      status: 'accepted',
      acceptedBy: userId,
      acceptedMembershipId: membershipId,
      acceptedAt: new Date(),
    })
    .where(eq(householdInvites.id, id));
}
