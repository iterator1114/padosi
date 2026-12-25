import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import fp from 'fastify-plugin';
import { sessions, staff } from '@/platform/db/schema.js';
import { AppError } from '@/platform/http/errors.js';

/**
 * Padosi team routes (`config.staff`) are refused before the body is read: ROLE_FORBIDDEN for
 * anyone not on the team, MFA_REQUIRED when this login has not passed the authenticator code
 * (`staff: 'before-mfa'` skips that, for the code screen itself). Services check again with
 * `enterStaffMode` when they open staff access in the database.
 */
export const staffPlugin = fp(async (app) => {
  app.addHook('preHandler', async (req) => {
    const need = req.routeOptions.config.staff;
    if (!need || !req.auth) return;
    const [row] = await app.c.db
      .select({ mfaOk: sql<boolean>`${sessions.id} IS NOT NULL` })
      .from(staff)
      .leftJoin(
        sessions,
        and(
          eq(sessions.id, req.auth.sessionId),
          eq(sessions.userId, staff.userId),
          isNull(sessions.revokedAt),
          gt(sessions.mfaUntil, sql`now()`),
        ),
      )
      .where(and(eq(staff.userId, req.auth.userId), isNull(staff.endedAt)));
    if (!row) throw new AppError('ROLE_FORBIDDEN', 'Only the Padosi team can do this.');
    if (need !== 'before-mfa' && !row.mfaOk) throw new AppError('MFA_REQUIRED');
  });
});
