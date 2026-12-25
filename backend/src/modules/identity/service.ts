import { ColonyService } from '@/modules/colony/service.js';
import type { Container } from '@/platform/container.js';
import { auditLog, type AppRole } from '@/platform/db/schema.js';
import { recordTermsAtLogin } from '@/modules/config/service.js';
import { setTenant, withTenantTx, withTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import { denylistKey } from '@/platform/http/plugins/auth.js';
import type { AuthContext } from '@/platform/http/types.js';
import { isUuid, newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import { hmac, randomOtp, randomToken, safeEqual, sha256 } from '@/platform/security/crypto.js';
import type { OtpCheck } from '@/platform/providers/sms.js';
import type { MembershipClaim } from '@/platform/security/tokens.js';
import { OTP_RULES, OtpStore, type OtpSession } from './otp-store.js';
import { normalizeIndianPhone } from './phone.js';
import * as repo from './repo.js';
import type {
  OtpRequestInput,
  OtpVerifyInput,
  PatchMeInput,
  PushTokenInput,
  RefreshInput,
} from './schemas.js';
import { isStaff } from '@/platform/security/staff.js';

const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days, sliding (TR-AUTH-08)
const MAX_SESSIONS = 5; // TR-AUTH-14

interface RequestMeta {
  ip: string;
}

export class IdentityService {
  private readonly otp: OtpStore;
  private readonly colony: ColonyService;

  constructor(private readonly c: Container) {
    this.otp = new OtpStore(c.redis);
    this.colony = new ColonyService(c);
  }

  // ---------------------------------------------------------------- OTP

  async requestOtp(input: OtpRequestInput, meta: RequestMeta) {
    const phone = normalizeIndianPhone(input.phone);
    if (!phone) {
      throw new AppError('VALIDATION_FAILED', 'Enter a valid Indian mobile number.', {
        issues: [{ path: 'phone', message: 'invalid' }],
      });
    }
    const phoneHash = this.phoneHash(phone);
    await this.otp.checkLimits(phoneHash, meta.ip);

    // No user lookup here: the response is the same whether or not the number exists (TR-AUTH-06).
    const code = randomOtp();
    const sid = await this.otp.create({
      phoneHash,
      phoneEnc: this.c.pii.encrypt(phone).toString('base64'),
      codeHash: this.codeHash(phoneHash, code),
    });
    let resendAfterS: number = OTP_RULES.resendAfterS;
    try {
      const receipt = await this.c.sms.sendOtp({ to: phone, code, channel: input.channel });
      if (receipt) {
        resendAfterS = Math.min(Math.max(resendAfterS, receipt.resendAfterS ?? 0), OTP_RULES.ttlS);
        await this.otp.setVerification(sid, phoneHash, receipt.verificationId, resendAfterS);
      }
    } catch (err) {
      await this.otp.discard(sid);
      this.c.log.error({ err }, 'otp send failed');
      throw new AppError('UPSTREAM_UNAVAILABLE', 'Could not send the code. Try again.');
    }
    return { otp_session_id: sid, resend_after_s: resendAfterS };
  }

  async verifyOtp(input: OtpVerifyInput, meta: RequestMeta) {
    const s = await this.otp.get(input.otp_session_id);
    if (!s || s.attempts >= OTP_RULES.maxAttempts) throw new AppError('OTP_EXPIRED');

    const check = await this.checkCode(s, input.code);
    if (check === 'expired') {
      await this.otp.discard(input.otp_session_id);
      throw new AppError('OTP_EXPIRED');
    }
    if (check === 'wrong') {
      const attempts = await this.otp.recordFailure(input.otp_session_id);
      if (attempts >= OTP_RULES.maxAttempts) await this.otp.discard(input.otp_session_id);
      throw new AppError('OTP_INVALID', undefined, {
        attempts_left: Math.max(0, OTP_RULES.maxAttempts - attempts),
      });
    }

    const phoneHash = Buffer.from(s.phoneHash, 'hex');
    const existing = await repo.findUserByPhoneHash(this.c.db, phoneHash);
    if (existing?.status === 'banned') throw new AppError('USER_RESTRICTED');
    if (!(await this.otp.consume(input.otp_session_id))) throw new AppError('OTP_EXPIRED');

    const secret = randomToken();
    const sessionId = newId();

    const result = await withTx(this.c.db, async (tx) => {
      let user = existing;
      let isNewUser = false;
      if (!user) {
        user =
          (await repo.insertUser(tx, {
            id: newId(),
            phoneHash,
            phoneEnc: Buffer.from(s.phoneEnc, 'base64'),
            countryCode: 'IN',
          })) ?? (await repo.findUserByPhoneHash(tx, phoneHash));
        if (!user) throw new AppError('INTERNAL', 'User could not be created.');
        isNewUser = true;
      }
      await setTenant(tx, { userId: user.id, nbhdIds: [] });
      // RES-02: "By continuing, you agree to our Terms and Privacy Policy".
      await recordTermsAtLogin(tx, user.id);

      // Same device logging in again replaces its old session; keep at most 5 devices.
      const active = await repo.activeSessions(tx, user.id);
      const sameDevice = active.filter((x) => x.deviceId === input.device.device_id);
      const others = active.filter((x) => x.deviceId !== input.device.device_id);
      const overflow = others.slice(0, Math.max(0, others.length - (MAX_SESSIONS - 1)));
      const revoked = [...sameDevice, ...overflow].map((x) => x.id);
      await repo.revokeSessions(tx, revoked);

      await repo.insertSession(tx, {
        id: sessionId,
        userId: user.id,
        deviceId: input.device.device_id,
        platform: input.device.platform,
        appVersion: input.device.app_version,
        model: input.device.model ?? null,
        refreshHash: sha256(secret),
        familyId: newId(),
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        lastSeenAt: new Date(),
      });
      await enqueue(tx, 'identity.session_created', user.id, {
        user_id: user.id,
        session_id: sessionId,
        platform: input.device.platform,
        is_new_user: isNewUser,
      });
      await tx.insert(auditLog).values({
        id: newId(),
        actorId: user.id,
        actorType: 'user',
        action: isNewUser ? 'auth.signup' : 'auth.login',
        targetType: 'session',
        targetId: sessionId,
        ip: meta.ip,
      });
      const ms = await repo.listMemberships(tx, user.id);
      return { user, isNewUser, ms, revoked };
    });

    await this.denylist(result.revoked);
    const access = await this.signAccess(result.user.id, sessionId, 1, result.ms);
    return {
      access_token: access,
      refresh_token: `${sessionId}.${secret}`,
      expires_in: this.c.tokens.accessTtlS,
      is_new_user: result.isNewUser,
      user: {
        id: result.user.id,
        name: result.user.name,
        locale: result.user.locale,
        memberships: result.ms.map((m) => ({
          id: m.id,
          neighbourhood_id: m.neighbourhoodId,
          role: m.role,
          status: m.status,
          admin_roles: m.adminRoles,
        })),
        roles: result.user.roles,
        active_mode: result.user.activeMode,
      },
    };
  }

  // ---------------------------------------------------------------- tokens

  async refresh(input: RefreshInput) {
    const [sessionId, secret] = input.refresh_token.split('.');
    if (!isUuid(sessionId) || !secret) throw new AppError('TOKEN_INVALID');

    const session = await repo.getSession(this.c.db, sessionId);
    if (!session || session.revokedAt || session.expiresAt <= new Date()) throw new AppError('TOKEN_INVALID');
    if (session.deviceId !== input.device_id) throw new AppError('TOKEN_INVALID'); // TR-AUTH-13

    const presented = sha256(secret);
    if (!safeEqual(session.refreshHash, presented)) {
      // An old, already-rotated token came back: assume theft and end the session (TR-AUTH-09).
      await withTx(this.c.db, async (tx) => {
        await repo.revokeSessions(tx, [session.id]);
        await enqueue(tx, 'identity.refresh_reuse_detected', session.userId, {
          user_id: session.userId,
          session_id: session.id,
        });
      });
      await this.denylist([session.id]);
      throw new AppError('TOKEN_INVALID');
    }

    const user = await repo.getUser(this.c.db, session.userId);
    if (!user || user.status === 'banned') {
      await repo.revokeSessions(this.c.db, [session.id]);
      throw new AppError('USER_RESTRICTED');
    }

    const nextSecret = randomToken();
    const rotated = await repo.rotateRefresh(
      this.c.db,
      session.id,
      presented,
      sha256(nextSecret),
      new Date(Date.now() + REFRESH_TTL_MS),
    );
    if (!rotated) throw new AppError('TOKEN_INVALID');

    const ms = await withTenantTx(this.c.db, { userId: user.id, nbhdIds: [] }, (tx) =>
      repo.listMemberships(tx, user.id),
    );
    return {
      access_token: await this.signAccess(user.id, session.id, session.ver, ms),
      refresh_token: `${session.id}.${nextSecret}`,
      expires_in: this.c.tokens.accessTtlS,
    };
  }

  async logout(auth: AuthContext, allDevices: boolean): Promise<void> {
    const ids = allDevices
      ? (await repo.activeSessions(this.c.db, auth.userId)).map((s) => s.id)
      : [auth.sessionId];
    await repo.revokeSessions(this.c.db, ids);
    await this.denylist(ids);
  }

  // ---------------------------------------------------------------- profile

  async getMe(auth: AuthContext) {
    const { user, homes, staff } = await withTenantTx(
      this.c.db,
      { userId: auth.userId, nbhdIds: auth.nbhdIds },
      async (tx) => {
        const user = await repo.getUser(tx, auth.userId);
        if (!user) throw new AppError('TOKEN_INVALID');
        return {
          user,
          homes: await this.colony.homes(tx, auth.userId),
          staff: await isStaff(tx, auth.userId),
        };
      },
    );
    return {
      id: user.id,
      name: user.name,
      about: user.about,
      locale: user.locale,
      photo_url: null, // set once the uploads module serves CDN URLs
      badges: [] as string[],
      memberships: homes,
      roles: user.roles,
      active_mode: user.activeMode,
      is_staff: staff,
    };
  }

  async patchMe(auth: AuthContext, input: PatchMeInput) {
    await withTx(this.c.db, async (tx) => {
      const user = await repo.getUser(tx, auth.userId);
      if (!user) throw new AppError('TOKEN_INVALID');

      const roles = new Set<AppRole>(user.roles);
      const added = input.add_role && !roles.has(input.add_role) ? input.add_role : undefined;
      if (added) roles.add(added);
      if (input.active_mode && !roles.has(input.active_mode)) {
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          `active_mode "${input.active_mode}" needs that role first.`,
        );
      }
      await repo.updateUser(tx, user.id, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.about !== undefined ? { about: input.about || null } : {}),
        ...(input.locale !== undefined ? { locale: input.locale } : {}),
        ...(added ? { roles: [...roles] } : {}),
        ...(input.active_mode !== undefined ? { activeMode: input.active_mode } : {}),
      });
      // The workers module listens and creates the worker profile draft (/workers/me).
      if (added) await enqueue(tx, 'identity.role_added', user.id, { user_id: user.id, role: added });
    });
    return this.getMe(auth);
  }

  async listSessions(auth: AuthContext) {
    const list = await repo.activeSessions(this.c.db, auth.userId);
    return {
      items: list.map((s) => ({
        id: s.id,
        platform: s.platform,
        model: s.model,
        app_version: s.appVersion,
        last_seen_at: s.lastSeenAt?.toISOString() ?? null,
        created_at: s.createdAt.toISOString(),
        current: s.id === auth.sessionId,
      })),
    };
  }

  async revokeSession(auth: AuthContext, sessionId: string): Promise<void> {
    const s = await repo.getSession(this.c.db, sessionId);
    if (!s || s.userId !== auth.userId || s.revokedAt) throw new AppError('NOT_FOUND');
    await repo.revokeSessions(this.c.db, [s.id]);
    await this.denylist([s.id]);
  }

  // ---------------------------------------------------------------- push tokens

  /** Only the device that is calling can set its own token. */
  async setPushToken(auth: AuthContext, deviceId: string, input: PushTokenInput): Promise<void> {
    const s = await this.ownDevice(auth, deviceId);
    await withTx(this.c.db, (tx) =>
      repo.setPushToken(tx, s.id, {
        enc: this.c.pii.encrypt(input.token),
        hash: sha256(input.token),
        provider: input.provider,
      }),
    );
  }

  async clearPushToken(auth: AuthContext, deviceId: string): Promise<void> {
    const s = await this.ownDevice(auth, deviceId);
    await repo.clearPushTokens(this.c.db, [s.id]);
  }

  /** For the notifications module: where to push for these users (decrypted, never logged). */
  async pushTargets(userIds: string[], opts: { exceptSessionId?: string } = {}) {
    if (userIds.length === 0) return [];
    const rows = await repo.pushSessions(this.c.db, userIds);
    const out: { sessionId: string; userId: string; token: string }[] = [];
    for (const r of rows) {
      if (!r.tokenEnc || r.sessionId === opts.exceptSessionId) continue;
      out.push({ sessionId: r.sessionId, userId: r.userId, token: this.c.pii.decrypt(r.tokenEnc) });
    }
    return out;
  }

  /** The provider said these tokens are dead (app uninstalled). */
  removePushTokens(sessionIds: string[]): Promise<void> {
    return repo.clearPushTokens(this.c.db, sessionIds);
  }

  /** Language per active user. Users missing from the map should not be notified. */
  async localesOf(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await repo.activeLocales(this.c.db, userIds);
    return new Map(rows.map((r) => [r.id, r.locale]));
  }

  private async ownDevice(auth: AuthContext, deviceId: string) {
    const s = await repo.getSession(this.c.db, auth.sessionId);
    if (!s || s.revokedAt || s.userId !== auth.userId || s.deviceId !== deviceId)
      throw new AppError('NOT_FOUND', 'device_id is not the device of this login.');
    return s;
  }

  // ---------------------------------------------------------------- helpers

  private phoneHash(e164: string): string {
    return hmac(this.c.env.PHONE_HASH_PEPPER, e164).toString('hex');
  }

  private async checkCode(s: OtpSession, code: string): Promise<OtpCheck> {
    const presented = this.codeHash(s.phoneHash, code);
    if (!s.verificationId)
      return safeEqual(Buffer.from(s.codeHash, 'hex'), Buffer.from(presented, 'hex')) ? 'ok' : 'wrong';

    // Provider switched while a login was in progress: that code can no longer be checked.
    if (!this.c.sms.checkOtp) return 'expired';
    try {
      return await this.c.sms.checkOtp(s.verificationId, code);
    } catch (err) {
      this.c.log.error({ err }, 'otp check failed');
      throw new AppError('UPSTREAM_UNAVAILABLE', 'Could not check the code. Try again.');
    }
  }

  private codeHash(phoneHash: string, code: string): string {
    return hmac(this.c.env.OTP_HMAC_SECRET, `${phoneHash}:${code}`).toString('hex');
  }

  private signAccess(
    userId: string,
    sessionId: string,
    ver: number,
    ms: repo.MembershipView[],
  ): Promise<string> {
    const nbhd: MembershipClaim[] = ms
      .filter((m) => m.status === 'verified')
      .map((m) => ({ n: m.neighbourhoodId, r: m.role, ...(m.adminRoles.length ? { a: m.adminRoles } : {}) }));
    return this.c.tokens.signAccess({ sub: userId, sid: sessionId, ver, nbhd });
  }

  /** Revoked sessions keep a valid access token for ≤15 min; the denylist closes that gap. */
  private async denylist(sessionIds: string[]): Promise<void> {
    if (sessionIds.length === 0) return;
    const tx = this.c.redis.multi();
    for (const id of sessionIds) tx.set(denylistKey(id), '1', 'EX', this.c.tokens.accessTtlS);
    await tx.exec();
  }
}
