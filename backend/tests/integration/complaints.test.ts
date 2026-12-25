import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { ComplaintService } from '@/modules/complaints/service.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemoryPushProvider } from '@/platform/providers/push.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';

/**
 * A private test colony (Block A: A-101, A-102; Block B: B-101) with fresh users made verified
 * directly in the database. The colony is paused and the memberships ended at the end.
 */
describe('complaints (integration)', () => {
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

  /** Test shortcut: a verified home, then a token that carries the colony. */
  const live = async (u: User, unit: string, role: 'owner' | 'tenant', adminRoles: string[] = []) => {
    await owner.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, admin_roles, status,
                                verification_method, verified_at, consent_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'verified', 'founding', now() - interval '40 days', now())`,
      [randomUUID(), u.id, T.nbhd, unit, role, adminRoles],
    );
    const r = await send('/v1/auth/token/refresh', { refresh_token: u.refresh, device_id: u.device });
    assert.equal(r.statusCode, 200, r.body);
    u.token = r.json().access_token;
    u.refresh = r.json().refresh_token;
  };

  let president: User; // A-101
  let amit: User; // A-102 owner
  let neha: User; // B-101 tenant
  let outsider: User;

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
          'neighbourhood', '{"en":"Complaints Test Colony","hi":"शिकायत टेस्ट कॉलोनी"}'),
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

    president = await login('Rajiv President Test');
    amit = await login('Amit Test');
    neha = await login('Neha Test');
    outsider = await login('Outsider Test');
    await live(president, T.a101, 'owner', ['president']);
    await live(amit, T.a102, 'owner');
    await live(neha, T.b101, 'tenant');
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

  const raise = (u: User, body: object) => call(u, 'POST', `/neighbourhoods/${T.nbhd}/tickets`, body);
  const list = async (u: User, query = '') => {
    const r = await call(u, 'GET', `/neighbourhoods/${T.nbhd}/tickets${query}`);
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  const detail = (u: User, id: string) => call(u, 'GET', `/tickets/${id}`);
  type Item = { id: string; number: number; title: string; raised_by: unknown; is_mine: boolean };

  let water: { id: string; number: number }; // Amit, public
  let privateOne: { id: string; number: number }; // Neha, private

  it('residents raise complaints; private ones stay with the raiser and the RWA', async () => {
    const noHome = await raise(outsider, {
      category: 'water',
      description: 'No water',
      visibility: 'public',
    });
    assert.equal(noHome.statusCode, 403, noHome.body);
    const short = await raise(amit, { category: 'water', description: 'x', visibility: 'public' });
    assert.equal(short.statusCode, 400, short.body);

    const r = await raise(amit, {
      category: 'water',
      description: 'No water in Block A since morning. The tank seems empty.',
      visibility: 'public',
      location_text: 'Block A',
    });
    assert.equal(r.statusCode, 200, r.body);
    water = r.json();
    assert.equal(r.json().status, 'open');
    assert.deepEqual(r.json().similar, []);
    // Water is high priority: 24 hours.
    const hours = (Date.parse(r.json().sla_due_at) - Date.now()) / 3_600_000;
    assert.ok(hours > 23.9 && hours <= 24, String(hours));

    const p = await raise(neha, {
      category: 'water',
      description: 'Leak in my bathroom ceiling',
      visibility: 'private',
    });
    assert.equal(p.statusCode, 200, p.body);
    privateOne = p.json();
    assert.equal(privateOne.number, water.number + 1);
    // The similar list shows the public water complaint raised before.
    assert.deepEqual(
      p.json().similar.map((s: { id: string }) => s.id),
      [water.id],
    );

    assert.equal((await detail(amit, privateOne.id)).statusCode, 404);
    assert.equal((await detail(outsider, water.id)).statusCode, 404);
    assert.equal((await detail(neha, privateOne.id)).statusCode, 200);
    const amitList = (await list(amit)).data as Item[];
    assert.deepEqual(
      amitList.map((t) => t.id),
      [water.id],
    );
    assert.equal(amitList[0]!.raised_by, null);
    assert.equal(amitList[0]!.title, 'No water in Block A since morning');

    const rwaList = await list(president);
    assert.deepEqual(
      (rwaList.data as Item[]).map((t) => t.id),
      [privateOne.id, water.id],
    );
    assert.deepEqual((rwaList.data as Item[])[1]!.raised_by, { name: 'Amit Test', flat: 'A-102' });
    assert.deepEqual(rwaList.counts, { open: 2, in_progress: 0, resolved: 0 });
    const mine = (await list(neha, '?scope=mine')).data as Item[];
    assert.deepEqual(
      mine.map((t) => [t.id, t.is_mine]),
      [[privateOne.id, true]],
    );

    const event = await owner.query(`SELECT 1 FROM outbox WHERE topic = 'complaint.created' AND key = $1`, [
      water.id,
    ]);
    assert.equal(event.rowCount, 1);
  });

  it('"Me too" counts neighbours on public complaints only', async () => {
    const up = (u: User, id: string) => call(u, 'POST', `/tickets/${id}/upvote`);
    assert.equal((await up(amit, water.id)).statusCode, 409);
    assert.equal((await up(president, privateOne.id)).statusCode, 409);

    const r = await up(neha, water.id);
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json(), { affected_count: 2, me_too: true });
    assert.deepEqual((await up(neha, water.id)).json(), { affected_count: 2, me_too: true });
    const d = (await detail(neha, water.id)).json();
    assert.deepEqual([d.affected_count, d.me_too, d.can_upvote], [2, true, true]);

    const off = await call(neha, 'DELETE', `/tickets/${water.id}/upvote`);
    assert.equal(off.statusCode, 200, off.body);
    assert.deepEqual(off.json(), { affected_count: 1, me_too: false });
    await up(neha, water.id);
  });

  it('the RWA sees, assigns, updates and resolves; followers are told', async () => {
    const notAdmin = await call(neha, 'PATCH', `/tickets/${water.id}`, { note: 'Fixed?' });
    assert.equal(notAdmin.statusCode, 403, notAdmin.body);
    const empty = await call(president, 'PATCH', `/tickets/${water.id}`, {});
    assert.equal(empty.statusCode, 400, empty.body);

    const seen = (await detail(president, water.id)).json();
    assert.deepEqual(
      seen.timeline.map((e: { kind: string }) => e.kind),
      ['raised', 'seen'],
    );
    assert.equal(seen.can_update, true);
    // Opening it again adds no second "seen".
    assert.equal((await detail(president, water.id)).json().timeline.length, 2);

    const u = await call(president, 'PATCH', `/tickets/${water.id}`, {
      status: 'in_progress',
      assignee: { name: 'Ramesh', role: 'Plumber' },
      note: 'Plumber is on the way',
    });
    assert.equal(u.statusCode, 200, u.body);
    assert.equal(u.json().status, 'in_progress');
    assert.deepEqual(u.json().assignee, { name: 'Ramesh', role: 'Plumber' });
    const last = u.json().timeline.at(-1);
    assert.deepEqual(
      [last.kind, last.status, last.note, last.assignee, last.actor.name],
      ['updated', 'in_progress', 'Plumber is on the way', 'Ramesh · Plumber', 'Rajiv President Test'],
    );

    const rwa = await list(president, '?assignee=Ramesh');
    assert.deepEqual(rwa.assignees, [{ name: 'Ramesh', role: 'Plumber' }]);
    assert.deepEqual(
      (rwa.data as Item[]).map((t) => t.id),
      [water.id],
    );

    // A resident sees the RWA person by name, not the other resident who said "Me too".
    const amitView = (await detail(amit, water.id)).json();
    assert.equal(amitView.timeline.at(-1).actor.name, 'Rajiv President Test');
    assert.equal(amitView.can_update, false);

    const back = await call(president, 'PATCH', `/tickets/${water.id}`, { status: 'closed' });
    assert.equal(back.statusCode, 400, back.body);
    const done = await call(president, 'PATCH', `/tickets/${water.id}`, {
      status: 'resolved',
      note: 'Tank refilled',
    });
    assert.equal(done.statusCode, 200, done.body);
    assert.equal(done.json().status, 'resolved');
    assert.equal(done.json().timeline.at(-1).kind, 'resolved');
    const again = await call(president, 'PATCH', `/tickets/${water.id}`, { note: 'More' });
    assert.equal(again.statusCode, 409, again.body);

    const told = await owner.query<{ payload: { resolved: boolean; user_ids: string[] } }>(
      `SELECT payload FROM outbox WHERE topic = 'complaint.updated' AND key = $1 ORDER BY created_at`,
      [water.id],
    );
    assert.deepEqual(
      told.rows.map((r) => [r.payload.resolved, [...r.payload.user_ids].sort()]),
      [
        [false, [amit.id, neha.id].sort()],
        [true, [amit.id, neha.id].sort()],
      ],
    );
  });

  it('only the raiser confirms or reopens', async () => {
    assert.equal((await call(neha, 'POST', `/tickets/${water.id}/confirm`)).statusCode, 403);
    const d = (await detail(amit, water.id)).json();
    assert.deepEqual([d.can_confirm, d.can_reopen], [true, true]);

    const re = await call(amit, 'POST', `/tickets/${water.id}/reopen`, { reason: 'Still no water' });
    assert.equal(re.statusCode, 200, re.body);
    assert.deepEqual(re.json(), { status: 'in_progress' });
    const after = (await detail(amit, water.id)).json();
    assert.equal(after.timeline.at(-1).note, 'Still no water');
    assert.equal((await call(amit, 'POST', `/tickets/${water.id}/confirm`)).statusCode, 409);

    await call(president, 'PATCH', `/tickets/${water.id}`, { status: 'resolved' });
    const ok = await call(amit, 'POST', `/tickets/${water.id}/confirm`);
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(ok.json(), { status: 'closed' });
    const closed = (await detail(neha, water.id)).json();
    assert.deepEqual([closed.status, closed.can_upvote], ['closed', false]);

    const reopens = await owner.query<{ reopen_count: number }>(
      `SELECT reopen_count FROM tickets WHERE id = $1`,
      [water.id],
    );
    assert.equal(reopens.rows[0]!.reopen_count, 1);
  });

  it('report and dashboard card for the RWA', async () => {
    const month = new Date().toISOString().slice(0, 7);
    assert.equal(
      (await call(amit, 'GET', `/neighbourhoods/${T.nbhd}/tickets/report?month=${month}`)).statusCode,
      403,
    );
    const bad = await call(president, 'GET', `/neighbourhoods/${T.nbhd}/tickets/report?month=2026-13`);
    assert.equal(bad.statusCode, 400, bad.body);

    const r = await call(president, 'GET', `/neighbourhoods/${T.nbhd}/tickets/report?month=${month}`);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().total, 2);
    assert.equal(r.json().resolved, 1);
    assert.deepEqual(r.json().by_category, [{ category: 'water', total: 2, open: 1, resolved: 1 }]);

    const dash = await call(president, 'GET', `/neighbourhoods/${T.nbhd}/dashboard`);
    assert.equal(dash.statusCode, 200, dash.body);
    assert.deepEqual(dash.json().complaints, { open: 1, overdue: 0 });
  });

  it('jobs: overdue complaints go to the President once; resolved ones close after 72 hours', async () => {
    const svc = new ComplaintService(c);
    await owner.query(`UPDATE tickets SET sla_due_at = now() - interval '1 hour' WHERE id = $1`, [
      privateOne.id,
    ]);
    assert.ok((await svc.escalate()).affected >= 1);
    const sent = await owner.query<{ payload: { user_ids: string[] } }>(
      `SELECT payload FROM outbox WHERE topic = 'complaint.escalated' AND key = $1`,
      [privateOne.id],
    );
    assert.deepEqual(
      sent.rows.map((r) => r.payload.user_ids),
      [[president.id]],
    );
    await svc.escalate();
    const once = await owner.query(`SELECT 1 FROM outbox WHERE topic = 'complaint.escalated' AND key = $1`, [
      privateOne.id,
    ]);
    assert.equal(once.rowCount, 1);

    const d = (await detail(neha, privateOne.id)).json();
    assert.equal(d.escalated, true);
    assert.equal(d.overdue, true);
    assert.deepEqual(
      [d.timeline.at(-1).kind, d.timeline.at(-1).actor.name],
      ['escalated', 'Rajiv President Test'],
    );
    const dash = await call(president, 'GET', `/neighbourhoods/${T.nbhd}/dashboard`);
    assert.deepEqual(dash.json().complaints, { open: 1, overdue: 1 });
    const overdueFirst = (await list(president, '?sort=overdue')).data as Item[];
    assert.equal(overdueFirst[0]!.id, privateOne.id);

    const r = await call(president, 'PATCH', `/tickets/${privateOne.id}`, { status: 'resolved' });
    assert.equal(r.statusCode, 200, r.body);
    await owner.query(`UPDATE tickets SET resolved_at = now() - interval '73 hours' WHERE id = $1`, [
      privateOne.id,
    ]);
    assert.ok((await svc.autoClose()).affected >= 1);
    const closed = (await detail(neha, privateOne.id)).json();
    assert.equal(closed.status, 'closed');
    assert.equal(closed.timeline.at(-1).kind, 'auto_closed');
  });
});
