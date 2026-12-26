import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { DbOrTx } from '@/platform/db/client.js';
import { memberships, sessions, units, users, type PushProviderName } from '@/platform/db/schema.js';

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
  patch: Partial<Pick<UserRow, 'name' | 'about' | 'locale' | 'textSize' | 'roles' | 'activeMode'>>,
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

/** Saves the token on this session, and takes the same phone's token off every other session. */
export async function setPushToken(
  db: DbOrTx,
  sessionId: string,
  token: { enc: Buffer; hash: Buffer; provider: PushProviderName },
): Promise<void> {
  await db
    .update(sessions)
    .set({ pushTokenEnc: null, pushTokenHash: null, pushProvider: null })
    .where(and(eq(sessions.pushTokenHash, token.hash), ne(sessions.id, sessionId)));
  await db
    .update(sessions)
    .set({ pushTokenEnc: token.enc, pushTokenHash: token.hash, pushProvider: token.provider })
    .where(eq(sessions.id, sessionId));
}

export async function clearPushTokens(db: DbOrTx, sessionIds: string[]): Promise<void> {
  if (sessionIds.length === 0) return;
  await db
    .update(sessions)
    .set({ pushTokenEnc: null, pushTokenHash: null, pushProvider: null })
    .where(inArray(sessions.id, sessionIds));
}

/** Signed-in devices of these users that have a push token. */
export function pushSessions(db: DbOrTx, userIds: string[]) {
  return db
    .select({
      sessionId: sessions.id,
      userId: sessions.userId,
      tokenEnc: sessions.pushTokenEnc,
      provider: sessions.pushProvider,
    })
    .from(sessions)
    .where(
      and(
        inArray(sessions.userId, userIds),
        isNull(sessions.revokedAt),
        sql`${sessions.expiresAt} > now()`,
        isNotNull(sessions.pushTokenEnc),
      ),
    );
}

/** Language of each active user, for the notification text. Deleted and banned users are left out. */
export function activeLocales(db: DbOrTx, userIds: string[]) {
  return db
    .select({ id: users.id, locale: users.locale })
    .from(users)
    .where(
      and(
        inArray(users.id, userIds),
        isNull(users.deletedAt),
        inArray(users.status, ['active', 'restricted']),
      ),
    );
}

// ---------------------------------------------------------------- Padosi team (user lookup)

export type UserSearch = { phoneHash: Buffer } | { id: string } | { idEnd: string } | { name: string };

/** At most `limit` users by exact phone, id, id end ("u_" short id), or a part of the name. Deleted users are left out. */
export function searchUsers(db: DbOrTx, q: UserSearch, limit: number): Promise<UserRow[]> {
  const where =
    'phoneHash' in q
      ? eq(users.phoneHash, q.phoneHash)
      : 'id' in q
        ? eq(users.id, q.id)
        : 'idEnd' in q
          ? sql`${users.id}::text LIKE ${`%${q.idEnd}`}`
          : sql`${users.name} ILIKE ${`%${q.name.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`;
  return db
    .select()
    .from(users)
    .where(and(where, isNull(users.deletedAt)))
    .orderBy(asc(users.name), asc(users.createdAt))
    .limit(limit);
}

export async function setRestriction(
  db: DbOrTx,
  id: string,
  r: Pick<UserRow, 'status' | 'restrictedUntil' | 'restrictedReason'>,
): Promise<void> {
  await db
    .update(users)
    .set({ ...r, updatedAt: new Date() })
    .where(eq(users.id, id));
}
