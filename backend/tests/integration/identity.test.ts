import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { loadEnv } from '@/config/env.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';

/**
 * Full login flow against real Postgres + Redis.
 * Needs: a .env with the database and Redis URLs, and npm run migrate.
 * Uses a fresh random phone per run, so it never deletes or touches other data.
 */
describe('identity (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  const sms = new MemorySmsProvider();
  const phone = `9${randomInt(100_000_000, 999_999_999)}`;
  const deviceId = randomUUID();
  const post = (url: string, payload: unknown, token?: string) =>
    app.inject({
      method: 'POST',
      url,
      payload: payload as object,
      headers: { 'idempotency-key': randomUUID(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });

  before(async () => {
    const env = loadEnv({ ...process.env, LOG_LEVEL: 'silent', NODE_ENV: 'test', SMS_PROVIDER: 'memory' });
    c = await createContainer(env, 'test');
    c.sms = sms;
    app = await buildApp(c);
  });

  after(async () => {
    await app.close();
    await c.close();
  });

  let access = '';
  let refresh = '';

  it('requests an OTP and logs in as a new user', async () => {
    const r1 = await post('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r1.statusCode, 200, r1.body);
    const { otp_session_id } = r1.json();
    const code = sms.sent.get(`+91${phone}`);
    assert.ok(code);

    const wrong = await post('/v1/auth/otp/verify', {
      otp_session_id,
      code: code === '000000' ? '111111' : '000000',
      device: { device_id: deviceId, platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(wrong.json().error.code, 'OTP_INVALID');

    const ok = await post('/v1/auth/otp/verify', {
      otp_session_id,
      code,
      device: { device_id: deviceId, platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(ok.statusCode, 200, ok.body);
    const body = ok.json();
    assert.equal(body.is_new_user, true);
    assert.deepEqual(body.user.roles, []);
    access = body.access_token;
    refresh = body.refresh_token;
  });

  it('a second OTP request within 30 s is rate limited', async () => {
    const r = await post('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 429);
    assert.ok(Number(r.headers['retry-after']) > 0);
  });

  it('reads and updates the profile', async () => {
    const bad = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      payload: { active_mode: 'worker' },
      headers: { authorization: `Bearer ${access}` },
    });
    assert.equal(bad.json().error.code, 'INVALID_STATE_TRANSITION');

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      payload: { name: 'Test Padosi', add_role: 'resident', active_mode: 'resident' },
      headers: { authorization: `Bearer ${access}` },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().name, 'Test Padosi');
    assert.equal(res.json().active_mode, 'resident');
  });

  it('sets, limits and clears "about"', async () => {
    const patch = (about: string) =>
      app.inject({
        method: 'PATCH',
        url: '/v1/me',
        payload: { about },
        headers: { authorization: `Bearer ${access}` },
      });
    assert.equal((await patch('  पड़ोसी, 2015 से  ')).json().about, 'पड़ोसी, 2015 से');
    assert.equal((await patch('x'.repeat(161))).statusCode, 400);
    const cleared = (await patch('')).json();
    assert.equal(cleared.about, null);
    assert.equal(cleared.name, 'Test Padosi');
  });

  it('saves the text size from Settings, normal by default', async () => {
    const auth = { authorization: `Bearer ${access}` };
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: auth });
    assert.equal(me.json().text_size, 'normal');

    const patch = (text_size: string) =>
      app.inject({ method: 'PATCH', url: '/v1/me', payload: { text_size }, headers: auth });
    const large = await patch('extra_large');
    assert.equal(large.statusCode, 200, large.body);
    assert.equal(large.json().text_size, 'extra_large');
    assert.equal(large.json().name, 'Test Padosi');
    assert.equal((await patch('huge')).statusCode, 400);

    const again = await app.inject({ method: 'GET', url: '/v1/me', headers: auth });
    assert.equal(again.json().text_size, 'extra_large');
  });

  it('replays the stored response for a repeated Idempotency-Key', async () => {
    const key = randomUUID();
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/v1/auth/token/refresh',
        payload: { refresh_token: refresh, device_id: deviceId },
        headers: { 'idempotency-key': key },
      });
    const first = await send();
    assert.equal(first.statusCode, 200, first.body);
    const again = await send();
    assert.equal(again.headers['idempotent-replay'], 'true');
    assert.equal(again.json().refresh_token, first.json().refresh_token);
    const old = refresh;
    refresh = first.json().refresh_token;
    access = first.json().access_token;

    // The rotated-out token coming back means theft: the whole session ends.
    const reuse = await post('/v1/auth/token/refresh', { refresh_token: old, device_id: deviceId });
    assert.equal(reuse.json().error.code, 'TOKEN_INVALID');
    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { authorization: `Bearer ${access}` },
    });
    assert.equal(me.statusCode, 401);
  });
});
