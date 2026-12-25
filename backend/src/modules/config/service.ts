import { createHash } from 'node:crypto';
import { DEFAULT_ESSENTIALS } from '@/modules/essentials/rules.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { withTenantTx, withTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enterStaffMode } from '@/platform/security/staff.js';
import * as repo from './repo.js';
import { compareVersions, LEGAL_PAGES, LOCALES, toHtml, type LegalPage, type Purpose } from './rules.js';
import type { AdminConfigPatchInput, ConsentInput, PublishInput } from './schemas.js';

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

/**
 * RES-02 "By continuing, you agree to our Terms and Privacy Policy": every login records the
 * current version, unless the user already accepted it. Inside the login transaction.
 */
export async function recordTermsAtLogin(tx: Tx, userId: string) {
  const version = await repo.currentTermsVersion(tx);
  const live = await repo.liveConsent(tx, userId, 'terms_privacy');
  if (live?.notice_version === version) return;
  if (live) await repo.withdraw(tx, live.id);
  await repo.grant(tx, { id: newId(), userId, purpose: 'terms_privacy', version });
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** An empty Hindi text is no Hindi text: the app then shows English. */
const local = (t: { en: string; hi?: string }) => (t.hi ? { en: t.en, hi: t.hi } : { en: t.en });

/** App config (BE-14), legal pages (BE-44) and consents (BE-10). */
export class ConfigService {
  constructor(private readonly c: Container) {}

  // ---------------------------------------------------------------- public

  /** GET /config, with an ETag so an unchanged config costs one short 304. */
  async publicConfig() {
    const { cfg, pages, terms } = await withTx(this.c.db, async (tx) => ({
      cfg: (await repo.config(tx))!,
      pages: await repo.latestPages(tx),
      terms: await repo.currentTermsVersion(tx),
    }));
    const page = (p: LegalPage) => {
      const x = pages.find((y) => y.page === p);
      return x ? { version: x.version, updated_at: x.published_at.toISOString() } : null;
    };
    const body = {
      min_supported_version: cfg.min_supported_version,
      recommended_version: cfg.recommended_version,
      update: {
        version: cfg.recommended_version,
        size_mb: cfg.update_info.size_mb ?? null,
        whats_new: cfg.update_info.whats_new ?? [],
      },
      // The team's switches win over the country defaults.
      flags: { ...(cfg.country_flags ?? {}), ...cfg.flags },
      banner: cfg.banner,
      emergency_numbers: DEFAULT_ESSENTIALS.map((e) => ({
        key: e.key,
        label: { en: e.en, hi: e.hi },
        number: e.phone,
      })),
      locales: [...LOCALES],
      legal: { guidelines: page('guidelines'), privacy: page('privacy'), terms: page('terms') },
      terms_version: terms,
      grievance: cfg.grievance,
    };
    const etag = `"${createHash('sha1').update(JSON.stringify(body)).digest('base64url').slice(0, 20)}"`;
    return { body, etag };
  }

  async legal(page: LegalPage, lang: 'en' | 'hi') {
    const p = await repo.latestPage(this.c.db, page);
    if (!p) throw new AppError('NOT_FOUND', 'This page is not published yet.');
    const hindi = lang === 'hi' && Boolean(p.body.hi);
    return {
      page,
      version: p.version,
      lang: hindi ? ('hi' as const) : ('en' as const),
      title: (hindi ? p.title.hi : undefined) ?? p.title.en,
      updated_at: p.published_at.toISOString(),
      html: toHtml(hindi ? p.body.hi! : p.body.en),
    };
  }

  // ---------------------------------------------------------------- Padosi team

  async adminConfig(auth: AuthContext) {
    return this.asStaff(auth, async (tx) => this.adminView((await repo.config(tx))!));
  }

  async patchConfig(auth: AuthContext, input: AdminConfigPatchInput, ip: string) {
    return this.asStaff(auth, async (tx) => {
      const now = (await repo.config(tx, true))!;
      const min = input.min_supported_version ?? now.min_supported_version;
      const recommended = input.recommended_version ?? now.recommended_version;
      if (compareVersions(recommended, min) < 0)
        throw invalid('recommended_version', 'The recommended version cannot be below the minimum.');
      await repo.updateConfig(tx, auth.userId, {
        min: input.min_supported_version,
        recommended: input.recommended_version,
        update: input.update && { ...input.update, whats_new: input.update.whats_new.map(local) },
        flags: input.flags,
        banner: input.banner && { ...input.banner, text: local(input.banner.text) },
        grievance: input.grievance,
      });
      await this.audit(tx, auth.userId, 'config.updated', 'app_config', null, ip, {
        fields: Object.keys(input).filter((k) => input[k as keyof AdminConfigPatchInput] !== undefined),
      });
      return this.adminView((await repo.config(tx))!);
    });
  }

  async adminLegal(auth: AuthContext) {
    return this.asStaff(auth, async (tx) => {
      const pages = await repo.latestPages(tx);
      return {
        pages: LEGAL_PAGES.map((page) => {
          const p = pages.find((x) => x.page === page);
          return {
            page,
            version: p?.version ?? 0,
            title: p?.title ?? null,
            body: p?.body ?? null,
            note: p?.note ?? null,
            published_at: iso(p?.published_at ?? null),
            published_by: p?.published_by ?? null,
          };
        }),
        terms_version: await repo.currentTermsVersion(tx),
      };
    });
  }

  async publish(auth: AuthContext, page: LegalPage, input: PublishInput, ip: string) {
    return this.asStaff(auth, async (tx) => {
      const id = newId();
      const out = await repo.publish(tx, {
        id,
        page,
        title: local(input.title),
        body: local(input.body),
        note: input.note || null,
        by: auth.userId,
      });
      await this.audit(tx, auth.userId, 'legal.published', 'legal_page', id, ip, {
        page,
        version: out.version,
      });
      return {
        page,
        version: out.version,
        published_at: out.published_at.toISOString(),
        terms_version: await repo.currentTermsVersion(tx),
      };
    });
  }

  // ---------------------------------------------------------------- consents

  async consents(auth: AuthContext) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const rows = await repo.latestConsents(tx, auth.userId);
      const terms = await repo.currentTermsVersion(tx);
      const accepted = rows.find((r) => r.purpose === 'terms_privacy' && !r.withdrawn_at);
      return {
        data: rows.map((r) => this.item(r)),
        terms_version: terms,
        terms_outdated: accepted?.notice_version !== terms,
      };
    });
  }

  async recordConsent(auth: AuthContext, input: ConsentInput, ip: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const purpose: Purpose = input.purpose;
      const live = await repo.liveConsent(tx, auth.userId, purpose);
      let row: repo.ConsentRow;
      if (input.granted) {
        if (purpose === 'terms_privacy') {
          const terms = await repo.currentTermsVersion(tx);
          if (input.notice_version !== terms)
            throw new AppError(
              'INVALID_STATE_TRANSITION',
              `The terms changed: show version ${terms} and send that.`,
              { terms_version: terms },
            );
        }
        if (live?.notice_version === input.notice_version) return this.recorded(live);
        if (live) await repo.withdraw(tx, live.id);
        row = await repo.grant(tx, {
          id: newId(),
          userId: auth.userId,
          purpose,
          version: input.notice_version,
        });
      } else {
        if (purpose === 'terms_privacy')
          throw new AppError(
            'INVALID_STATE_TRANSITION',
            'Terms and privacy are needed to use Padosi. To stop, delete the account instead.',
          );
        if (!live) {
          const last = (await repo.latestConsents(tx, auth.userId)).find((r) => r.purpose === purpose);
          if (last) return this.recorded(last);
          throw new AppError('NOT_FOUND', 'Nothing to withdraw: this was never allowed.');
        }
        row = await repo.withdraw(tx, live.id);
      }
      await this.audit(
        tx,
        auth.userId,
        input.granted ? 'consent.granted' : 'consent.withdrawn',
        'consent',
        row.id,
        ip,
        { purpose, notice_version: row.notice_version },
      );
      return this.recorded(row);
    });
  }

  // ---------------------------------------------------------------- helpers

  /** The answer to POST: the record as it is now. */
  private recorded(r: repo.ConsentRow) {
    return { ...this.item(r), recorded_at: (r.withdrawn_at ?? r.given_at).toISOString() };
  }

  private item(r: repo.ConsentRow) {
    return {
      purpose: r.purpose,
      notice_version: r.notice_version,
      allowed: r.withdrawn_at === null,
      given_at: r.given_at.toISOString(),
      withdrawn_at: iso(r.withdrawn_at),
    };
  }

  private adminView(cfg: repo.ConfigRow) {
    return {
      min_supported_version: cfg.min_supported_version,
      recommended_version: cfg.recommended_version,
      update: { size_mb: cfg.update_info.size_mb ?? null, whats_new: cfg.update_info.whats_new ?? [] },
      flags: cfg.flags,
      banner: cfg.banner,
      grievance: cfg.grievance,
      updated_at: cfg.updated_at.toISOString(),
      updated_by: cfg.updated_by,
    };
  }

  private asStaff<T>(auth: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      await enterStaffMode(tx, auth.userId);
      return fn(tx);
    });
  }

  private async audit(
    tx: Tx,
    actorId: string,
    action: string,
    targetType: string,
    targetId: string | null,
    ip: string,
    meta: Record<string, unknown>,
  ) {
    await tx
      .insert(auditLog)
      .values({ id: newId(), actorId, actorType: 'user', action, targetType, targetId, ip, after: meta });
  }
}
