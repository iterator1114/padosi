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
import { MemoryStorage } from '@/platform/providers/storage.js';
import { notificationHandlers } from '@/workers/notification-handlers.js';

/**
 * A private test colony (Block A: A-101, A-102; Block B: B-101, B-102) with fresh users made verified
 * directly in the database. The colony is paused and the memberships ended at the end.
 */
describe('notices (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();
  const storage = new MemoryStorage();
  const push = new MemoryPushProvider();

  const T = {
    place: randomUUID(),
    blockA: randomUUID(),
    blockB: randomUUID(),
    nbhd: randomUUID(),
    a101: randomUUID(),
    a102: randomUUID(),
    b101: randomUUID(),
    b102: randomUUID(),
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
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
    key: string = randomUUID(),
  ) =>
    app.inject({
      method,
      url: `/v1${url}`,
      ...(payload ? { payload } : {}),
      headers: {
        authorization: `Bearer ${u.token}`,
        ...(method === 'POST' ? { 'idempotency-key': key } : {}),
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

  /** Test shortcut: a verified home in the test colony, then a token that carries the colony. */
  const live = async (u: User, unit: string, role: 'owner' | 'tenant', adminRoles: string[] = []) => {
    await owner.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, admin_roles, status,
                                verification_method, verified_at, consent_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'verified', 'founding', now(), now())`,
      [randomUUID(), u.id, T.nbhd, unit, role, adminRoles],
    );
    const r = await send('/v1/auth/token/refresh', { refresh_token: u.refresh, device_id: u.device });
    assert.equal(r.statusCode, 200, r.body);
    u.token = r.json().access_token;
    u.refresh = r.json().refresh_token;
  };

  const users: User[] = [];
  let admin: User; // owner A-101, secretary
  let ownerA: User; // owner A-102
  let tenantB: User; // tenant B-101
  let ownerB: User; // owner B-102
  let outsider: User; // no home here

  const create = async (body: object) => {
    const r = await call(admin, 'POST', `/neighbourhoods/${T.nbhd}/notices`, body);
    assert.equal(r.statusCode, 200, r.body);
    return r.json() as { id: string; status: string; recipients: number };
  };
  const feedIds = async (u: User, query = '') => {
    const r = await call(u, 'GET', `/neighbourhoods/${T.nbhd}/notices${query}`);
    assert.equal(r.statusCode, 200, r.body);
    return (r.json().data as { id: string }[]).map((n) => n.id);
  };
  const runWorker = (noticeId: string) =>
    notificationHandlers['notice.published']!(
      {
        event_id: `test-${randomUUID()}`,
        topic: 'notice.published',
        key: noticeId,
        payload: { notice_id: noticeId },
        occurred_at: new Date().toISOString(),
      },
      { c, log: c.log },
    );
  const inbox = async (u: User) =>
    (await call(u, 'GET', '/me/notifications')).json().data as {
      type: string;
      category: string;
      deeplink: string;
    }[];

  before(async () => {
    const env = loadEnv({
      ...process.env,
      LOG_LEVEL: process.env.TEST_LOG ?? 'silent',
      NODE_ENV: 'test',
      SMS_PROVIDER: 'memory',
    });
    c = await createContainer(env, 'test');
    c.sms = sms;
    c.storage = storage;
    c.push = push;
    app = await buildApp(c);

    // The app role cannot add places; use the migration connection, like the dev scripts.
    owner = new pg.Client({
      connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
    });
    await owner.connect();
    await owner.query(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
         ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
          'neighbourhood', '{"en":"Notice Test Colony","hi":"नोटिस टेस्ट कॉलोनी"}'),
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
         ($1, $5, $6, 'A-101', 'flat'), ($2, $5, $6, 'A-102', 'flat'),
         ($3, $5, $7, 'B-101', 'flat'), ($4, $5, $7, 'B-102', 'flat')`,
      [T.a101, T.a102, T.b101, T.b102, T.nbhd, T.blockA, T.blockB],
    );

    admin = await login('Notice Admin Test');
    ownerA = await login('Owner A Test');
    tenantB = await login('Tenant B Test');
    ownerB = await login('Owner B Test');
    outsider = await login('Outsider Test');
    users.push(admin, ownerA, tenantB, ownerB, outsider);
    await live(admin, T.a101, 'owner', ['secretary']);
    await live(ownerA, T.a102, 'owner');
    await live(tenantB, T.b101, 'tenant');
    await live(ownerB, T.b102, 'owner');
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

  it('shows the reach for each audience', async () => {
    const reach = async (q: string) => {
      const r = await call(admin, 'GET', `/neighbourhoods/${T.nbhd}/notices/reach?${q}`);
      assert.equal(r.statusCode, 200, r.body);
      return r.json();
    };
    assert.deepEqual(await reach('scope=all'), { families: 4, people: 4 });
    assert.deepEqual(await reach(`scope=blocks&block_ids=${T.blockB}`), { families: 2, people: 2 });
    assert.deepEqual(await reach('scope=owners'), { families: 3, people: 3 });
    assert.deepEqual(await reach('scope=tenants'), { families: 1, people: 1 });

    const bad = await call(
      admin,
      'GET',
      `/neighbourhoods/${T.nbhd}/notices/reach?scope=blocks&block_ids=${randomUUID()}`,
    );
    assert.equal(bad.statusCode, 400, 'a block of another colony');
  });

  it('lets only the colony’s admins write notices', async () => {
    const body = { title: 'Not allowed', body: 'x', priority: 'normal', audience: { scope: 'all' } };
    const r = await call(ownerA, 'POST', `/neighbourhoods/${T.nbhd}/notices`, body);
    assert.equal(r.statusCode, 403, r.body);
    assert.equal(r.json().error.code, 'ROLE_FORBIDDEN');
    assert.equal((await call(outsider, 'POST', `/neighbourhoods/${T.nbhd}/notices`, body)).statusCode, 403);
    assert.equal((await call(ownerA, 'GET', `/neighbourhoods/${T.nbhd}/admin/notices`)).statusCode, 403);
  });

  let allId: string;
  it('saves a draft that nobody else sees, then sends it to every home', async () => {
    const d = await create({
      title: 'Water tank cleaning on Sunday',
      body: 'Tanks of all blocks will be cleaned on Sunday, 10 am – 2 pm.',
      priority: 'important',
      category: 'maintenance',
      audience: { scope: 'all' },
      draft: true,
    });
    assert.deepEqual({ status: d.status, recipients: d.recipients }, { status: 'draft', recipients: 0 });
    allId = d.id;

    assert.ok(!(await feedIds(ownerA)).includes(allId));
    assert.equal((await call(ownerA, 'GET', `/notices/${allId}`)).statusCode, 404);
    assert.equal((await call(ownerA, 'POST', `/notices/${allId}/read`)).statusCode, 404);
    assert.equal((await call(admin, 'GET', `/notices/${allId}/reads`)).statusCode, 409);

    const edit = await call(admin, 'PATCH', `/notices/${allId}`, { priority: 'normal', pinned: true });
    assert.equal(edit.statusCode, 200, edit.body);

    const key = randomUUID();
    const p = await call(admin, 'POST', `/notices/${allId}/publish`, undefined, key);
    assert.equal(p.statusCode, 200, p.body);
    assert.equal(p.json().recipients, 4);
    const again = await call(admin, 'POST', `/notices/${allId}/publish`, undefined, key);
    assert.equal(again.statusCode, 200, 'the same key replays the answer');
    assert.equal((await call(admin, 'POST', `/notices/${allId}/publish`)).statusCode, 409, 'already sent');

    for (const u of [admin, ownerA, tenantB, ownerB]) assert.ok((await feedIds(u)).includes(allId));
    const v = await call(tenantB, 'GET', `/notices/${allId}`);
    assert.equal(v.statusCode, 200, v.body);
    const n = v.json();
    assert.equal(n.priority, 'normal');
    assert.equal(n.pinned, true);
    assert.equal(n.category, 'maintenance');
    assert.equal(n.author.role, 'secretary');
    assert.equal(n.author.colony.en, 'Notice Test Colony');
    assert.deepEqual(
      { read: n.read, recipients: n.recipients, read_percent: n.read_percent },
      {
        read: false,
        recipients: 4,
        read_percent: 0,
      },
    );
  });

  it('keeps outsiders out', async () => {
    const r = await call(outsider, 'GET', `/neighbourhoods/${T.nbhd}/notices`);
    assert.ok([403, 404].includes(r.statusCode), r.body);
    assert.equal((await call(outsider, 'GET', `/notices/${allId}`)).statusCode, 404);
  });

  it('counts reads per home and lists who has not read', async () => {
    for (let i = 0; i < 2; i++) {
      const r = await call(ownerA, 'POST', `/notices/${allId}/read`);
      assert.equal(r.statusCode, 204, r.body);
    }
    assert.equal((await call(ownerA, 'GET', `/notices/${allId}`)).json().read, true);
    assert.equal((await call(tenantB, 'GET', `/notices/${allId}`)).json().read, false);
    assert.equal((await call(tenantB, 'GET', `/notices/${allId}`)).json().read_percent, 25);

    const r = await call(admin, 'GET', `/notices/${allId}/reads`);
    assert.equal(r.statusCode, 200, r.body);
    const s = r.json();
    assert.deepEqual(
      { total: s.total, read: s.read, read_percent: s.read_percent, unread_count: s.unread_count },
      {
        total: 4,
        read: 1,
        read_percent: 25,
        unread_count: 3,
      },
    );
    assert.deepEqual(
      s.by_block.map((b: { block_id: string; total: number; read: number }) => [b.block_id, b.total, b.read]),
      [
        [T.blockA, 2, 1],
        [T.blockB, 2, 0],
      ],
    );
    assert.deepEqual(s.unread.map((u: { unit_label: string }) => u.unit_label).sort(), [
      'A-101',
      'B-101',
      'B-102',
    ]);
    assert.equal(s.unread.find((u: { unit_label: string }) => u.unit_label === 'B-102').name, 'Owner B Test');
  });

  let tenantsId: string;
  let blockAId: string;
  it('shows a notice only to its audience', async () => {
    const t = await create({
      title: 'Tenants: police verification',
      body: 'Please submit your police verification form.',
      priority: 'urgent',
      audience: { scope: 'tenants' },
    });
    assert.deepEqual({ status: t.status, recipients: t.recipients }, { status: 'published', recipients: 1 });
    tenantsId = t.id;

    const a = await create({
      title: 'Block A lift repair',
      body: 'The lift of Block A is off on Monday.',
      priority: 'normal',
      category: 'maintenance',
      audience: { scope: 'blocks', block_ids: [T.blockA] },
    });
    assert.equal(a.recipients, 2);
    blockAId = a.id;

    assert.ok((await feedIds(tenantB)).includes(tenantsId));
    assert.ok(!(await feedIds(tenantB)).includes(blockAId));
    assert.ok((await feedIds(ownerA)).includes(blockAId));
    assert.ok(!(await feedIds(ownerA)).includes(tenantsId));
    assert.equal((await call(ownerB, 'GET', `/notices/${blockAId}`)).statusCode, 404);
    assert.equal((await call(ownerB, 'POST', `/notices/${tenantsId}/read`)).statusCode, 404);
    assert.equal(
      (await call(admin, 'GET', `/notices/${tenantsId}`)).statusCode,
      200,
      'admins see every notice',
    );

    assert.deepEqual(await feedIds(tenantB, '?priority=urgent'), [tenantsId]);
    const maint = await feedIds(ownerA, '?category=maintenance');
    assert.ok(maint.includes(blockAId) && maint.includes(allId));
    assert.equal((await feedIds(ownerA))[0], allId, 'pinned first');
  });

  it('sends the push to the audience but not the author; urgent has its own type', async () => {
    await runWorker(tenantsId);
    const t = (await inbox(tenantB)).find((n) => n.deeplink === `padosi://notices/${tenantsId}`);
    assert.ok(t, 'the tenant got it');
    assert.equal(t.type, 'notice.urgent');
    assert.equal(t.category, 'notices');
    assert.ok(!(await inbox(ownerA)).some((n) => n.deeplink === `padosi://notices/${tenantsId}`));

    await runWorker(blockAId);
    assert.ok(
      (await inbox(ownerA)).some((n) => n.type === 'notice.published' && n.deeplink.endsWith(blockAId)),
    );
    assert.ok(!(await inbox(admin)).some((n) => n.deeplink?.endsWith(blockAId)), 'not the author');
    assert.ok(!(await inbox(ownerB)).some((n) => n.deeplink?.endsWith(blockAId)));
  });

  it('locks who and how urgent once sent, but allows fixing the text', async () => {
    const p = await call(admin, 'PATCH', `/notices/${blockAId}`, { priority: 'urgent' });
    assert.equal(p.statusCode, 409, p.body);
    const a = await call(admin, 'PATCH', `/notices/${blockAId}`, { audience: { scope: 'all' } });
    assert.equal(a.statusCode, 409, a.body);
    const ok = await call(admin, 'PATCH', `/notices/${blockAId}`, { title: 'Block A lift repair (Monday)' });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(
      (await call(ownerA, 'GET', `/notices/${blockAId}`)).json().title,
      'Block A lift repair (Monday)',
    );
  });

  it('takes a notice down, and deletes drafts only', async () => {
    const e = await call(admin, 'POST', `/notices/${blockAId}/expire`);
    assert.equal(e.statusCode, 200, e.body);
    assert.ok(!(await feedIds(ownerA)).includes(blockAId));
    const list = await call(admin, 'GET', `/neighbourhoods/${T.nbhd}/admin/notices?status=published`);
    assert.equal(list.statusCode, 200, list.body);
    const item = list.json().data.find((n: { id: string }) => n.id === blockAId);
    assert.equal(item.expired, true);

    assert.equal((await call(admin, 'DELETE', `/notices/${allId}`)).statusCode, 409, 'sent notices stay');
    const d = await create({
      title: 'Draft to delete',
      body: 'x',
      priority: 'normal',
      audience: { scope: 'owners' },
      draft: true,
    });
    assert.equal((await call(ownerA, 'DELETE', `/notices/${d.id}`)).statusCode, 403);
    assert.equal((await call(admin, 'DELETE', `/notices/${d.id}`)).statusCode, 204);
    assert.equal((await call(admin, 'GET', `/notices/${d.id}`)).statusCode, 404);
  });

  it('attaches an uploaded file and gives a view link', async () => {
    const u = await call(admin, 'POST', '/uploads', {
      purpose: 'notice_attachment',
      content_type: 'application/pdf',
      size: 2000,
    });
    assert.equal(u.statusCode, 200, u.body);
    const key = new URL(u.json().upload_url).pathname.replace(/^\/documents\//, '');
    storage.put('documents', key, { size: 2000, contentType: 'application/pdf' });

    const n = await create({
      title: 'Holi party schedule',
      body: 'See the attached schedule.',
      priority: 'normal',
      category: 'event',
      audience: { scope: 'all' },
      attachments: [{ upload_id: u.json().upload_id, name: 'Holi.pdf' }],
    });
    const v = (await call(ownerB, 'GET', `/notices/${n.id}`)).json();
    assert.equal(v.attachments.length, 1);
    assert.equal(v.attachments[0].name, 'Holi.pdf');
    assert.equal(v.attachments[0].size_bytes, 2000);
    assert.match(v.attachments[0].url, /\?get$/);

    const reuse = await call(admin, 'POST', `/neighbourhoods/${T.nbhd}/notices`, {
      title: 'Same file again',
      body: 'x',
      priority: 'normal',
      audience: { scope: 'all' },
      attachments: [{ upload_id: u.json().upload_id, name: 'Holi.pdf' }],
    });
    assert.notEqual(reuse.statusCode, 200, 'an upload is used once');
  });

  it('puts the latest notice on the RWA dashboard', async () => {
    const r = await call(admin, 'GET', `/neighbourhoods/${T.nbhd}/dashboard`);
    assert.equal(r.statusCode, 200, r.body);
    const card = r.json().last_notice;
    assert.ok(card);
    assert.equal(card.title, 'Holi party schedule');
    assert.equal(card.recipients, 4);
    assert.equal(card.read_percent, 0);
  });
});
