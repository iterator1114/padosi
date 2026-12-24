import { NotificationService } from '@/modules/notifications/service.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import * as repo from './repo.js';
import { DEFAULT_ESSENTIALS, defaultId, reminderDue } from './rules.js';
import type { EssentialsInput, TimingsInput } from './schemas.js';

/** Jobs read across colonies: RLS allows it in staff mode only. */
const SYSTEM = { userId: null, nbhdIds: [], staff: true } as const;
type Lang = 'en' | 'hi';

const DEFAULTS: repo.StoredEssential[] = DEFAULT_ESSENTIALS.map((d) => ({
  id: defaultId(d.key),
  key: d.key,
  category: d.category,
  name: null,
  phone: d.phone,
}));
const defaultFor = (key: string | null) => (key ? DEFAULT_ESSENTIALS.find((d) => d.key === key) : undefined);

interface Viewer {
  userId: string;
  admin: boolean;
}

/**
 * The Essentials card (helplines, hospitals, utility numbers) and the timings board (water, garbage
 * van, milk). Verified residents read both; only an RWA admin of the colony changes them (BR-35).
 * A colony starts with the national numbers; the admin may edit or remove them.
 */
export class EssentialsService {
  constructor(private readonly c: Container) {}

  // ---------------------------------------------------------------- essentials

  async essentials(auth: AuthContext, neighbourhoodId: string, lang: Lang) {
    return this.inColony(auth, neighbourhoodId, async (tx, v) =>
      this.essentialsView(tx, neighbourhoodId, v, lang),
    );
  }

  async saveEssentials(
    auth: AuthContext,
    neighbourhoodId: string,
    input: EssentialsInput,
    lang: Lang,
    ip: string,
  ) {
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      this.mustAdmin(v);
      const before = (await repo.essentials(tx, neighbourhoodId))?.items ?? DEFAULTS;
      const known = new Map(before.map((e) => [e.id, e]));
      const used = new Set<string>();
      const items = input.items.map((i): repo.StoredEssential => {
        const old = i.id && !used.has(i.id) ? known.get(i.id) : undefined;
        const id = old ? old.id : newId();
        used.add(id);
        const d = defaultFor(old?.key ?? null);
        // A default keeps showing in each reader's language until its name is changed.
        const sameName = d !== undefined && (i.name === d.en || i.name === d.hi);
        return {
          id,
          key: old?.key ?? null,
          category: i.category,
          name: sameName ? null : i.name,
          phone: i.phone,
        };
      });
      await repo.saveEssentials(tx, neighbourhoodId, v.userId, items);
      await this.audit(tx, v.userId, 'essentials.updated', neighbourhoodId, ip);
      return this.essentialsView(tx, neighbourhoodId, v, lang);
    });
  }

  private async essentialsView(tx: Tx, neighbourhoodId: string, v: Viewer, lang: Lang) {
    const row = await repo.essentials(tx, neighbourhoodId);
    const items = row?.items ?? DEFAULTS;
    return {
      data: items.map((e) => {
        const d = defaultFor(e.key);
        return {
          id: e.id,
          category: e.category,
          name: e.name ?? (d ? d[lang] : ''),
          phone: e.phone,
          is_default: d !== undefined,
        };
      }),
      edited: row !== null,
      updated_at: row ? new Date(row.updated_at).toISOString() : null,
      can_edit: v.admin,
    };
  }

  // ---------------------------------------------------------------- timings

  async timings(auth: AuthContext, neighbourhoodId: string) {
    return this.inColony(auth, neighbourhoodId, async (tx, v) => this.timingsView(tx, neighbourhoodId, v));
  }

  async saveTimings(auth: AuthContext, neighbourhoodId: string, input: TimingsInput, ip: string) {
    const used = new Set<string>();
    const view = await this.inColony(auth, neighbourhoodId, async (tx, v) => {
      this.mustAdmin(v);
      const known = new Set(((await repo.timings(tx, neighbourhoodId))?.items ?? []).map((t) => t.id));
      const items = input.items.map((i): repo.StoredTiming => {
        const id = i.id && known.has(i.id) && !used.has(i.id) ? i.id : newId();
        used.add(id);
        return { id, label: i.label, time: i.time, days: [...new Set(i.days)] };
      });
      await repo.saveTimings(tx, neighbourhoodId, v.userId, items);
      await this.audit(tx, v.userId, 'timings.updated', neighbourhoodId, ip);
      return this.timingsView(tx, neighbourhoodId, v);
    });
    // Other residents' reminders of removed timings: their rows are theirs under RLS, so staff mode.
    // Left over if this fails, they are harmless: reminders only go for timings on the board.
    await withTenantTx(this.c.db, SYSTEM, (tx) => repo.dropReminders(tx, neighbourhoodId, [...used]));
    return view;
  }

  async setReminder(auth: AuthContext, neighbourhoodId: string, timingId: string, on: boolean) {
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      const items = (await repo.timings(tx, neighbourhoodId))?.items ?? [];
      if (!items.some((t) => t.id === timingId)) throw new AppError('NOT_FOUND');
      await repo.setReminder(tx, v.userId, neighbourhoodId, timingId, on);
      return { timing_id: timingId, on };
    });
  }

  /** For Colony Status (RES-19): the board with this user's reminders, inside the caller's transaction. */
  async timingsFor(tx: Tx, userId: string, neighbourhoodId: string) {
    const items = (await repo.timings(tx, neighbourhoodId))?.items ?? [];
    const mine = items.length ? await repo.myReminders(tx, userId, neighbourhoodId) : new Set<string>();
    return items.map((t) => ({ ...t, remind: mine.has(t.id) }));
  }

  private async timingsView(tx: Tx, neighbourhoodId: string, v: Viewer) {
    const row = await repo.timings(tx, neighbourhoodId);
    return {
      data: await this.timingsFor(tx, v.userId, neighbourhoodId),
      updated_at: row ? new Date(row.updated_at).toISOString() : null,
      can_edit: v.admin,
    };
  }

  // ---------------------------------------------------------------- job

  /**
   * Pushes "Water supply at 6:30 am" 30 minutes before each timing, to the people who asked.
   * Run every 5 minutes: a reminder is sent once per timing per day, however often this runs.
   */
  async sendReminders(now = new Date()) {
    const zone = this.c.env.NOTIFY_TIME_ZONE;
    const due = await withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const out: { timing: repo.StoredTiming; date: string; userIds: string[] }[] = [];
      for (const board of await repo.allTimings(tx))
        for (const timing of board.items) {
          const at = reminderDue(timing, now, zone);
          if (!at) continue;
          const userIds = await repo.reminderUsers(tx, board.neighbourhood_id, timing.id);
          if (userIds.length) out.push({ timing, date: at.date, userIds });
        }
      return out;
    });
    const notify = new NotificationService(this.c);
    let affected = 0;
    for (const d of due) {
      const r = await notify.notify({
        type: 'timing.reminder',
        userIds: d.userIds,
        eventId: `timing:${d.timing.id}:${d.date}`,
        params: { label: d.timing.label, time: d.timing.time },
      });
      affected += r.created;
    }
    return { affected };
  }

  // ---------------------------------------------------------------- helpers

  private mustAdmin(v: Viewer) {
    if (!v.admin) throw new AppError('ROLE_FORBIDDEN', 'Only an RWA admin of this colony can change this.');
  }

  private inColony<T>(auth: AuthContext, neighbourhoodId: string, fn: (tx: Tx, v: Viewer) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) => {
      const roles = await repo.myAdminRoles(tx, auth.userId, neighbourhoodId);
      if (roles === null) throw new AppError('MEMBERSHIP_REQUIRED');
      return fn(tx, { userId: auth.userId, admin: roles.length > 0 });
    });
  }

  private async audit(tx: Tx, actorId: string, action: string, neighbourhoodId: string, ip: string) {
    await tx.insert(auditLog).values({
      id: newId(),
      actorId,
      actorType: 'user',
      action,
      targetType: 'neighbourhood',
      targetId: neighbourhoodId,
      ip,
    });
  }
}
