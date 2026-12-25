import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { loadEnv } from '@/config/env.js';
import { NotificationService } from '@/modules/notifications/service.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemoryPushProvider } from '@/platform/providers/push.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { hmac } from '@/platform/security/crypto.js';

/**
 * Push tokens, sending (dedupe, dead tokens, skip rules), inbox and settings against real Postgres.
 * Fresh random phones per run. Account messages ignore quiet hours; the verification push runs after
 * the test turns quiet hours off, so the clock does not matter.
 */
describe('notifications (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let svc: NotificationService;
  const sms = new MemorySmsProvider();
  const push = new MemoryPushProvider();

  const send = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'idempotency-key': randomUUID() },
      remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
    });
  const call = (token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({
      method,
      url,
      ...(payload ? { payload } : {}),
      headers: {
        authorization: `Bearer ${token}`,
        ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
      },
    });

  const login = async (phone: string) => {
    const device = randomUUID();
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 200, r.body);
    const v = await send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: device, platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(v.statusCode, 200, v.body);
    // The same phone logs in twice in this test: skip the 30 s resend wait.
    await c.redis.del(`otp:resend:${hmac(c.env.PHONE_HASH_PEPPER, `+91${phone}`).toString('hex')}`);
    return { token: v.json().access_token as string, userId: v.json().user.id as string, device };
  };
  const tokenFor = (name: string) => `ExponentPushToken[${name}-${randomUUID().slice(0, 8)}]`;
  const currentSession = async (token: string) =>
    ((await call(token, 'GET', '/v1/me/sessions')).json().items as { id: string; current: boolean }[]).find(
      (s) => s.current,
    )!.id;

  /**
   * A worker running against the same database (npm run dev:all) also turns these logins into
   * "new login" notifications. Mark everything unread as read, so a badge check counts only this test.
   */
  const readAll = async (token: string) => {
    const list = (await call(token, 'GET', '/v1/me/notifications')).json() as {
      data: { id: string; read: boolean }[];
    };
    const ids = list.data.filter((x) => !x.read).map((x) => x.id);
    if (ids.length) {
      const r = await call(token, 'POST', '/v1/me/notifications/read', { ids });
      assert.equal(r.statusCode, 200, r.body);
    }
  };
  let ourNotification = '';

  before(async () => {
    const env = loadEnv({ ...process.env, LOG_LEVEL: 'silent', NODE_ENV: 'test', SMS_PROVIDER: 'memory' });
    c = await createContainer(env, 'test');
    c.sms = sms;
    c.push = push;
    app = await buildApp(c);
    svc = new NotificationService(c);
  });

  after(async () => {
    await app.close();
    await c.close();
  });

  const phone = `9${randomInt(100_000_000, 999_999_999)}`;
  let a: Awaited<ReturnType<typeof login>>;
  let b: Awaited<ReturnType<typeof login>>;
  const tokenA = tokenFor('a');
  const tokenB = tokenFor('b');

  it('saves a push token only for the calling device', async () => {
    a = await login(phone);
    const off = await call(a.token, 'PUT', `/v1/me/devices/${randomUUID()}/push-token`, {
      token: tokenA,
      provider: 'expo',
    });
    assert.equal(off.statusCode, 404, off.body);
    const bad = await call(a.token, 'PUT', `/v1/me/devices/${a.device}/push-token`, {
      token: 'not-a-token',
      provider: 'expo',
    });
    assert.equal(bad.statusCode, 400);
    const ok = await call(a.token, 'PUT', `/v1/me/devices/${a.device}/push-token`, {
      token: tokenA,
      provider: 'expo',
    });
    assert.equal(ok.statusCode, 204, ok.body);

    b = await login(phone);
    const okB = await call(b.token, 'PUT', `/v1/me/devices/${b.device}/push-token`, {
      token: tokenB,
      provider: 'expo',
    });
    assert.equal(okB.statusCode, 204, okB.body);
  });

  it('pushes a new-login notice to the other phone only, once per event', async () => {
    const eventId = `test-${randomUUID()}`;
    const input = {
      type: 'account.new_login' as const,
      userIds: [a.userId],
      eventId,
      exceptSessionId: await currentSession(b.token),
    };
    const before = push.sent.length;
    const r1 = await svc.notify(input);
    assert.deepEqual(r1, { created: 1, pushed: 1, skipped: 0, failed: 0 });
    const mine = push.sent.slice(before);
    assert.deepEqual(
      mine.map((m) => m.to),
      [tokenA],
    );
    assert.equal(mine[0]!.title, 'आपके खाते में नया लॉगिन'); // new users default to Hindi
    assert.ok(mine[0]!.data.notification_id);
    ourNotification = String(mine[0]!.data.notification_id);

    const r2 = await svc.notify(input);
    assert.deepEqual(r2, { created: 0, pushed: 0, skipped: 0, failed: 0 });
    assert.equal(push.sent.length, before + 1);
  });

  it('inbox lists it, and read updates the badge', async () => {
    const inbox = await call(a.token, 'GET', '/v1/me/notifications');
    assert.equal(inbox.statusCode, 200, inbox.body);
    const body = inbox.json();
    type Item = { id: string; type: string; read: boolean; title: string };
    const ours = (body.data as Item[]).find((x) => x.id === ourNotification);
    assert.ok(ours, 'the notification from the last test is in the inbox');
    assert.equal(ours.type, 'account.new_login');
    assert.equal(ours.read, false);
    assert.equal(ours.title, 'आपके खाते में नया लॉगिन'); // the account language (Hindi)
    assert.equal(body.unread_count, (body.data as Item[]).filter((x) => !x.read).length);

    // The screen's language wins when it is sent, like the RWA portal set to English.
    const en = (await call(a.token, 'GET', '/v1/me/notifications?lang=en')).json();
    const oursEn = (en.data as Item[]).find((x) => x.id === ourNotification)!;
    assert.match(oursEn.title, /^[\x20-\x7E]+$/, 'English title');
    assert.notEqual(oursEn.title, ours.title);
    assert.equal((await call(a.token, 'GET', '/v1/me/notifications?lang=xx')).statusCode, 400);

    // Reading every unread one (ours, and any a dev worker added) clears the badge.
    const unread = (body.data as Item[]).filter((x) => !x.read).map((x) => x.id);
    const read = await call(a.token, 'POST', '/v1/me/notifications/read', { ids: unread });
    assert.equal(read.statusCode, 200, read.body);
    assert.equal(read.json().unread_count, 0);
    const after = (await call(a.token, 'GET', '/v1/me/notifications')).json();
    assert.equal((after.data as Item[]).find((x) => x.id === ourNotification)!.read, true);
  });

  it('settings: Figma defaults, save one switch at a time, verification still pushed', async () => {
    const d = await call(a.token, 'GET', '/v1/me/notification-preferences');
    assert.equal(d.statusCode, 200, d.body);
    assert.deepEqual(d.json(), {
      categories: { notices: true, complaints: true, feed: false, safety: true },
      always_on: ['safety'],
      quiet_hours: { enabled: true, from: '22:00', to: '07:00' },
    });

    const bad = await call(a.token, 'PUT', '/v1/me/notification-preferences', {
      categories: { safety: false },
    });
    assert.equal(bad.statusCode, 400);

    const p = await call(a.token, 'PUT', '/v1/me/notification-preferences', {
      categories: { notices: false },
      quiet_hours: { enabled: false },
    });
    assert.equal(p.statusCode, 200, p.body);
    assert.equal(p.json().categories.notices, false);
    assert.equal(p.json().categories.complaints, true);
    assert.equal(p.json().quiet_hours.enabled, false);

    // Only one switch sent: the others stay as saved.
    const q = await call(a.token, 'PUT', '/v1/me/notification-preferences', { categories: { feed: true } });
    assert.deepEqual(q.json().categories, { notices: false, complaints: true, feed: true, safety: true });
    assert.equal(q.json().quiet_hours.enabled, false);

    await readAll(a.token);
    const before = push.sent.length;
    // Verification has no switch: it is pushed even with notices off. (Muting is covered by unit tests
    // until notices, complaints and feed have notification types.)
    const r = await svc.notify({
      type: 'verification.verified',
      userIds: [a.userId],
      eventId: `test-${randomUUID()}`,
    });
    assert.deepEqual(r, { created: 1, pushed: 1, skipped: 0, failed: 0 });
    assert.equal(push.sent.length, before + 2); // both of the user's phones
    assert.equal((await call(a.token, 'GET', '/v1/me/notifications')).json().unread_count, 1);
  });

  it('a dead token is removed from the session', async () => {
    push.dead.add(tokenA);
    const r = await svc.notify({
      type: 'account.login_reuse',
      userIds: [a.userId],
      eventId: `test-${randomUUID()}`,
    });
    assert.equal(r.pushed, 1); // phone B still accepted it
    const before = push.sent.length;
    await svc.notify({ type: 'account.login_reuse', userIds: [a.userId], eventId: `test-${randomUUID()}` });
    assert.deepEqual(
      push.sent.slice(before).map((m) => m.to),
      [tokenB],
    );
  });

  it('the same phone signed in to another account stops getting the first account’s pushes', async () => {
    const other = await login(`9${randomInt(100_000_000, 999_999_999)}`);
    const r = await call(other.token, 'PUT', `/v1/me/devices/${other.device}/push-token`, {
      token: tokenB,
      provider: 'expo',
    });
    assert.equal(r.statusCode, 204, r.body);
    const before = push.sent.length;
    const n = await svc.notify({
      type: 'account.login_reuse',
      userIds: [a.userId],
      eventId: `test-${randomUUID()}`,
    });
    assert.equal(n.pushed, 0);
    assert.equal(push.sent.length, before);
  });
});
