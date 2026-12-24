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
import { EssentialsService } from '@/modules/essentials/service.js';

/**
 * A private test colony (Block A: A-101, A-102; Block B: B-101) with fresh users made verified
 * directly in the database. The colony is paused and the memberships ended at the end.
 */
describe('essentials and timings (integration)', () => {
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
  let neha: User; // B-101 tenant
  let outsider: User;

  const get = async (u: User, url: string) => {
    const r = await call(u, 'GET', `/neighbourhoods/${T.nbhd}${url}`);
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  const inbox = async (u: User, type: string) =>
    (
      (await call(u, 'GET', '/me/notifications?lang=en')).json().data as { type: string; title: string }[]
    ).filter((n) => n.type === type);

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
          'neighbourhood', '{"en":"Essentials Test Colony","hi":"एसेंशियल्स टेस्ट कॉलोनी"}'),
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

    admin = await login('Essentials Admin Test');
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

  it('every colony starts with the national numbers, in the reader’s language', async () => {
    const out = await call(outsider, 'GET', `/neighbourhoods/${T.nbhd}/essentials`);
    assert.equal(out.statusCode, 403);
    assert.equal(out.json().error.code, 'MEMBERSHIP_REQUIRED');

    const en = await get(amit, '/essentials');
    assert.equal(en.edited, false);
    assert.equal(en.can_edit, false);
    assert.equal(en.updated_at, null);
    assert.deepEqual(en.data[0], {
      id: 'default-emergency',
      category: 'emergency',
      name: 'Emergency (all services)',
      phone: '112',
      is_default: true,
    });
    assert.ok(en.data.some((e: { phone: string }) => e.phone === '108'));
    const hi = await get(amit, '/essentials?lang=hi');
    assert.equal(hi.data[1].name, 'पुलिस');
    assert.equal((await get(admin, '/essentials')).can_edit, true);
  });

  it('only the RWA admin edits; defaults can be kept, renamed or removed', async () => {
    const items = [
      { id: 'default-emergency', category: 'emergency', name: 'Emergency (all services)', phone: '112' },
      { category: 'security', name: 'Main gate guard', phone: '+91 98100 12345' },
      { id: 'default-police', category: 'police', name: 'Sector 56 police post', phone: '0124 2570100' },
    ];
    const no = await call(amit, 'PUT', `/neighbourhoods/${T.nbhd}/essentials`, { items });
    assert.equal(no.statusCode, 403);
    assert.equal(no.json().error.code, 'ROLE_FORBIDDEN');

    const r = await call(admin, 'PUT', `/neighbourhoods/${T.nbhd}/essentials`, { items });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().edited, true);

    const hi = await get(neha, '/essentials?lang=hi');
    assert.deepEqual(
      hi.data.map((e: { name: string; phone: string; is_default: boolean }) => [
        e.name,
        e.phone,
        e.is_default,
      ]),
      [
        ['आपातकालीन सहायता (सभी सेवाएँ)', '112', true],
        ['Main gate guard', '+91 98100 12345', false],
        ['Sector 56 police post', '0124 2570100', true],
      ],
    );
    assert.ok(hi.updated_at);

    const bad = await call(admin, 'PUT', `/neighbourhoods/${T.nbhd}/essentials`, {
      items: [{ category: 'rwa', name: 'Office', phone: 'not a number' }],
    });
    assert.equal(bad.statusCode, 400);

    const empty = await call(admin, 'PUT', `/neighbourhoods/${T.nbhd}/essentials`, { items: [] });
    assert.deepEqual(empty.json().data, [], 'an emptied list stays empty');
  });

  let water: string;
  let garbage: string;
  it('the RWA sets the timings board; residents see it on Colony Status', async () => {
    assert.deepEqual((await get(amit, '/timings')).data, []);
    const items = [
      { label: 'Water supply', time: '06:30' },
      { label: 'Garbage van', time: '09:00', days: ['mon', 'thu', 'thu'] },
    ];
    assert.equal((await call(neha, 'PUT', `/neighbourhoods/${T.nbhd}/timings`, { items })).statusCode, 403);
    const r = await call(admin, 'PUT', `/neighbourhoods/${T.nbhd}/timings`, { items });
    assert.equal(r.statusCode, 200, r.body);
    [water, garbage] = r.json().data.map((t: { id: string }) => t.id);
    assert.deepEqual(r.json().data[1].days, ['mon', 'thu']);

    const on = await call(amit, 'PUT', `/neighbourhoods/${T.nbhd}/timings/${water}/reminder`, { on: true });
    assert.equal(on.statusCode, 200, on.body);
    assert.deepEqual(on.json(), { timing_id: water, on: true });
    const missing = await call(amit, 'PUT', `/neighbourhoods/${T.nbhd}/timings/${randomUUID()}/reminder`, {
      on: true,
    });
    assert.equal(missing.statusCode, 404);

    const mine = (await get(amit, '/status')).timings;
    assert.deepEqual(
      mine.map((t: { label: string; time: string; remind: boolean }) => [t.label, t.time, t.remind]),
      [
        ['Water supply', '06:30', true],
        ['Garbage van', '09:00', false],
      ],
    );
    assert.equal((await get(neha, '/status')).timings[0].remind, false);
  });

  it('a reminder goes 30 minutes before, once a day; kept timings keep their reminders', async () => {
    await call(neha, 'PUT', `/neighbourhoods/${T.nbhd}/timings/${garbage}/reminder`, { on: true });
    const r = await call(admin, 'PUT', `/neighbourhoods/${T.nbhd}/timings`, {
      items: [{ id: water, label: 'Water supply', time: '06:30' }],
    });
    assert.equal(r.json().data[0].id, water);
    const left = await owner.query(`SELECT user_id FROM timing_reminders WHERE neighbourhood_id = $1`, [
      T.nbhd,
    ]);
    assert.deepEqual(
      left.rows.map((x: { user_id: string }) => x.user_id),
      [amit.id],
      'the removed timing took its reminder',
    );

    const svc = new EssentialsService(c);
    const now = new Date('2026-12-24T06:10:00+05:30');
    await svc.sendReminders(now);
    await svc.sendReminders(new Date(now.getTime() + 5 * 60_000));
    const n = await inbox(amit, 'timing.reminder');
    assert.equal(n.length, 1);
    assert.equal(n[0]!.title, 'Water supply at 6:30 am');
    assert.equal((await inbox(neha, 'timing.reminder')).length, 0);

    await svc.sendReminders(new Date('2026-12-24T07:00:00+05:30'));
    assert.equal((await inbox(amit, 'timing.reminder')).length, 1, 'not after the time');

    await call(amit, 'PUT', `/neighbourhoods/${T.nbhd}/timings/${water}/reminder`, { on: false });
    assert.equal((await get(amit, '/timings')).data[0].remind, false);
  });
});
