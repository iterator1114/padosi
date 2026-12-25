import { sql } from 'drizzle-orm';
import type { Db, Tx } from '@/platform/db/client.js';
import { termsVersion, type BannerSeverity, type LegalPage, type Purpose } from './rules.js';

type Local = { en: string; hi?: string };

export type ConfigRow = {
  min_supported_version: string;
  recommended_version: string;
  update_info: { size_mb: number | null; whats_new: Local[] };
  grievance: { name: string; email: string; reply_days: number } | null;
  updated_at: Date;
  updated_by: string | null;
};

export async function config(db: Db | Tx, lock = false) {
  const r = await db.execute<ConfigRow>(sql`
    SELECT a.min_supported_version, a.recommended_version, a.update_info, a.grievance,
           a.updated_at, u.name AS updated_by
    FROM app_config a LEFT JOIN users u ON u.id = a.updated_by
    ${lock ? sql`FOR UPDATE OF a` : sql``}`);
  const row = r.rows[0];
  return row && { ...row, updated_at: new Date(row.updated_at) };
}

export async function updateConfig(
  tx: Tx,
  userId: string,
  set: {
    min?: string;
    recommended?: string;
    update?: unknown;
    grievance?: unknown;
  },
) {
  const json = (v: unknown) => (v === null ? sql`NULL` : sql`${JSON.stringify(v)}::jsonb`);
  const parts = [sql`updated_by = ${userId}`, sql`updated_at = now()`];
  if (set.min !== undefined) parts.push(sql`min_supported_version = ${set.min}`);
  if (set.recommended !== undefined) parts.push(sql`recommended_version = ${set.recommended}`);
  if (set.update !== undefined) parts.push(sql`update_info = ${json(set.update)}`);
  if (set.grievance !== undefined) parts.push(sql`grievance = ${json(set.grievance)}`);
  await tx.execute(sql`UPDATE app_config SET ${sql.join(parts, sql`, `)} WHERE id`);
}

export type LegalRow = {
  page: LegalPage;
  version: number;
  title: Local;
  body: Local;
  note: string | null;
  published_at: Date;
  published_by: string | null;
};

/** The latest version of each published page. */
export async function latestPages(db: Db | Tx) {
  const r = await db.execute<LegalRow>(sql`
    SELECT DISTINCT ON (l.page) l.page, l.version, l.title, l.body, l.note, l.published_at,
           u.name AS published_by
    FROM legal_pages l LEFT JOIN users u ON u.id = l.published_by
    ORDER BY l.page, l.version DESC`);
  return r.rows.map((x) => ({ ...x, published_at: new Date(x.published_at) }));
}

export async function latestPage(db: Db | Tx, page: LegalPage) {
  return (await latestPages(db)).find((p) => p.page === page) ?? null;
}

/** Only the version numbers: for "Terms & privacy v2.3". */
export async function currentTermsVersion(db: Db | Tx) {
  const r = await db.execute<{ terms: number; privacy: number }>(sql`
    SELECT coalesce(max(version) FILTER (WHERE page = 'terms'), 0)::int AS terms,
           coalesce(max(version) FILTER (WHERE page = 'privacy'), 0)::int AS privacy
    FROM legal_pages WHERE page IN ('terms', 'privacy')`);
  const row = r.rows[0]!;
  return termsVersion(row.terms, row.privacy);
}

export async function publish(
  tx: Tx,
  row: { id: string; page: LegalPage; title: Local; body: Local; note: string | null; by: string },
) {
  // Two team members publishing at once: one waits, then takes the next number.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'legal:' + row.page}, 0))`);
  const r = await tx.execute<{ version: number; published_at: Date }>(sql`
    INSERT INTO legal_pages (id, page, version, title, body, note, published_by)
    SELECT ${row.id}, ${row.page}, coalesce(max(version), 0) + 1, ${JSON.stringify(row.title)}::jsonb,
           ${JSON.stringify(row.body)}::jsonb, ${row.note}, ${row.by}
    FROM legal_pages WHERE page = ${row.page}
    RETURNING version, published_at`);
  const out = r.rows[0]!;
  return { version: out.version, published_at: new Date(out.published_at) };
}

// ---------------------------------------------------------------- consents

export type ConsentRow = {
  id: string;
  purpose: Purpose;
  notice_version: string;
  given_at: Date;
  withdrawn_at: Date | null;
};

const consentRow = (x: ConsentRow): ConsentRow => ({
  ...x,
  given_at: new Date(x.given_at),
  withdrawn_at: x.withdrawn_at ? new Date(x.withdrawn_at) : null,
});

export async function liveConsent(tx: Tx, userId: string, purpose: Purpose) {
  const r = await tx.execute<ConsentRow>(sql`
    SELECT id, purpose, notice_version, given_at, withdrawn_at FROM consents
    WHERE user_id = ${userId} AND purpose = ${purpose} AND withdrawn_at IS NULL
    FOR UPDATE`);
  return r.rows[0] ? consentRow(r.rows[0]) : null;
}

/** Whether the user has a live grant, without locking it. */
export async function hasLive(tx: Tx, userId: string, purpose: Purpose) {
  const r = await tx.execute<{ ok: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM consents WHERE user_id = ${userId} AND purpose = ${purpose} AND withdrawn_at IS NULL
    ) AS ok`);
  return r.rows[0]?.ok === true;
}

export async function grant(tx: Tx, row: { id: string; userId: string; purpose: Purpose; version: string }) {
  const r = await tx.execute<ConsentRow>(sql`
    INSERT INTO consents (id, user_id, purpose, notice_version)
    VALUES (${row.id}, ${row.userId}, ${row.purpose}, ${row.version})
    RETURNING id, purpose, notice_version, given_at, withdrawn_at`);
  return consentRow(r.rows[0]!);
}

export async function withdraw(tx: Tx, id: string) {
  const r = await tx.execute<ConsentRow>(sql`
    UPDATE consents SET withdrawn_at = now() WHERE id = ${id}
    RETURNING id, purpose, notice_version, given_at, withdrawn_at`);
  return consentRow(r.rows[0]!);
}

/** The latest record of each purpose. */
export async function latestConsents(tx: Tx, userId: string) {
  const r = await tx.execute<ConsentRow>(sql`
    SELECT * FROM (
      SELECT DISTINCT ON (purpose) id, purpose, notice_version, given_at, withdrawn_at FROM consents
      WHERE user_id = ${userId} ORDER BY purpose, given_at DESC
    ) c ORDER BY given_at DESC`);
  return r.rows.map(consentRow);
}

// ---------------------------------------------------------------- banners (CON-14)

export type BannerRow = {
  id: string;
  severity: BannerSeverity;
  text: Local;
  neighbourhood_id: string | null;
  neighbourhood_name: Local | null;
  hide_at: Date;
  notify_rwa: boolean;
  created_at: Date;
  created_by: string | null;
  ended_at: Date | null;
  ended_by: string | null;
};

const bannerSelect = sql`
  SELECT b.id, b.severity, b.text, b.neighbourhood_id, p.name AS neighbourhood_name, b.hide_at, b.notify_rwa,
         b.created_at, cu.name AS created_by, b.ended_at, eu.name AS ended_by
  FROM app_banners b
  LEFT JOIN neighbourhoods n ON n.id = b.neighbourhood_id
  LEFT JOIN places p ON p.id = n.place_id
  LEFT JOIN users cu ON cu.id = b.created_by
  LEFT JOIN users eu ON eu.id = b.ended_by`;

const bannerRow = (x: BannerRow): BannerRow => ({
  ...x,
  hide_at: new Date(x.hide_at),
  created_at: new Date(x.created_at),
  ended_at: x.ended_at ? new Date(x.ended_at) : null,
});

/** Showing now. */
export async function liveBanners(db: Db | Tx) {
  const r = await db.execute<BannerRow>(sql`${bannerSelect}
    WHERE b.ended_at IS NULL AND b.hide_at > now() ORDER BY b.created_at DESC`);
  return r.rows.map(bannerRow);
}

/** Ended: taken down or past hide_at. */
export async function pastBanners(tx: Tx, limit: number) {
  const r = await tx.execute<BannerRow>(sql`${bannerSelect}
    WHERE b.ended_at IS NOT NULL OR b.hide_at <= now() ORDER BY b.created_at DESC LIMIT ${limit}`);
  return r.rows.map(bannerRow);
}

export async function banner(tx: Tx, id: string) {
  const r = await tx.execute<BannerRow>(sql`${bannerSelect} WHERE b.id = ${id}`);
  return r.rows[0] ? bannerRow(r.rows[0]) : null;
}

export async function insertBanner(
  tx: Tx,
  b: {
    id: string;
    severity: BannerSeverity;
    text: Local;
    neighbourhoodId: string | null;
    hideAt: Date;
    notifyRwa: boolean;
    by: string;
  },
) {
  await tx.execute(sql`
    INSERT INTO app_banners (id, severity, text, neighbourhood_id, hide_at, notify_rwa, created_by)
    VALUES (${b.id}, ${b.severity}, ${JSON.stringify(b.text)}::jsonb, ${b.neighbourhoodId},
            ${b.hideAt.toISOString()}, ${b.notifyRwa}, ${b.by})`);
}

/** Takes down what shows to the same audience: one banner at a time for all colonies, one per colony. */
export async function endBanners(
  tx: Tx,
  by: string,
  where: { id: string } | { neighbourhoodId: string | null },
) {
  const scope =
    'id' in where
      ? sql`id = ${where.id}`
      : where.neighbourhoodId === null
        ? sql`neighbourhood_id IS NULL`
        : sql`neighbourhood_id = ${where.neighbourhoodId}`;
  const r = await tx.execute<{ id: string }>(sql`
    UPDATE app_banners SET ended_at = now(), ended_by = ${by}
    WHERE ${scope} AND ended_at IS NULL AND hide_at > now() RETURNING id`);
  return r.rows.map((x) => x.id);
}

export async function colonyExists(tx: Tx, id: string) {
  const r = await tx.execute(sql`SELECT 1 FROM neighbourhoods WHERE id = ${id}`);
  return r.rows.length > 0;
}

/** RWA admins who get "Also send to RWA admins": of that colony, or of every pilot and live colony. */
export async function bannerRecipients(tx: Tx, neighbourhoodId: string | null) {
  const r = await tx.execute<{ user_id: string }>(sql`
    SELECT DISTINCT m.user_id FROM memberships m
    JOIN neighbourhoods n ON n.id = m.neighbourhood_id
    WHERE m.status = 'verified' AND cardinality(m.admin_roles) > 0
      AND ${neighbourhoodId === null ? sql`n.status IN ('pilot', 'live')` : sql`n.id = ${neighbourhoodId}`}`);
  return r.rows.map((x) => x.user_id);
}
