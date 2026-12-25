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

/** Audit log search (CON-13): filters, paging, secrets hidden, CSV, and rows nobody can change. */
describe('audit log (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  let appRole: pg.Client;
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
  const secretRow = randomUUID();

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
    appRole = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await appRole.connect();

    ops = await login();
    await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [ops.id]);
    await passMfa(app, ops.token);
    resident = await login();

    // Something to find: a new flag, turned on with a reason, and a row with secrets in it.
    const made = await call(ops, 'POST', '/admin/feature-flags', {
      key: KEY,
      description: { en: 'Audit test' },
    });
    assert.equal(made.statusCode, 201, made.body);
    const on = await call(ops, 'PUT', '/admin/feature-flags', {
      key: KEY,
      scope: 'country',
      scope_id: 'IN',
      enabled: true,
      reason: 'audit test reason',
    });
    assert.equal(on.statusCode, 200, on.body);
    await owner.query(
      `INSERT INTO audit_log (id, actor_id, actor_type, action, target_type, target_id, after, ip)
       VALUES ($1, $2, 'user', 'user.test_secret', 'user', $3, $4, '10.1.2.3')`,
      [
        secretRow,
        ops.id,
        resident.id,
        JSON.stringify({ phone: '+919876543210', inner: { email: 'a@b.in', token: 'x' }, keep: 'yes' }),
      ],
    );
  });

  after(async () => {
    if (owner) {
      await owner.query(`DELETE FROM feature_flags WHERE key = $1`, [KEY]);
      await owner.query(`DELETE FROM feature_flag_defs WHERE key = $1`, [KEY]);
      if (ops) await owner.query(`UPDATE staff SET ended_at = now() WHERE user_id = $1`, [ops.id]);
      await owner.end();
    }
    await appRole?.end();
    await app?.close();
    await c?.close();
  });

  const search = async (query: string) => {
    const r = await call(ops, 'GET', `/admin/audit-log?${query}`);
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };

  it('is for the Padosi team only', async () => {
    assert.equal((await call(resident, 'GET', '/admin/audit-log')).statusCode, 403);
    assert.equal((await call(resident, 'GET', '/admin/audit-log/export')).statusCode, 403);
    const r = await search('limit=5');
    assert.ok(r.total >= 3);
    assert.ok(r.team.some((x: { id: string }) => x.id === ops.id));
  });

  it('filters by who, action and target, with the reason and a named target', async () => {
    const mine = await search(`actor=${ops.id}&limit=100`);
    assert.ok(mine.data.every((x: { actor: { id: string } }) => x.actor.id === ops.id));
    assert.ok(mine.data.every((x: { actor: { kind: string } }) => x.actor.kind === 'team'));

    const flags = await search(`target=${KEY}&action=flag.`);
    assert.deepEqual(
      flags.data.map((x: { action: string }) => x.action),
      ['flag.changed', 'flag.created'],
    );
    const changed = flags.data[0];
    assert.equal(changed.reason, 'audit test reason');
    assert.deepEqual(changed.target, {
      type: 'feature_flag',
      id: null,
      name: KEY,
      ref: null,
      place: null,
      scope: 'country',
    });
    assert.equal(flags.total, 2);

    const exact = await search(`target=${KEY}&action=flag.created`);
    assert.equal(exact.total, 1);
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await search(`target=${KEY}&from=${tomorrow}`)).total, 0);
    assert.equal((await search('actor=system&action=flag.')).data.length, 0);
  });

  it('finds a person by short id and hides secrets', async () => {
    const r = await search(`target=u_${resident.id.slice(-5)}&action=user.test_secret`);
    assert.equal(r.total, 1);
    const row = r.data[0];
    assert.equal(row.id, secretRow);
    assert.equal(row.ip, '10.1.2.3');
    assert.equal(row.target.ref, `u_${resident.id.slice(-5)}`);
    assert.deepEqual(row.after, { phone: '•••', inner: { email: '•••', token: '•••' }, keep: 'yes' });
    assert.ok(!JSON.stringify(r).includes('9876543210'));
  });

  it('pages newest first', async () => {
    const one = await search(`actor=${ops.id}&limit=1`);
    assert.ok(one.next_cursor);
    const two = await search(`actor=${ops.id}&limit=1&cursor=${one.next_cursor}`);
    assert.notEqual(two.data[0].id, one.data[0].id);
    assert.ok(two.data[0].at <= one.data[0].at);
    const bad = await call(ops, 'GET', '/admin/audit-log?cursor=nonsense');
    assert.equal(bad.statusCode, 400, bad.body);
  });

  it('exports CSV and logs the export', async () => {
    const r = await call(ops, 'GET', `/admin/audit-log/export?target=${KEY}`);
    assert.equal(r.statusCode, 200, r.body);
    assert.match(String(r.headers['content-type']), /^text\/csv/);
    const lines = r.body
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    assert.equal(lines[0], '"time","who","role","action","target","reason","ip"');
    assert.equal(lines.length, 3);
    assert.ok(lines[1]!.includes('"flag.changed"') && lines[1]!.includes('"audit test reason"'));
    const logged = await search(`actor=${ops.id}&action=audit.exported`);
    assert.equal(logged.total, 1);
  });

  it('cannot be read, changed or deleted by the app outside the team', async () => {
    const seen = await appRole.query(`SELECT count(*)::int AS n FROM audit_log`);
    assert.equal(seen.rows[0].n, 0, 'RLS hides the log without staff mode');
    await assert.rejects(
      appRole.query(`UPDATE audit_log SET reason = 'x' WHERE id = $1`, [secretRow]),
      /permission/,
    );
    await assert.rejects(appRole.query(`DELETE FROM audit_log WHERE id = $1`, [secretRow]), /permission/);
    await assert.rejects(
      appRole.query(`DELETE FROM audit_log_default WHERE id = $1`, [secretRow]),
      /permission/,
    );
  });
});
