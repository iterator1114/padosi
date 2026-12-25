import { sql } from 'drizzle-orm';
import type { Db, Tx } from '@/platform/db/client.js';
import { termsVersion, type LegalPage, type Purpose } from './rules.js';

type Local = { en: string; hi?: string };

export type ConfigRow = {
  min_supported_version: string;
  recommended_version: string;
  update_info: { size_mb: number | null; whats_new: Local[] };
  flags: Record<string, unknown>;
  banner: { text: Local; severity: 'info' | 'warn' | 'critical' } | null;
  grievance: { name: string; email: string; reply_days: number } | null;
  updated_at: Date;
  updated_by: string | null;
  country_flags: Record<string, unknown> | null;
};

export async function config(db: Db | Tx, lock = false) {
  const r = await db.execute<ConfigRow>(sql`
    SELECT a.min_supported_version, a.recommended_version, a.update_info, a.flags, a.banner, a.grievance,
           a.updated_at, u.name AS updated_by,
           (SELECT feature_flags FROM country_config WHERE country_code = 'IN') AS country_flags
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
    flags?: unknown;
    banner?: unknown;
    grievance?: unknown;
  },
) {
  const json = (v: unknown) => (v === null ? sql`NULL` : sql`${JSON.stringify(v)}::jsonb`);
  const parts = [sql`updated_by = ${userId}`, sql`updated_at = now()`];
  if (set.min !== undefined) parts.push(sql`min_supported_version = ${set.min}`);
  if (set.recommended !== undefined) parts.push(sql`recommended_version = ${set.recommended}`);
  if (set.update !== undefined) parts.push(sql`update_info = ${json(set.update)}`);
  if (set.flags !== undefined) parts.push(sql`flags = ${json(set.flags)}`);
  if (set.banner !== undefined) parts.push(sql`banner = ${json(set.banner)}`);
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
