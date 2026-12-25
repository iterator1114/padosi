import { sql } from 'drizzle-orm';
import { ColonyService } from '@/modules/colony/service.js';
import type { UserRow } from '@/modules/identity/repo.js';
import { IdentityService, restrictionOf } from '@/modules/identity/service.js';
import { ModerationService } from '@/modules/moderation/service.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import {
  enterStaffMode,
  isStaff,
  markSessionMfa,
  requireStaff,
  sessionMfaUntil,
} from '@/platform/security/staff.js';
import { matchTotp, newTotpSecret, totpUri } from '@/platform/security/totp.js';
import * as repo from './repo.js';
import { OPS_USER_RULES as R } from './rules.js';
import type { z } from 'zod';
import type { RestoreBody, RestrictBody, RevealBody } from './schemas.js';

const DAY_MS = 24 * 3600_000;
const failKey = (userId: string) => `mfa:fail:${userId}`;

type Home = Awaited<ReturnType<ColonyService['homes']>>[number];

/**
 * Padosi team console: the authenticator check every staff login needs (Figma CON-01), and user
 * lookup with phone reveal and account actions (CON-10). Every action is in the audit log.
 */
export class OpsUsersService {
  private readonly identity: IdentityService;
  private readonly colony: ColonyService;
  private readonly moderation: ModerationService;

  constructor(private readonly c: Container) {
    this.identity = new IdentityService(c);
    this.colony = new ColonyService(c);
    this.moderation = new ModerationService(c);
  }

  // ---------------------------------------------------------------- authenticator

  /** Staff only, before the code: what the login screen needs. */
  mfaStatus(auth: AuthContext) {
    return this.asSelf(auth, async (tx) => {
      const [mfa, until, user] = await Promise.all([
        repo.mfaOf(tx, auth.userId),
        sessionMfaUntil(tx, auth.sessionId),
        this.identity.userById(tx, auth.userId),
      ]);
      return {
        enrolled: Boolean(mfa?.confirmedAt),
        verified_until: until?.toISOString() ?? null,
        phone_masked: user ? this.identity.maskedPhone(user) : 'hidden',
      };
    });
  }

  /** A new secret for the QR code. Once a code was accepted, only a reset (lost device) allows another. */
  setupMfa(auth: AuthContext, ip: string) {
    return this.asSelf(auth, async (tx) => {
      const mfa = await repo.mfaOf(tx, auth.userId);
      if (mfa?.confirmedAt)
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'The authenticator is already set up. Lost the device? Ask the team lead to reset it.',
        );
      const secret = newTotpSecret();
      await repo.saveSecret(tx, auth.userId, this.c.pii.encrypt(secret));
      const user = await this.identity.userById(tx, auth.userId);
      await this.audit(tx, auth.userId, 'staff.mfa_setup', 'user', auth.userId, ip, {});
      return { secret, otpauth_uri: totpUri(secret, user ? this.identity.maskedPhone(user) : 'staff') };
    });
  }

  /** The 6-digit code. Opens staff routes on this login for 8 hours. */
  async verifyMfa(auth: AuthContext, code: string, ip: string) {
    const fails = Number(await this.c.redis.get(failKey(auth.userId))) || 0;
    if (fails >= R.mfaMaxFails)
      throw new AppError('RATE_LIMITED', `Too many wrong codes. Try again in ${R.mfaLockMinutes} minutes.`);

    const result = await this.asSelf(auth, async (tx) => {
      const mfa = await repo.mfaOf(tx, auth.userId);
      if (!mfa) throw new AppError('INVALID_STATE_TRANSITION', 'Set up the authenticator first.');
      const step = matchTotp(this.c.pii.decrypt(mfa.secretEnc), code);
      // A code already used (same or older step) counts as wrong.
      if (step === null || !(await repo.useStep(tx, auth.userId, step))) return null;
      const until = await markSessionMfa(tx, auth.sessionId);
      await this.audit(
        tx,
        auth.userId,
        mfa.confirmedAt ? 'staff.mfa_ok' : 'staff.mfa_enrolled',
        'session',
        auth.sessionId,
        ip,
        {},
      );
      return until;
    });

    if (!result) {
      const n = await this.c.redis
        .multi()
        .incr(failKey(auth.userId))
        .expire(failKey(auth.userId), R.mfaLockMinutes * 60, 'NX')
        .exec();
      const count = Number(n?.[0]?.[1] ?? fails + 1);
      throw new AppError('OTP_INVALID', undefined, { attempts_left: Math.max(0, R.mfaMaxFails - count) });
    }
    await this.c.redis.del(failKey(auth.userId));
    return { verified_until: result.toISOString() };
  }

  // ---------------------------------------------------------------- user lookup

  search(auth: AuthContext, q: string) {
    return this.asStaff(auth, async (tx) => {
      const users = await this.identity.findUsers(tx, q, R.searchLimit);
      const items = [];
      for (const u of users) {
        const homes = await this.colony.homes(tx, u.id);
        const home = homes.find((h) => h.status === 'verified') ?? homes[0];
        items.push({
          id: u.id,
          short_id: shortId(u.id),
          name: u.name,
          phone_masked: this.identity.maskedPhone(u),
          status: statusOf(u),
          joined_at: u.createdAt.toISOString(),
          home: home ? homeView(home) : null,
        });
      }
      return { items };
    });
  }

  user(auth: AuthContext, userId: string) {
    return this.asStaff(auth, (tx) => this.detail(tx, auth, userId));
  }

  revealPhone(auth: AuthContext, userId: string, body: z.infer<typeof RevealBody>, ip: string) {
    return this.asStaff(auth, async (tx) => {
      const user = await this.mustFind(tx, userId);
      // One at a time per staff member, so two quick clicks cannot pass the limit.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`reveal:${auth.userId}`}))`);
      const used = await repo.revealsSince(tx, auth.userId, new Date(Date.now() - DAY_MS));
      if (used >= R.revealsPerDay)
        throw new AppError(
          'RATE_LIMITED',
          `You can see ${R.revealsPerDay} numbers in 24 hours. Ask the team lead.`,
        );
      await repo.insertReveal(tx, {
        id: newId(),
        staffId: auth.userId,
        userId,
        reason: body.reason,
        note: body.note,
        ip,
      });
      await this.audit(tx, auth.userId, 'user.phone_revealed', 'user', userId, ip, {
        reason: body.reason,
        note: body.note,
      });
      return {
        phone: this.identity.phoneOf(user),
        visible_for_s: R.revealSeconds,
        reveals_left_today: R.revealsPerDay - used - 1,
      };
    });
  }

  async logoutAll(auth: AuthContext, userId: string, ip: string) {
    const ended = await this.asStaff(auth, async (tx) => {
      await this.mustFind(tx, userId);
      await this.notStaff(tx, auth, userId);
      const ids = await this.identity.endSessions(tx, userId);
      await this.audit(tx, auth.userId, 'user.sessions_ended', 'user', userId, ip, { devices: ids.length });
      return ids;
    });
    await this.identity.forgetSessions(ended);
    return { ended: ended.length };
  }

  async restrict(auth: AuthContext, userId: string, body: z.infer<typeof RestrictBody>, ip: string) {
    const { ended, view } = await this.asStaff(auth, async (tx) => {
      const user = await this.mustFind(tx, userId);
      await this.notStaff(tx, auth, userId);
      const until = body.action === 'suspend' ? new Date(Date.now() + (body.days ?? 1) * DAY_MS) : null;
      const ended = await this.identity.setRestriction(
        tx,
        userId,
        until
          ? { status: 'restricted', until, reason: body.reason }
          : { status: 'banned', reason: body.reason },
      );
      await this.audit(
        tx,
        auth.userId,
        body.action === 'ban' ? 'user.banned' : 'user.suspended',
        'user',
        userId,
        ip,
        {
          reason: body.reason,
          until: until?.toISOString() ?? null,
          was: statusOf(user),
          devices: ended.length,
        },
      );
      return { ended, view: await this.detail(tx, auth, userId) };
    });
    await this.identity.forgetSessions(ended);
    return view;
  }

  restore(auth: AuthContext, userId: string, body: z.infer<typeof RestoreBody>, ip: string) {
    return this.asStaff(auth, async (tx) => {
      const user = await this.mustFind(tx, userId);
      if (statusOf(user) === 'active')
        throw new AppError('INVALID_STATE_TRANSITION', 'This account is not suspended or banned.');
      await this.identity.setRestriction(tx, userId, { status: 'active' });
      await this.audit(tx, auth.userId, 'user.restored', 'user', userId, ip, {
        reason: body.reason,
        was: statusOf(user),
      });
      return this.detail(tx, auth, userId);
    });
  }

  // ---------------------------------------------------------------- helpers

  private async detail(tx: Tx, auth: AuthContext, userId: string) {
    const u = await this.mustFind(tx, userId);
    const [homes, devices, reports, staffToo, used] = await Promise.all([
      this.colony.homes(tx, userId),
      this.identity.devicesOf(tx, userId),
      this.moderation.reportsAgainst(tx, userId),
      isStaff(tx, userId),
      repo.revealsSince(tx, auth.userId, new Date(Date.now() - DAY_MS)),
    ]);
    const status = statusOf(u);
    return {
      id: u.id,
      short_id: shortId(u.id),
      name: u.name,
      locale: u.locale,
      joined_at: u.createdAt.toISOString(),
      status,
      restricted_until: status === 'suspended' ? (u.restrictedUntil?.toISOString() ?? null) : null,
      restricted_reason: status === 'active' ? null : u.restrictedReason,
      phone_masked: this.identity.maskedPhone(u),
      homes: homes.map(homeView),
      roles: u.roles,
      active_mode: u.activeMode,
      devices: {
        active: devices.length,
        items: devices.map((d) => ({
          platform: d.platform,
          model: d.model,
          app_version: d.appVersion,
          last_seen_at: d.lastSeenAt?.toISOString() ?? null,
        })),
      },
      reports_against: reports,
      is_staff: staffToo,
      reveals_left_today: Math.max(0, R.revealsPerDay - used),
    };
  }

  private async mustFind(tx: Tx, userId: string): Promise<UserRow> {
    const u = await this.identity.userById(tx, userId);
    if (!u) throw new AppError('NOT_FOUND');
    return u;
  }

  /** The team is not suspended or signed out from the console, and nobody does it to themself. */
  private async notStaff(tx: Tx, auth: AuthContext, userId: string) {
    if (userId === auth.userId || (await isStaff(tx, userId)))
      throw new AppError('ROLE_FORBIDDEN', 'Padosi team accounts are not changed from here.');
  }

  /** Staff, before the authenticator code: their own MFA row only. */
  private asSelf<T>(auth: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      await requireStaff(tx, auth.userId);
      return fn(tx);
    });
  }

  private asStaff<T>(auth: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      await enterStaffMode(tx, auth);
      return fn(tx);
    });
  }

  private async audit(
    tx: Tx,
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    ip: string,
    meta: Record<string, unknown>,
  ) {
    await tx
      .insert(auditLog)
      .values({ id: newId(), actorId, actorType: 'user', action, targetType, targetId, ip, after: meta });
  }
}

/** "u_8f21c": the last 5 characters of the id (random in a UUIDv7), as the console shows it. */
export const shortId = (id: string) => `u_${id.slice(-5)}`;

export function statusOf(u: Pick<UserRow, 'status' | 'restrictedUntil'>): 'active' | 'suspended' | 'banned' {
  return restrictionOf(u)?.status ?? 'active';
}

function homeView(h: Home) {
  return {
    membership_id: h.id,
    colony: { id: h.neighbourhood_id, name: h.colony },
    block: h.block,
    unit_label: h.unit_label,
    role: h.role,
    status: h.status as 'pending' | 'verified',
    admin_roles: h.admin_roles,
  };
}
