import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog, type LocalText } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import { flatKey } from './flat.js';
import * as repo from './repo.js';
import type { FoundingRequestInput, JoinInput } from './schemas.js';

const SEARCH_LIMIT = 20;
const MAX_OPEN_FOUNDING_REQUESTS = 3;

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', undefined, { issues: [{ path, message }] });

interface Above {
  level: string;
  name: LocalText;
}

/** A colony sits under an area, or directly under a city. */
function areaAndCity(r: { parent: Above | null; grandparent: Above | null }) {
  const named = (level: string) => [r.parent, r.grandparent].find((p) => p?.level === level)?.name ?? null;
  return { area: named('area'), city: named('city') };
}

export class ColonyService {
  constructor(private readonly c: Container) {}

  async search(auth: AuthContext, q: string) {
    const words = q.split(/[\s,]+/).filter(Boolean);
    if (words.length === 0) return { items: [] };
    const rows = await repo.searchColonies(this.c.db, words, SEARCH_LIMIT);
    if (rows.length === 0) return { items: [] };

    // The user is not a member yet. Scope RLS to the colonies found, and read nothing but totals.
    const ids = rows.map((r) => r.id);
    const totals = await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: ids }, (tx) =>
      repo.colonyTotals(tx, ids),
    );
    const byId = new Map(totals.map((t) => [t.id, t]));
    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        ...areaAndCity(r),
        families: byId.get(r.id)?.families ?? 0,
        rwa_active: byId.get(r.id)?.rwaActive ?? false,
      })),
    };
  }

  /** For the profile. Call inside a transaction that has app.user_id set. */
  async homes(tx: Tx, userId: string) {
    const rows = await repo.listHomes(tx, userId);
    return rows.map((r) => ({
      id: r.id,
      neighbourhood_id: r.neighbourhoodId,
      colony: r.name,
      ...areaAndCity(r),
      block: r.block,
      unit_label: r.unitLabel,
      role: r.role,
      admin_roles: r.adminRoles,
      status: r.status,
      requested_at: r.createdAt.toISOString(),
    }));
  }

  /**
   * Every RWA admin route starts here. Checks the database, not only the token: a removed admin
   * loses access at once. Returns the admin's roles. Call inside a transaction with app.user_id set.
   */
  async requireAdmin(tx: Tx, userId: string, neighbourhoodId: string): Promise<string[]> {
    const roles = await repo.adminRoles(tx, userId, neighbourhoodId);
    if (roles.length === 0)
      throw new AppError('ROLE_FORBIDDEN', 'Only the RWA admins of this colony can do this.');
    return roles;
  }

  /** Name, area, city and member totals. RLS: scope the transaction to this colony. */
  async summary(tx: Tx, neighbourhoodId: string) {
    const header = await repo.colonyHeader(tx, neighbourhoodId);
    if (!header) throw new AppError('NOT_FOUND');
    const counts = await repo.memberCounts(tx, neighbourhoodId);
    return { id: header.id, name: header.name, ...areaAndCity(header), ...counts };
  }

  async blocks(neighbourhoodId: string) {
    const colony = await repo.getOpenColony(this.c.db, neighbourhoodId);
    if (!colony) throw new AppError('NOT_FOUND');
    const items = await repo.listBlocks(this.c.db, colony.placeId);
    // Block 2 before Block 10.
    items.sort((a, b) => a.name.en.localeCompare(b.name.en, 'en', { numeric: true }));
    return { items };
  }

  async requestColony(auth: AuthContext, input: FoundingRequestInput) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const open = await repo.openFoundingRequests(tx, auth.userId);
      const same = open.find(
        (r) => r.pincode === input.pincode && r.name.toLowerCase() === input.name.toLowerCase(),
      );
      if (same) return { id: same.id };
      if (open.length >= MAX_OPEN_FOUNDING_REQUESTS)
        throw new AppError('INVALID_STATE_TRANSITION', 'You already have 3 colony requests waiting.');

      const id = newId();
      const inserted = await repo.insertFoundingRequest(tx, {
        id,
        userId: auth.userId,
        name: input.name,
        city: input.city,
        pincode: input.pincode,
        requesterRole: input.requester_role,
      });
      if (!inserted) throw new AppError('IDEMPOTENCY_CONFLICT', 'This request is already being saved.');
      await enqueue(tx, 'colony.founding_requested', id, { request_id: id, user_id: auth.userId });
      return { id };
    });
  }

  async join(auth: AuthContext, input: JoinInput, ip: string) {
    const colony = await repo.getOpenColony(this.c.db, input.neighbourhood_id);
    if (!colony) throw new AppError('NOT_FOUND', 'Colony not found.');

    const blocks = await repo.listBlocks(this.c.db, colony.placeId);
    const block = blocks.find((b) => b.id === input.block_id);
    if (!block && (input.block_id || blocks.length > 0))
      throw invalid('block_id', input.block_id ? 'not in this colony' : 'required for this colony');

    // Scoped to this colony only to look up the flat; the user gets no access until verified.
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [colony.id] }, async (tx) => {
      const wanted = flatKey(input.flat_no, block?.name.en);
      const flats = await repo.listUnits(tx, colony.id, block?.id ?? null);
      const flat = flats.find((u) => flatKey(u.label, block?.name.en) === wanted);
      if (!flat) throw invalid('flat_no', 'no such flat in this block');

      const id = newId();
      const inserted = await repo.insertMembership(tx, {
        id,
        userId: auth.userId,
        neighbourhoodId: colony.id,
        unitId: flat.id,
        role: input.role,
        status: 'pending',
        consentAt: new Date(),
      });
      if (!inserted)
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'You already have a home on Padosi or a pending request.',
        );

      await enqueue(tx, 'colony.join_requested', id, {
        membership_id: id,
        user_id: auth.userId,
        neighbourhood_id: colony.id,
      });
      await tx.insert(auditLog).values({
        id: newId(),
        actorId: auth.userId,
        actorType: 'user',
        action: 'membership.requested',
        targetType: 'membership',
        targetId: id,
        ip,
      });
      return { id, status: 'pending' as const, unit_label: flat.label };
    });
  }

  async cancelJoin(auth: AuthContext, membershipId: string, ip: string): Promise<void> {
    await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const m = await repo.getOpenMembership(tx, auth.userId, membershipId);
      if (!m) throw new AppError('NOT_FOUND');
      if (m.status !== 'pending')
        throw new AppError('INVALID_STATE_TRANSITION', 'You are already verified in this colony.');
      await repo.endMembership(tx, m.id);
      await tx.insert(auditLog).values({
        id: newId(),
        actorId: auth.userId,
        actorType: 'user',
        action: 'membership.cancelled',
        targetType: 'membership',
        targetId: m.id,
        ip,
      });
    });
  }
}
