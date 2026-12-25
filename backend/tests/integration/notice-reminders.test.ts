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
import { jobs } from '@/jobs/index.js';
import { MemoryNoticeSms } from '@/platform/providers/notice-sms.js';
import { notificationHandlers } from '@/workers/notification-handlers.js';

/**
 * BE-35: "Remind" on RWA-07 (app reminder, urgent SMS), SMS delivery reports, the fallback vendor
 * and the 24-hour urgent SMS. Same private test colony as the notices test; paused at the end.
 * SMS rows are checked in the database: a dev server running against the same database may pick
 * up the same outbox event.
 */
describe('notice reminders (integration)', () => {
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
    phone: string;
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
    const u = {
      id: '',
      phone: `+91${phone}`,
      token: v.json().access_token,
      refresh: v.json().refresh_token,
      device,
    };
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
  const remindWorker = (noticeId: string, channel: 'push' | 'sms') =>
    notificationHandlers['notice.reminder_requested']!(
      {
        event_id: `test-${randomUUID()}`,
        topic: 'notice.reminder_requested',
        key: noticeId,
        payload: { notice_id: noticeId, channel },
        occurred_at: new Date().toISOString(),
      },
      { c, log: c.log },
    );
  const primary = new MemoryNoticeSms('msg91');
  const fallback = new MemoryNoticeSms('messagecentral');
  const WEBHOOK_KEY = `test-key-${randomUUID()}`;
  const smsRows = async (noticeId: string) =>
    (
      await owner.query<{ id: string; user_id: string; attempt: number; vendor: string; status: string }>(
        `SELECT id, user_id, attempt, vendor, status FROM sms_messages WHERE notice_id = $1 ORDER BY attempt`,
        [noticeId],
      )
    ).rows;
  const reads = async (id: string) => {
    const r = await call(admin, 'GET', `/notices/${id}/reads`);
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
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
      SMS_WEBHOOK_KEY: WEBHOOK_KEY,
    });
    c = await createContainer(env, 'test');
    c.sms = sms;
    c.storage = storage;
    c.push = push;
    c.noticeSms = { primary, fallback };
    app = await buildApp(c);

    // The app role cannot add places; use the migration connection, like the dev scripts.
    owner = new pg.Client({
      connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
    });
    await owner.connect();
    await owner.query(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
         ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
          'neighbourhood', '{"en":"Reminder Test Colony","hi":"रिमाइंडर टेस्ट कॉलोनी"}'),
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

  const urgent = (title: string) =>
    create({ title, body: 'Please read this today.', priority: 'urgent', audience: { scope: 'all' } });

  it('sends an app reminder to homes that have not read it, at most every 6 hours', async () => {
    const n = await create({
      title: 'Parking stickers this week',
      body: 'Collect your parking sticker from the RWA office.',
      priority: 'normal',
      audience: { scope: 'all' },
    });
    assert.equal((await call(ownerA, 'POST', `/notices/${n.id}/read`)).statusCode, 204);

    const before = (await reads(n.id)).reminders;
    assert.deepEqual(before, {
      push_sent_at: null,
      push_next_at: null,
      sms_available: false,
      sms_sent_at: null,
      sms_sent_by: null,
      sms: null,
    });

    assert.equal(
      (await call(ownerA, 'POST', `/notices/${n.id}/remind`, { channel: 'push' })).statusCode,
      403,
    );
    const sms = await call(admin, 'POST', `/notices/${n.id}/remind`, { channel: 'sms' });
    assert.equal(sms.statusCode, 400, 'SMS is for urgent notices only');
    assert.equal(sms.json().error.details.issues[0].path, 'channel');

    const r = await call(admin, 'POST', `/notices/${n.id}/remind`, { channel: 'push' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().channel, 'push');
    assert.equal(r.json().homes, 3, 'A-101 (the author’s), B-101, B-102');

    const again = await call(admin, 'POST', `/notices/${n.id}/remind`, { channel: 'push' });
    assert.equal(again.statusCode, 429, again.body);
    assert.ok(again.json().error.details.retry_after_s > 6 * 3600 - 60);

    const after = (await reads(n.id)).reminders;
    assert.ok(after.push_sent_at);
    assert.equal(Date.parse(after.push_next_at) - Date.parse(after.push_sent_at), 6 * 3600_000);

    await remindWorker(n.id, 'push');
    const types = async (u: User) => (await inbox(u)).map((x) => x.type);
    assert.ok((await types(tenantB)).includes('notice.reminder'));
    assert.ok((await types(ownerB)).includes('notice.reminder'));
    assert.ok(!(await types(ownerA)).includes('notice.reminder'), 'ownerA read it');
    assert.ok(!(await types(admin)).includes('notice.reminder'), 'not the author');
  });

  let urgentId: string;
  it('texts one person per unread home for an urgent notice, once', async () => {
    const n = await urgent('Water off tomorrow 10 am to 2 pm');
    urgentId = n.id;
    assert.equal((await call(ownerA, 'POST', `/notices/${n.id}/read`)).statusCode, 204);
    assert.equal((await reads(n.id)).reminders.sms_available, true);

    const r = await call(admin, 'POST', `/notices/${n.id}/remind`, { channel: 'sms' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().homes, 3);
    assert.equal((await call(admin, 'POST', `/notices/${n.id}/remind`, { channel: 'sms' })).statusCode, 409);

    await remindWorker(n.id, 'sms');
    await remindWorker(n.id, 'sms'); // a retried event texts nobody twice
    const rows = await smsRows(n.id);
    assert.deepEqual(rows.map((x) => x.user_id).sort(), [tenantB.id, ownerB.id].sort());
    assert.ok(rows.every((x) => x.attempt === 1 && x.status === 'sent'));

    const mine = primary.sent.filter((x) => x.title === 'Water off tomorrow 10 am to 2 pm');
    for (const m of mine) {
      assert.ok([tenantB.phone, ownerB.phone].includes(m.to));
      // Users start in Hindi (hi-IN): the Hindi colony name goes with the Hindi template.
      assert.deepEqual([m.hindi, m.colony], [true, 'रिमाइंडर टेस्ट कॉलोनी']);
    }

    const s = (await reads(n.id)).reminders;
    assert.equal(s.sms_sent_by, 'rwa');
    assert.deepEqual(s.sms, { sent: 2, delivered: 0, failed: 0 });
  });

  it('takes delivery reports from the SMS vendor', async () => {
    const rows = await smsRows(urgentId);
    const tb = rows.find((x) => x.user_id === tenantB.id)!;
    const ref = `ref-${randomUUID()}`;
    await owner.query(`UPDATE sms_messages SET vendor = 'msg91', provider_ref = $2 WHERE id = $1`, [
      tb.id,
      ref,
    ]);

    const hook = (key: string, payload: object) =>
      app.inject({ method: 'POST', url: `/v1/webhooks/sms/msg91?key=${key}`, payload });
    assert.equal((await hook('wrong-key-wrong-key', { requestId: ref, status: 1 })).statusCode, 401);
    const ok = await hook(WEBHOOK_KEY, { requestId: ref, status: 1 });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual(ok.json(), { received: true });
    assert.equal((await hook(WEBHOOK_KEY, { requestId: 'nobody-knows-this', status: 2 })).statusCode, 200);

    assert.equal((await smsRows(urgentId)).find((x) => x.id === tb.id)!.status, 'delivered');
    assert.deepEqual((await reads(urgentId)).reminders.sms, { sent: 2, delivered: 1, failed: 0 });
  });

  it('sends through the fallback vendor when no report comes in time', async () => {
    const ob = (await smsRows(urgentId)).find((x) => x.user_id === ownerB.id)!;
    await owner.query(`UPDATE sms_messages SET sent_at = now() - interval '5 minutes' WHERE id = $1`, [
      ob.id,
    ]);
    await jobs['sms-fallback']!(c);
    const rows = (await smsRows(urgentId)).filter((x) => x.user_id === ownerB.id);
    assert.deepEqual(
      rows.map((x) => [x.attempt, x.vendor, x.status]),
      [
        [1, ob.vendor, 'no_receipt'],
        [2, 'messagecentral', 'sent'],
      ],
    );
  });

  it('retries a failed send through the fallback vendor at once', async () => {
    const n = await urgent('Gate closed for repairs tonight');
    assert.equal((await call(admin, 'POST', `/notices/${n.id}/remind`, { channel: 'sms' })).statusCode, 200);
    primary.fail = true;
    try {
      await remindWorker(n.id, 'sms');
    } finally {
      primary.fail = false;
    }
    const failed = (await smsRows(n.id)).filter((x) => x.attempt === 1 && x.vendor === 'msg91');
    if (failed.length === 0) return; // another process sent this round first
    assert.ok(failed.every((x) => x.status === 'failed'));
    await jobs['sms-fallback']!(c);
    const second = (await smsRows(n.id)).filter((x) => x.attempt === 2);
    assert.deepEqual(second.map((x) => x.user_id).sort(), failed.map((x) => x.user_id).sort());
    assert.deepEqual(
      (await reads(n.id)).reminders.sms,
      { sent: 3, delivered: 0, failed: 0 },
      'A-102, B-101, B-102',
    );
  });

  it('texts by itself 24 hours after an urgent notice nobody pressed the button for', async () => {
    const n = await urgent('Fogging in all blocks today');
    await owner.query(`UPDATE notices SET published_at = now() - interval '25 hours' WHERE id = $1`, [n.id]);
    await jobs['urgent-notice-sms']!(c);
    const row = await owner.query(`SELECT sms_sent_by FROM notices WHERE id = $1`, [n.id]);
    assert.equal(row.rows[0].sms_sent_by, 'auto');
    const ev = await owner.query(
      `SELECT payload FROM outbox WHERE topic = 'notice.reminder_requested' AND key = $1`,
      [n.id],
    );
    assert.equal(ev.rows[0].payload.channel, 'sms');
    assert.equal((await call(admin, 'POST', `/notices/${n.id}/remind`, { channel: 'sms' })).statusCode, 409);

    // A normal notice never gets an SMS.
    const normal = await create({
      title: 'Diwali party',
      body: 'Sat 7 pm',
      priority: 'normal',
      audience: { scope: 'all' },
    });
    await owner.query(`UPDATE notices SET published_at = now() - interval '25 hours' WHERE id = $1`, [
      normal.id,
    ]);
    await jobs['urgent-notice-sms']!(c);
    const nr = await owner.query(`SELECT sms_sent_at FROM notices WHERE id = $1`, [normal.id]);
    assert.equal(nr.rows[0].sms_sent_at, null);
  });
});
