import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import { sessions, staff } from '@/platform/db/schema.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';

/** How long one authenticator check lasts on a login (Figma CON-01 "Session lasts 8 hours"). */
export const STAFF_MFA_HOURS = 8;

/** True when the user is on the Padosi team now. Opens nothing: only for showing the console link. */
export async function isStaff(tx: Tx, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ role: staff.role })
    .from(staff)
    .where(and(eq(staff.userId, userId), isNull(staff.endedAt)));
  return Boolean(row);
}

/** Throws ROLE_FORBIDDEN unless the user is on the Padosi team. Opens nothing. */
export async function requireStaff(tx: Tx, userId: string): Promise<void> {
  if (!(await isStaff(tx, userId))) throw new AppError('ROLE_FORBIDDEN', 'Only the Padosi team can do this.');
}

/** Until when this login passed the authenticator check, or null. */
export async function sessionMfaUntil(tx: Tx, sessionId: string): Promise<Date | null> {
  const [row] = await tx
    .select({ until: sessions.mfaUntil })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt), gt(sessions.mfaUntil, sql`now()`)));
  return row?.until ?? null;
}

/** The login passed the authenticator check: staff routes open for 8 hours. */
export async function markSessionMfa(tx: Tx, sessionId: string): Promise<Date> {
  const until = new Date(Date.now() + STAFF_MFA_HOURS * 3600_000);
  await tx.update(sessions).set({ mfaUntil: until }).where(eq(sessions.id, sessionId));
  return until;
}

/**
 * Checks the user is on the Padosi team and that this login passed the authenticator check in the
 * last 8 hours, then opens cross-colony rows for the rest of this transaction (RLS `app_is_staff()`).
 * Throws ROLE_FORBIDDEN for anyone else and MFA_REQUIRED when the code is still needed.
 */
export async function enterStaffMode(
  tx: Tx,
  auth: Pick<AuthContext, 'userId' | 'sessionId'>,
): Promise<'ops'> {
  const [row] = await tx
    .select({ role: staff.role })
    .from(staff)
    .where(and(eq(staff.userId, auth.userId), isNull(staff.endedAt)));
  if (!row) throw new AppError('ROLE_FORBIDDEN', 'Only the Padosi team can do this.');
  if (!(await sessionMfaUntil(tx, auth.sessionId))) throw new AppError('MFA_REQUIRED');
  await tx.execute(sql`select set_config('app.staff', 'on', true)`);
  return row.role;
}
