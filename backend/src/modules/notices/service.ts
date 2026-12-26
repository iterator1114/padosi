import type { ColonyService } from '@/modules/colony/service.js';
import { UploadService } from '@/modules/uploads/service.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog, type NoticeAttachment } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import * as repo from './repo.js';
import {
  decodeCursor,
  encodeCursor,
  isFuture,
  iso,
  PAGE,
  percent,
  PUSH_REMINDER_GAP_MS,
  UNREAD_LIST_MAX,
} from './rules.js';
import type {
  AdminListInput,
  CreateInput,
  ListInput,
  PatchInput,
  ReachInput,
  RemindInput,
} from './schemas.js';
import { NoticeSmsService } from './sms.js';
import { trackServer } from '@/modules/analytics/track.js';

/** Workers read across colonies: RLS allows it in staff mode only. */
const SYSTEM = { userId: null, nbhdIds: [], staff: true } as const;

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

/**
 * RWA notices: written and sent by the colony's admins (RWA-06, RWA-07), read by the residents they
 * are for (RES-17, RES-18). Sending fixes the list of homes, which the read report counts against.
 * The push goes out from the notification worker after the `notice.published` event.
 */
export class NoticeService {
  private readonly uploads: UploadService;
  private readonly sms: NoticeSmsService;

  constructor(
    private readonly c: Container,
    private readonly colony: ColonyService,
  ) {
    this.uploads = new UploadService(c);
    this.sms = new NoticeSmsService(c);
  }

  // ---------------------------------------------------------------- RWA admin

  /** The "Reach" box while the admin picks who gets it. */
  async reach(auth: AuthContext, neighbourhoodId: string, input: ReachInput) {
    return this.asAdminOf(auth, neighbourhoodId, async (tx) => {
      const blockIds = await this.checkAudience(tx, neighbourhoodId, input.scope, input.block_ids);
      return repo.reach(tx, neighbourhoodId, input.scope, blockIds);
    });
  }

  async create(auth: AuthContext, neighbourhoodId: string, input: CreateInput, ip: string) {
    if (!isFuture(input.expires_at)) throw invalid('expires_at', '"Show until" must be later than now.');
    return this.asAdminOf(auth, neighbourhoodId, async (tx, roles) => {
      const blockIds = await this.checkAudience(
        tx,
        neighbourhoodId,
        input.audience.scope,
        input.audience.block_ids ?? [],
      );
      const n = await repo.insert(tx, {
        id: newId(),
        neighbourhoodId,
        authorId: auth.userId,
        authorRole: roles[0] ?? 'admin',
        title: input.title,
        body: input.body,
        priority: input.priority,
        category: input.category,
        audienceScope: input.audience.scope,
        audienceBlockIds: blockIds,
        pinned: input.pinned,
        attachments: await this.attachFiles(tx, auth.userId, input.attachments, []),
        status: 'draft',
        expiresAt: input.expires_at ? new Date(input.expires_at) : null,
      });
      await this.audit(tx, auth.userId, 'notice.created', n.id, ip);
      if (input.draft) return { id: n.id, status: 'draft' as const, recipients: 0 };
      const recipients = await this.publishInTx(tx, auth.userId, n, ip);
      return { id: n.id, status: 'published' as const, recipients };
    });
  }

  /** RWA-07: every notice of the colony, drafts included, with read %. */
  async adminList(auth: AuthContext, neighbourhoodId: string, input: AdminListInput) {
    const after = this.cursor(input.cursor);
    return this.asAdminOf(auth, neighbourhoodId, async (tx) => {
      const rows = await repo.adminList(tx, neighbourhoodId, {
        status: input.status,
        after,
        limit: PAGE + 1,
      });
      const page = rows.slice(0, PAGE);
      const last = page.at(-1);
      const now = Date.now();
      return {
        data: page.map((r) => ({
          id: r.id,
          title: r.title,
          priority: r.priority,
          category: r.category,
          pinned: r.pinned,
          status: r.status,
          expired: r.expires_at !== null && new Date(r.expires_at).getTime() <= now,
          published_at: iso(r.published_at),
          expires_at: iso(r.expires_at),
          updated_at: iso(r.updated_at)!,
          recipients: r.total,
          read: r.read_units,
          read_percent: r.status === 'published' ? percent(r.read_units, r.total) : null,
        })),
        next_cursor: rows.length > PAGE && last ? encodeCursor(last.sort_at, last.id) : null,
      };
    });
  }

  /** Drafts can change everything. A sent notice keeps its priority, audience and files. */
  async patch(auth: AuthContext, id: string, input: PatchInput, ip: string) {
    if (input.expires_at !== undefined && !isFuture(input.expires_at))
      throw invalid('expires_at', '"Show until" must be later than now.');
    return this.asAdminOfNotice(auth, id, async (tx, n) => {
      if (
        n.status === 'published' &&
        (input.priority !== undefined || input.audience !== undefined || input.attachments !== undefined)
      )
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'Priority, audience and files cannot change after the notice is sent.',
        );
      const set: Partial<repo.NewNotice> = {};
      if (input.title !== undefined) set.title = input.title;
      if (input.body !== undefined) set.body = input.body;
      if (input.category !== undefined) set.category = input.category;
      if (input.pinned !== undefined) set.pinned = input.pinned;
      if (input.priority !== undefined) set.priority = input.priority;
      if (input.expires_at !== undefined)
        set.expiresAt = input.expires_at ? new Date(input.expires_at) : null;
      if (input.audience !== undefined) {
        set.audienceScope = input.audience.scope;
        set.audienceBlockIds = await this.checkAudience(
          tx,
          n.neighbourhoodId,
          input.audience.scope,
          input.audience.block_ids ?? [],
        );
      }
      if (input.attachments !== undefined)
        set.attachments = await this.attachFiles(tx, auth.userId, input.attachments, n.attachments);
      const updated = await repo.update(tx, n.id, set);
      await this.audit(tx, auth.userId, 'notice.edited', n.id, ip);
      return this.view(tx, auth.userId, updated);
    });
  }

  async publish(auth: AuthContext, id: string, ip: string) {
    return this.asAdminOfNotice(auth, id, async (tx, n) => {
      if (n.status !== 'draft')
        throw new AppError('INVALID_STATE_TRANSITION', 'This notice was already sent.');
      const recipients = await this.publishInTx(tx, auth.userId, n, ip);
      return { id: n.id, status: 'published' as const, recipients };
    });
  }

  /** "Take down": residents stop seeing it in the list now. Reads and the report stay. */
  async expire(auth: AuthContext, id: string, ip: string) {
    return this.asAdminOfNotice(auth, id, async (tx, n) => {
      if (n.status !== 'published')
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'Only a sent notice can be taken down. Delete a draft.',
        );
      const now = new Date();
      const updated = n.expiresAt && n.expiresAt <= now ? n : await repo.update(tx, n.id, { expiresAt: now });
      await this.audit(tx, auth.userId, 'notice.expired', n.id, ip);
      return this.view(tx, auth.userId, updated);
    });
  }

  /** Drafts only. A sent notice is taken down instead, so its read report stays. */
  async remove(auth: AuthContext, id: string, ip: string) {
    await this.asAdminOfNotice(auth, id, async (tx, n) => {
      if (n.status !== 'draft')
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'A sent notice cannot be deleted. Take it down instead.',
        );
      await repo.update(tx, n.id, { deletedAt: new Date() });
      await this.audit(tx, auth.userId, 'notice.deleted', n.id, ip);
    });
  }

  /**
   * RWA-07 "Remind": the homes that have not read it get an app reminder (any notice, every 6 hours
   * at most) or, for urgent notices, one SMS each (once; BR-20 sends it by itself after 24 hours).
   * The worker sends them after the `notice.reminder_requested` event.
   */
  async remind(auth: AuthContext, id: string, input: RemindInput, ip: string) {
    return this.asAdminOfNotice(auth, id, async (tx, n) => {
      const now = new Date();
      if (n.status !== 'published')
        throw new AppError('INVALID_STATE_TRANSITION', 'A draft has not been sent yet.');
      if (n.expiresAt && n.expiresAt <= now)
        throw new AppError('INVALID_STATE_TRANSITION', 'This notice is no longer showing.');
      if (input.channel === 'sms' && n.priority !== 'urgent')
        throw invalid('channel', 'SMS is only for urgent notices. Send an app reminder instead.');
      const s = await repo.stats(tx, n.id);
      const homes = s.total - s.read;
      if (homes === 0) throw new AppError('INVALID_STATE_TRANSITION', 'Every home has read it.');

      if (input.channel === 'push') {
        const wait = n.pushRemindedAt ? n.pushRemindedAt.getTime() + PUSH_REMINDER_GAP_MS - now.getTime() : 0;
        if (wait > 0)
          throw new AppError('RATE_LIMITED', 'An app reminder went out less than 6 hours ago.', {
            retry_after_s: Math.ceil(wait / 1000),
          });
        await repo.update(tx, n.id, { pushRemindedAt: now });
      } else {
        if (n.smsSentAt)
          throw new AppError('INVALID_STATE_TRANSITION', 'The SMS for this notice already went out.');
        await repo.update(tx, n.id, { smsSentAt: now, smsSentBy: 'rwa' });
      }
      await enqueue(tx, 'notice.reminder_requested', n.id, {
        notice_id: n.id,
        neighbourhood_id: n.neighbourhoodId,
        channel: input.channel,
        by: 'rwa',
      });
      await this.audit(tx, auth.userId, `notice.reminded_${input.channel}`, n.id, ip);
      await trackServer(tx, this.c, {
        name: 'notice_reminder_sent',
        userId: auth.userId,
        nbhdId: n.neighbourhoodId,
        props: { channel: input.channel, by: 'rwa' },
      });
      return { channel: input.channel, homes, sent_at: now.toISOString() };
    });
  }

  /** RWA-07 side panel: read % overall and by block, and the homes that have not read it. */
  async reads(auth: AuthContext, id: string) {
    const report = await this.readReport(auth, id);
    const sms = report.reminders.sms_sent_at ? await this.sms.summary(id) : null;
    return { ...report, reminders: { ...report.reminders, sms } };
  }

  private async readReport(auth: AuthContext, id: string) {
    return this.asAdminOfNotice(auth, id, async (tx, n) => {
      if (n.status !== 'published')
        throw new AppError('INVALID_STATE_TRANSITION', 'A draft has no read report yet.');
      const [total, blocks, unread] = [
        await repo.stats(tx, n.id),
        await repo.byBlock(tx, n.id),
        await repo.unreadHomes(tx, n.id, UNREAD_LIST_MAX),
      ];
      blocks.sort((a, b) => {
        if (!a.block || !b.block) return a.block ? -1 : b.block ? 1 : 0;
        return a.block.en.localeCompare(b.block.en, 'en', { numeric: true });
      });
      return {
        total: total.total,
        read: total.read,
        read_percent: percent(total.read, total.total),
        by_block: blocks.map((b) => ({
          block_id: b.block_id,
          block: b.block,
          total: b.total,
          read: b.read,
          read_percent: percent(b.read, b.total),
        })),
        unread_count: total.total - total.read,
        unread: unread.map((u) => ({
          unit_id: u.unit_id,
          unit_label: u.unit_label,
          block: u.block,
          name: u.name,
        })),
        reminders: {
          push_sent_at: iso(n.pushRemindedAt),
          push_next_at: n.pushRemindedAt
            ? new Date(n.pushRemindedAt.getTime() + PUSH_REMINDER_GAP_MS).toISOString()
            : null,
          sms_available: n.priority === 'urgent',
          sms_sent_at: iso(n.smsSentAt),
          sms_sent_by: n.smsSentBy,
        },
      };
    });
  }

  // ---------------------------------------------------------------- residents

  /** RES-17: live notices for this resident. Pinned first on the first page, then newest first. */
  async list(auth: AuthContext, neighbourhoodId: string, input: ListInput) {
    const after = this.cursor(input.cursor);
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) => {
      const viewer = await this.viewer(tx, auth.userId, neighbourhoodId);
      const filters = { priority: input.priority, category: input.category };
      const pinned = after
        ? []
        : await repo.feed(tx, neighbourhoodId, viewer, { ...filters, pinned: true, limit: PAGE });
      const rows = await repo.feed(tx, neighbourhoodId, viewer, {
        ...filters,
        pinned: false,
        after,
        limit: PAGE + 1,
      });
      const page = rows.slice(0, PAGE);
      const last = page.at(-1);
      return {
        data: [...pinned, ...page].map((r) => ({
          id: r.id,
          title: r.title,
          priority: r.priority,
          category: r.category,
          pinned: r.pinned,
          read: r.read,
          read_percent: percent(r.read_units, r.total),
          published_at: iso(r.published_at)!,
        })),
        next_cursor: rows.length > PAGE && last ? encodeCursor(last.published_at, last.id) : null,
      };
    });
  }

  /** RES-18 for residents it was sent to; any notice, drafts too, for the colony's admins. */
  async detail(auth: AuthContext, id: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const n = await repo.get(tx, id);
      if (!n) throw new AppError('NOT_FOUND');
      const homes = await repo.myHomes(tx, auth.userId, n.neighbourhoodId);
      if (homes.length === 0 || !canSee(toViewer(auth.userId, homes), n)) throw new AppError('NOT_FOUND');
      return this.view(tx, auth.userId, n);
    });
  }

  /** "Got it". Safe to send again. Counts for the reader's home. */
  async read(auth: AuthContext, id: string) {
    await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const n = await repo.get(tx, id);
      if (!n) throw new AppError('NOT_FOUND');
      const homes = await repo.myHomes(tx, auth.userId, n.neighbourhoodId);
      if (homes.length === 0 || !canSee(toViewer(auth.userId, homes), n)) throw new AppError('NOT_FOUND');
      if (n.status !== 'published') throw new AppError('INVALID_STATE_TRANSITION', 'This notice is a draft.');
      let unitId = homes.find((h) => h.unit_id)?.unit_id ?? null;
      for (const h of homes)
        if (h.unit_id && (await repo.isRecipient(tx, n.id, h.unit_id))) {
          unitId = h.unit_id;
          break;
        }
      await repo.markRead(tx, n, auth.userId, unitId);
    });
  }

  // ---------------------------------------------------------------- other modules

  /** The "Last notice" card on the RWA dashboard. The caller already checked the admin. */
  async dashboardCard(tx: Tx, neighbourhoodId: string) {
    const n = await repo.latest(tx, neighbourhoodId);
    if (!n) return null;
    return {
      id: n.id,
      title: n.title,
      priority: n.priority,
      published_at: iso(n.published_at)!,
      recipients: n.total,
      read: n.read_units,
      read_percent: percent(n.read_units, n.total),
    };
  }

  /** The colony feed's top card: the newest pinned notice this resident gets, still showing. */
  async pinnedFor(tx: Tx, userId: string, neighbourhoodId: string) {
    const homes = await repo.myHomes(tx, userId, neighbourhoodId);
    if (homes.length === 0) return null;
    const [n] = await repo.feed(tx, neighbourhoodId, toViewer(userId, homes), { pinned: true, limit: 1 });
    return n ? { id: n.id, title: n.title, priority: n.priority } : null;
  }

  /** For the notification worker: who gets the push for a sent notice. null when it is gone. */
  async audience(noticeId: string) {
    return withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const n = await repo.get(tx, noticeId);
      if (!n || n.status !== 'published') return null;
      return {
        id: n.id,
        neighbourhoodId: n.neighbourhoodId,
        title: n.title,
        priority: n.priority,
        userIds: await repo.audienceUserIds(tx, n),
      };
    });
  }

  /** For the notification worker: the reminder push goes to people in homes that have not read it. */
  async unreadAudience(noticeId: string) {
    return withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const n = await repo.get(tx, noticeId);
      if (!n || n.status !== 'published') return null;
      return { id: n.id, title: n.title, priority: n.priority, userIds: await repo.unreadUserIds(tx, n) };
    });
  }

  // ---------------------------------------------------------------- helpers

  private async publishInTx(tx: Tx, userId: string, n: repo.NoticeRow, ip: string): Promise<number> {
    if (n.expiresAt && n.expiresAt <= new Date())
      throw invalid('expires_at', '"Show until" has passed. Change it before sending.');
    const recipients = await repo.snapshotRecipients(tx, n);
    if (recipients === 0) throw invalid('audience', 'Nobody in this colony is in the chosen audience yet.');
    await repo.update(tx, n.id, { status: 'published', publishedAt: new Date() });
    await trackServer(tx, this.c, {
      name: 'notice_sent',
      userId,
      nbhdId: n.neighbourhoodId,
      props: { priority: n.priority, target: n.audienceScope },
    });
    await enqueue(tx, 'notice.published', n.id, {
      notice_id: n.id,
      neighbourhood_id: n.neighbourhoodId,
      priority: n.priority,
    });
    await this.audit(tx, userId, 'notice.published', n.id, ip);
    return recipients;
  }

  /** Block ids must be blocks of this colony. Returns the ids to store (none unless scope is blocks). */
  private async checkAudience(tx: Tx, neighbourhoodId: string, scope: string, blockIds: readonly string[]) {
    if (scope !== 'blocks') return [];
    const unique = [...new Set(blockIds)];
    const found = await repo.colonyBlockIds(tx, neighbourhoodId, unique);
    if (found.length !== unique.length) throw invalid('audience.block_ids', 'A block is not in this colony.');
    return unique;
  }

  /** Files already on the notice stay as they are; new ones are checked in storage and kept. */
  private async attachFiles(
    tx: Tx,
    userId: string,
    wanted: { upload_id: string; name: string }[],
    current: NoticeAttachment[],
  ): Promise<NoticeAttachment[]> {
    const out: NoticeAttachment[] = [];
    const seen = new Set<string>();
    for (const a of wanted) {
      if (seen.has(a.upload_id)) continue;
      seen.add(a.upload_id);
      const kept = current.find((x) => x.upload_id === a.upload_id);
      if (kept) {
        out.push({ ...kept, name: a.name });
        continue;
      }
      const f = await this.uploads.attach(tx, userId, a.upload_id, 'notice_attachment');
      out.push({
        upload_id: f.uploadId,
        name: a.name,
        bucket: f.bucket,
        object_key: f.objectKey,
        content_type: f.contentType,
        size_bytes: f.sizeBytes,
      });
    }
    return out;
  }

  private async view(tx: Tx, userId: string, n: repo.NoticeRow) {
    const [name, s, read] = [
      await repo.colonyName(tx, n.neighbourhoodId),
      n.status === 'published' ? await repo.stats(tx, n.id) : { total: 0, read: 0 },
      await repo.hasRead(tx, n.id, userId),
    ];
    const attachments = await Promise.all(
      n.attachments.map(async (a) => {
        const link = this.c.storage ? await this.uploads.viewUrl(a.bucket, a.object_key, a.name) : null;
        return {
          name: a.name,
          content_type: a.content_type,
          size_bytes: a.size_bytes,
          url: link?.url ?? null,
          expires_at: link?.expires_at ?? null,
        };
      }),
    );
    return {
      id: n.id,
      neighbourhood_id: n.neighbourhoodId,
      title: n.title,
      body: n.body,
      priority: n.priority,
      category: n.category,
      pinned: n.pinned,
      status: n.status,
      audience: { scope: n.audienceScope, block_ids: n.audienceBlockIds },
      author: { colony: name ?? { en: '' }, role: n.authorRole },
      attachments,
      published_at: iso(n.publishedAt),
      expires_at: iso(n.expiresAt),
      expired: n.expiresAt !== null && n.expiresAt <= new Date(),
      read,
      recipients: s.total,
      read_percent: n.status === 'published' ? percent(s.read, s.total) : null,
    };
  }

  private async viewer(tx: Tx, userId: string, neighbourhoodId: string): Promise<repo.Viewer> {
    const homes = await repo.myHomes(tx, userId, neighbourhoodId);
    if (homes.length === 0) throw new AppError('MEMBERSHIP_REQUIRED');
    return toViewer(userId, homes);
  }

  private cursor(cursor: string | undefined) {
    if (!cursor) return undefined;
    const key = decodeCursor(cursor);
    if (!key) throw invalid('cursor', 'This cursor is not valid. Start from the first page.');
    return key;
  }

  /** Colony routes: RLS scoped to the colony, then the admin check. */
  private asAdminOf<T>(
    auth: AuthContext,
    neighbourhoodId: string,
    fn: (tx: Tx, roles: string[]) => Promise<T>,
  ): Promise<T> {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) =>
      fn(tx, await this.colony.requireAdmin(tx, auth.userId, neighbourhoodId)),
    );
  }

  /** Notice routes: the notice is found through the user's colonies, then the admin check. */
  private asAdminOfNotice<T>(
    auth: AuthContext,
    id: string,
    fn: (tx: Tx, n: repo.NoticeRow) => Promise<T>,
  ): Promise<T> {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const n = await repo.getForUpdate(tx, id);
      if (!n) throw new AppError('NOT_FOUND');
      await this.colony.requireAdmin(tx, auth.userId, n.neighbourhoodId);
      return fn(tx, n);
    });
  }

  private async audit(tx: Tx, actorId: string, action: string, targetId: string, ip: string) {
    await tx
      .insert(auditLog)
      .values({ id: newId(), actorId, actorType: 'user', action, targetType: 'notice', targetId, ip });
  }
}

function toViewer(userId: string, homes: Awaited<ReturnType<typeof repo.myHomes>>): repo.Viewer {
  return {
    userId,
    admin: homes.some((h) => h.admin_roles.length > 0),
    blockIds: [...new Set(homes.map((h) => h.block_id).filter((b): b is string => Boolean(b)))],
    owner: homes.some((h) => h.role === 'owner'),
    tenant: homes.some((h) => h.role === 'tenant'),
  };
}

/** Admins see every notice of their colony. Residents see sent notices meant for their home. */
export function canSee(
  v: repo.Viewer,
  n: Pick<repo.NoticeRow, 'status' | 'audienceScope' | 'audienceBlockIds'>,
) {
  if (v.admin) return true;
  if (n.status !== 'published') return false;
  switch (n.audienceScope) {
    case 'all':
      return true;
    case 'blocks':
      return n.audienceBlockIds.some((b) => v.blockIds.includes(b));
    case 'owners':
      return v.owner;
    case 'tenants':
      return v.tenant;
  }
}
