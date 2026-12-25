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
describe('colony settings and committee (integration)', () => {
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
          'neighbourhood', '{"en":"Settings Test Colony","hi":"सेटिंग्स टेस्ट कॉलोनी"}'),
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

    admin = await login('Settings Admin Test');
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
        `SELECT id FROM memberships WHERE user_id = $1 AND neighbourhood_id = $2 AND status = 'verified'`,
        [u.id, T.nbhd],
      )
    ).rows[0]!.id;
  const patch = (u: User, committee: object[]) =>
    call(u, 'PATCH', `/neighbourhoods/${T.nbhd}/settings`, { committee });

  it('shows the profile and the committee to RWA admins only', async () => {
    for (const u of [amit, outsider]) {
      const r = await call(u, 'GET', `/neighbourhoods/${T.nbhd}/settings`);
      assert.equal(r.statusCode, 403, r.body);
      assert.equal(r.json().error.code, 'ROLE_FORBIDDEN');
    }
    const s = await get(admin, '/settings');
    assert.equal(s.colony.id, T.nbhd);
    assert.equal(s.colony.name.en, 'Settings Test Colony');
    assert.equal(s.colony.families, 3);
    assert.equal(s.can_edit, true);
    assert.deepEqual(
      s.committee.map((m: { name: string; flat: string; admin_roles: string[]; is_me: boolean }) => [
        m.name,
        m.flat,
        m.admin_roles,
        m.is_me,
      ]),
      [['Settings Admin Test', 'A-101', ['secretary'], true]],
    );
  });

  it('adds, changes and removes committee members', async () => {
    const amitId = await membershipOf(amit);
    const nehaId = await membershipOf(neha);

    const forbidden = await patch(amit, [{ membership_id: amitId, admin_roles: ['president'] }]);
    assert.equal(forbidden.statusCode, 403, forbidden.body);

    const add = await patch(admin, [
      { membership_id: amitId, admin_roles: ['president'] },
      { membership_id: nehaId, admin_roles: ['treasurer', 'treasurer'] },
    ]);
    assert.equal(add.statusCode, 200, add.body);
    assert.deepEqual(
      add.json().committee.map((m: { name: string; admin_roles: string[] }) => [m.name, m.admin_roles]),
      [
        ['Amit Test', ['president']],
        ['Settings Admin Test', ['secretary']],
        ['Neha Test', ['treasurer']],
      ],
    );
    // Amit can now open the dashboard and the settings.
    assert.equal((await get(amit, '/settings')).can_edit, true);

    const events = await owner.query<{ payload: { added: string[]; removed: string[] } }>(
      `SELECT payload FROM outbox WHERE topic = 'rwa.committee_changed' AND key = $1`,
      [T.nbhd],
    );
    assert.equal(events.rows.length, 1);
    assert.deepEqual(events.rows[0]!.payload.added.sort(), [amit.id, neha.id].sort());

    const audit = await owner.query(
      `SELECT 1 FROM audit_log WHERE action = 'membership.admin_roles_changed' AND target_id = ANY ($1)`,
      [[amitId, nehaId]],
    );
    assert.equal(audit.rowCount, 2);

    const remove = await patch(amit, [{ membership_id: nehaId, admin_roles: [] }]);
    assert.equal(remove.statusCode, 200, remove.body);
    assert.equal(remove.json().committee.length, 2);
    const off = await call(neha, 'GET', `/neighbourhoods/${T.nbhd}/settings`);
    assert.equal(off.statusCode, 403);
  });

  it('refuses outsiders and keeps at least one admin', async () => {
    const elsewhere = await patch(admin, [{ membership_id: randomUUID(), admin_roles: ['treasurer'] }]);
    assert.equal(elsewhere.statusCode, 404, elsewhere.body);

    const adminId = await membershipOf(admin);
    const amitId = await membershipOf(amit);
    const none = await patch(admin, [
      { membership_id: adminId, admin_roles: [] },
      { membership_id: amitId, admin_roles: [] },
    ]);
    assert.equal(none.statusCode, 409, none.body);
    assert.equal(none.json().error.code, 'INVALID_STATE_TRANSITION');

    // Stepping down while Amit stays: allowed, and the answer says to leave the dashboard.
    const down = await patch(admin, [{ membership_id: adminId, admin_roles: [] }]);
    assert.equal(down.statusCode, 200, down.body);
    assert.equal(down.json().can_edit, false);
    assert.equal((await call(admin, 'GET', `/neighbourhoods/${T.nbhd}/settings`)).statusCode, 403);
  });
});
