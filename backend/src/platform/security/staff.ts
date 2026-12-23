import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import { staff } from '@/platform/db/schema.js';
import { AppError } from '@/platform/http/errors.js';

/** True when the user is on the Padosi team now. Opens nothing: only for showing the console link. */
export async function isStaff(tx: Tx, userId: string): Promise<boolean> {
  const [row] = await tx
    .select({ role: staff.role })
    .from(staff)
    .where(and(eq(staff.userId, userId), isNull(staff.endedAt)));
  return Boolean(row);
}

/**
 * Checks the user is on the Padosi team, then opens cross-colony rows for the rest of this
 * transaction (RLS `app_is_staff()`). Throws ROLE_FORBIDDEN for anyone else.
 */
export async function enterStaffMode(tx: Tx, userId: string): Promise<'ops'> {
  const [row] = await tx
    .select({ role: staff.role })
    .from(staff)
    .where(and(eq(staff.userId, userId), isNull(staff.endedAt)));
  if (!row) throw new AppError('ROLE_FORBIDDEN', 'Only the Padosi team can do this.');
  await tx.execute(sql`select set_config('app.staff', 'on', true)`);
  return row.role;
}
