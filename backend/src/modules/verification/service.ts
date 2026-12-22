import type { ColonyService } from '@/modules/colony/service.js';
import { normalizeIndianPhone } from '@/modules/identity/phone.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog, type LocalText, type VerificationPath } from '@/platform/db/schema.js';
import { setTenant, withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import { hmac } from '@/platform/security/crypto.js';
import * as repo from './repo.js';
import type { DecideInput, MembersInput } from './schemas.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** BR-02 and BR-03. */
export const RULES = {
  vouchesNeeded: 2,
  voucherMinDays: 30,
  vouchesPerMonth: 5,
  pendingDays: 30,
  openRequestsMax: 5,
} as const;

const PAGE = 50;
/** "3 waiting over 2 days" on the RWA dashboard. */
const WAITING_LONG_DAYS = 2;
const ATTENTION_ITEMS = 4;
const NEIGHBOURS_LIMIT = 30;

type WhyNot = 'not_pending' | 'own_request' | 'too_new' | 'same_home' | 'monthly_limit';

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

function personView(p: {
  id: string;
  name: string | null;
  unitLabel: string | null;
  block: LocalText | null;
  role: 'owner' | 'tenant' | 'family';
}) {
  return { membership_id: p.id, name: p.name, unit_label: p.unitLabel, block: p.block, role: p.role };
}

/**
 * Verifying a join request (Figma RES-07, RES-09, RES-10, RWA-04): 2 vouches from verified neighbours
 * in two other homes, or RWA approval. Requests nobody verifies expire after 30 days (job).
 */
export class VerificationService {
  constructor(
    private readonly c: Container,
    private readonly colony: ColonyService,
  ) {}

  // ---------------------------------------------------------------- the person joining

  async status(auth: AuthContext) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const m = await repo.latestMembership(tx, auth.userId);
      if (!m) throw new AppError('NOT_FOUND', 'No join request yet.');
      return this.statusOf(tx, auth.userId, m);
    });
  }

  async chooseMethod(auth: AuthContext, membershipId: string, method: VerificationPath) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const own = await repo.lockOwnPending(tx, auth.userId, membershipId);
      if (!own) throw new AppError('NOT_FOUND');
      if (own.status !== 'pending')
        throw new AppError('INVALID_STATE_TRANSITION', 'This request is not pending.');
      await this.scope(tx, auth.userId, [own.neighbourhoodId]);
      if (method === 'rwa_approval' && !(await repo.hasRwaAdmin(tx, own.neighbourhoodId)))
        throw new AppError('INVALID_STATE_TRANSITION', 'The RWA of this colony is not on Padosi yet.');
      await repo.setRequestedMethod(tx, own.id, method);
      return this.statusOf(tx, auth.userId, (await repo.latestMembership(tx, auth.userId))!);
    });
  }

  async neighbours(auth: AuthContext, q: string | undefined) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const m = await this.ownPending(tx, auth.userId);
      // Only this colony, only to show name and block of people who can vouch.
      await this.scope(tx, auth.userId, [m.neighbourhoodId]);
      const rows = await repo.eligibleVouchers(tx, this.voucherFilter(auth.userId, m), {
        ...(q ? { q } : {}),
        limit: NEIGHBOURS_LIMIT,
      });
      return { items: rows.map((r) => ({ id: r.id, name: r.name, block: r.block })) };
    });
  }

  async requestVouches(auth: AuthContext, ids: string[]) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const m = await this.ownPending(tx, auth.userId);
      await repo.lockOwnPending(tx, auth.userId, m.id);
      await this.scope(tx, auth.userId, [m.neighbourhoodId]);

      const wanted = [...new Set(ids)];
      const found = await repo.eligibleVouchers(tx, this.voucherFilter(auth.userId, m), {
        ids: wanted,
        limit: wanted.length,
      });
      const missing = wanted.filter((id) => !found.some((f) => f.id === id));
      if (missing.length)
        throw new AppError('VALIDATION_FAILED', undefined, {
          issues: missing.map((id) => ({ path: 'membership_ids', message: `${id} cannot vouch for you` })),
        });

      if ((await repo.countSent(tx, m.id)) + found.length > RULES.openRequestsMax)
        throw new AppError('RATE_LIMITED', `At most ${RULES.openRequestsMax} requests can wait at once.`);

      for (const v of found) {
        await repo.insertVouchRequest(tx, {
          id: newId(),
          neighbourhoodId: m.neighbourhoodId,
          membershipId: m.id,
          requesterUserId: auth.userId,
          voucherUserId: v.userId,
          voucherMembershipId: v.id,
          voucherUnitId: v.unitId,
          status: 'sent',
        });
        await enqueue(tx, 'verification.vouch_requested', m.id, {
          membership_id: m.id,
          voucher_user_id: v.userId,
        });
      }
      return this.statusOf(tx, auth.userId, m);
    });
  }

  // ---------------------------------------------------------------- the neighbour who vouches

  async incoming(auth: AuthContext) {
    const rows = await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, (tx) =>
      repo.incomingRequests(tx, auth.userId),
    );
    return { items: rows.map((r) => ({ ...personView(r), asked_at: r.askedAt.toISOString() })) };
  }

  async card(auth: AuthContext, membershipId: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const { target, whyNot } = await this.checkVoucher(tx, auth, membershipId, false);
      return {
        ...personView(target),
        status: target.status,
        vouch_count: await repo.vouchedHomes(tx, target.id),
        my_answer: (await repo.myAnswer(tx, target.id, auth.userId)) ?? null,
        can_vouch: whyNot === null,
        why_not: whyNot,
      };
    });
  }

  async vouch(auth: AuthContext, membershipId: string, answer: 'yes' | 'no', ip: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const { target, home, whyNot } = await this.checkVoucher(tx, auth, membershipId, true);
      if (whyNot === 'not_pending')
        throw new AppError('INVALID_STATE_TRANSITION', 'This request is already decided.');
      if (whyNot === 'monthly_limit')
        throw new AppError('RATE_LIMITED', `You can vouch for ${RULES.vouchesPerMonth} people in 30 days.`);
      if (whyNot) throw new AppError('ROLE_FORBIDDEN', voucherMessage[whyNot], { why_not: whyNot });

      await repo.answerVouch(tx, {
        id: newId(),
        neighbourhoodId: target.neighbourhoodId,
        membershipId: target.id,
        requesterUserId: target.userId,
        voucherUserId: auth.userId,
        voucherMembershipId: home!.id,
        voucherUnitId: home!.unitId,
        status: answer === 'yes' ? 'vouched' : 'declined',
        decidedAt: new Date(),
      });
      const count = await repo.vouchedHomes(tx, target.id);
      await this.audit(
        tx,
        auth.userId,
        answer === 'yes' ? 'membership.vouched' : 'membership.vouch_declined',
        target.id,
        ip,
      );

      if (count < RULES.vouchesNeeded) {
        if (answer === 'yes')
          await enqueue(tx, 'verification.vouched', target.id, {
            membership_id: target.id,
            vouch_count: count,
          });
        return { vouch_count: count, status: 'pending' as const };
      }
      await this.verify(tx, target.id, target.userId, target.neighbourhoodId, 'vouch', null);
      return { vouch_count: count, status: 'verified' as const };
    });
  }

  // ---------------------------------------------------------------- RWA admin

  async members(auth: AuthContext, neighbourhoodId: string, input: MembersInput) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) => {
      await this.colony.requireAdmin(tx, auth.userId, neighbourhoodId);
      const filter: repo.MemberFilter = {
        status: input.status,
        ...(input.role ? { role: input.role } : {}),
        ...(input.block_id ? { blockId: input.block_id } : {}),
        ...this.searchFilter(input.q),
      };
      const rows = await repo.listMembers(tx, neighbourhoodId, filter, input.cursor, PAGE + 1);
      const page = rows.slice(0, PAGE);
      return {
        total: await repo.countMembers(tx, neighbourhoodId, filter),
        items: page.map((r) => this.memberRow(r)),
        next_cursor: rows.length > PAGE ? page[page.length - 1]!.id : null,
      };
    });
  }

  async member(auth: AuthContext, neighbourhoodId: string, membershipId: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) => {
      await this.colony.requireAdmin(tx, auth.userId, neighbourhoodId);
      const m = await repo.memberDetail(tx, neighbourhoodId, membershipId);
      if (!m) throw new AppError('NOT_FOUND');
      return {
        ...this.memberRow(m),
        status: m.status,
        admin_roles: m.adminRoles,
        verification_method: m.verificationMethod as 'vouch' | 'rwa_approval' | 'founding' | null,
        verified_by: m.decidedByName,
        reason: m.decisionReason,
      };
    });
  }

  /** "Pending approvals" card and "Needs your attention" list. Call inside a colony-scoped transaction. */
  async approvalsSummary(tx: Tx, neighbourhoodId: string) {
    const stats = await repo.pendingStats(tx, neighbourhoodId, daysAgo(WAITING_LONG_DAYS));
    const oldest = await repo.listMembers(
      tx,
      neighbourhoodId,
      { status: 'pending' },
      undefined,
      ATTENTION_ITEMS,
    );
    return {
      pending: stats.pending,
      waiting_over_2_days: stats.waitingLong,
      items: oldest.map((r) => this.memberRow(r)),
    };
  }

  async decide(auth: AuthContext, neighbourhoodId: string, input: DecideInput, ip: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) => {
      await this.colony.requireAdmin(tx, auth.userId, neighbourhoodId);
      const ids = [...new Set(input.ids)];
      const locked = await repo.lockMany(tx, neighbourhoodId, ids);
      const byId = new Map(locked.map((m) => [m.id, m]));

      let updated = 0;
      const failed: { id: string; reason: 'not_found' | 'not_pending' }[] = [];
      for (const id of ids) {
        const m = byId.get(id);
        if (!m) {
          failed.push({ id, reason: 'not_found' });
          continue;
        }
        if (m.status !== 'pending') {
          failed.push({ id, reason: 'not_pending' });
          continue;
        }
        if (input.decision === 'approve') {
          await this.verify(tx, id, m.userId, neighbourhoodId, 'rwa_approval', auth.userId);
        } else {
          await repo.markRejected(tx, id, auth.userId, input.reason!);
          await repo.closeVouches(tx, id);
          await enqueue(tx, 'verification.decided', id, {
            membership_id: id,
            user_id: m.userId,
            neighbourhood_id: neighbourhoodId,
            status: 'rejected',
          });
        }
        await this.audit(tx, auth.userId, `membership.${input.decision}d`, id, ip, input.reason);
        updated++;
      }
      return { updated, failed };
    });
  }

  // ---------------------------------------------------------------- helpers

  private async statusOf(
    tx: Tx,
    userId: string,
    m: NonNullable<Awaited<ReturnType<typeof repo.latestMembership>>>,
  ) {
    await this.scope(tx, userId, [m.neighbourhoodId]);
    const vouches = await repo.vouchesFor(tx, m.id);
    const rwa = await repo.hasRwaAdmin(tx, m.neighbourhoodId);
    const homes = new Set(vouches.filter((v) => v.status === 'vouched').map((v) => v.voucherUnitId));
    return {
      membership_id: m.id,
      status: m.status as 'pending' | 'verified' | 'rejected' | 'expired',
      method: (m.status === 'verified' ? m.verificationMethod : m.requestedMethod) as VerificationPath | null,
      reason: m.decisionReason,
      expires_at:
        m.status === 'pending'
          ? new Date(m.createdAt.getTime() + RULES.pendingDays * DAY_MS).toISOString()
          : null,
      methods_available: (rwa ? ['vouch', 'rwa_approval'] : ['vouch']) as VerificationPath[],
      vouches: {
        needed: RULES.vouchesNeeded,
        confirmed: homes.size,
        items: vouches.map((v) => ({ id: v.id, name: v.name, status: v.status })),
      },
    };
  }

  /** Re-scope RLS inside this transaction. The service decides which colony a step may read. */
  private scope(tx: Tx, userId: string, nbhdIds: string[]) {
    return setTenant(tx, { userId, nbhdIds });
  }

  private async ownPending(tx: Tx, userId: string) {
    const m = await repo.latestMembership(tx, userId);
    if (!m) throw new AppError('NOT_FOUND', 'No join request yet.');
    if (m.status !== 'pending')
      throw new AppError('INVALID_STATE_TRANSITION', 'This request is not pending.');
    return m;
  }

  private voucherFilter(
    userId: string,
    m: { neighbourhoodId: string; unitId: string | null },
  ): repo.VoucherFilter {
    return {
      neighbourhoodId: m.neighbourhoodId,
      requesterUserId: userId,
      requesterUnitId: m.unitId,
      verifiedBefore: daysAgo(RULES.voucherMinDays),
      monthStart: daysAgo(30),
      maxPerMonth: RULES.vouchesPerMonth,
    };
  }

  private async checkVoucher(tx: Tx, auth: AuthContext, membershipId: string, lock: boolean) {
    const target = await repo.personById(tx, membershipId, { lock });
    if (!target) {
      if (auth.nbhdIds.length === 0) throw new AppError('MEMBERSHIP_REQUIRED');
      throw new AppError('NOT_FOUND');
    }
    const home = await repo.verifiedHome(tx, auth.userId, target.neighbourhoodId);
    if (!home && target.userId !== auth.userId) throw new AppError('MEMBERSHIP_REQUIRED');

    let whyNot: WhyNot | null = null;
    if (target.userId === auth.userId) whyNot = 'own_request';
    else if (target.status !== 'pending') whyNot = 'not_pending';
    else if (!home!.verifiedAt || home!.verifiedAt > daysAgo(RULES.voucherMinDays)) whyNot = 'too_new';
    else if (home!.unitId && home!.unitId === target.unitId) whyNot = 'same_home';
    else if ((await repo.vouchesGivenSince(tx, auth.userId, daysAgo(30))) >= RULES.vouchesPerMonth)
      whyNot = 'monthly_limit';
    return { target, home, whyNot };
  }

  private async verify(
    tx: Tx,
    id: string,
    userId: string,
    neighbourhoodId: string,
    method: 'vouch' | 'rwa_approval',
    decidedBy: string | null,
  ) {
    if (!(await repo.markVerified(tx, id, method, decidedBy))) return;
    await repo.closeVouches(tx, id);
    await enqueue(tx, 'verification.decided', id, {
      membership_id: id,
      user_id: userId,
      neighbourhood_id: neighbourhoodId,
      status: 'verified',
      method,
    });
  }

  /** A full phone number is matched exactly (by hash); anything else searches name and flat. */
  private searchFilter(q: string | undefined): Pick<repo.MemberFilter, 'q' | 'phoneHash'> {
    if (!q) return {};
    const phone = /^[+\d\s-]{10,}$/.test(q) ? normalizeIndianPhone(q) : null;
    return phone ? { phoneHash: hmac(this.c.env.PHONE_HASH_PEPPER, phone) } : { q };
  }

  private memberRow(r: {
    id: string;
    name: string | null;
    unitLabel: string | null;
    block: LocalText | null;
    role: 'owner' | 'tenant' | 'family';
    createdAt: Date;
    verifiedAt: Date | null;
    requestedMethod: VerificationPath | null;
    vouchCount: number;
    phoneEnc: Buffer;
  }) {
    return {
      id: r.id,
      name: r.name,
      unit_label: r.unitLabel,
      block: r.block,
      role: r.role,
      phone_masked: this.maskedPhone(r.phoneEnc),
      requested_at: r.createdAt.toISOString(),
      verified_at: r.verifiedAt?.toISOString() ?? null,
      requested_method: r.requestedMethod,
      vouch_count: r.vouchCount,
    };
  }

  /** "+91 98xxx xx104". Never the full number. */
  private maskedPhone(enc: Buffer): string | null {
    try {
      const d = this.c.pii.decrypt(enc).replace(/^\+91/, '');
      return d.length === 10 ? `+91 ${d.slice(0, 2)}xxx xx${d.slice(7)}` : null;
    } catch {
      return null; // sample users from the seed have no real number
    }
  }

  private async audit(
    tx: Tx,
    actorId: string,
    action: string,
    targetId: string,
    ip: string,
    reason?: string,
  ) {
    await tx.insert(auditLog).values({
      id: newId(),
      actorId,
      actorType: 'user',
      action,
      targetType: 'membership',
      targetId,
      ip,
      ...(reason ? { reason } : {}),
    });
  }
}

const voucherMessage: Record<Exclude<WhyNot, 'not_pending' | 'monthly_limit'>, string> = {
  own_request: 'You cannot vouch for yourself.',
  too_new: `Only neighbours verified for ${RULES.voucherMinDays} days can vouch.`,
  same_home: 'Someone from the same home cannot vouch.',
};
