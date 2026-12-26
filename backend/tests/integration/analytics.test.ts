import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { AnalyticsService } from '@/modules/analytics/service.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';

/** App analytics (BE-17). One fresh user; their event rows are deleted at the end. */
describe('analytics events (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();
  let token = '';
  let userId = '';
  let anon = '';

  const post = (payload: unknown, key: string = randomUUID(), auth = true) =>
    app.inject({
      method: 'POST',
      url: '/v1/events',
      payload: payload as object,
      headers: { ...(auth ? { authorization: `Bearer ${token}` } : {}), 'idempotency-key': key },
    });
  const ev = (event_name: string, props?: object, ts = new Date()) => ({
    event_name,
    event_id: randomUUID(),
    event_ts: ts.toISOString(),
    ...(props ? { props } : {}),
  });
  const rows = async () =>
    (
      await owner.query(
        `SELECT event_id, event_name, anon_user_id, platform, app_version, locale, nbhd_id, catalogue_version, props
         FROM analytics_events WHERE anon_user_id = $1 AND platform IS DISTINCT FROM 'server' ORDER BY event_ts`,
        [anon],
      )
    ).rows;
  const serverRows = async () =>
    (
      await owner.query(
        `SELECT event_name, platform, app_version, nbhd_id, catalogue_version, props
         FROM analytics_events WHERE anon_user_id = $1 AND platform = 'server' ORDER BY event_ts`,
        [anon],
      )
    ).rows;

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
    const phone = `9${randomInt(100_000_000, 999_999_999)}`;
    const send = (url: string, payload: object) =>
      app.inject({
        method: 'POST',
        url,
        payload,
        headers: { 'idempotency-key': randomUUID() },
        remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
      });
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    const v = await send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: randomUUID(), platform: 'android', app_version: '1.0.7' },
    });
    assert.equal(v.statusCode, 200, v.body);
    token = v.json().access_token;
    userId = v.json().user.id;
    anon = new AnalyticsService(c).anonId(userId);
  });

  after(async () => {
    if (owner) {
      if (anon) await owner.query(`DELETE FROM analytics_events WHERE anon_user_id = $1`, [anon]);
      await owner.end();
    }
    await app.close();
    await c.close();
  });

  it('saves catalogue events, pseudonymous, with the device from the session', async () => {
    const good = ev('post_created', { category: 'question', media_type: 'photo', audience: 'colony' });
    const r = await post({ events: [good, ev('app_opened', { cold_start: true }), good] });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json(), { accepted: 3, rejected: 0, errors: [] });

    const saved = await rows();
    assert.equal(saved.length, 2, 'the same event_id twice is saved once');
    const p = saved.find((x) => x.event_id === good.event_id)!;
    assert.equal(p.event_name, 'post_created');
    assert.notEqual(p.anon_user_id, userId);
    assert.ok(!p.anon_user_id.includes(userId.replace(/-/g, '').slice(0, 12)));
    assert.equal(p.platform, 'android');
    assert.equal(p.app_version, '1.0.7');
    assert.equal(p.locale, 'hi-IN');
    assert.equal(p.nbhd_id, null);
    assert.equal(p.catalogue_version, 2);
    assert.deepEqual(p.props, { category: 'question', media_type: 'photo', audience: 'colony' });

    // A retry of the same events does not add rows.
    assert.equal((await post({ events: [good] })).json().accepted, 1);
    assert.equal((await rows()).length, 2);
  });

  it('writes the login itself, once, and refuses it from the app', async () => {
    assert.deepEqual(await serverRows(), [
      {
        event_name: 'otp_verified',
        platform: 'server',
        app_version: null,
        nbhd_id: null,
        catalogue_version: 2,
        props: { is_new_user: true },
      },
    ]);
    const dup = ev('otp_verified', { is_new_user: true });
    const r = await post({ events: [dup, ev('complaint_created')] });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(
      r.json().errors.map((e: { reason: string }) => e.reason),
      ['server_only', 'server_only'],
    );
    assert.equal((await serverRows()).length, 1, 'still one login event');
    assert.ok(!(await rows()).some((x) => x.event_id === dup.event_id));
  });

  it('rejects unknown events, free text and bad times, without failing the batch', async () => {
    const ok = ev('feed_viewed');
    const unknown = ev('made_up_event');
    const text = ev('post_created', { category: 'Sharma ji ka sawaal' });
    const phone = ev('feed_viewed', { phone: '9876543210' });
    const old = ev('feed_viewed', undefined, new Date(Date.now() - 31 * 86_400_000));
    const future = ev('feed_viewed', undefined, new Date(Date.now() + 3_600_000));
    const r = await post({ events: [ok, unknown, text, phone, old, future] });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().accepted, 1);
    assert.equal(r.json().rejected, 5);
    assert.deepEqual(
      r.json().errors.map((e: { reason: string }) => e.reason),
      ['unknown_event', 'bad_value:category', 'unknown_prop:phone', 'bad_time', 'bad_time'],
    );
    assert.ok(!(await rows()).some((x) => x.event_id === unknown.event_id));
  });

  it('answers a repeated Idempotency-Key with the same response', async () => {
    const key = randomUUID();
    const body = { events: [ev('essentials_opened')] };
    const a = await post(body, key);
    const b = await post(body, key);
    assert.equal(a.statusCode, 200, a.body);
    assert.deepEqual(b.json(), a.json());
  });

  it('refuses a broken body or no token', async () => {
    assert.equal((await post({ events: [] })).statusCode, 400);
    assert.equal(
      (await post({ events: [{ event_name: 'feed_viewed', event_ts: new Date().toISOString() }] }))
        .statusCode,
      400,
    );
    assert.equal((await post({ events: [{ ...ev('feed_viewed'), event_id: 'x' }] })).statusCode, 400);
    assert.equal((await post({ events: [{ ...ev('feed_viewed'), event_ts: 'yesterday' }] })).statusCode, 400);
    assert.equal(
      (await post({ events: Array.from({ length: 101 }, () => ev('feed_viewed')) })).statusCode,
      400,
    );
    assert.equal((await post({ events: [ev('feed_viewed')] }, randomUUID(), false)).statusCode, 401);
  });

  it('drops everything once the consent is withdrawn', async () => {
    await owner.query(
      `UPDATE consents SET withdrawn_at = now() WHERE user_id = $1 AND purpose = 'terms_privacy' AND withdrawn_at IS NULL`,
      [userId],
    );
    const e = ev('feed_viewed');
    const r = await post({ events: [e] });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json(), {
      accepted: 0,
      rejected: 1,
      errors: [{ event_id: e.event_id, reason: 'no_consent' }],
    });
    assert.ok(!(await rows()).some((x) => x.event_id === e.event_id));
  });
});
