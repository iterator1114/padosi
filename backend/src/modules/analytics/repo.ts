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

export interface FunnelCounts {
  signed_up: number;
  colony_chosen: number;
  verified: number;
  active_this_week: number;
}

/**
 * People who signed up between two India days, and how far each one got (Figma CON-02 "Activation funnel"). Counts people, not
 * actions: two posts or two colonies are still one person. The Padosi team is left out.
 * Needs staff mode (RLS).
 */
export async function funnel(tx: Tx, from: string, to: string, nbhd: string | null): Promise<FunnelCounts> {
  const r = await tx.execute<Record<keyof FunnelCounts, string>>(sql`
    WITH cohort AS (
      SELECT u.id FROM users u
      WHERE u.created_at >= (${from}::date)::timestamp AT TIME ZONE 'Asia/Kolkata'
        AND u.created_at < (${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'
        AND NOT EXISTS (SELECT 1 FROM staff s WHERE s.user_id = u.id)
    ), steps AS (
      SELECT
        EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = c.id
                AND (${nbhd}::uuid IS NULL OR m.neighbourhood_id = ${nbhd}::uuid)) AS colony,
        EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = c.id AND m.verified_at IS NOT NULL
                AND (${nbhd}::uuid IS NULL OR m.neighbourhood_id = ${nbhd}::uuid)) AS verified,
        (EXISTS (SELECT 1 FROM posts p WHERE p.author_id = c.id AND p.created_at >= now() - interval '7 days'
                 AND (${nbhd}::uuid IS NULL OR p.neighbourhood_id = ${nbhd}::uuid))
         OR EXISTS (SELECT 1 FROM post_comments pc WHERE pc.author_id = c.id
                 AND pc.created_at >= now() - interval '7 days'
                 AND (${nbhd}::uuid IS NULL OR pc.neighbourhood_id = ${nbhd}::uuid))
         OR EXISTS (SELECT 1 FROM tickets t WHERE t.raised_by = c.id AND t.created_at >= now() - interval '7 days'
                 AND (${nbhd}::uuid IS NULL OR t.neighbourhood_id = ${nbhd}::uuid))
         OR EXISTS (SELECT 1 FROM status_events se WHERE se.user_id = c.id
                 AND se.created_at >= now() - interval '7 days'
                 AND (${nbhd}::uuid IS NULL OR se.neighbourhood_id = ${nbhd}::uuid))) AS active
      FROM cohort c
    )
    SELECT count(*) AS signed_up,
           count(*) FILTER (WHERE colony) AS colony_chosen,
           count(*) FILTER (WHERE colony AND verified) AS verified,
           count(*) FILTER (WHERE colony AND verified AND active) AS active_this_week
    FROM steps`);
  const row = r.rows[0]!;
  return {
    signed_up: Number(row.signed_up),
    colony_chosen: Number(row.colony_chosen),
    verified: Number(row.verified),
    active_this_week: Number(row.active_this_week),
  };
}
