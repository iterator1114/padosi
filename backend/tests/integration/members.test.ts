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

/**
 * A private test colony (Block A: A-101, A-102; Block B: B-101) with fresh users made verified
 * directly in the database. The colony is paused and the memberships ended at the end.
 */
describe('remove and move-out (integration)', () => {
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
        ...(method === 'POST' || method === 'PATCH' ? { 'idempotency-key': randomUUID() } : {}),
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
  let neha: User; // B-101 tenant
  let outsider: User;

  const get = async (u: User, url: string) => {
    const r = await call(u, 'GET', `/neighbourhoods/${T.nbhd}${url}`);
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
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
          'neighbourhood', '{"en":"Members Test Colony","hi":"मेंबर्स टेस्ट कॉलोनी"}'),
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

    admin = await login('Members Admin Test');
    amit = await login('Amit Test');
    neha = await login('Neha Test');
    outsider = await login('Outsider Test');
    await live(admin, T.a101, 'owner', 40, ['secretary']);
    await live(amit, T.a102, 'owner', 40);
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

  const membershipOf = async (u: User) =>
    (
      await owner.query<{ id: string }>(
        `SELECT id FROM memberships WHERE user_id = $1 AND neighbourhood_id = $2
         ORDER BY created_at DESC LIMIT 1`,
        [u.id, T.nbhd],
      )
    ).rows[0]!.id;
  const remove = (u: User, membershipId: string, payload: object) =>
    call(u, 'POST', `/neighbourhoods/${T.nbhd}/memberships/${membershipId}/remove`, payload);
  const moveOut = (u: User, membershipId: string, payload: object = {}) =>
    call(u, 'POST', `/me/memberships/${membershipId}/move-out`, payload);
  type Author = { id: string; name: string; block: unknown; former: boolean };
  const authorOf = async (u: User, postId: string) =>
    ((await get(u, '/feed')).data as { id: string; author: Author }[]).find((p) => p.id === postId)!.author;

  it('an RWA admin removes a resident; their posts stay as "Former resident"', async () => {
    const amitId = await membershipOf(amit);
    const post = await call(amit, 'POST', `/neighbourhoods/${T.nbhd}/posts`, {
      category: 'general',
      body: 'Selling a cycle',
    });
    assert.equal(post.statusCode, 200, post.body);
    const postId = post.json().id as string;
    assert.equal((await authorOf(admin, postId)).former, false);

    const notAdmin = await remove(neha, amitId, { reason: 'Moved out' });
    assert.equal(notAdmin.statusCode, 403, notAdmin.body);
    assert.equal((await remove(outsider, amitId, { reason: 'Moved out' })).statusCode, 403);
    const noReason = await remove(admin, amitId, { reason: ' ' });
    assert.equal(noReason.statusCode, 400, noReason.body);
    const self = await remove(admin, await membershipOf(admin), { reason: 'Testing myself' });
    assert.equal(self.statusCode, 409, self.body);

    const ok = await remove(admin, amitId, { reason: 'Moved out last month' });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(ok.json(), { status: 'ended' });
    const again = await remove(admin, amitId, { reason: 'Moved out last month' });
    assert.equal(again.statusCode, 409, again.body);

    // Access ends at once, with the same token.
    const closed = await call(amit, 'GET', `/neighbourhoods/${T.nbhd}/essentials`);
    assert.equal(closed.statusCode, 403, closed.body);
    assert.equal(closed.json().error.code, 'MEMBERSHIP_REQUIRED');

    const a = await authorOf(admin, postId);
    assert.deepEqual([a.name, a.block, a.former], ['Amit Test', null, true]);

    const event = await owner.query<{ payload: { by: string; user_id: string } }>(
      `SELECT payload FROM outbox WHERE topic = 'membership.ended' AND key = $1`,
      [amitId],
    );
    assert.deepEqual(
      event.rows.map((r) => [r.payload.by, r.payload.user_id]),
      [['rwa', amit.id]],
    );
    const audit = await owner.query<{ reason: string }>(
      `SELECT reason FROM audit_log WHERE action = 'membership.removed' AND target_id = $1`,
      [amitId],
    );
    assert.deepEqual(
      audit.rows.map((r) => r.reason),
      ['Moved out last month'],
    );
  });

  it('a resident moves out; the only RWA admin cannot', async () => {
    const nehaId = await membershipOf(neha);
    assert.equal((await moveOut(admin, nehaId)).statusCode, 404);

    // No body at all is fine: the reason is optional.
    const lastAdmin = await call(admin, 'POST', `/me/memberships/${await membershipOf(admin)}/move-out`);
    assert.equal(lastAdmin.statusCode, 409, lastAdmin.body);

    const ok = await moveOut(neha, nehaId, { reason: 'Shifted to Pune' });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(ok.json(), { status: 'ended' });
    assert.equal((await call(neha, 'GET', `/neighbourhoods/${T.nbhd}/feed`)).statusCode, 403);
    assert.equal((await moveOut(neha, nehaId)).statusCode, 404);

    const homes = (await call(neha, 'GET', '/me')).json().memberships as { id: string }[];
    assert.ok(!homes.some((m) => m.id === nehaId));
  });
});
