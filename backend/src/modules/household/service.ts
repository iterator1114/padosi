import { randomInt } from 'node:crypto';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { setTenant, withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import * as repo from './repo.js';
import type { InviteInput } from './schemas.js';
import { trackServer } from '@/modules/analytics/track.js';

/** An invite link works once, for this long. */
export const INVITE_DAYS = 7;
/** Links waiting at one time for one flat. */
export const MAX_OPEN_INVITES = 10;

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const iso = (d: Date | string) => new Date(d).toISOString();

/** Owner or tenant: the head of the household, who can add family (product F23, role FAM). */
const isHead = (role: string) => role === 'owner' || role === 'tenant';

/** "Add your family" (Figma RES-13, BE-09). */
export class HouseholdService {
  constructor(private readonly c: Container) {}

  private url(code: string) {
    return `${this.c.env.INVITE_BASE_URL}/family/${code}`;
  }

  /**
   * Finds the user's verified flat and scopes the transaction to its colony.
   * A pending resident has no household yet.
   */
  private async home(tx: Tx, auth: AuthContext) {
    const home = await repo.verifiedHome(tx, auth.userId);
    if (!home?.unit_id)
      throw new AppError('ROLE_FORBIDDEN', 'Only a verified resident with a flat can add family.');
    await setTenant(tx, { userId: auth.userId, nbhdIds: [home.neighbourhood_id] });
    return { ...home, unit_id: home.unit_id };
  }

  async list(auth: AuthContext) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const home = await this.home(tx, auth);
      const flat = await repo.flat(tx, home.unit_id);
      const canInvite = isHead(home.role);
      const people = await repo.members(tx, home.unit_id);
      const invites = await repo.openInvites(tx, home.unit_id);
      const me = people.filter((p) => p.user_id === auth.userId);
      const others = people.filter((p) => p.user_id !== auth.userId);
      return {
        neighbourhood_id: home.neighbourhood_id,
        unit_label: flat?.unit_label ?? '',
        can_invite: canInvite,
        items: [
          ...[...me, ...others].map((p) => ({
            id: p.id,
            name: p.name,
            relation: p.relation,
            senior: p.senior ?? false,
            role: p.role,
            me: p.user_id === auth.userId,
            status: 'added' as const,
            expires_at: null,
            invite_url: null,
          })),
          ...invites.map((i) => ({
            id: i.id,
            name: i.name,
            relation: i.relation,
            senior: i.senior,
            role: null,
            me: false,
            status: 'invited' as const,
            expires_at: i.expiresAt.toISOString(),
            invite_url: canInvite ? this.url(i.code) : null,
          })),
        ],
      };
    });
  }

  async invite(auth: AuthContext, input: InviteInput, ip: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const home = await this.home(tx, auth);
      // Locked: the home cannot end while the invite is being made.
      const locked = await repo.lockHome(tx, home.id);
      if (locked?.status !== 'verified' || !isHead(locked.role))
        throw new AppError('ROLE_FORBIDDEN', 'Only the owner or tenant of the flat can add family.');
      const open = await repo.openInvites(tx, home.unit_id);
      if (open.length >= MAX_OPEN_INVITES)
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          `There are already ${MAX_OPEN_INVITES} invites waiting for this flat.`,
        );

      const id = newId();
      const code = newCode();
      const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 3600_000);
      await repo.insertInvite(tx, {
        id,
        code,
        neighbourhoodId: home.neighbourhood_id,
        unitId: home.unit_id,
        membershipId: home.id,
        invitedBy: auth.userId,
        name: input.name,
        relation: input.relation,
        senior: input.senior,
        expiresAt,
      });
      await tx.insert(auditLog).values({
        id: newId(),
        actorId: auth.userId,
        actorType: 'user',
        action: 'household.invited',
        targetType: 'household_invite',
        targetId: id,
        after: { relation: input.relation, senior: input.senior },
        ip,
      });
      await enqueue(tx, 'household.invited', id, {
        invite_id: id,
        user_id: auth.userId,
        neighbourhood_id: home.neighbourhood_id,
      });

      const flat = await repo.flat(tx, home.unit_id);
      const url = this.url(code);
      const where = flat ? `${flat.unit_label}, ${flat.colony.en}` : '';
      const whereHi = flat ? `${flat.unit_label}, ${flat.colony.hi ?? flat.colony.en}` : '';
      return {
        id,
        url,
        expires_at: expiresAt.toISOString(),
        message_hi: `नमस्ते! मैंने आपको Padosi पर हमारे घर (${whereHi}) से जोड़ा है। इस लिंक से जुड़ें, यह ${INVITE_DAYS} दिन तक चलेगा: ${url}`,
        message_en: `Hi! I have added you to our home (${where}) on Padosi. Join with this link, it works for ${INVITE_DAYS} days: ${url}`,
      };
    });
  }

  /**
   * The other verified people in a flat, for the RWA member panel (RWA-05). Call inside a transaction
   * scoped to the colony, after the caller was checked as an RWA admin.
   */
  async flatmates(tx: Tx, unitId: string, exceptMembershipId: string) {
    const people = await repo.members(tx, unitId);
    return people
      .filter((p) => p.id !== exceptMembershipId)
      .map((p) => ({
        membership_id: p.id,
        name: p.name,
        role: p.role,
        relation: p.relation,
        senior: p.senior ?? false,
      }));
  }

  /** "Invited" row removed by the owner or tenant: the link stops working. */
  async cancelInvite(auth: AuthContext, inviteId: string, ip: string): Promise<void> {
    await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      const home = await this.home(tx, auth);
      const locked = await repo.lockHome(tx, home.id);
      if (locked?.status !== 'verified' || !isHead(locked.role))
        throw new AppError('ROLE_FORBIDDEN', 'Only the owner or tenant of the flat can remove an invite.');
      const invite = await repo.lockInvite(tx, inviteId, home.unit_id);
      if (!invite) throw new AppError('NOT_FOUND');
      if (invite.status !== 'open')
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          invite.status === 'accepted' ? 'They have already joined.' : 'This invite was already removed.',
        );
      await repo.cancelInvite(tx, invite.id);
      await tx.insert(auditLog).values({
        id: newId(),
        actorId: auth.userId,
        actorType: 'user',
        action: 'household.invite_cancelled',
        targetType: 'household_invite',
        targetId: invite.id,
        ip,
      });
    });
  }

  /**
   * Called by the colony module in the same transaction, after a verified home ended (move-out or
   * removal). Its open invites stop working. When no owner or tenant is left in the flat, returns the
   * family members there, locked, for the caller to end as well.
   */
  async afterHomeEnded(tx: Tx, m: { id: string; role: string; unitId: string | null }) {
    await repo.cancelInvitesFrom(tx, m.id);
    if (!m.unitId || !isHead(m.role)) return [];
    await repo.lockFlat(tx, m.unitId);
    if ((await repo.headsLeft(tx, m.unitId)) > 0) return [];
    return repo.lockFamily(tx, m.unitId);
  }

  /** What the family invite link shows before the user accepts. */
  async preview(auth: AuthContext, code: string) {
    const nbhd = await repo.colonyOfCode(this.c.db, code);
    if (!nbhd) throw new AppError('NOT_FOUND', 'This invite link is not valid.');
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [nbhd] }, async (tx) => {
      const i = await repo.inviteByCode(tx, code, false);
      if (!i || !i.colony_open) throw new AppError('NOT_FOUND', 'This invite link is not valid.');
      const flat = await repo.flat(tx, i.unit_id);
      return {
        colony: flat!.colony,
        block: flat!.block,
        unit_label: flat!.unit_label,
        invited_by: i.inviter_name,
        name: i.name,
        relation: i.relation,
        senior: i.senior,
        status: i.status === 'open' && new Date(i.expires_at) <= new Date() ? ('expired' as const) : i.status,
        expires_at: iso(i.expires_at),
      };
    });
  }

  /**
   * The family member joins the flat at once, verified by the household head who sent the link
   * (role FAM: "Household head invite kare"). One use; the head must still live there.
   */
  async accept(auth: AuthContext, code: string, ip: string) {
    const nbhd = await repo.colonyOfCode(this.c.db, code);
    if (!nbhd) throw new AppError('NOT_FOUND', 'This invite link is not valid.');
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [nbhd] }, async (tx) => {
      const i = await repo.inviteByCode(tx, code, true);
      if (!i || !i.colony_open) throw new AppError('NOT_FOUND', 'This invite link is not valid.');
      if (i.status !== 'open')
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'This invite link was already used. Ask for a new one.',
        );
      if (new Date(i.expires_at) <= new Date())
        throw new AppError('INVALID_STATE_TRANSITION', 'This invite link has expired. Ask for a new one.');
      if (i.invited_by === auth.userId)
        throw new AppError('INVALID_STATE_TRANSITION', 'Send this link to your family member.');
      const head = await repo.lockHome(tx, i.membership_id);
      if (head?.status !== 'verified')
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'This invite link no longer works. Ask for a new one.',
        );

      const id = newId();
      const now = new Date();
      const inserted = await repo.insertMembership(tx, {
        id,
        userId: auth.userId,
        neighbourhoodId: i.neighbourhood_id,
        unitId: i.unit_id,
        role: 'family',
        status: 'verified',
        verificationMethod: 'household',
        verifiedAt: now,
        decidedBy: i.invited_by,
        consentAt: now,
        invitedBy: i.invited_by,
      });
      if (!inserted)
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'You already have a home on Padosi or a pending request.',
        );
      await repo.markAccepted(tx, i.id, auth.userId, id);
      await tx.insert(auditLog).values({
        id: newId(),
        actorId: auth.userId,
        actorType: 'user',
        action: 'household.joined',
        targetType: 'membership',
        targetId: id,
        after: { status: 'verified', method: 'household', invite_id: i.id, invited_by: i.invited_by },
        ip,
      });
      await enqueue(tx, 'household.joined', id, {
        membership_id: id,
        user_id: auth.userId,
        neighbourhood_id: i.neighbourhood_id,
        invited_by: i.invited_by,
      });
      await trackServer(tx, this.c, {
        name: 'household_member_linked',
        userId: auth.userId,
        nbhdId: i.neighbourhood_id,
        props: { relation: i.relation, senior: i.senior },
      });
      await trackServer(tx, this.c, {
        name: 'verification_approved',
        userId: auth.userId,
        nbhdId: i.neighbourhood_id,
        props: { method: 'household' },
      });
      const flat = await repo.flat(tx, i.unit_id);
      return {
        membership_id: id,
        neighbourhood_id: i.neighbourhood_id,
        unit_label: flat?.unit_label ?? '',
        status: 'verified' as const,
      };
    });
  }
}
