import { IdentityService } from '@/modules/identity/service.js';
import type { Container } from '@/platform/container.js';
import { withTenantTx } from '@/platform/db/tx.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { PushUnavailableError, type PushMessage } from '@/platform/providers/push.js';
import { publishRealtime } from '@/platform/realtime/hub.js';
import * as repo from './repo.js';
import { DEFAULT_QUIET, INBOX_PAGE, pushDecision, QUIET_OFF, switchOn, type Prefs } from './rules.js';
import type { PrefsInput, ReadInput } from './schemas.js';
import type { CATEGORIES } from './templates.js';
import { LOCKED_SWITCHES, render, TEMPLATES, USER_SWITCHES, type NotificationType } from './templates.js';

export interface NotifyInput {
  type: NotificationType;
  userIds: string[];
  /** The queue event id. The same event never creates two notifications for one user. */
  eventId: string;
  params?: Record<string, string | number>;
  /** Not pushed to this device (the one that caused the event, like a new login). */
  exceptSessionId?: string;
}

export interface NotifyResult {
  created: number;
  pushed: number;
  skipped: number;
  failed: number;
}

/** Workers and jobs write across users: RLS allows it in staff mode only. */
const SYSTEM = { userId: null, nbhdIds: [], staff: true } as const;

/** Thrown when some pushes must be tried again. The queue retries the event; finished parts are not repeated. */
export class PushRetryError extends Error {
  constructor(readonly pending: number) {
    super(`${pending} push(es) to retry`);
    this.name = 'PushRetryError';
  }
}

export class NotificationService {
  private readonly identity: IdentityService;

  constructor(private readonly c: Container) {
    this.identity = new IdentityService(c);
  }

  // ---------------------------------------------------------------- sending (workers)

  /**
   * Inbox row for every user, live update to open apps, then push.
   * Safe to call again with the same event: rows are not duplicated and only unfinished pushes are retried.
   */
  async notify(input: NotifyInput): Promise<NotifyResult> {
    const result: NotifyResult = { created: 0, pushed: 0, skipped: 0, failed: 0 };
    const locales = await this.identity.localesOf([...new Set(input.userIds)]);
    const userIds = [...locales.keys()];
    if (userIds.length === 0) return result;

    const dedupeKey = `${input.eventId}:${input.type}`;
    const params = input.params ?? {};
    const rows = userIds.map((userId): repo.NewNotification => {
      const r = render(input.type, locales.get(userId)!, params);
      return {
        id: newId(),
        userId,
        type: input.type,
        category: r.category,
        title: r.title,
        body: r.body,
        deeplink: r.deeplink,
        data: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
        dedupeKey,
      };
    });
    const { urgent, ignoreQuiet } = render(input.type, 'en', params);

    const { created, pending, prefs, pushedToday } = await withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const created = await repo.insertMany(tx, rows);
      const pending = await repo.pendingPush(tx, dedupeKey, userIds);
      const ids = pending.map((p) => p.userId);
      return {
        created,
        pending,
        prefs: ids.length ? await repo.prefsOf(tx, ids) : [],
        pushedToday: ids.length ? await repo.pushedLastDay(tx, ids) : new Map<string, number>(),
      };
    });
    result.created = created.length;

    // Open apps see it at once, before the push provider is even called.
    await Promise.all(
      created.map((n) =>
        publishRealtime(this.c.redis, `user:${n.userId}`, 'notification.created', inboxItem(n)).catch(
          (err: unknown) => this.c.log.warn({ err }, 'realtime publish failed'),
        ),
      ),
    );

    // Who gets a push now.
    const prefsBy = new Map(prefs.map((p): [string, Prefs] => [p.userId, p]));
    const now = new Date();
    const skip = new Set<string>();
    const go = pending.filter((n) => {
      const reason = pushDecision(
        n.category as (typeof CATEGORIES)[number],
        prefsBy.get(n.userId),
        pushedToday.get(n.userId) ?? 0,
        now,
        this.c.env.NOTIFY_TIME_ZONE,
        ignoreQuiet,
      );
      if (reason) skip.add(n.id);
      return !reason;
    });

    const targets = await this.identity.pushTargets(
      go.map((n) => n.userId),
      input.exceptSessionId ? { exceptSessionId: input.exceptSessionId } : {},
    );
    const rowOf = new Map(go.map((n) => [n.userId, n]));
    const withPhone = new Set(targets.map((t) => t.userId));
    for (const n of go) if (!withPhone.has(n.userId)) skip.add(n.id);

    // Send in provider-sized batches. A user counts as pushed when at least one phone accepted it.
    const okUsers = new Set<string>();
    const retryUsers = new Set<string>();
    const tickets: { ticketId: string; sessionId: string }[] = [];
    const gone: string[] = [];
    let unavailable: unknown = null;

    for (let i = 0; i < targets.length && !unavailable; i += this.c.push.maxBatch) {
      const batch = targets.slice(i, i + this.c.push.maxBatch);
      const messages = batch.map((t): PushMessage => {
        const n = rowOf.get(t.userId)!;
        return {
          to: t.token,
          title: n.title,
          ...(n.body ? { body: n.body } : {}),
          data: { notification_id: n.id, type: n.type, ...(n.deeplink ? { deeplink: n.deeplink } : {}) },
          urgent,
        };
      });
      try {
        const results = await this.c.push.send(messages);
        results.forEach((r, j) => {
          const t = batch[j]!;
          if (r.ok) {
            okUsers.add(t.userId);
            if (r.ticketId) tickets.push({ ticketId: r.ticketId, sessionId: t.sessionId });
          } else if (r.reason === 'gone') gone.push(t.sessionId);
          else if (r.reason === 'retry') retryUsers.add(t.userId);
          else this.c.log.warn({ error: r.error, type: input.type }, 'push dropped by provider');
        });
      } catch (err) {
        if (!(err instanceof PushUnavailableError)) throw err;
        unavailable = err;
        for (const t of targets.slice(i)) retryUsers.add(t.userId);
      }
    }

    const sent: string[] = [];
    const failed: string[] = [];
    let stillPending = 0;
    for (const row of go) {
      if (skip.has(row.id)) continue;
      if (okUsers.has(row.userId)) sent.push(row.id);
      else if (retryUsers.has(row.userId)) stillPending++;
      else failed.push(row.id);
    }

    await withTenantTx(this.c.db, SYSTEM, async (tx) => {
      await repo.setPushStatus(tx, sent, 'sent');
      await repo.setPushStatus(tx, failed, 'failed');
      await repo.setPushStatus(tx, [...skip], 'skipped');
      await repo.insertTickets(tx, tickets);
    });
    if (gone.length) await this.identity.removePushTokens(gone);

    result.pushed = sent.length;
    result.skipped = skip.size;
    result.failed = failed.length;
    if (stillPending > 0) {
      this.c.log.warn({ err: unavailable, pending: stillPending }, 'some pushes will be retried');
      throw new PushRetryError(stillPending);
    }
    return result;
  }

  // ---------------------------------------------------------------- jobs

  /**
   * Expo's first answer only says "accepted". The receipt, ~15 min later, says whether the phone
   * still has the app; DeviceNotRegistered → remove that token. Run every 15 minutes.
   */
  async checkReceipts(): Promise<{ affected: number }> {
    const BATCH = 1000; // Expo's limit per receipts call
    const tickets = await withTenantTx(this.c.db, SYSTEM, (tx) => repo.ticketsToCheck(tx, BATCH));
    let affected = 0;
    if (tickets.length) {
      const receipts = await this.c.push.receipts(tickets.map((t) => t.ticketId));
      const gone = tickets.filter((t) => {
        const r = receipts.get(t.ticketId);
        return r && !r.ok && r.reason === 'gone';
      });
      for (const t of tickets) {
        const r = receipts.get(t.ticketId);
        if (r && !r.ok && r.reason !== 'gone')
          this.c.log.warn({ error: r.error }, 'push receipt: not delivered');
      }
      if (gone.length) await this.identity.removePushTokens([...new Set(gone.map((t) => t.sessionId))]);
      const done = tickets.filter((t) => receipts.has(t.ticketId)).map((t) => t.ticketId);
      await withTenantTx(this.c.db, SYSTEM, (tx) => repo.deleteTickets(tx, done));
      affected = done.length;
    }
    affected += await withTenantTx(this.c.db, SYSTEM, (tx) => repo.deleteStaleTickets(tx));
    return { affected };
  }

  /** The inbox keeps 90 days. Run daily. */
  async cleanup(): Promise<{ affected: number }> {
    const affected = await withTenantTx(this.c.db, SYSTEM, (tx) => repo.deleteOldNotifications(tx, 90));
    return { affected };
  }

  // ---------------------------------------------------------------- inbox (API)

  async inbox(auth: AuthContext, cursor: string | undefined, lang?: 'en' | 'hi') {
    return withTenantTx(this.c.db, own(auth), async (tx) => {
      const rows = await repo.page(tx, auth.userId, cursor, INBOX_PAGE + 1);
      const items = rows.slice(0, INBOX_PAGE);
      return {
        data: items.map((n) => inboxItem(n, lang)),
        unread_count: await repo.unreadCount(tx, auth.userId),
        next_cursor: rows.length > INBOX_PAGE ? items[items.length - 1]!.id : null,
      };
    });
  }

  async markRead(auth: AuthContext, input: ReadInput) {
    return withTenantTx(this.c.db, own(auth), async (tx) => {
      await repo.markRead(tx, auth.userId, input.all ? 'all' : (input.ids ?? []));
      return { unread_count: await repo.unreadCount(tx, auth.userId) };
    });
  }

  async getPrefs(auth: AuthContext) {
    const row = await withTenantTx(this.c.db, own(auth), (tx) => repo.getPrefs(tx, auth.userId));
    return prefsView(row);
  }

  async putPrefs(auth: AuthContext, input: PrefsInput) {
    return withTenantTx(this.c.db, own(auth), async (tx) => {
      const current = await repo.getPrefs(tx, auth.userId);
      const categories: Record<string, boolean> = { ...(current?.categories ?? {}) };
      for (const k of USER_SWITCHES) {
        const v = input.categories?.[k];
        if (v !== undefined) categories[k] = v;
      }
      const enabled = input.quiet_hours?.enabled ?? (current ? quietEnabled(current) : true);
      const window = enabled ? DEFAULT_QUIET : QUIET_OFF;
      const quietFrom = window.from;
      const quietTo = window.to;
      await repo.upsertPrefs(tx, auth.userId, { categories, quietFrom, quietTo });
      return prefsView({ categories, quietFrom, quietTo });
    });
  }
}

const own = (auth: AuthContext) => ({ userId: auth.userId, nbhdIds: auth.nbhdIds });

const hhmm = (t: string | undefined) => t?.slice(0, 5);

function inboxItem(
  n: {
    id: string;
    type: string;
    category: string;
    title: string;
    body: string | null;
    deeplink: string | null;
    data?: Record<string, string>;
    readAt: Date | null;
    createdAt: Date;
  },
  lang?: 'en' | 'hi',
) {
  // The template's params are kept in `data`, so the text can be made again in the screen's language.
  const text = lang && n.type in TEMPLATES ? render(n.type as NotificationType, lang, n.data ?? {}) : null;
  return {
    id: n.id,
    type: n.type,
    category: n.category,
    title: text?.title ?? n.title,
    body: text?.body ?? n.body,
    deeplink: n.deeplink,
    read: n.readAt !== null,
    created_at: n.createdAt.toISOString(),
  };
}

const quietEnabled = (p: { quietFrom: string; quietTo: string }) => hhmm(p.quietFrom) !== hhmm(p.quietTo);

function prefsView(row: Prefs | undefined) {
  return {
    categories: {
      notices: switchOn(row, 'notices'),
      complaints: switchOn(row, 'complaints'),
      feed: switchOn(row, 'feed'),
      safety: true,
    },
    always_on: [...LOCKED_SWITCHES] as 'safety'[],
    quiet_hours: { enabled: row ? quietEnabled(row) : true, ...DEFAULT_QUIET },
  };
}
