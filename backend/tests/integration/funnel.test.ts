import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { passMfa } from './helpers/ops-mfa.js';

/** Signup funnel for the Padosi team (DATA-02): each person counted once per step. */
describe('signup funnel (integration)', () => {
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
  const get = (u: User, url: string) =>
    app.inject({ method: 'GET', url: `/v1${url}`, headers: { authorization: `Bearer ${u.token}` } });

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
    u.id = (await get(u, '/me')).json().id;
    return u;
  };

  // A day long ago, so only this test's people signed up on it.
  const DAY = `19${randomInt(70, 99)}-0${randomInt(1, 9)}-1${randomInt(0, 9)}`;
  let ops: User;
  const people: User[] = [];
  let n1: string;
  let n2: string;
  const posts: string[] = [];

  const join = (u: User, nbhd: string, verified: boolean) =>
    owner.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, role, status, verification_method, verified_at)
       VALUES (gen_random_uuid(), $1, $2, 'owner', $3, $4, $5)`,
      [
        u.id,
        nbhd,
        verified ? 'verified' : 'pending',
        verified ? 'rwa_approval' : null,
        verified ? new Date() : null,
      ],
    );
  const post = async (u: User, nbhd: string) => {
    const id = randomUUID();
    posts.push(id);
    await owner.query(
      `INSERT INTO posts (id, neighbourhood_id, author_id, category, body) VALUES ($1, $2, $3, 'general', 'funnel test')`,
      [id, nbhd, u.id],
    );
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
    app = await buildApp(c);
    owner = new pg.Client({
      connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
    });
    await owner.connect();

    ops = await login();
    await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [ops.id]);
    await passMfa(app, ops.token);
    for (let i = 0; i < 5; i++) people.push(await login());

    const ids = [ops, ...people].map((u) => u.id);
    await owner.query(
      `UPDATE users SET created_at = ($1::date + time '12:00') AT TIME ZONE 'Asia/Kolkata' WHERE id = ANY ($2)`,
      [DAY, ids],
    );
    const nb = await owner.query<{ id: string }>(`SELECT id FROM neighbourhoods ORDER BY id LIMIT 2`);
    assert.equal(nb.rows.length, 2, 'needs two colonies in the dev DB');
    [n1, n2] = nb.rows.map((r) => r.id) as [string, string];

    const [, waiting, verified, active, other] = people as [User, User, User, User, User];
    await join(waiting, n1, false);
    await join(verified, n1, true);
    await join(active, n1, true);
    await post(active, n1);
    await post(active, n1); // two posts, still one person
    await join(other, n2, true);
    await post(other, n2);
    await join(ops, n1, true); // the team is left out
    await post(ops, n1);
  });

  after(async () => {
    if (owner) {
      await owner.query(`DELETE FROM posts WHERE id = ANY ($1)`, [posts]);
      const ids = [ops, ...people].filter(Boolean).map((u) => u.id);
      await owner.query(`DELETE FROM memberships WHERE user_id = ANY ($1)`, [ids]);
      if (ops) await owner.query(`UPDATE staff SET ended_at = now() WHERE user_id = $1`, [ops.id]);
      await owner.end();
    }
    await app?.close();
    await c?.close();
  });

  const steps = (body: {
    steps: { key: string; users: number; pct_of_start: number; drop_off_pct: number | null }[];
  }) => body.steps.map((s) => [s.key, s.users, s.pct_of_start, s.drop_off_pct]);

  it('counts each person once per step, without the Padosi team', async () => {
    const r = await get(ops, `/admin/analytics/funnel?from=${DAY}&to=${DAY}`);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().neighbourhood_id, null);
    assert.deepEqual(steps(r.json()), [
      ['signed_up', 5, 100, null],
      ['colony_chosen', 4, 80, 20],
      ['verified', 3, 60, 25],
      ['active_this_week', 2, 40, 33.3],
    ]);
  });

  it('filters by colony and then starts at colony_chosen', async () => {
    const r = await get(ops, `/admin/analytics/funnel?from=${DAY}&to=${DAY}&neighbourhood_id=${n1}`);
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(steps(r.json()), [
      ['colony_chosen', 3, 100, null],
      ['verified', 2, 66.7, 33.3],
      ['active_this_week', 1, 33.3, 50],
    ]);
  });

  it('is only for the team, and checks the dates', async () => {
    const resident = people[0]!;
    const no = await get(resident, `/admin/analytics/funnel`);
    assert.equal(no.statusCode, 403, no.body);
    assert.equal(no.json().error.code, 'ROLE_FORBIDDEN');

    const bad = await get(ops, `/admin/analytics/funnel?from=2026-12-10&to=2026-12-01`);
    assert.equal(bad.statusCode, 400, bad.body);

    const plain = await get(ops, `/admin/analytics/funnel`);
    assert.equal(plain.statusCode, 200, plain.body);
    const { from, to } = plain.json();
    assert.equal((Date.parse(to) - Date.parse(from)) / 86_400_000, 29);
  });
});
