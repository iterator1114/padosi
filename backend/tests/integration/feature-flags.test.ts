import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { passMfa } from './helpers/ops-mfa.js';

/**
 * Feature flags (CON-12): a test flag of its own, in a test colony, so the shared flags stay as they
 * are. Deleted at the end.
 */
describe('feature flags (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();

  interface User {
    id: string;
    token: string;
  }

  const send = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'idempotency-key': randomUUID() },
      remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
    });
  const call = (u: User, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
    app.inject({
      method,
      url: `/v1${url}`,
      ...(payload ? { payload } : {}),
      headers: {
        authorization: `Bearer ${u.token}`,
        ...(method !== 'GET' ? { 'idempotency-key': randomUUID() } : {}),
      },
    });

  const login = async (): Promise<User> => {
    const phone = `9${randomInt(100_000_000, 999_999_999)}`;
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 200, r.body);
    const v = await send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: randomUUID(), platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(v.statusCode, 200, v.body);
    const u = { id: '', token: v.json().access_token };
    u.id = (await call(u, 'GET', '/me')).json().id;
    return u;
  };

  let ops: User;
  let resident: User;
  const KEY = `t_${randomBytes(5).toString('hex')}`;
  const T = { place: randomUUID(), nbhd: randomUUID(), city: '' };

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

    ops = await login();
    await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [ops.id]);
    await passMfa(app, ops.token);
    resident = await login();

    // A pilot colony next to the seed colony, so it sits in a city.
    await owner.query(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
         ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
          'neighbourhood', '{"en":"Flag Test Colony"}')`,
      [T.place],
    );
    await owner.query(
      `INSERT INTO neighbourhoods (id, place_id, status, kind) VALUES ($1, $2, 'pilot', 'gated')`,
      [T.nbhd, T.place],
    );
    const city = await owner.query(
      `WITH RECURSIVE up AS (
         SELECT id, parent_id, level FROM places WHERE id = $1
         UNION ALL SELECT p.id, p.parent_id, p.level FROM places p JOIN up ON p.id = up.parent_id)
       SELECT id FROM up WHERE level = 'city' LIMIT 1`,
      [T.place],
    );
    T.city = city.rows[0]?.id ?? '';
  });

  after(async () => {
    if (owner) {
      await owner.query(`DELETE FROM feature_flags WHERE key = $1`, [KEY]);
      await owner.query(`DELETE FROM feature_flag_defs WHERE key = $1`, [KEY]);
      await owner.query(`UPDATE neighbourhoods SET status = 'paused' WHERE id = $1`, [T.nbhd]);
      if (ops) await owner.query(`UPDATE staff SET ended_at = now() WHERE user_id = $1`, [ops.id]);
      await owner.end();
    }
    await app?.close();
    await c?.close();
  });

  const flagIn = async (nbhd?: string) => {
    const r = await app.inject({
      method: 'GET',
      url: `/v1/config${nbhd ? `?neighbourhood_id=${nbhd}` : ''}`,
    });
    assert.equal(r.statusCode, 200, r.body);
    return r.json().flags[KEY] as boolean | undefined;
  };
  const rule = (scope: string, scope_id: string, enabled: boolean | null, reason = 'testing the flag') =>
    call(ops, 'PUT', '/admin/feature-flags', { key: KEY, scope, scope_id, enabled, reason });

  it('lists the flags for the team only, with the locked SOS fallback', async () => {
    assert.equal((await call(resident, 'GET', '/admin/feature-flags')).statusCode, 403);
    const r = await call(ops, 'GET', '/admin/feature-flags');
    assert.equal(r.statusCode, 200, r.body);
    const sos = r.json().data.find((f: { key: string }) => f.key === 'sos_sms_fallback');
    assert.equal(sos.locked, true);
    assert.equal(sos.reach.on, sos.reach.of, 'locked on reaches every colony');
    assert.ok(r.json().targets.colonies.some((x: { id: string }) => x.id === T.nbhd));
    assert.deepEqual(r.json().targets.cohorts, ['pilot', 'live']);

    const locked = await call(ops, 'PUT', '/admin/feature-flags', {
      key: 'sos_sms_fallback',
      scope: 'country',
      scope_id: 'IN',
      enabled: false,
      reason: 'should not work',
    });
    assert.equal(locked.statusCode, 409, locked.body);
    assert.equal((await app.inject({ url: '/v1/config' })).json().flags.sos_sms_fallback, true);
  });

  it('adds a flag that starts off everywhere', async () => {
    const r = await call(ops, 'POST', '/admin/feature-flags', {
      key: KEY,
      description: { en: 'Test flag', hi: 'टेस्ट फ़्लैग' },
    });
    assert.equal(r.statusCode, 201, r.body);
    assert.deepEqual(r.json().rules, []);
    assert.equal(r.json().reach.on, 0);
    const again = await call(ops, 'POST', '/admin/feature-flags', { key: KEY, description: { en: 'Again' } });
    assert.equal(again.statusCode, 400, again.body);
    assert.equal(await flagIn(), false);
    assert.equal(await flagIn(T.nbhd), false);
  });

  it('gives each colony its most specific rule', async () => {
    assert.equal((await rule('country', 'IN', true)).statusCode, 200);
    assert.equal(await flagIn(), true);
    assert.equal(await flagIn(T.nbhd), true);

    // Colony beats country.
    const off = await rule('neighbourhood', T.nbhd, false);
    assert.equal(off.statusCode, 200, off.body);
    assert.equal(await flagIn(T.nbhd), false);
    assert.equal(await flagIn(), true);
    const colonyRule = off.json().rules.find((x: { scope: string }) => x.scope === 'neighbourhood');
    assert.deepEqual(colonyRule.name, { en: 'Flag Test Colony' });
    assert.ok(off.json().reach.on < off.json().reach.of);

    // Cohort beats city and country; removing the colony rule lets it through.
    assert.equal((await rule('cohort', 'pilot', false)).statusCode, 200);
    if (T.city) assert.equal((await rule('city', T.city, true)).statusCode, 200);
    assert.equal((await rule('neighbourhood', T.nbhd, null)).statusCode, 200);
    assert.equal(await flagIn(T.nbhd), false);
    assert.equal((await rule('cohort', 'pilot', null)).statusCode, 200);
    assert.equal(await flagIn(T.nbhd), true);
    if (T.city) {
      assert.equal((await rule('country', 'IN', false)).statusCode, 200);
      assert.equal(await flagIn(T.nbhd), true, 'city beats country');
      assert.equal(await flagIn(), false);
    }
  });

  it('refuses bad rules and records every change with its reason', async () => {
    assert.equal((await rule('country', 'IN', null)).statusCode, 400);
    assert.equal((await rule('country', 'US', true)).statusCode, 400);
    assert.equal((await rule('cohort', 'gold', true)).statusCode, 400);
    assert.equal((await rule('neighbourhood', randomUUID(), true)).statusCode, 400);
    assert.equal((await rule('neighbourhood', 'not-an-id', true)).statusCode, 400);
    assert.equal((await rule('country', 'IN', true, 'no')).statusCode, 400, 'reason too short');
    const unknown = await call(ops, 'PUT', '/admin/feature-flags', {
      key: 'no_such_flag_here',
      scope: 'country',
      scope_id: 'IN',
      enabled: true,
      reason: 'testing the flag',
    });
    assert.equal(unknown.statusCode, 404, unknown.body);
    assert.equal((await call(resident, 'PUT', '/admin/feature-flags', { key: KEY })).statusCode, 403);

    const log = await owner.query(
      `SELECT action, reason, after FROM audit_log WHERE actor_id = $1 AND target_type = 'feature_flag'
       ORDER BY at, id`,
      [ops.id],
    );
    const actions = log.rows.map((x) => x.action);
    assert.equal(actions[0], 'flag.created');
    assert.ok(actions.filter((a) => a === 'flag.changed').length >= 5);
    assert.ok(
      log.rows.filter((x) => x.action === 'flag.changed').every((x) => x.reason === 'testing the flag'),
    );
  });
});
