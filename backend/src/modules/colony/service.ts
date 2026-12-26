import { HouseholdService } from '@/modules/household/service.js';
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
import { trackServer } from '@/modules/analytics/track.js';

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
  private readonly household: HouseholdService;

  constructor(private readonly c: Container) {
    this.household = new HouseholdService(c);
  }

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

      // Invite attribution (BE-15): only a code of this colony counts; the ref must be a verified neighbour.
      const via = input.invite?.code === colony.inviteCode ? colony.inviteCode : null;
      const ref = via ? (input.invite?.ref ?? null) : null;
      const inviter = ref ? await repo.inviter(tx, colony.id, ref) : null;

      const id = newId();
      const inserted = await repo.insertMembership(tx, {
        id,
        userId: auth.userId,
        neighbourhoodId: colony.id,
        unitId: flat.id,
        role: input.role,
        status: 'pending',
        consentAt: new Date(),
        joinedVia: via,
        invitedBy: inviter && inviter !== auth.userId ? inviter : null,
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
        after: via ? { joined_via: via, invited: inviter !== null } : null,
      });
      return { id, status: 'pending' as const, unit_label: flat.label };
    });
  }

  /**
   * "Invite neighbours" (RES-22, BE-15): the user's own link to their colony. Joins that send its code and
   * ref are counted for them. Only a verified resident has one.
   */
  async myInvite(auth: AuthContext) {
    const mine = await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, (tx) =>
      repo.myInvite(tx, auth.userId),
    );
    if (!mine) throw new AppError('ROLE_FORBIDDEN', 'Only a verified resident can invite neighbours.');
    const joined = await withTenantTx(
      this.c.db,
      { userId: auth.userId, nbhdIds: [mine.neighbourhood_id] },
      (tx) => repo.invitedCount(tx, mine.neighbourhood_id, auth.userId),
    );
    const url = `${this.c.env.INVITE_BASE_URL}/${mine.invite_code}?r=${mine.invite_ref}`;
    const nameHi = mine.name.hi ?? mine.name.en;
    return {
      neighbourhood_id: mine.neighbourhood_id,
      url,
      qr_url: url,
      message_hi: `नमस्ते! ${nameHi} के पड़ोसी अब Padosi पर हैं: नोटिस, शिकायतें और ज़रूरी नंबर एक जगह। इस लिंक से जुड़ें: ${url}`,
      message_en: `Hi! Neighbours of ${mine.name.en} are now on Padosi: notices, complaints and useful numbers in one place. Join with this link: ${url}`,
      joined_count: joined,
    };
  }

  /**
   * "Colony chhod di" (BR-06): the user ends their own verified home. Access ends at once (every colony
   * route checks the membership in the database). Posts stay, shown as "Former resident".
   * The last RWA admin must hand over first, so the colony is never left without one.
   */
  async moveOut(auth: AuthContext, membershipId: string, reason: string | null, ip: string) {
    const own = await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, (tx) =>
      repo.getOpenMembership(tx, auth.userId, membershipId),
    );
    if (!own) throw new AppError('NOT_FOUND');
    if (own.status !== 'verified')
      throw new AppError('INVALID_STATE_TRANSITION', 'This request is still pending: cancel it instead.');
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [own.neighbourhoodId] }, async (tx) => {
      const m = await repo.lockVerified(tx, own.neighbourhoodId, membershipId);
      if (!m || m.userId !== auth.userId) throw new AppError('NOT_FOUND');
      if (m.adminRoles.length > 0 && (await repo.otherAdmins(tx, m.neighbourhoodId, m.id)) === 0)
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'You are the only RWA admin. Add another admin in Colony settings first.',
        );
      return this.endHome(tx, m, { by: 'self', actorId: auth.userId, reason, ip });
    });
  }

  /**
   * An RWA admin removes a verified resident (BR-06). Runs inside the caller's colony-scoped transaction,
   * after the caller was checked as an admin. Not for the admin's own home: that is move-out.
   */
  async removeMember(
    tx: Tx,
    adminId: string,
    neighbourhoodId: string,
    membershipId: string,
    reason: string,
    ip: string,
  ) {
    const m = await repo.lockVerified(tx, neighbourhoodId, membershipId);
    if (!m) throw new AppError('NOT_FOUND');
    if (m.status !== 'verified')
      throw new AppError('INVALID_STATE_TRANSITION', 'Only verified residents can be removed.');
    if (m.userId === adminId)
      throw new AppError('INVALID_STATE_TRANSITION', 'To leave the colony yourself, use move-out.');
    return this.endHome(tx, m, { by: 'rwa', actorId: adminId, reason, ip });
  }

  /**
   * Ends a verified home. When the last owner or tenant of a flat leaves, the family members there end
   * too (BE-09): they were in the colony through that household.
   */
  private async endHome(
    tx: Tx,
    m: {
      id: string;
      userId: string;
      neighbourhoodId: string;
      adminRoles: string[];
      role: string;
      unitId: string | null;
    },
    o: { by: 'self' | 'rwa' | 'household'; actorId: string; reason: string | null; ip: string },
  ): Promise<{ status: 'ended' }> {
    // Never leave the colony without an RWA admin: the whole move-out or removal is refused.
    if (
      o.by === 'household' &&
      m.adminRoles.length > 0 &&
      (await repo.otherAdmins(tx, m.neighbourhoodId, m.id)) === 0
    )
      throw new AppError(
        'INVALID_STATE_TRANSITION',
        'A family member in this flat is the only RWA admin. Add another admin in Colony settings first.',
      );
    if (!(await repo.finishMembership(tx, m.id, o.actorId, o.reason)))
      throw new AppError('INVALID_STATE_TRANSITION', 'This home has already ended.');
    await repo.closeVouchesAskedOf(tx, m.id);
    await tx.insert(auditLog).values({
      id: newId(),
      actorId: o.actorId,
      actorType: 'user',
      action: {
        self: 'membership.moved_out',
        rwa: 'membership.removed',
        household: 'membership.household_ended',
      }[o.by],
      targetType: 'membership',
      targetId: m.id,
      before: { status: 'verified', admin_roles: m.adminRoles },
      after: { status: 'ended' },
      reason: o.reason,
      ip: o.ip,
    });
    await trackServer(tx, this.c, {
      name: 'membership_ended',
      userId: m.userId,
      nbhdId: m.neighbourhoodId,
      props: { by: o.by },
    });
    await enqueue(tx, 'membership.ended', m.id, {
      membership_id: m.id,
      user_id: m.userId,
      neighbourhood_id: m.neighbourhoodId,
      by: o.by,
    });
    const family = await this.household.afterHomeEnded(tx, m);
    for (const f of family) await this.endHome(tx, f, { ...o, by: 'household', reason: null });
    return { status: 'ended' as const };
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
