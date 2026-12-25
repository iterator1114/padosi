import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { ConfigService } from '@/modules/config/service.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { passMfa } from './helpers/ops-mfa.js';

/**
 * App config, legal pages and consents. Config and legal pages are shared by the whole app, so the
 * test puts the config back and deletes the pages it published at the end.
 */
describe('config, legal pages and consents (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();
  let savedConfig: Record<string, unknown>;

  interface User {
    id: string;
    token: string;
    phone: string;
  }

  const send = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'idempotency-key': randomUUID() },
      remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
    });
  const call = (u: User | null, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({
      method,
      url: `/v1${url}`,
      ...(payload ? { payload } : {}),
      headers: {
        ...(u ? { authorization: `Bearer ${u.token}` } : {}),
        ...(method !== 'GET' ? { 'idempotency-key': randomUUID() } : {}),
      },
    });

  const login = async (phone = `9${randomInt(100_000_000, 999_999_999)}`): Promise<User> => {
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 200, r.body);
    const v = await send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: randomUUID(), platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(v.statusCode, 200, v.body);
    const u = { id: '', token: v.json().access_token, phone };
    u.id = (await call(u, 'GET', '/me')).json().id;
    return u;
  };

  let ops: User;
  let resident: User;
  let rwaAdmin: User;
  const T = { place: randomUUID(), nbhd: randomUUID(), unit: randomUUID() };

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
    savedConfig = (await owner.query(`SELECT * FROM app_config`)).rows[0];

    ops = await login();
    await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [ops.id]);
    await passMfa(app, ops.token);
    resident = await login();
    rwaAdmin = await login();

    // A colony with one RWA admin, for a colony-only banner and "Also send to RWA admins".
    await owner.query(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
         ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
          'neighbourhood', '{"en":"Banner Test Colony","hi":"बैनर टेस्ट कॉलोनी"}')`,
      [T.place],
    );
    await owner.query(
      `INSERT INTO neighbourhoods (id, place_id, status, kind) VALUES ($1, $2, 'pilot', 'gated')`,
      [T.nbhd, T.place],
    );
    await owner.query(
      `INSERT INTO units (id, neighbourhood_id, block_place_id, label, type) VALUES ($1, $2, NULL, 'A-1', 'flat')`,
      [T.unit, T.nbhd],
    );
    await owner.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, admin_roles, status,
                                verification_method, verified_at, consent_at)
       VALUES ($1, $2, $3, $4, 'owner', '{president}', 'verified', 'founding', now(), now())`,
      [randomUUID(), rwaAdmin.id, T.nbhd, T.unit],
    );
  });

  after(async () => {
    if (owner) {
      const s = savedConfig;
      await owner.query(
        `UPDATE app_config SET min_supported_version = $1, recommended_version = $2, update_info = $3,
           flags = $4, grievance = $5, updated_by = $6, updated_at = $7`,
        [
          s.min_supported_version,
          s.recommended_version,
          s.update_info,
          s.flags,
          s.grievance,
          s.updated_by,
          s.updated_at,
        ],
      );
      if (ops) {
        await owner.query(`DELETE FROM legal_pages WHERE published_by = $1`, [ops.id]);
        await owner.query(`DELETE FROM app_banners WHERE created_by = $1`, [ops.id]);
        await owner.query(`UPDATE staff SET ended_at = now() WHERE user_id = $1`, [ops.id]);
      }
      await owner.query(
        `UPDATE memberships SET status = 'ended', ended_at = now(), admin_roles = '{}'
         WHERE neighbourhood_id = $1 AND status = 'verified'`,
        [T.nbhd],
      );
      await owner.query(`UPDATE neighbourhoods SET status = 'paused' WHERE id = $1`, [T.nbhd]);
      await owner.end();
    }
    await app.close();
    await c.close();
  });

  const publicConfig = async (etag?: string) =>
    app.inject({ method: 'GET', url: '/v1/config', headers: etag ? { 'if-none-match': etag } : {} });
  const termsNow = async () => (await publicConfig()).json().terms_version as string;
  const publish = (page: string, en: string, hi?: string) =>
    call(ops, 'POST', `/admin/legal/${page}`, {
      title: { en: `${page} title`, hi: hi ? 'हिंदी शीर्षक' : undefined },
      body: { en, hi },
    });

  it('serves the start-up config without login, with an ETag', async () => {
    const r = await publicConfig();
    assert.equal(r.statusCode, 200, r.body);
    const cfg = r.json();
    assert.match(cfg.min_supported_version, /^\d+\.\d+\.\d+$/);
    assert.deepEqual(cfg.emergency_numbers[0], {
      key: 'emergency',
      label: { en: 'Emergency (all services)', hi: 'आपातकालीन सहायता (सभी सेवाएँ)' },
      number: '112',
    });
    assert.deepEqual(cfg.locales, ['en-IN', 'hi-IN']);
    assert.equal(r.headers['cache-control'], 'public, max-age=60');

    const same = await publicConfig(r.headers.etag as string);
    assert.equal(same.statusCode, 304);
    assert.equal(same.body, '');
  });

  it('lets only the Padosi team change versions and the grievance officer', async () => {
    const before = await publicConfig();
    assert.equal((await call(resident, 'GET', '/admin/config')).statusCode, 403);
    const noAuth = await call(resident, 'PATCH', '/admin/config', { grievance: null });
    assert.equal(noAuth.statusCode, 403, noAuth.body);
    assert.equal((await call(ops, 'PATCH', '/admin/config', {})).statusCode, 400);
    const below = await call(ops, 'PATCH', '/admin/config', {
      min_supported_version: '2.0.0',
      recommended_version: '1.9.0',
    });
    assert.equal(below.statusCode, 400, below.body);

    const r = await call(ops, 'PATCH', '/admin/config', {
      min_supported_version: '1.0.0',
      recommended_version: '2.4.0',
      update: { size_mb: 20, whats_new: [{ en: 'Pay bills with UPI', hi: 'UPI से बिल भरें' }] },
      grievance: { name: 'Test Officer', email: 'grievance@example.com', reply_days: 7 },
    });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().updated_by, null); // the test user has no name

    const after = await publicConfig(before.headers.etag as string);
    assert.equal(after.statusCode, 200, 'a changed config is not a 304');
    const cfg = after.json();
    assert.deepEqual(cfg.update, {
      version: '2.4.0',
      size_mb: 20,
      whats_new: [{ en: 'Pay bills with UPI', hi: 'UPI से बिल भरें' }],
    });
    assert.equal(cfg.grievance.reply_days, 7);
  });

  it('publishes banners for all colonies or one, hides and replaces them (CON-14)', async () => {
    const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const banner = (body: object) => call(ops, 'POST', '/admin/banners', body);
    const all = { severity: 'info', text: { en: 'UPI payments may be slow until 6 pm.', hi: '' } };

    assert.equal(
      (await call(resident, 'POST', '/admin/banners', { ...all, hide_at: inHours(2) })).statusCode,
      403,
    );
    assert.equal((await call(resident, 'GET', '/admin/banners')).statusCode, 403);
    assert.equal((await banner({ ...all, hide_at: inHours(-1) })).statusCode, 400);
    assert.equal((await banner({ ...all, hide_at: inHours(24 * 8) })).statusCode, 400);
    assert.equal(
      (await banner({ ...all, hide_at: inHours(2), neighbourhood_id: randomUUID() })).statusCode,
      400,
    );

    const first = await banner({ ...all, hide_at: inHours(2), notify_rwa: true });
    assert.equal(first.statusCode, 200, first.body);
    const b1 = first.json();
    assert.deepEqual(
      [b1.live, b1.neighbourhood, b1.text, b1.notify_rwa, Math.abs(b1.minutes - 120) <= 1],
      [true, null, { en: 'UPI payments may be slow until 6 pm.' }, true, true],
    );
    const sent = await owner.query(`SELECT 1 FROM outbox WHERE topic = 'banner.published' AND key = $1`, [
      b1.id,
    ]);
    assert.equal(sent.rowCount, 1);
    const shown = (await publicConfig()).json().banner;
    assert.deepEqual([shown.id, shown.severity, shown.text.en], [b1.id, 'info', all.text.en]);

    // One colony's own banner wins for that colony only.
    const colony = await banner({
      severity: 'outage',
      text: { en: 'Water supply app updates are paused.', hi: 'पानी के अपडेट रुके हैं।' },
      neighbourhood_id: T.nbhd,
      hide_at: inHours(1),
      notify_rwa: true,
    });
    assert.equal(colony.statusCode, 200, colony.body);
    const b2 = colony.json();
    assert.deepEqual(b2.neighbourhood, {
      id: T.nbhd,
      name: { en: 'Banner Test Colony', hi: 'बैनर टेस्ट कॉलोनी' },
    });
    const forColony = await app.inject({ method: 'GET', url: `/v1/config?neighbourhood_id=${T.nbhd}` });
    assert.equal(forColony.json().banner.id, b2.id);
    assert.equal((await publicConfig()).json().banner.id, b1.id);
    const told = await new ConfigService(c).bannerForRwa(b2.id);
    assert.deepEqual(told?.userIds, [rwaAdmin.id]);

    // A new banner for all colonies replaces the old one, which moves to History.
    const second = await banner({ ...all, severity: 'warning', hide_at: inHours(3) });
    assert.equal(second.statusCode, 200, second.body);
    const list = (await call(ops, 'GET', '/admin/banners')).json();
    const liveIds = list.live.map((x: { id: string }) => x.id);
    assert.ok(liveIds.includes(second.json().id) && liveIds.includes(b2.id) && !liveIds.includes(b1.id));
    const old = list.history.find((x: { id: string }) => x.id === b1.id);
    assert.equal(old.live, false);
    assert.ok(old.ended_at);

    // Taken down early: the colony falls back to the all-colony banner.
    const end = await call(ops, 'POST', `/admin/banners/${b2.id}/end`);
    assert.equal(end.statusCode, 200, end.body);
    assert.equal(end.json().live, false);
    assert.equal((await call(ops, 'POST', `/admin/banners/${b2.id}/end`)).statusCode, 409);
    const fallback = await app.inject({ method: 'GET', url: `/v1/config?neighbourhood_id=${T.nbhd}` });
    assert.equal(fallback.json().banner.id, second.json().id);

    await call(ops, 'POST', `/admin/banners/${second.json().id}/end`);
    assert.equal((await publicConfig()).json().banner, null);
    const audit = await owner.query(
      `SELECT action FROM audit_log WHERE actor_id = $1 AND action LIKE 'banner.%' ORDER BY at`,
      [ops.id],
    );
    assert.deepEqual(
      audit.rows.map((r) => r.action),
      ['banner.published', 'banner.published', 'banner.published', 'banner.ended', 'banner.ended'],
    );
  });

  it('publishes legal pages as new versions, in Hindi where written', async () => {
    const list = (await call(ops, 'GET', '/admin/legal')).json();
    const guidelines = list.pages.find((p: { page: string }) => p.page === 'guidelines');
    if (guidelines.version === 0)
      assert.equal((await app.inject({ method: 'GET', url: '/v1/legal/guidelines' })).statusCode, 404);
    assert.equal((await app.inject({ method: 'GET', url: '/v1/legal/refunds' })).statusCode, 400);

    const p = await publish('guidelines', '# Be kind\n- No abuse\n\n<b>x</b>', 'दयालु रहें');
    assert.equal(p.statusCode, 200, p.body);
    assert.equal(p.json().version, guidelines.version + 1);

    const en = await app.inject({ method: 'GET', url: '/v1/legal/guidelines?lang=en' });
    assert.equal(en.statusCode, 200, en.body);
    assert.deepEqual(
      [en.json().version, en.json().lang, en.json().title, en.json().html],
      [
        guidelines.version + 1,
        'en',
        'guidelines title',
        '<h2>Be kind</h2>\n<ul><li>No abuse</li></ul>\n<p>&lt;b&gt;x&lt;/b&gt;</p>',
      ],
    );
    const hi = (await app.inject({ method: 'GET', url: '/v1/legal/guidelines?lang=hi' })).json();
    assert.deepEqual([hi.lang, hi.title, hi.html], ['hi', 'हिंदी शीर्षक', '<p>दयालु रहें</p>']);

    // English only: Hindi readers get English, and are told so.
    await publish('guidelines', 'Version two');
    const fallback = (await app.inject({ method: 'GET', url: '/v1/legal/guidelines?lang=hi' })).json();
    assert.deepEqual([fallback.version, fallback.lang], [guidelines.version + 2, 'en']);
    assert.equal((await publicConfig()).json().legal.guidelines.version, guidelines.version + 2);
    assert.equal(
      (await call(resident, 'POST', '/admin/legal/terms', { title: { en: 'x' }, body: { en: 'y' } }))
        .statusCode,
      403,
    );
  });

  it('records terms at login and keeps a consent history', async () => {
    const first = (await call(resident, 'GET', '/me/consents')).json();
    const terms = await termsNow();
    assert.equal(first.terms_version, terms);
    assert.equal(first.terms_outdated, false);
    assert.deepEqual(
      first.data.map((x: { purpose: string; notice_version: string; allowed: boolean }) => [
        x.purpose,
        x.notice_version,
        x.allowed,
      ]),
      [['terms_privacy', terms, true]],
    );

    // New terms: outdated until accepted; an old version is refused.
    const pub = await publish('terms', 'New terms');
    const next = pub.json().terms_version as string;
    assert.notEqual(next, terms);
    assert.equal((await call(resident, 'GET', '/me/consents')).json().terms_outdated, true);
    const stale = await call(resident, 'POST', '/me/consents', {
      purpose: 'terms_privacy',
      granted: true,
      notice_version: terms,
    });
    assert.equal(stale.statusCode, 409, stale.body);
    const ok = await call(resident, 'POST', '/me/consents', {
      purpose: 'terms_privacy',
      granted: true,
      notice_version: next,
    });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().notice_version, next);
    assert.equal((await call(resident, 'GET', '/me/consents')).json().terms_outdated, false);
    const leave = await call(resident, 'POST', '/me/consents', {
      purpose: 'terms_privacy',
      granted: false,
      notice_version: next,
    });
    assert.equal(leave.statusCode, 409, leave.body);

    // Logging in again with the same terms adds nothing.
    await login(resident.phone);
    const rows = await owner.query(
      `SELECT 1 FROM consents WHERE user_id = $1 AND purpose = 'terms_privacy'`,
      [resident.id],
    );
    assert.equal(rows.rowCount, 2);

    // Allow, allow again, withdraw.
    const sos = { purpose: 'sos_location', notice_version: '1' };
    const on = await call(resident, 'POST', '/me/consents', { ...sos, granted: true });
    assert.equal(on.statusCode, 200, on.body);
    assert.equal(on.json().allowed, true);
    const again = await call(resident, 'POST', '/me/consents', { ...sos, granted: true });
    assert.equal(again.json().given_at, on.json().given_at);
    const off = await call(resident, 'POST', '/me/consents', { ...sos, granted: false });
    assert.equal(off.statusCode, 200, off.body);
    assert.equal(off.json().allowed, false);
    assert.ok(off.json().withdrawn_at);
    const offAgain = await call(resident, 'POST', '/me/consents', { ...sos, granted: false });
    assert.equal(offAgain.statusCode, 200, offAgain.body);
    const never = await call(resident, 'POST', '/me/consents', {
      purpose: 'whatsapp_updates',
      granted: false,
      notice_version: '1',
    });
    assert.equal(never.statusCode, 404, never.body);

    const history = (await call(resident, 'GET', '/me/consents')).json().data;
    assert.deepEqual(
      history.map((x: { purpose: string; allowed: boolean }) => [x.purpose, x.allowed]),
      [
        ['sos_location', false],
        ['terms_privacy', true],
      ],
    );
    const audit = await owner.query(
      `SELECT action FROM audit_log WHERE actor_id = $1 AND action LIKE 'consent.%' ORDER BY at`,
      [resident.id],
    );
    assert.deepEqual(
      audit.rows.map((r) => r.action),
      ['consent.granted', 'consent.granted', 'consent.withdrawn'],
    );
  });
});
