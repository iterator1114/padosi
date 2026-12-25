import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { hmac } from '@/platform/security/crypto.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { totpCode, totpStep } from '@/platform/security/totp.js';

/**
 * Padosi team console: authenticator check on every staff login (CON-01), user lookup, phone
 * reveal, log out everywhere, suspend / ban / restore (CON-10).
 */
describe('ops console: authenticator and user lookup (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();

  interface User {
    id: string;
    token: string;
    phone: string;
  }

  const send = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'idempotency-key': randomUUID() },
      remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
    });
  const call = (u: User | null, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({
      method,
      url: `/v1${url}`,
      ...(payload ? { payload } : method === 'POST' ? { payload: {} } : {}),
      headers: {
        ...(u ? { authorization: `Bearer ${u.token}` } : {}),
        ...(method !== 'GET' ? { 'idempotency-key': randomUUID() } : {}),
      },
    });

  const signIn = async (phone: string) => {
    // Logging in again at once is normally refused (wait 30 s, 3 per 15 min); the test skips that.
    const ph = hmac(c.env.PHONE_HASH_PEPPER, `+91${phone}`).toString('hex');
    await c.redis.del(`otp:resend:${ph}`, `otp:rl:15m:${ph}`);
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 200, r.body);
    return send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: randomUUID(), platform: 'android', app_version: '1.0.0', model: 'Pixel 7' },
    });
  };
  const login = async (name?: string, phone = `9${randomInt(100_000_000, 999_999_999)}`): Promise<User> => {
    const v = await signIn(phone);
    assert.equal(v.statusCode, 200, v.body);
    const u = { id: '', token: v.json().access_token, phone };
    if (name) assert.equal((await call(u, 'PATCH', '/me', { name })).statusCode, 200);
    u.id = (await call(u, 'GET', '/me')).json().id;
    return u;
  };
  const code = (secret: string, shift = 0) => totpCode(secret, totpStep() + shift);
  const actions = async (targetId: string) =>
    (
      await owner.query<{ action: string }>(`SELECT action FROM audit_log WHERE target_id = $1 ORDER BY at`, [
        targetId,
      ])
    ).rows.map((r) => r.action);

  const tag = randomInt(10_000, 99_999);
  let ops: User;
  let ops2: User;
  let resident: User;
  let target: User;
  let secret = '';
  const T = { place: randomUUID(), nbhd: randomUUID(), unit: randomUUID() };

  before(async () => {
    const env = loadEnv({
      ...process.env,
      LOG_LEVEL: process.env.TEST_LOG ?? 'silent',
      NODE_ENV: 'test',
      SMS_PROVIDER: 'memory',
    });
    c = await createContainer(env, 'test');
    c.sms = sms;
    app = await buildApp(c);
    owner = new pg.Client({
      connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
    });
    await owner.connect();

    ops = await login('Ops Lookup Test');
    ops2 = await login('Ops Lockout Test');
    for (const u of [ops, ops2])
      await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [u.id]);
    resident = await login('Resident Lookup Test');
    target = await login(`Lookup Target ${tag}`);

    await owner.query(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
         ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
          'neighbourhood', '{"en":"Lookup Test Colony","hi":"खोज टेस्ट कॉलोनी"}')`,
      [T.place],
    );
    await owner.query(
      `INSERT INTO neighbourhoods (id, place_id, status, kind) VALUES ($1, $2, 'pilot', 'gated')`,
      [T.nbhd, T.place],
    );
    await owner.query(
      `INSERT INTO units (id, neighbourhood_id, block_place_id, label, type) VALUES ($1, $2, NULL, 'C-207', 'flat')`,
      [T.unit, T.nbhd],
    );
    await owner.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, status,
                                verification_method, verified_at, consent_at)
       VALUES ($1, $2, $3, $4, 'owner', 'verified', 'founding', now(), now())`,
      [randomUUID(), target.id, T.nbhd, T.unit],
    );
  });

  after(async () => {
    if (owner) {
      for (const u of [ops, ops2].filter(Boolean)) {
        await owner.query(`UPDATE staff SET ended_at = now() WHERE user_id = $1`, [u.id]);
        await owner.query(`DELETE FROM staff_mfa WHERE user_id = $1`, [u.id]);
      }
      if (target)
        await owner.query(
          `UPDATE users SET status = 'active', restricted_until = NULL, restricted_reason = NULL WHERE id = $1`,
          [target.id],
        );
      await owner.query(
        `UPDATE memberships SET status = 'ended', ended_at = now() WHERE neighbourhood_id = $1 AND status = 'verified'`,
        [T.nbhd],
      );
      await owner.query(`UPDATE neighbourhoods SET status = 'paused' WHERE id = $1`, [T.nbhd]);
      await owner.end();
    }
    if (c) {
      for (const u of [ops, ops2].filter(Boolean)) await c.redis.del(`mfa:fail:${u.id}`);
    }
    await app?.close();
    await c?.close();
  });

  it('staff routes need the authenticator code of this login', async () => {
    assert.equal((await call(resident, 'GET', '/admin/mfa')).json().error.code, 'ROLE_FORBIDDEN');
    const blocked = await call(ops, 'GET', '/admin/users?q=Lookup');
    assert.equal(blocked.statusCode, 403);
    assert.equal(blocked.json().error.code, 'MFA_REQUIRED');
    // Other staff routes too, not only this module's.
    assert.equal((await call(ops, 'GET', '/admin/config')).json().error.code, 'MFA_REQUIRED');

    const status = await call(ops, 'GET', '/admin/mfa');
    assert.equal(status.statusCode, 200, status.body);
    assert.equal(status.json().enrolled, false);
    assert.equal(status.json().verified_until, null);
    assert.match(status.json().phone_masked, /^\+91 \d{2}xxx xx\d{3}$/);

    assert.equal((await call(ops, 'POST', '/admin/mfa/verify', { code: '123456' })).statusCode, 409);

    const setup = await call(ops, 'POST', '/admin/mfa/setup');
    assert.equal(setup.statusCode, 200, setup.body);
    secret = setup.json().secret;
    assert.match(setup.json().otpauth_uri, /^otpauth:\/\/totp\//);

    const wrong = await call(ops, 'POST', '/admin/mfa/verify', { code: code(secret, 5) });
    assert.equal(wrong.statusCode, 401);
    assert.equal(wrong.json().error.code, 'OTP_INVALID');
    assert.equal(wrong.json().error.details.attempts_left, 4);
    assert.equal((await call(ops, 'POST', '/admin/mfa/verify', { code: '12' })).statusCode, 400);

    const ok = await call(ops, 'POST', '/admin/mfa/verify', { code: code(secret) });
    assert.equal(ok.statusCode, 200, ok.body);
    const hours = (Date.parse(ok.json().verified_until) - Date.now()) / 3600_000;
    assert.ok(hours > 7.9 && hours <= 8, `${hours}`);
    // The same code again does not work (replay).
    assert.equal((await call(ops, 'POST', '/admin/mfa/verify', { code: code(secret) })).statusCode, 401);
    assert.equal((await call(ops, 'POST', '/admin/mfa/setup')).statusCode, 409);

    const after = (await call(ops, 'GET', '/admin/mfa')).json();
    assert.equal(after.enrolled, true);
    assert.equal(after.verified_until, ok.json().verified_until);
    assert.equal((await call(ops, 'GET', '/admin/config')).statusCode, 200);

    // A new login on another device needs its own code.
    const again = await signIn(ops.phone);
    const ops2nd = { ...ops, token: again.json().access_token };
    assert.equal((await call(ops2nd, 'GET', '/admin/config')).json().error.code, 'MFA_REQUIRED');
    assert.equal(
      (await call(ops2nd, 'POST', '/admin/mfa/verify', { code: code(secret, 1) })).statusCode,
      200,
    );
    assert.equal((await call(ops2nd, 'GET', '/admin/config')).statusCode, 200);

    assert.ok((await actions(ops.id)).includes('staff.mfa_setup'));
  });

  it('5 wrong codes wait 15 minutes', async () => {
    const s = (await call(ops2, 'POST', '/admin/mfa/setup')).json().secret as string;
    for (let i = 4; i >= 0; i--) {
      const r = await call(ops2, 'POST', '/admin/mfa/verify', { code: code(s, 10) });
      assert.equal(r.json().error.details.attempts_left, i);
    }
    const locked = await call(ops2, 'POST', '/admin/mfa/verify', { code: code(s) });
    assert.equal(locked.statusCode, 429);
    assert.equal(locked.json().error.code, 'RATE_LIMITED');
  });

  it('finds users by phone, user ID or name, with a masked phone', async () => {
    assert.equal((await call(resident, 'GET', '/admin/users?q=Lookup')).json().error.code, 'ROLE_FORBIDDEN');
    assert.equal((await call(ops, 'GET', '/admin/users?q=a')).statusCode, 400);

    const byPhone = await call(ops, 'GET', `/admin/users?q=${target.phone}`);
    assert.equal(byPhone.statusCode, 200, byPhone.body);
    assert.equal(byPhone.json().items.length, 1);
    const item = byPhone.json().items[0];
    assert.equal(item.id, target.id);
    assert.equal(item.phone_masked, `+91 ${target.phone.slice(0, 2)}xxx xx${target.phone.slice(7)}`);
    assert.equal(item.status, 'active');
    assert.equal(item.home.unit_label, 'C-207');
    assert.equal(item.home.colony.name.en, 'Lookup Test Colony');
    assert.ok(!JSON.stringify(byPhone.json()).includes(target.phone));

    const byId = (await call(ops, 'GET', `/admin/users?q=${item.short_id}`)).json().items;
    assert.ok(byId.some((u: { id: string }) => u.id === target.id));
    const byName = (await call(ops, 'GET', `/admin/users?q=target ${tag}`)).json().items;
    assert.deepEqual(
      byName.map((u: { id: string }) => u.id),
      [target.id],
    );
    // % and _ are letters, not wildcards.
    assert.equal((await call(ops, 'GET', '/admin/users?q=%25%25')).json().items.length, 0);

    const card = await call(ops, 'GET', `/admin/users/${target.id}`);
    assert.equal(card.statusCode, 200, card.body);
    const d = card.json();
    assert.equal(d.name, `Lookup Target ${tag}`);
    assert.equal(d.homes[0].role, 'owner');
    assert.equal(d.homes[0].status, 'verified');
    assert.equal(d.devices.active, 1);
    assert.equal(d.devices.items[0].model, 'Pixel 7');
    assert.equal(d.reports_against, 0);
    assert.equal(d.is_staff, false);
    assert.equal(d.reveals_left_today, 30);
    assert.equal((await call(ops, 'GET', `/admin/users/${randomUUID()}`)).statusCode, 404);
  });

  it('reveals the full number with a reason, logs it, and stops at 30 a day', async () => {
    const url = `/admin/users/${target.id}/reveal-phone`;
    assert.equal((await call(ops, 'POST', url, { reason: 'curious', note: '#S-1182' })).statusCode, 400);
    assert.equal((await call(ops, 'POST', url, { reason: 'callback' })).statusCode, 400);

    const r = await call(ops, 'POST', url, { reason: 'callback', note: '#S-1182' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().phone, `+91${target.phone}`);
    assert.equal(r.json().visible_for_s, 60);
    assert.equal(r.json().reveals_left_today, 29);

    const logged = await owner.query(
      `SELECT reason, note FROM phone_reveals WHERE staff_id = $1 AND user_id = $2`,
      [ops.id, target.id],
    );
    assert.deepEqual(logged.rows, [{ reason: 'callback', note: '#S-1182' }]);
    assert.ok((await actions(target.id)).includes('user.phone_revealed'));

    await owner.query(
      `INSERT INTO phone_reveals (id, staff_id, user_id, reason, note)
       SELECT gen_random_uuid(), $1, $2, 'callback', 'limit test' FROM generate_series(1, 29)`,
      [ops.id, target.id],
    );
    const over = await call(ops, 'POST', url, { reason: 'safety', note: 'over the limit' });
    assert.equal(over.statusCode, 429);
    assert.equal((await call(ops, 'GET', `/admin/users/${target.id}`)).json().reveals_left_today, 0);
  });

  it('logs out all devices, but not a team account or yourself', async () => {
    assert.equal((await call(ops, 'POST', `/admin/users/${ops.id}/logout-all`)).statusCode, 403);
    assert.equal((await call(ops, 'POST', `/admin/users/${ops2.id}/logout-all`)).statusCode, 403);

    const r = await call(ops, 'POST', `/admin/users/${target.id}/logout-all`);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().ended, 1);
    assert.equal((await call(target, 'GET', '/me')).statusCode, 401);
    assert.ok((await actions(target.id)).includes('user.sessions_ended'));
    target = await login(undefined, target.phone);
  });

  it('suspends, bans and restores; login says why', async () => {
    const url = `/admin/users/${target.id}`;
    assert.equal(
      (await call(ops, 'POST', `${url}/suspend`, { action: 'suspend', reason: 'spam posts' })).statusCode,
      400,
    );
    assert.equal(
      (await call(ops, 'POST', `${url}/suspend`, { action: 'suspend', days: 3, reason: 'spam posts' }))
        .statusCode,
      400,
    );
    assert.equal(
      (await call(ops, 'POST', `/admin/users/${ops2.id}/suspend`, { action: 'ban', reason: 'team account' }))
        .statusCode,
      403,
    );

    const s = await call(ops, 'POST', `${url}/suspend`, { action: 'suspend', days: 7, reason: 'spam posts' });
    assert.equal(s.statusCode, 200, s.body);
    assert.equal(s.json().status, 'suspended');
    assert.equal(s.json().restricted_reason, 'spam posts');
    const days = (Date.parse(s.json().restricted_until) - Date.now()) / 86_400_000;
    assert.ok(days > 6.9 && days <= 7, `${days}`);
    assert.equal(s.json().devices.active, 0);
    assert.equal((await call(target, 'GET', '/me')).statusCode, 401);

    const denied = await signIn(target.phone);
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.json().error.code, 'USER_RESTRICTED');
    assert.equal(denied.json().error.details.status, 'suspended');
    assert.equal(denied.json().error.details.until, s.json().restricted_until);

    // A suspension that has run out opens by itself at the next login.
    await owner.query(`UPDATE users SET restricted_until = now() - interval '1 minute' WHERE id = $1`, [
      target.id,
    ]);
    assert.equal((await call(ops, 'GET', url)).json().status, 'active');
    assert.equal((await signIn(target.phone)).statusCode, 200);
    assert.equal(
      (await owner.query(`SELECT status FROM users WHERE id = $1`, [target.id])).rows[0].status,
      'active',
    );

    const b = await call(ops, 'POST', `${url}/suspend`, { action: 'ban', reason: 'fake account' });
    assert.equal(b.json().status, 'banned');
    assert.equal(b.json().restricted_until, null);
    const banned = await signIn(target.phone);
    assert.equal(banned.json().error.details.status, 'banned');

    const r = await call(ops, 'POST', `${url}/restore`, { reason: 'appeal accepted' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'active');
    assert.equal(r.json().restricted_reason, null);
    assert.equal((await call(ops, 'POST', `${url}/restore`, { reason: 'again' })).statusCode, 409);
    assert.equal((await signIn(target.phone)).statusCode, 200);

    const log = await actions(target.id);
    for (const a of ['user.suspended', 'user.banned', 'user.restored']) assert.ok(log.includes(a), a);
  });
});
