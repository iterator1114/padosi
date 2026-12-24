import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemoryPushProvider } from '@/platform/providers/push.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { notificationHandlers } from '@/workers/notification-handlers.js';

/**
 * A private test colony (Block A: A-101, A-102; Block B: B-101) with fresh users made verified
 * directly in the database. The colony is paused and the memberships ended at the end.
 */
describe('colony status (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();
  const push = new MemoryPushProvider();

  const T = {
    place: randomUUID(),
    blockA: randomUUID(),
    blockB: randomUUID(),
    nbhd: randomUUID(),
    a101: randomUUID(),
    a102: randomUUID(),
    b101: randomUUID(),
  };

  interface User {
    id: string;
    token: string;
    refresh: string;
    device: string;
  }

  const send = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'idempotency-key': randomUUID() },
      remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
    });
  const call = (
    u: User,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    payload?: object,
  ) =>
    app.inject({
      method,
      url: `/v1${url}`,
      ...(payload ? { payload } : {}),
      headers: {
        authorization: `Bearer ${u.token}`,
        ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
      },
    });

  const login = async (name: string): Promise<User> => {
    const phone = `9${randomInt(100_000_000, 999_999_999)}`;
    const device = randomUUID();
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 200, r.body);
    const v = await send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: device, platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(v.statusCode, 200, v.body);
    const u = { id: '', token: v.json().access_token, refresh: v.json().refresh_token, device };
    const me = await call(u, 'PATCH', '/me', { name });
    assert.equal(me.statusCode, 200, me.body);
    u.id = me.json().id;
    return u;
  };

  /** Test shortcut: a verified home `days` ago, then a token that carries the colony. */
  const live = async (
    u: User,
    unit: string,
    role: 'owner' | 'tenant' | 'family',
    days: number,
    adminRoles: string[] = [],
  ) => {
    await owner.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, admin_roles, status,
                                verification_method, verified_at, consent_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'verified', 'founding', now() - make_interval(days => $7), now())`,
      [randomUUID(), u.id, T.nbhd, unit, role, adminRoles, days],
    );
    const r = await send('/v1/auth/token/refresh', { refresh_token: u.refresh, device_id: u.device });
    assert.equal(r.statusCode, 200, r.body);
    u.token = r.json().access_token;
    u.refresh = r.json().refresh_token;
  };

  let admin: User; // A-101, secretary
  let amit: User; // A-102 owner
  let ravi: User; // A-102 family: same household as Amit
  let neha: User; // B-101 tenant
  let outsider: User;

  const status = async (u: User, q = '') => {
    const r = await call(u, 'GET', `/neighbourhoods/${T.nbhd}/status${q}`);
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  const report = (u: User, body: object) => call(u, 'POST', `/neighbourhoods/${T.nbhd}/status`, body);
  const kindOf = async (u: User, kind: string) =>
    (await status(u)).current.find((s: { kind: string }) => s.kind === kind);
  /** Runs the worker on the newest status.changed event of this status row. */
  const worker = async (statusId: string) => {
    const r = await owner.query(
      `SELECT payload FROM outbox WHERE topic = 'status.changed' AND key = $1 ORDER BY id DESC LIMIT 1`,
      [statusId],
    );
    await notificationHandlers['status.changed']!(
      {
        event_id: `test-${randomUUID()}`,
        topic: 'status.changed',
        key: statusId,
        payload: r.rows[0].payload,
        occurred_at: new Date().toISOString(),
      },
      { c, log: c.log },
    );
  };
  const inbox = async (u: User, type: string) =>
    ((await call(u, 'GET', '/me/notifications')).json().data as { type: string; deeplink: string }[]).filter(
      (n) => n.type === type,
    );

  before(async () => {
    const env = loadEnv({
      ...process.env,
      LOG_LEVEL: process.env.TEST_LOG ?? 'silent',
      NODE_ENV: 'test',
      SMS_PROVIDER: 'memory',
    });
    c = await createContainer(env, 'test');
    c.sms = sms;
    c.push = push;
    app = await buildApp(c);

    owner = new pg.Client({
      connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
    });
    await owner.connect();
    await owner.query(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
         ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
          'neighbourhood', '{"en":"Status Test Colony","hi":"स्टेटस टेस्ट कॉलोनी"}'),
         ($2, 'IN', $1, 'block', '{"en":"Block A","hi":"ब्लॉक A"}'),
         ($3, 'IN', $1, 'block', '{"en":"Block B","hi":"ब्लॉक B"}')`,
      [T.place, T.blockA, T.blockB],
    );
    await owner.query(
      `INSERT INTO neighbourhoods (id, place_id, status, kind) VALUES ($1, $2, 'pilot', 'gated')`,
      [T.nbhd, T.place],
    );
    await owner.query(
      `INSERT INTO units (id, neighbourhood_id, block_place_id, label, type) VALUES
         ($1, $4, $5, 'A-101', 'flat'), ($2, $4, $5, 'A-102', 'flat'), ($3, $4, $6, 'B-101', 'flat')`,
      [T.a101, T.a102, T.b101, T.nbhd, T.blockA, T.blockB],
    );

    admin = await login('Status Admin Test');
    amit = await login('Amit Test');
    ravi = await login('Ravi Test');
    neha = await login('Neha Test');
    outsider = await login('Outsider Test');
    await live(admin, T.a101, 'owner', 40, ['secretary']);
    await live(amit, T.a102, 'owner', 40);
    await live(ravi, T.a102, 'family', 40);
    await live(neha, T.b101, 'tenant', 2);
  });

  after(async () => {
    if (owner) {
      await owner.query(
        `UPDATE memberships SET status = 'ended', ended_at = now(), admin_roles = '{}'
         WHERE neighbourhood_id = $1 AND status IN ('pending', 'verified')`,
        [T.nbhd],
      );
      await owner.query(`UPDATE neighbourhoods SET status = 'paused' WHERE id = $1`, [T.nbhd]);
      await owner.end();
    }
    await app.close();
    await c.close();
  });

  it('verified residents only; all fine at first; follows are chosen', async () => {
    const out = await call(outsider, 'GET', `/neighbourhoods/${T.nbhd}/status`);
    assert.equal(out.statusCode, 403, out.body);
    assert.equal(out.json().error.code, 'MEMBERSHIP_REQUIRED');
    assert.equal((await report(outsider, { kind: 'power', state: 'issue' })).statusCode, 403);

    const s = await status(amit);
    assert.deepEqual(s.current, []);
    assert.deepEqual(s.following, []);
    assert.deepEqual(s.timings, []);

    const f = await call(neha, 'PUT', `/neighbourhoods/${T.nbhd}/status/follows`, {
      kinds: ['water', 'power', 'power'],
    });
    assert.equal(f.statusCode, 200, f.body);
    assert.deepEqual(f.json().kinds, ['power', 'water']);
    await call(admin, 'PUT', `/neighbourhoods/${T.nbhd}/status/follows`, { kinds: ['power'] });
    await call(amit, 'PUT', `/neighbourhoods/${T.nbhd}/status/follows`, { kinds: ['power'] });
    assert.deepEqual((await status(neha)).following, ['power', 'water']);
  });

  let powerId: string;
  it('a problem: followers get one push, not the reporter', async () => {
    const r = await report(amit, { kind: 'power', state: 'issue', note: 'Whole Block A is dark' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().merged, false);
    powerId = r.json().id;
    await worker(powerId);
    await worker(powerId); // a retry pushes nothing new

    const n = await inbox(neha, 'status.issue');
    assert.equal(n.length, 1);
    assert.equal(n[0]!.deeplink, 'padosi://status/power');
    assert.equal((await inbox(admin, 'status.issue')).length, 1);
    assert.equal((await inbox(amit, 'status.issue')).length, 0, 'not the reporter');

    const mine = await kindOf(amit, 'power');
    assert.equal(mine.state, 'issue');
    assert.equal(mine.note, 'Whole Block A is dark');
    assert.equal(mine.confirm_count, 1, 'the reporter’s home counts');
    assert.equal(mine.i_confirmed, true);
    assert.equal(mine.can_confirm, false);
    assert.equal(mine.by_rwa, false);
    const hers = await kindOf(neha, 'power');
    assert.equal(hers.i_confirmed, false);
    assert.equal(hers.can_confirm, true);
    assert.equal(hers.confirmed, false);
  });

  it('same problem here: one vote per household, 2 homes = confirmed', async () => {
    const r1 = await call(ravi, 'POST', `/status/${powerId}/confirm`);
    assert.equal(r1.statusCode, 200, r1.body);
    assert.deepEqual(r1.json(), { confirm_count: 1, confirmed: false }, 'same flat as Amit');

    const r2 = await call(neha, 'POST', `/status/${powerId}/confirm`);
    assert.deepEqual(r2.json(), { confirm_count: 2, confirmed: true });
    const again = await call(neha, 'POST', `/status/${powerId}/confirm`);
    assert.deepEqual(again.json(), { confirm_count: 2, confirmed: true });

    assert.equal((await call(outsider, 'POST', `/status/${powerId}/confirm`)).statusCode, 404);
    assert.equal((await call(neha, 'POST', `/status/${randomUUID()}/confirm`)).statusCode, 404);
  });

  it('the RWA adds an ETA: merged, badge, no second push', async () => {
    const eta = new Date(Date.now() + 2 * 3600_000).toISOString();
    const r = await report(admin, { kind: 'power', state: 'issue', eta });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json(), { id: powerId, merged: true, state: 'issue' });
    await worker(powerId);
    assert.equal((await inbox(neha, 'status.issue')).length, 1);

    const s = await kindOf(neha, 'power');
    assert.equal(s.by_rwa, true);
    assert.equal(new Date(s.eta).getTime(), new Date(eta).getTime());
    assert.equal(s.note, 'Whole Block A is dark', 'kept when left out');
    assert.equal(s.confirm_count, 3);

    const past = await report(admin, { kind: 'power', state: 'issue', eta: '2020-01-01T00:00:00Z' });
    assert.equal(past.statusCode, 400);
    const etaOnFix = await report(admin, { kind: 'power', state: 'restored', eta });
    assert.equal(etaOnFix.statusCode, 400);
    assert.equal(
      (await report(admin, { kind: 'power', state: 'issue', note: 'x'.repeat(141) })).statusCode,
      400,
    );
    assert.equal((await report(admin, { kind: 'cable', state: 'issue' })).statusCode, 400);
  });

  it('restored closes it and pushes "back"; a new problem starts a new row', async () => {
    const r = await report(neha, { kind: 'power', state: 'restored' });
    assert.deepEqual(r.json(), { id: powerId, merged: true, state: 'restored' });
    await worker(powerId);
    assert.equal((await inbox(amit, 'status.restored')).length, 1);
    assert.equal((await inbox(admin, 'status.restored')).length, 1);
    assert.equal((await inbox(neha, 'status.restored')).length, 0, 'not the reporter');

    const s = await kindOf(amit, 'power');
    assert.equal(s.state, 'restored');
    assert.equal(s.eta, null);
    assert.equal(s.can_confirm, false);
    assert.equal(s.by_rwa, false);
    const late = await call(ravi, 'POST', `/status/${powerId}/confirm`);
    assert.equal(late.statusCode, 409);
    assert.equal(late.json().error.code, 'INVALID_STATE_TRANSITION');

    const again = await report(amit, { kind: 'power', state: 'issue' });
    assert.equal(again.json().merged, false);
    assert.notEqual(again.json().id, powerId);
    assert.equal((await kindOf(amit, 'power')).id, again.json().id, 'latest row per kind');
  });

  it('"ok" with nothing open is an all-fine report, no push; problems sort first', async () => {
    const r = await report(amit, { kind: 'water', state: 'ok' });
    assert.equal(r.json().merged, false);
    await worker(r.json().id);
    assert.equal((await inbox(neha, 'status.restored')).length, 0);
    const kinds = (await status(amit)).current.map((s: { kind: string; state: string }) => s.state);
    assert.deepEqual(kinds, ['issue', 'ok']);
  });

  it('shows 6 hours after the last update', async () => {
    const water = await kindOf(amit, 'water');
    await owner.query(`UPDATE status_updates SET expires_at = now() - interval '1 minute' WHERE id = $1`, [
      water.id,
    ]);
    assert.equal(await kindOf(amit, 'water'), undefined);

    const power = await kindOf(amit, 'power');
    await owner.query(`UPDATE status_updates SET expires_at = now() - interval '1 minute' WHERE id = $1`, [
      power.id,
    ]);
    const fresh = await report(neha, { kind: 'power', state: 'issue' });
    assert.equal(fresh.json().merged, false, 'an expired problem is not reopened');
  });

  it('history: 30 days, filter by kind', async () => {
    const all = await status(neha);
    assert.equal(all.history.length, 6);
    assert.ok(all.history.some((h: { by_rwa: boolean }) => h.by_rwa));
    const water = await status(neha, '?kind=water');
    assert.ok(water.history.every((h: { kind: string }) => h.kind === 'water'));
    assert.ok(water.current.every((s: { kind: string }) => s.kind === 'water'));
  });

  it('at most 10 reports a day per person', async () => {
    const done = Number(
      (await owner.query(`SELECT count(*) FROM status_events WHERE user_id = $1`, [ravi.id])).rows[0].count,
    );
    for (let i = done; i < 10; i++)
      assert.equal((await report(ravi, { kind: 'lift', state: 'ok' })).statusCode, 200);
    const r = await report(ravi, { kind: 'lift', state: 'ok' });
    assert.equal(r.statusCode, 429, r.body);
    assert.equal(r.json().error.code, 'RATE_LIMITED');
  });
});
