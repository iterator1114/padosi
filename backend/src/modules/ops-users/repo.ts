import { and, eq, gt, sql } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import { phoneReveals, staffMfa, type RevealReason } from '@/platform/db/schema.js';

/** Only this module touches staff_mfa and phone_reveals. Users and sessions go through IdentityService. */

export type MfaRow = typeof staffMfa.$inferSelect;

/** RLS: the staff member's own row only (app.user_id). */
export async function mfaOf(tx: Tx, userId: string): Promise<MfaRow | undefined> {
  const [row] = await tx.select().from(staffMfa).where(eq(staffMfa.userId, userId));
  return row;
}

/** A new, unconfirmed secret; replaces an unconfirmed one. */
export async function saveSecret(tx: Tx, userId: string, secretEnc: Buffer): Promise<void> {
  await tx
    .insert(staffMfa)
    .values({ userId, secretEnc })
    .onConflictDoUpdate({
      target: staffMfa.userId,
      set: { secretEnc, confirmedAt: null, lastStep: null, updatedAt: new Date() },
      where: sql`${staffMfa.confirmedAt} IS NULL`,
    });
}

/** Saves the used step, only if it is newer than the last one (a code works once). */
export async function useStep(tx: Tx, userId: string, step: number): Promise<boolean> {
  const rows = await tx
    .update(staffMfa)
    .set({
      lastStep: step,
      confirmedAt: sql`coalesce(${staffMfa.confirmedAt}, now())`,
      updatedAt: new Date(),
    })
    .where(and(eq(staffMfa.userId, userId), sql`coalesce(${staffMfa.lastStep}, -1) < ${step}`))
    .returning({ userId: staffMfa.userId });
  return rows.length === 1;
}

export async function revealsSince(tx: Tx, staffId: string, since: Date): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(phoneReveals)
    .where(and(eq(phoneReveals.staffId, staffId), gt(phoneReveals.createdAt, since)));
  return row?.n ?? 0;
}

export async function insertReveal(
  tx: Tx,
  r: { id: string; staffId: string; userId: string; reason: RevealReason; note: string; ip: string },
): Promise<void> {
  await tx.insert(phoneReveals).values(r);
}
