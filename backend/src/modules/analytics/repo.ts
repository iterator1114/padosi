import { sql } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';

/** Platform and app version of the device that sent the call. */
export async function device(tx: Tx, sessionId: string) {
  const r = await tx.execute<{
    platform: string | null;
    app_version: string | null;
    locale: string | null;
  }>(sql`
    SELECT s.platform, s.app_version, u.locale
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ${sessionId}`);
  return r.rows[0] ?? { platform: null, app_version: null, locale: null };
}

export interface EventRow {
  event_id: string;
  event_name: string;
  event_ts: string;
  anon_user_id: string;
  nbhd_id: string | null;
  platform: string | null;
  app_version: string | null;
  locale: string | null;
  catalogue_version: number;
  props: Record<string, unknown>;
}

/** An event_id already saved is skipped: a retry is counted once. */
export async function insert(tx: Tx, rows: EventRow[]) {
  if (rows.length === 0) return;
  await tx.execute(sql`SELECT insert_analytics_events(${JSON.stringify(rows)}::jsonb)`);
}
