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
import { passMfa } from './helpers/ops-mfa.js';

/**
 * A private test colony (Block A: A-101, A-102; Block B: B-101) with fresh users made verified
 * directly in the database. The colony is paused and the memberships ended at the end.
 */
describe('rwa admin claims (integration)', () => {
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
    role: 'owner' | 'tenant',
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

  let priya: User; // A-101, home waiting for verification
  let rahul: User; // B-101 owner, verified
  let ops: User; // Padosi team
  let outsider: User;

  const claim = (u: User, body: object) => call(u, 'POST', '/rwa/claims', body);
  const upload = async (u: User) => {
    const r = await call(u, 'POST', '/uploads', {
      purpose: 'rwa_claim_proof',
      content_type: 'application/pdf',
      size: 4000,
    });
    assert.equal(r.statusCode, 200, r.body);
    const key = new URL(r.json().upload_url).pathname.replace(/^\/documents\//, '');
    storage.put('documents', key, { size: 4000, contentType: 'application/pdf' });
    return r.json().upload_id as string;
  };
  /** Runs the worker on the newest rwa.claim_decided event of this claim. */
  const worker = async (claimId: string) => {
    const r = await owner.query(
      `SELECT payload FROM outbox WHERE topic = 'rwa.claim_decided' AND key = $1 ORDER BY id DESC LIMIT 1`,
      [claimId],
    );
    await notificationHandlers['rwa.claim_decided']!(
      {
        event_id: `test-${randomUUID()}`,
        topic: 'rwa.claim_decided',
        key: claimId,
        payload: r.rows[0].payload,
        occurred_at: new Date().toISOString(),
      },
      { c, log: c.log },
    );
  };
  const inbox = async (u: User, type: string) =>
    ((await call(u, 'GET', '/me/notifications?lang=en')).json().data as { type: string }[]).filter(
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
    c.storage = storage;
    c.push = push;
    app = await buildApp(c);

    owner = new pg.Client({
      connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
    });
    await owner.connect();
    await owner.query(
      `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
         ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
          'neighbourhood', '{"en":"Claims Test Colony","hi":"क्लेम टेस्ट कॉलोनी"}'),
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

    priya = await login('Priya Claim Test');
    rahul = await login('Rahul Claim Test');
    ops = await login('Ops Claim Test');
    outsider = await login('Outsider Claim Test');
    await owner.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, status, consent_at)
       VALUES ($1, $2, $3, $4, 'owner', 'pending', now())`,
      [randomUUID(), priya.id, T.nbhd, T.a101],
    );
    await live(rahul, T.b101, 'owner', 40);
    await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [ops.id]);
    await passMfa(app, ops.token);
  });

  after(async () => {
    if (owner) {
      await owner.query(
        `UPDATE memberships SET status = 'ended', ended_at = now(), admin_roles = '{}'
         WHERE neighbourhood_id = $1 AND status IN ('pending', 'verified')`,
        [T.nbhd],
      );
      await owner.query(`UPDATE neighbourhoods SET status = 'paused' WHERE id = $1`, [T.nbhd]);
      if (ops) await owner.query(`UPDATE staff SET ended_at = now() WHERE user_id = $1`, [ops.id]);
      await owner.end();
    }
    await app.close();
    await c.close();
  });

  it('only residents of the colony claim, with a document or 2 committee numbers', async () => {
    const out = await claim(outsider, {
      neighbourhood_id: T.nbhd,
      position: 'secretary',
      other_member_phones: ['9876543210', '9812345678'],
    });
    assert.equal(out.statusCode, 403, out.body);
    assert.equal(out.json().error.code, 'MEMBERSHIP_REQUIRED');

    const none = await claim(priya, {
      neighbourhood_id: T.nbhd,
      position: 'secretary',
      other_member_phones: ['9876543210'],
    });
    assert.equal(none.statusCode, 400, 'one number is not enough');
    const same = await claim(priya, {
      neighbourhood_id: T.nbhd,
      position: 'secretary',
      other_member_phones: ['9876543210', '+91 98765 43210'],
    });
    assert.equal(same.statusCode, 400, 'two different people');
    const bad = await claim(priya, {
      neighbourhood_id: T.nbhd,
      position: 'secretary',
      other_member_phones: ['12345', '9812345678'],
    });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().error.details.issues[0].path, 'other_member_phones.0');
    assert.equal((await claim(priya, { neighbourhood_id: T.nbhd, position: 'king' })).statusCode, 400);
  });

  let priyaClaim: string;
  let rahulClaim: string;
  it('a claim waits for the Padosi team; one open claim per person', async () => {
    const r = await claim(priya, {
      neighbourhood_id: T.nbhd,
      position: 'secretary',
      proof_upload_ids: [await upload(priya)],
    });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'pending_ops');
    priyaClaim = r.json().claim_id;

    const again = await claim(priya, {
      neighbourhood_id: T.nbhd,
      position: 'president',
      other_member_phones: ['9876543210', '9812345678'],
    });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().error.code, 'INVALID_STATE_TRANSITION');

    const mine = (await call(priya, 'GET', '/rwa/claims/mine')).json().data;
    assert.equal(mine.length, 1);
    assert.equal(mine[0].status, 'pending_ops');
    assert.equal(mine[0].colony.en, 'Claims Test Colony');

    const r2 = await claim(rahul, {
      neighbourhood_id: T.nbhd,
      position: 'president',
      other_member_phones: ['9876543210', '98123 45678'],
    });
    assert.equal(r2.statusCode, 200, r2.body);
    rahulClaim = r2.json().claim_id;
  });

  it('the team sees both as a dispute, with documents and numbers to call', async () => {
    const no = await call(rahul, 'GET', '/admin/rwa-claims');
    assert.equal(no.statusCode, 403);

    const q = await call(ops, 'GET', '/admin/rwa-claims');
    assert.equal(q.statusCode, 200, q.body);
    const mine = q.json().data.filter((x: { colony: { id: string } }) => x.colony.id === T.nbhd);
    assert.deepEqual(
      mine.map((x: { id: string; other_claims: number; files: number; member_phones: number }) => [
        x.id,
        x.other_claims,
        x.files,
        x.member_phones,
      ]),
      [
        [priyaClaim, 1, 1, 0],
        [rahulClaim, 1, 0, 2],
      ],
    );
    assert.equal(mine[0].claimant.home_status, 'pending');
    assert.equal(mine[0].claimant.unit_label, 'A-101');
    assert.match(mine[0].claimant.phone_masked, /^\+91 \d\dxxx xx\d{3}$/);
    assert.equal(mine[0].current_admins, 0);

    const d = await call(ops, 'GET', `/admin/rwa-claims/${rahulClaim}`);
    assert.equal(d.statusCode, 200, d.body);
    assert.deepEqual(d.json().member_phones_full, ['+919876543210', '+919812345678']);
    assert.match(d.json().claimant_phone, /^\+91\d{10}$/);
    assert.deepEqual(
      d.json().others.map((o: { id: string }) => o.id),
      [priyaClaim],
    );
    const p = (await call(ops, 'GET', `/admin/rwa-claims/${priyaClaim}`)).json();
    assert.equal(p.proof.length, 1);
    assert.equal(p.proof[0].content_type, 'application/pdf');
    const viewed = await owner.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'rwa_claim.viewed' AND target_id = $1`,
      [priyaClaim],
    );
    assert.equal(viewed.rows[0].n, 1);
  });

  it('reject needs a reason; the claimant sees it and can claim again', async () => {
    const noReason = await call(ops, 'POST', `/admin/rwa-claims/${rahulClaim}/decide`, {
      decision: 'reject',
    });
    assert.equal(noReason.statusCode, 400);
    const r = await call(ops, 'POST', `/admin/rwa-claims/${rahulClaim}/decide`, {
      decision: 'reject',
      reason: 'The committee did not confirm on the phone.',
    });
    assert.deepEqual(r.json(), { id: rahulClaim, status: 'rejected' });
    const twice = await call(ops, 'POST', `/admin/rwa-claims/${rahulClaim}/decide`, { decision: 'approve' });
    assert.equal(twice.statusCode, 409);

    await worker(rahulClaim);
    // A running local worker may also send it from the real event: at least one.
    assert.ok((await inbox(rahul, 'rwa.claim_rejected')).length >= 1);
    const mine = (await call(rahul, 'GET', '/rwa/claims/mine')).json().data[0];
    assert.equal(mine.status, 'rejected');
    assert.equal(mine.reason, 'The committee did not confirm on the phone.');
    assert.ok(mine.decided_at);
  });

  it('approve makes them an admin: home verified with the position', async () => {
    const r = await call(ops, 'POST', `/admin/rwa-claims/${priyaClaim}/decide`, { decision: 'approve' });
    assert.equal(r.statusCode, 200, r.body);
    const m = await owner.query(
      `SELECT status, admin_roles, verified_at IS NOT NULL AS verified FROM memberships
       WHERE user_id = $1 AND neighbourhood_id = $2`,
      [priya.id, T.nbhd],
    );
    assert.deepEqual(m.rows, [{ status: 'verified', admin_roles: ['secretary'], verified: true }]);
    await worker(priyaClaim);
    // A running local worker may also send it from the real event: at least one.
    assert.ok((await inbox(priya, 'rwa.claim_approved')).length >= 1);

    const t = await send('/v1/auth/token/refresh', { refresh_token: priya.refresh, device_id: priya.device });
    priya.token = t.json().access_token;
    priya.refresh = t.json().refresh_token;
    assert.equal((await call(priya, 'GET', `/neighbourhoods/${T.nbhd}/dashboard`)).statusCode, 200);

    const again = await claim(priya, {
      neighbourhood_id: T.nbhd,
      position: 'president',
      other_member_phones: ['9876543210', '9812345678'],
    });
    assert.equal(again.statusCode, 409, 'already an admin');

    const next = await claim(rahul, {
      neighbourhood_id: T.nbhd,
      position: 'treasurer',
      other_member_phones: ['9876543210', '9812345678'],
    });
    assert.equal(next.statusCode, 200, 'claims again after a rejection');
    const q = (await call(ops, 'GET', '/admin/rwa-claims'))
      .json()
      .data.find((x: { id: string }) => x.id === next.json().claim_id);
    assert.equal(q.current_admins, 1, 'a change of committee');
    assert.equal(q.other_claims, 0);
  });
});
