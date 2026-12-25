import { hasTermsConsent } from '@/modules/config/service.js';
import type { Container } from '@/platform/container.js';
import { withTenantTx } from '@/platform/db/tx.js';
import type { AuthContext } from '@/platform/http/types.js';
import { hmac } from '@/platform/security/crypto.js';
import { CATALOGUE_VERSION, checkEvent } from './catalogue.js';
import * as repo from './repo.js';
import type { EventInput } from './schemas.js';

/** How old an event may be: the app keeps up to 500 events offline. */
const MAX_AGE_MS = 30 * 24 * 3600_000;
/** Phone clocks drift a little. */
const MAX_AHEAD_MS = 5 * 60_000;

/** App analytics (BE-17, TR-DATA-01 to 04). */
export class AnalyticsService {
  constructor(private readonly c: Container) {}

  /** Pseudonymous id: the same for one user, and not reversible to their id without the server secret. */
  anonId(userId: string) {
    return hmac(this.c.env.PHONE_HASH_PEPPER, `analytics:${userId}`).toString('hex').slice(0, 32);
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
}
