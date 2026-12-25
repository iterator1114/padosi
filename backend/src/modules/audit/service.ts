import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enterStaffMode } from '@/platform/security/staff.js';
import * as repo from './repo.js';
import {
  ACTOR_KINDS,
  actionPatterns,
  AUDIT_LIMITS,
  csvCell,
  decodeCursor,
  encodeCursor,
  redact,
  shortRef,
  type ActorKind,
} from './rules.js';
import type { AuditQueryInput } from './schemas.js';

type Local = { en: string; hi?: string };
type Obj = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT = /^[a-z]_([0-9a-f]{4,12})$/i;
const FLAG = /^[a-z][a-z0-9_]{1,40}$/;
/** "From 25 Dec" means from midnight in India. */
const IST_OFFSET = '+05:30';

const PEOPLE = new Set(['user', 'membership', 'rwa_claim', 'verification_document']);
const CONTENT: Record<string, string> = { post: 'p', comment: 'c', notice: 'n', ticket: 't' };

const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** Audit log search (BE-13, Figma CON-13). Read-only: rows are added by every other module. */
export class AuditService {
  constructor(private readonly c: Container) {}

  async search(auth: AuthContext, q: AuditQueryInput) {
    return this.asStaff(auth, async (tx) => {
      const filters = await this.filters(tx, q);
      const after = q.cursor ? decodeCursor(q.cursor) : undefined;
      if (q.cursor && !after) throw invalid('cursor', 'This cursor is not valid.');
      const rows = await repo.search(tx, filters, q.limit + 1, after ?? undefined);
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return {
        data: await this.entries(tx, page),
        total: await repo.count(tx, filters),
        next_cursor: rows.length > q.limit && last ? encodeCursor(last.at, last.id) : null,
        team: await repo.team(tx),
      };
    });
  }

  /** CON-13 "Export CSV": the rows that match, newest first, up to 5,000. In the log itself. */
  async exportCsv(auth: AuthContext, q: AuditQueryInput, ip: string) {
    return this.asStaff(auth, async (tx) => {
      const filters = await this.filters(tx, q);
      const rows = await repo.search(tx, filters, AUDIT_LIMITS.export);
      const entries = await this.entries(tx, rows);
      await tx.insert(auditLog).values({
        id: newId(),
        actorId: auth.userId,
        actorType: 'user',
        action: 'audit.exported',
        targetType: null,
        targetId: null,
        after: { rows: entries.length, filters: { ...q, cursor: undefined, limit: undefined } },
        ip,
      });
      const head = ['time', 'who', 'role', 'action', 'target', 'reason', 'ip'];
      const lines = entries.map((e) =>
        [
          e.at,
          e.actor.name ?? (e.actor.kind === 'system' ? 'System' : ''),
          e.actor.role ?? e.actor.kind,
          e.action,
          [
            e.target.name,
            e.target.ref,
            e.target.place?.en ?? (e.target.scope === 'country' ? 'All colonies' : e.target.scope),
          ]
            .filter(Boolean)
            .join(' · '),
          e.reason,
          e.ip,
        ]
          .map(csvCell)
          .join(','),
      );
      return `\uFEFF${[head.map(csvCell).join(','), ...lines].join('\r\n')}\r\n`;
    });
  }

  // ---------------------------------------------------------------- helpers

  private async filters(tx: Tx, q: AuditQueryInput): Promise<repo.Filters> {
    const f: repo.Filters = {};
    const actor = q.actor_id ?? q.actor;
    if (actor)
      f.actor = (ACTOR_KINDS as readonly string[]).includes(actor) ? (actor as ActorKind) : { id: actor };
    if (q.action) f.actions = actionPatterns(q.action.split(',').filter(Boolean));
    if (q.from) f.from = new Date(`${q.from}T00:00:00${IST_OFFSET}`);
    if (q.target_id) f.targets = { ids: [q.target_id] };
    else if (q.target) {
      const t = q.target.trim();
      const short = SHORT.exec(t);
      if (UUID.test(t)) f.targets = { ids: [t.toLowerCase()] };
      else if (short)
        // "u_8f21c" is a short id, but could be a flag key too.
        f.targets = { ids: [], idEnd: short[1]!.toLowerCase(), ...(FLAG.test(t) ? { flagKey: t } : {}) };
      else
        f.targets = {
          ids: await repo.findByName(tx, t),
          ...(FLAG.test(t) ? { flagKey: t } : {}),
        };
    }
    return f;
  }

  /** Rows as the console shows them: who, a named target, the reason, and nothing secret. */
  private async entries(tx: Tx, rows: repo.AuditRow[]) {
    const idsOf = (pick: (r: repo.AuditRow) => boolean) => [
      ...new Set(rows.filter((r) => r.target_id && pick(r)).map((r) => r.target_id!)),
    ];
    const people = await repo.people(
      tx,
      idsOf((r) => PEOPLE.has(r.target_type ?? '')),
    );
    const content = await repo.contentColonies(
      tx,
      idsOf((r) => (r.target_type ?? '') in CONTENT),
    );
    const person = new Map(people.map((p) => [p.id, p]));
    const piece = new Map(content.map((p) => [p.id, p]));

    // Colonies and cities to name: of people, content, colonies, and flag / banner scopes.
    const placeIds = new Set<string>();
    for (const p of people) if (p.neighbourhood_id) placeIds.add(p.neighbourhood_id);
    for (const p of content) placeIds.add(p.neighbourhood_id);
    for (const r of rows) {
      const a = obj(r.after);
      if (r.target_type === 'neighbourhood' && r.target_id) placeIds.add(r.target_id);
      const scoped = str(a.scope_id) ?? str(a.neighbourhood_id);
      if (scoped && UUID.test(scoped)) placeIds.add(scoped);
    }
    const places = await repo.placeNames(tx, [...placeIds]);
    const place = (id: string | null | undefined): Local | null => (id ? (places.get(id) ?? null) : null);

    return rows.map((r) => {
      const after = obj(r.after);
      return {
        id: r.id,
        at: r.at.toISOString(),
        actor: {
          id: r.actor_id,
          name: r.actor_name,
          kind: (r.actor_type === 'system'
            ? 'system'
            : r.staff_role
              ? 'team'
              : r.is_rwa
                ? 'rwa'
                : 'resident') as ActorKind,
          role: r.staff_role,
        },
        action: r.action,
        target: this.target(r, after, person, piece, place),
        reason: this.reason(r, after),
        ip: r.ip,
        before: redact(r.before ?? null),
        after: redact(r.after ?? null),
      };
    });
  }

  private target(
    r: repo.AuditRow,
    after: Obj,
    person: Map<string, Awaited<ReturnType<typeof repo.people>>[number]>,
    piece: Map<string, { neighbourhood_id: string; number: number | null }>,
    place: (id: string | null | undefined) => Local | null,
  ) {
    const type = r.target_type;
    const id = r.target_id;
    const out = {
      type,
      id,
      name: null as string | null,
      ref: null as string | null,
      place: null as Local | null,
      scope: null as string | null,
    };
    if (!type) return out;
    if (PEOPLE.has(type) && id) {
      const p = person.get(id);
      out.name = p?.name ?? null;
      out.ref = p ? shortRef('u', p.user_id) : shortRef(type[0]!, id);
      out.place = place(p?.neighbourhood_id);
    } else if (type in CONTENT && id) {
      const p = piece.get(id);
      out.ref = type === 'ticket' && p?.number ? `#${p.number}` : shortRef(CONTENT[type]!, id);
      out.place = place(p?.neighbourhood_id);
    } else if (type === 'neighbourhood') {
      out.place = place(id);
    } else if (type === 'feature_flag') {
      out.name = str(after.key);
      out.scope = str(after.scope);
      if (out.scope === 'cohort') out.ref = str(after.scope_id);
      else if (out.scope !== 'country') out.place = place(str(after.scope_id));
    } else if (type === 'app_banner') {
      out.scope = str(after.neighbourhood_id) ? 'neighbourhood' : 'country';
      out.place = place(str(after.neighbourhood_id));
    } else if (type === 'legal_page') {
      out.name = str(after.page);
      out.ref = typeof after.version === 'number' ? `v${after.version}` : null;
    } else if (type === 'consent') {
      out.name = str(after.purpose);
    } else if (id) {
      out.ref = shortRef(type[0]!, id);
    }
    return out;
  }

  /** The reason column, or the reason the module kept in its values ("callback · #S-1182"). */
  private reason(r: repo.AuditRow, after: Obj) {
    if (r.reason) return r.reason;
    const parts = [str(after.reason), str(after.note)].filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
  }

  private asStaff<T>(auth: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      await enterStaffMode(tx, auth);
      return fn(tx);
    });
  }
}

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });
