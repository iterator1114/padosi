import { hasTermsConsent } from '@/modules/config/service.js';
import type { Container } from '@/platform/container.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { enterStaffMode } from '@/platform/security/staff.js';
import { CATALOGUE_VERSION, checkEvent } from './catalogue.js';
import * as repo from './repo.js';
import { anonId } from './track.js';
import { FUNNEL_MAX_DAYS, FUNNEL_STEPS, type EventInput, type FunnelInput } from './schemas.js';

/** How old an event may be: the app keeps up to 500 events offline. */
const MAX_AGE_MS = 30 * 24 * 3600_000;
/** Phone clocks drift a little. */
const MAX_AHEAD_MS = 5 * 60_000;

/** App analytics (BE-17, TR-DATA-01 to 04). */
export class AnalyticsService {
  constructor(private readonly c: Container) {}

  /** Pseudonymous id: the same for one user, and not reversible to their id without the server secret. */
  anonId(userId: string) {
    return anonId(this.c.env, userId);
  }

  async ingest(auth: AuthContext, events: EventInput[]) {
    const errors: { event_id: string; reason: string }[] = [];
    const accepted = await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      if (!(await hasTermsConsent(tx, auth.userId))) {
        for (const e of events) errors.push({ event_id: e.event_id, reason: 'no_consent' });
        return 0;
      }
      const d = await repo.device(tx, auth.sessionId);
      const anon = this.anonId(auth.userId);
      const nbhd = auth.nbhdIds[0] ?? null;
      const now = Date.now();
      const seen = new Set<string>();
      const rows: repo.EventRow[] = [];
      let ok = 0;
      for (const e of events) {
        const at = new Date(e.event_ts);
        const reason =
          at.getTime() < now - MAX_AGE_MS || at.getTime() > now + MAX_AHEAD_MS
            ? 'bad_time'
            : checkEvent(e.event_name, e.props ?? {});
        if (reason) {
          errors.push({ event_id: e.event_id, reason });
          continue;
        }
        ok++;
        if (seen.has(e.event_id)) continue;
        seen.add(e.event_id);
        rows.push({
          event_id: e.event_id,
          event_name: e.event_name,
          event_ts: at.toISOString(),
          anon_user_id: anon,
          nbhd_id: nbhd,
          platform: d.platform,
          app_version: d.app_version,
          locale: d.locale,
          catalogue_version: CATALOGUE_VERSION,
          props: e.props ?? {},
        });
      }
      await repo.insert(tx, rows);
      return ok;
    });
    return { accepted, rejected: errors.length, errors };
  }

  /** Signup funnel for the Padosi team (DATA-02). */
  async funnel(auth: AuthContext, q: FunnelInput) {
    const to = q.to ?? indiaDay(Date.now());
    const from = q.from ?? addDays(to, -29);
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (days < 0) throw invalid('from', '`from` must be on or before `to`.');
    if (days >= FUNNEL_MAX_DAYS) throw invalid('from', `At most ${FUNNEL_MAX_DAYS} days.`);
    const nbhd = q.neighbourhood_id ?? null;

    const counts = await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      await enterStaffMode(tx, auth);
      return repo.funnel(tx, from, to, nbhd);
    });

    const keys = nbhd ? FUNNEL_STEPS.slice(1) : FUNNEL_STEPS;
    const start = counts[keys[0]!];
    const steps = keys.map((key, i) => {
      const users = counts[key];
      const prev = i === 0 ? null : counts[keys[i - 1]!];
      return {
        key,
        users,
        pct_of_start: pct(users, start),
        drop_off_pct: prev === null ? null : prev === 0 ? 0 : round1(100 - (users / prev) * 100),
      };
    });
    return { from, to, neighbourhood_id: nbhd, steps };
  }
}

const IST_MS = 330 * 60_000;
const indiaDay = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
const round1 = (n: number) => Math.round(n * 10) / 10;
const pct = (n: number, of: number) => (of === 0 ? 0 : round1((n / of) * 100));
const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });
