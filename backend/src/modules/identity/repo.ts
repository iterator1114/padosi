import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '@/platform/db/client.js';
import { memberships, sessions, units, users } from '@/platform/db/schema.js';

/** Only this module touches these tables. Other modules call IdentityService or listen to identity.* events. */

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

export async function findUserByPhoneHash(db: DbOrTx, phoneHash: Buffer): Promise<UserRow | undefined> {
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.phoneHash, phoneHash), isNull(users.deletedAt)))
    .limit(1);
  return row;
}

export async function getUser(db: DbOrTx, id: string): Promise<UserRow | undefined> {
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), isNull(users.deletedAt)))
    .limit(1);
  return row;
}

/** Returns undefined if another request created the same phone first (unique index on phone_hash). */
export async function insertUser(db: DbOrTx, u: typeof users.$inferInsert): Promise<UserRow | undefined> {
  const [row] = await db.insert(users).values(u).onConflictDoNothing().returning();
  return row;
}

export async function updateUser(
  db: DbOrTx,
  id: string,
  patch: Partial<Pick<UserRow, 'name' | 'about' | 'locale' | 'roles' | 'activeMode'>>,
): Promise<void> {
  await db.update(users).set(patch).where(eq(users.id, id));
}

/** RLS: needs app.user_id set (withTenantTx) to see the user's own memberships. */
export function listMemberships(db: DbOrTx, userId: string) {
  return db
    .select({
      id: memberships.id,
      neighbourhoodId: memberships.neighbourhoodId,
      role: memberships.role,
      adminRoles: memberships.adminRoles,
      status: memberships.status,
      unitLabel: units.label,
    })
    .from(memberships)
    .leftJoin(units, eq(units.id, memberships.unitId))
    .where(and(eq(memberships.userId, userId), inArray(memberships.status, ['pending', 'verified'])))
    .orderBy(asc(memberships.createdAt));
}

export type MembershipView = Awaited<ReturnType<typeof listMemberships>>[number];

export async function insertSession(db: DbOrTx, s: NewSession): Promise<void> {
  await db.insert(sessions).values(s);
}

export async function getSession(db: DbOrTx, id: string): Promise<SessionRow | undefined> {
  const [row] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
  return row;
}

export function activeSessions(db: DbOrTx, userId: string): Promise<SessionRow[]> {
  return db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), sql`${sessions.expiresAt} > now()`))
    .orderBy(asc(sessions.createdAt));
}

export async function revokeSessions(db: DbOrTx, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(inArray(sessions.id, ids), isNull(sessions.revokedAt)));
}

/** Compare-and-swap on the old hash, so two concurrent refreshes cannot both succeed. */
export async function rotateRefresh(
  db: DbOrTx,
  id: string,
  oldHash: Buffer,
  newHash: Buffer,
  expiresAt: Date,
): Promise<boolean> {
  const rows = await db
    .update(sessions)
    .set({ refreshHash: newHash, expiresAt, lastSeenAt: new Date() })
    .where(and(eq(sessions.id, id), eq(sessions.refreshHash, oldHash), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return rows.length === 1;
}
