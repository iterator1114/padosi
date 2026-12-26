import { UploadService } from '@/modules/uploads/service.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import * as repo from './repo.js';
import {
  canMove,
  canReopen,
  decodeCursor,
  DEFAULT_PRIORITY,
  encodeCursor,
  monthRange,
  RULES,
  slaDue,
  titleOf,
} from './rules.js';
import type { CreateInput, ListInput, PatchInput } from './schemas.js';
import { trackServer } from '@/modules/analytics/track.js';

/** Jobs read across colonies: RLS allows it in staff mode only. */
const SYSTEM = { userId: null, nbhdIds: [], staff: true } as const;

interface Viewer {
  userId: string;
  unitId: string | null;
  admin: boolean;
}

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

/**
 * Complaints (F19). Verified residents raise them and follow them; RWA admins of the colony see all,
 * assign, update and resolve; the raiser confirms or reopens. Private complaints are seen only by the
 * raiser and the RWA, through every route.
 */
export class ComplaintService {
  private readonly uploads: UploadService;

  constructor(private readonly c: Container) {
    this.uploads = new UploadService(c);
  }

  // ---------------------------------------------------------------- resident

  async create(auth: AuthContext, neighbourhoodId: string, input: CreateInput, ip: string) {
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      if ((await repo.countRecent(tx, v.userId)) >= RULES.perDay)
        throw new AppError('RATE_LIMITED', `At most ${RULES.perDay} complaints in 24 hours.`, {
          retry_after_s: 3600,
        });
      const photos: repo.StoredFile[] = [];
      for (const id of new Set(input.photo_upload_ids))
        photos.push(this.file(await this.uploads.attach(tx, v.userId, id, 'complaint_photo')));

      const id = newId();
      const createdAt = new Date();
      const priority = DEFAULT_PRIORITY[input.category];
      const slaDueAt = slaDue(priority, createdAt);
      const number = await repo.nextNumber(tx, neighbourhoodId);
      await repo.insert(tx, {
        id,
        neighbourhoodId,
        number,
        raisedBy: v.userId,
        unitId: v.unitId,
        category: input.category,
        description: input.description,
        locationText: input.location_text || null,
        visibility: input.visibility,
        priority,
        photos,
        slaDueAt,
        createdAt,
      });
      await repo.addEvent(tx, {
        id: newId(),
        ticketId: id,
        neighbourhoodId,
        kind: 'raised',
        actorId: v.userId,
      });
      await this.audit(tx, v.userId, 'ticket.created', id, ip);
      await trackServer(tx, this.c, {
        name: 'complaint_created',
        userId: v.userId,
        nbhdId: neighbourhoodId,
        props: { category: input.category, priority, visibility: input.visibility },
      });
      await enqueue(tx, 'complaint.created', id, {
        ticket_id: id,
        neighbourhood_id: neighbourhoodId,
        number,
        category: input.category,
      });
      const similar = await repo.similar(tx, {
        neighbourhoodId,
        category: input.category,
        exceptId: id,
        viewerId: v.userId,
        admin: v.admin,
        hours: RULES.similarHours,
      });
      return {
        id,
        number,
        status: 'open' as const,
        sla_due_at: slaDueAt.toISOString(),
        similar: similar.map((s) => ({ id: s.id, number: s.number, title: titleOf(s.description) })),
      };
    });
  }

  async list(auth: AuthContext, neighbourhoodId: string, q: ListInput) {
    const after = q.cursor ? decodeCursor(q.cursor) : undefined;
    if (after === null) throw invalid('cursor', 'This cursor is not valid. Start from the first page.');
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      const filter: repo.ListFilter = {
        neighbourhoodId,
        viewerId: v.userId,
        admin: v.admin,
        mine: q.scope === 'mine',
        status: q.status,
        category: q.category,
        assignee: v.admin ? q.assignee : undefined,
        sort: q.sort,
        after,
        limit: RULES.pageSize + 1,
      };
      const rows = await repo.list(tx, filter);
      const page = rows.slice(0, RULES.pageSize);
      const last = page[page.length - 1];
      return {
        data: page.map((r) => this.item(r, v)),
        next_cursor:
          rows.length > RULES.pageSize && last
            ? encodeCursor(q.sort === 'overdue' ? last.sla_due_at : last.created_at, last.id)
            : null,
        counts: await repo.counts(tx, { ...filter, status: undefined }),
        assignees: v.admin ? await repo.assignees(tx, neighbourhoodId) : [],
      };
    });
  }

  async detail(auth: AuthContext, id: string) {
    return this.onTicket(auth, id, false, async (tx, t, v) => {
      // "Seen by RWA": the first time an RWA admin opens it.
      if (v.admin && !t.seen_at && (await repo.markSeen(tx, t.id)))
        await repo.addEvent(tx, {
          id: newId(),
          ticketId: t.id,
          neighbourhoodId: t.neighbourhood_id,
          kind: 'seen',
          actorId: v.userId,
        });
      return this.view(tx, t.id, v);
    });
  }

  async upvote(auth: AuthContext, id: string, on: boolean) {
    return this.onTicket(auth, id, true, async (tx, t, v) => {
      if (on) {
        if (t.visibility !== 'public')
          throw new AppError('INVALID_STATE_TRANSITION', 'Only public complaints take "Me too".');
        if (t.raised_by === v.userId)
          throw new AppError(
            'INVALID_STATE_TRANSITION',
            'You raised this complaint: you are already counted.',
          );
        if (t.status === 'closed')
          throw new AppError('INVALID_STATE_TRANSITION', 'This complaint is closed.');
      }
      const count = await repo.setUpvote(tx, { id: t.id, neighbourhoodId: t.neighbourhood_id }, v.userId, on);
      return { affected_count: count, me_too: on };
    });
  }

  /** "Yes, it’s fixed". */
  async confirm(auth: AuthContext, id: string, ip: string) {
    return this.onTicket(auth, id, true, async (tx, t, v) => {
      this.mustRaise(t, v);
      if (t.status !== 'resolved')
        throw new AppError('INVALID_STATE_TRANSITION', 'Only a complaint marked resolved can be confirmed.');
      await repo.update(tx, t.id, { status: 'closed', closedAt: new Date() });
      await repo.addEvent(tx, {
        id: newId(),
        ticketId: t.id,
        neighbourhoodId: t.neighbourhood_id,
        kind: 'confirmed',
        actorId: v.userId,
        status: 'closed',
      });
      await this.audit(tx, v.userId, 'ticket.confirmed', t.id, ip);
      await trackServer(tx, this.c, {
        name: 'complaint_closed',
        userId: t.raised_by,
        nbhdId: t.neighbourhood_id,
        props: {
          resolve_hours: Math.max(0, Math.round((Date.now() - new Date(t.created_at).getTime()) / 3_600_000)),
          auto: false,
        },
      });
      return { status: 'closed' as const };
    });
  }

  /** "Still a problem": back to In progress, with a new time limit. */
  async reopen(auth: AuthContext, id: string, reason: string | null, ip: string) {
    return this.onTicket(auth, id, true, async (tx, t, v) => {
      this.mustRaise(t, v);
      if (!canReopen(t.status, t.resolved_at))
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          `A complaint can be reopened within ${RULES.reopenDays} days of being resolved.`,
        );
      await repo.update(tx, t.id, {
        status: 'in_progress',
        resolvedAt: null,
        closedAt: null,
        escalatedAt: null,
        slaDueAt: slaDue(t.priority, new Date()),
        reopen: true,
      });
      await repo.addEvent(tx, {
        id: newId(),
        ticketId: t.id,
        neighbourhoodId: t.neighbourhood_id,
        kind: 'reopened',
        actorId: v.userId,
        status: 'in_progress',
        note: reason,
      });
      await this.audit(tx, v.userId, 'ticket.reopened', t.id, ip);
      await trackServer(tx, this.c, {
        name: 'complaint_reopened',
        userId: v.userId,
        nbhdId: t.neighbourhood_id,
        props: { category: t.category },
      });
      await enqueue(tx, 'complaint.reopened', t.id, {
        ticket_id: t.id,
        neighbourhood_id: t.neighbourhood_id,
        number: t.number,
      });
      return { status: 'in_progress' as const };
    });
  }

  // ---------------------------------------------------------------- RWA

  /** "Save update" and "Mark resolved" on RWA-13. */
  async update(auth: AuthContext, id: string, input: PatchInput, ip: string) {
    return this.onTicket(auth, id, true, async (tx, t, v) => {
      if (!v.admin) throw new AppError('ROLE_FORBIDDEN', 'Only an RWA admin of this colony can update it.');
      if (t.status === 'resolved' || t.status === 'closed')
        throw new AppError('INVALID_STATE_TRANSITION', 'This complaint is already resolved.');

      const set: Parameters<typeof repo.update>[2] = {};
      const status = input.status ?? t.status;
      if (!canMove(t.status, status))
        throw new AppError('INVALID_STATE_TRANSITION', `Cannot go from ${t.status} to ${status}.`);
      if (status !== t.status) set.status = status;
      if (status === 'resolved') set.resolvedAt = new Date();

      let assignee: string | null = null;
      if (input.assignee !== undefined) {
        const name = input.assignee?.name ?? null;
        const role = input.assignee?.role || null;
        if (name !== t.assignee_name || role !== t.assignee_role) {
          set.assigneeName = name;
          set.assigneeRole = role;
          assignee = name ? [name, role].filter(Boolean).join(' · ') : null;
        }
      }
      if (input.priority && input.priority !== t.priority) {
        set.priority = input.priority;
        set.slaDueAt = slaDue(input.priority, t.created_at);
        // A later limit gives the RWA a new chance before escalating again.
        if (set.slaDueAt.getTime() > Date.now()) set.escalatedAt = null;
      }
      const photos: repo.StoredFile[] = [];
      for (const pid of new Set(input.proof_upload_ids))
        photos.push(this.file(await this.uploads.attach(tx, v.userId, pid, 'complaint_photo')));
      const note = input.note || null;

      const changed = Object.keys(set).length > 0 || note !== null || photos.length > 0;
      if (!changed) return this.view(tx, t.id, v);

      if (!t.seen_at) await repo.markSeen(tx, t.id);
      await repo.update(tx, t.id, set);
      await repo.addEvent(tx, {
        id: newId(),
        ticketId: t.id,
        neighbourhoodId: t.neighbourhood_id,
        kind: status === 'resolved' ? 'resolved' : 'updated',
        actorId: v.userId,
        status: set.status ?? null,
        note,
        assignee,
        photos,
      });
      await this.audit(tx, v.userId, status === 'resolved' ? 'ticket.resolved' : 'ticket.updated', t.id, ip);
      if (set.status)
        await trackServer(tx, this.c, {
          name: 'complaint_status_changed',
          userId: v.userId,
          nbhdId: t.neighbourhood_id,
          props: { status: set.status },
        });
      const followers = (await repo.followers(tx, t.id)).filter((u) => u !== v.userId);
      if (followers.length)
        await enqueue(tx, 'complaint.updated', t.id, {
          ticket_id: t.id,
          number: t.number,
          resolved: status === 'resolved',
          user_ids: followers,
        });
      return this.view(tx, t.id, v);
    });
  }

  async report(auth: AuthContext, neighbourhoodId: string, month: string) {
    const range = monthRange(month);
    if (!range) throw invalid('month', 'Use YYYY-MM');
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      if (!v.admin)
        throw new AppError('ROLE_FORBIDDEN', 'Only an RWA admin of this colony can see the report.');
      const rows = await repo.report(tx, neighbourhoodId, range.from, range.to);
      const timed = rows.reduce((n, r) => n + r.timed, 0);
      const hours = rows.reduce((n, r) => n + (r.hours ?? 0), 0);
      return {
        month,
        total: rows.reduce((n, r) => n + r.total, 0),
        resolved: rows.reduce((n, r) => n + r.resolved, 0),
        avg_resolve_hours: timed ? Math.round((hours / timed) * 10) / 10 : null,
        by_category: rows.map((r) => ({
          category: r.category,
          total: r.total,
          open: r.open,
          resolved: r.resolved,
        })),
      };
    });
  }

  /** RWA dashboard card, inside the dashboard's colony-scoped transaction. */
  dashboardCard(tx: Tx, neighbourhoodId: string) {
    return repo.dashboardCounts(tx, neighbourhoodId);
  }

  // ---------------------------------------------------------------- jobs

  /** BE-67: past the time limit → the President (or Secretary) is told, once per complaint. Every 15 min. */
  async escalate() {
    const affected = await withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const due = await repo.overdueToEscalate(tx, 200);
      for (const t of due) {
        const target = await repo.escalationTarget(tx, t.neighbourhood_id);
        await repo.update(tx, t.id, { escalatedAt: new Date() });
        await trackServer(tx, this.c, {
          name: 'complaint_escalated',
          userId: t.raised_by,
          nbhdId: t.neighbourhood_id,
          props: { category: t.category },
        });
        await repo.addEvent(tx, {
          id: newId(),
          ticketId: t.id,
          neighbourhoodId: t.neighbourhood_id,
          kind: 'escalated',
          // Shown as "Rajiv Mehta, President notified".
          actorId: target.people[0]?.user_id ?? null,
        });
        if (target.people.length)
          await enqueue(tx, 'complaint.escalated', t.id, {
            ticket_id: t.id,
            number: t.number,
            category: t.category,
            user_ids: target.people.map((p) => p.user_id),
          });
      }
      return due.length;
    });
    return { affected };
  }

  /** Resolved and no answer for 72 hours → closed. Hourly. */
  async autoClose() {
    const affected = await withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const due = await repo.resolvedToClose(tx, RULES.autoCloseHours, 500);
      for (const t of due) {
        await repo.update(tx, t.id, { status: 'closed', closedAt: new Date() });
        await repo.addEvent(tx, {
          id: newId(),
          ticketId: t.id,
          neighbourhoodId: t.neighbourhood_id,
          kind: 'auto_closed',
          actorId: null,
          status: 'closed',
        });
        await trackServer(tx, this.c, {
          name: 'complaint_closed',
          userId: t.raised_by,
          nbhdId: t.neighbourhood_id,
          props: {
            resolve_hours: Math.max(
              0,
              Math.round((Date.now() - new Date(t.created_at).getTime()) / 3_600_000),
            ),
            auto: true,
          },
        });
      }
      return due.length;
    });
    return { affected };
  }

  // ---------------------------------------------------------------- views

  private item(r: repo.TicketRow, v: Viewer) {
    const live = r.status === 'open' || r.status === 'in_progress';
    return {
      id: r.id,
      number: r.number,
      title: titleOf(r.description),
      category: r.category,
      status: r.status,
      priority: r.priority,
      visibility: r.visibility,
      location_text: r.location_text,
      raised_by: v.admin ? { name: r.raiser_name, flat: r.raiser_flat } : null,
      is_mine: r.raised_by === v.userId,
      affected_count: r.affected_count,
      me_too: r.me_too,
      assignee: r.assignee_name ? { name: r.assignee_name, role: r.assignee_role } : null,
      sla_due_at: r.sla_due_at.toISOString(),
      overdue: live && r.sla_due_at.getTime() < Date.now(),
      created_at: r.created_at.toISOString(),
    };
  }

  private async view(tx: Tx, id: string, v: Viewer) {
    const t = (await repo.get(tx, id, v.userId))!;
    const events = await repo.events(tx, t.id, t.neighbourhood_id);
    const files = async (list: repo.StoredFile[]) =>
      Promise.all(
        list.map(async (f) => ({
          url: this.c.storage ? (await this.uploads.viewUrl(f.bucket, f.object_key)).url : null,
          content_type: f.content_type,
          size_bytes: f.size_bytes,
        })),
      );
    const anyFiles = t.photos.length > 0 || events.some((e) => e.photos.length > 0);
    const mine = t.raised_by === v.userId;
    return {
      ...this.item(t, v),
      description: t.description,
      photos: await files(t.photos),
      timeline: await Promise.all(
        events.map(async (e) => {
          const roles = e.actor_roles ?? [];
          // Residents see RWA people by name; other residents stay unnamed.
          const named = v.admin || roles.length > 0 || e.actor_id === v.userId || e.kind === 'escalated';
          return {
            id: e.id,
            kind: e.kind as 'raised',
            at: e.created_at.toISOString(),
            actor: e.actor_id && named ? { name: e.actor_name, roles } : null,
            status: e.status,
            note: e.note,
            assignee: e.assignee,
            photos: await files(e.photos),
          };
        }),
      ),
      escalated: t.escalated_at !== null,
      links_expire_at: anyFiles && this.c.storage ? new Date(Date.now() + 5 * 60_000).toISOString() : null,
      can_update: v.admin && (t.status === 'open' || t.status === 'in_progress'),
      can_confirm: mine && t.status === 'resolved',
      can_reopen: mine && canReopen(t.status, t.resolved_at),
      can_upvote: t.visibility === 'public' && !mine && t.status !== 'closed',
    };
  }

  // ---------------------------------------------------------------- helpers

  private mustRaise(t: repo.TicketRow, v: Viewer) {
    if (t.raised_by !== v.userId)
      throw new AppError('ROLE_FORBIDDEN', 'Only the person who raised this complaint can do this.');
  }

  private inColony<T>(auth: AuthContext, neighbourhoodId: string, fn: (tx: Tx, v: Viewer) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) => {
      const home = await repo.viewer(tx, auth.userId, neighbourhoodId);
      if (!home) throw new AppError('MEMBERSHIP_REQUIRED');
      return fn(tx, { userId: auth.userId, unitId: home.unit_id, admin: home.admin_roles.length > 0 });
    });
  }

  /** A complaint this user may see: RWA admins all, residents public ones and their own. */
  private onTicket<T>(
    auth: AuthContext,
    id: string,
    lock: boolean,
    fn: (tx: Tx, t: repo.TicketRow, v: Viewer) => Promise<T>,
  ) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const t = await repo.get(tx, id, auth.userId, lock);
      if (!t) throw new AppError('NOT_FOUND');
      const home = await repo.viewer(tx, auth.userId, t.neighbourhood_id);
      if (!home) throw new AppError('NOT_FOUND');
      const v = { userId: auth.userId, unitId: home.unit_id, admin: home.admin_roles.length > 0 };
      if (!v.admin && t.visibility === 'private' && t.raised_by !== v.userId) throw new AppError('NOT_FOUND');
      return fn(tx, t, v);
    });
  }

  private file(f: Awaited<ReturnType<UploadService['attach']>>): repo.StoredFile {
    return {
      upload_id: f.uploadId,
      bucket: f.bucket,
      object_key: f.objectKey,
      content_type: f.contentType,
      size_bytes: f.sizeBytes,
    };
  }

  private async audit(tx: Tx, actorId: string, action: string, targetId: string, ip: string) {
    await tx
      .insert(auditLog)
      .values({ id: newId(), actorId, actorType: 'user', action, targetType: 'ticket', targetId, ip });
  }
}
