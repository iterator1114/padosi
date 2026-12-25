import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '@/platform/db/client.js';
import { memberships, places, units, users } from '@/platform/db/schema.js';

const block = alias(places, 'block');

/** Verified residents with an RWA role, presidents first. RLS: scope the transaction to this colony. */
export async function committee(tx: Tx, neighbourhoodId: string) {
  return tx
    .select({
      id: memberships.id,
      userId: memberships.userId,
      adminRoles: memberships.adminRoles,
      name: users.name,
      flat: units.label,
      block: block.name,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .leftJoin(block, eq(block.id, units.blockPlaceId))
    .where(
      and(
        eq(memberships.neighbourhoodId, neighbourhoodId),
        eq(memberships.status, 'verified'),
        sql`cardinality(${memberships.adminRoles}) > 0`,
      ),
    )
    .orderBy(
      sql`CASE WHEN 'president' = ANY (${memberships.adminRoles}) THEN 0
               WHEN 'secretary' = ANY (${memberships.adminRoles}) THEN 1
               WHEN 'treasurer' = ANY (${memberships.adminRoles}) THEN 2 ELSE 3 END`,
      asc(users.name),
      asc(memberships.id),
    );
}

/** Locks the given memberships of this colony, in id order so two saves cannot deadlock. */
export async function lockMembers(tx: Tx, neighbourhoodId: string, ids: string[]) {
  return tx
    .select({
      id: memberships.id,
      userId: memberships.userId,
      status: memberships.status,
      adminRoles: memberships.adminRoles,
    })
    .from(memberships)
    .where(and(eq(memberships.neighbourhoodId, neighbourhoodId), inArray(memberships.id, ids)))
    .orderBy(asc(memberships.id))
    .for('update');
}

/**
 * Locks every committee row of this colony, so two admins saving at once cannot both take the
 * other off and leave the colony with no admin.
 */
export async function lockCommittee(tx: Tx, neighbourhoodId: string) {
  return tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.neighbourhoodId, neighbourhoodId),
        eq(memberships.status, 'verified'),
        sql`cardinality(${memberships.adminRoles}) > 0`,
      ),
    )
    .orderBy(asc(memberships.id))
    .for('update');
}

export async function setRoles(tx: Tx, id: string, roles: string[]) {
  await tx.update(memberships).set({ adminRoles: roles }).where(eq(memberships.id, id));
}
