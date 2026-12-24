import { sql } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import type { Day, EssentialCategory } from './rules.js';

export type StoredEssential = {
  id: string;
  key: string | null;
  category: EssentialCategory;
  /** null = the default name, shown in the reader's language. */
  name: string | null;
  phone: string;
};
export type StoredTiming = { id: string; label: string; time: string; days: Day[] };

type ListRow<T> = { items: T[]; updated_at: string };

export async function myAdminRoles(tx: Tx, userId: string, neighbourhoodId: string) {
  const r = await tx.execute<{ admin_roles: string[] }>(sql`
    SELECT admin_roles FROM memberships
    WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId} AND status = 'verified'`);
  return r.rows.length === 0 ? null : r.rows.flatMap((m) => m.admin_roles);
}

export async function essentials(tx: Tx, neighbourhoodId: string) {
  const r = await tx.execute<ListRow<StoredEssential>>(sql`
    SELECT items, updated_at FROM colony_essentials WHERE neighbourhood_id = ${neighbourhoodId}`);
  return r.rows[0] ?? null;
}

export async function saveEssentials(
  tx: Tx,
  neighbourhoodId: string,
  userId: string,
  items: StoredEssential[],
) {
  await tx.execute(sql`
    INSERT INTO colony_essentials (neighbourhood_id, items, updated_by)
    VALUES (${neighbourhoodId}, ${JSON.stringify(items)}::jsonb, ${userId})
    ON CONFLICT (neighbourhood_id) DO UPDATE SET items = excluded.items, updated_by = excluded.updated_by`);
}

export async function timings(tx: Tx, neighbourhoodId: string) {
  const r = await tx.execute<ListRow<StoredTiming>>(sql`
    SELECT items, updated_at FROM colony_timings WHERE neighbourhood_id = ${neighbourhoodId}`);
  return r.rows[0] ?? null;
}

export async function saveTimings(tx: Tx, neighbourhoodId: string, userId: string, items: StoredTiming[]) {
  await tx.execute(sql`
    INSERT INTO colony_timings (neighbourhood_id, items, updated_by)
    VALUES (${neighbourhoodId}, ${JSON.stringify(items)}::jsonb, ${userId})
    ON CONFLICT (neighbourhood_id) DO UPDATE SET items = excluded.items, updated_by = excluded.updated_by`);
}

/** Reminders of removed timings go with them. */
export async function dropReminders(tx: Tx, neighbourhoodId: string, keep: string[]) {
  await tx.execute(sql`
    DELETE FROM timing_reminders WHERE neighbourhood_id = ${neighbourhoodId}
      ${
        keep.length
          ? sql`AND timing_id NOT IN (${sql.join(
              keep.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`
          : sql``
      }`);
}

export async function myReminders(tx: Tx, userId: string, neighbourhoodId: string) {
  const r = await tx.execute<{ timing_id: string }>(sql`
    SELECT timing_id FROM timing_reminders WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId}`);
  return new Set(r.rows.map((x) => x.timing_id));
}

export async function setReminder(
  tx: Tx,
  userId: string,
  neighbourhoodId: string,
  timingId: string,
  on: boolean,
) {
  if (on)
    await tx.execute(sql`
      INSERT INTO timing_reminders (user_id, neighbourhood_id, timing_id)
      VALUES (${userId}, ${neighbourhoodId}, ${timingId}) ON CONFLICT DO NOTHING`);
  else
    await tx.execute(sql`DELETE FROM timing_reminders WHERE user_id = ${userId} AND timing_id = ${timingId}`);
}

/** Staff mode (job): every colony's board, of colonies that are running. */
export async function allTimings(tx: Tx) {
  const r = await tx.execute<{ neighbourhood_id: string; items: StoredTiming[] }>(sql`
    SELECT t.neighbourhood_id, t.items FROM colony_timings t
    JOIN neighbourhoods n ON n.id = t.neighbourhood_id AND n.status IN ('pilot', 'live')
    WHERE jsonb_array_length(t.items) > 0`);
  return r.rows;
}

/** Staff mode (job): people who asked for this reminder and still live in the colony. */
export async function reminderUsers(tx: Tx, neighbourhoodId: string, timingId: string) {
  const r = await tx.execute<{ user_id: string }>(sql`
    SELECT DISTINCT t.user_id FROM timing_reminders t
    JOIN memberships m ON m.user_id = t.user_id AND m.neighbourhood_id = t.neighbourhood_id
      AND m.status = 'verified'
    WHERE t.neighbourhood_id = ${neighbourhoodId} AND t.timing_id = ${timingId}`);
  return r.rows.map((x) => x.user_id);
}
