import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { createContainer, type Container } from '@/platform/container.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { hmac } from '@/platform/security/crypto.js';
import { passMfa } from './helpers/ops-mfa.js';

/**
 * Permission matrix (BE-11) and colony leakage suite (BE-12).
 *
 * Routes come from the API docs, so a new route is checked without editing this file; a new colony
 * route must be put in one of the lists below on purpose, or the test fails.
 * Roles: resident of colony A, RWA admin of A, RWA admin of B (an outsider to A), and the Padosi
 * team before and after the authenticator code. Colony A gets real content through the API.
 */
describe('permission matrix and colony leakage (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();

  type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  interface User {
    id: string;
    token: string;
    phone: string;
  }
  interface Route {
    method: Method;
    path: string;
    name: string;
  }

  const call = (u: User, method: Method, url: string, payload?: object) =>
    app.inject({
      method,
      url,
      ...(method === 'GET' || method === 'DELETE' ? {} : { payload: payload ?? {} }),
      headers: { authorization: `Bearer ${u.token}`, 'idempotency-key': randomUUID() },
    });
  const send = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'idempotency-key': randomUUID() },
      remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
    });
  /** Logs in (again). The access token lists the user's colonies, so log in after joining one. */
  const login = async (phone: string, name?: string): Promise<User> => {
    const ph = hmac(c.env.PHONE_HASH_PEPPER, `+91${phone}`).toString('hex');
    await c.redis.del(`otp:resend:${ph}`, `otp:rl:15m:${ph}`);
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 200, r.body);
    const v = await send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: randomUUID(), platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(v.statusCode, 200, v.body);
    const u = { id: '', token: v.json().access_token as string, phone };
    if (name) assert.equal((await call(u, 'PATCH', '/v1/me', { name })).statusCode, 200);
    u.id = (await call(u, 'GET', '/v1/me')).json().id;
    return u;
  };
  const newPhone = () => `9${randomInt(100_000_000, 999_999_999)}`;
  const ok = (status: number) => status >= 200 && status < 300;

  const mark = `leak${randomInt(100_000, 999_999)}`;
  const A = { place: randomUUID(), nbhd: randomUUID(), unit: randomUUID(), unit2: randomUUID() };
  const B = { place: randomUUID(), nbhd: randomUUID(), unit: randomUUID() };
  let residentA: User;
  let adminA: User;
  let adminB: User;
  let opsNoCode: User;
  let ops: User;
  const made = { membership: '', notice: '', post: '', comment: '', ticket: '', status: '' };
  let routes: Route[] = [];

  /** Valid bodies, so a refusal is about who asks and not about what was sent. */
  const BODY: Record<string, object> = {
    'POST /v1/neighbourhoods/{id}/memberships/{membershipId}/remove': { reason: 'moved out' },
    'POST /v1/neighbourhoods/{id}/memberships/decide': { ids: [randomUUID()], decision: 'approve' },
    'POST /v1/neighbourhoods/{id}/verification-documents/{documentId}/decide': { decision: 'approve' },
    'POST /v1/neighbourhoods/{id}/notices': {
      title: `Water cut ${mark}`,
      body: `Tank cleaning ${mark}`,
      priority: 'normal',
      audience: { scope: 'all' },
    },
    'POST /v1/neighbourhoods/{id}/posts': { category: 'general', body: `Hello ${mark}` },
    'POST /v1/neighbourhoods/{id}/status': { kind: 'water', state: 'issue' },
    'PUT /v1/neighbourhoods/{id}/status/follows': { kinds: ['water'] },
    'PUT /v1/neighbourhoods/{id}/essentials': {
      items: [{ category: 'police', name: 'Police', phone: '112' }],
    },
    'PUT /v1/neighbourhoods/{id}/timings': { items: [{ label: 'Water', time: '06:00' }] },
    'PUT /v1/neighbourhoods/{id}/timings/{timingId}/reminder': { on: true },
    'POST /v1/neighbourhoods/{id}/tickets': {
      category: 'water',
      description: `Leak near gate ${mark}`,
      visibility: 'public',
    },
    'PATCH /v1/notices/{id}': { title: `Changed ${mark}` },
    'PATCH /v1/posts/{id}': { body: 'Changed by someone else' },
    'POST /v1/posts/{id}/comments': { body: 'Comment from outside' },
    'PUT /v1/posts/{id}/reaction': { type: 'thanks' },
    'PATCH /v1/tickets/{id}': { status: 'in_progress' },
    'POST /v1/tickets/{id}/reopen': { reason: 'still leaking' },
    'POST /v1/memberships/{id}/vouch': { answer: 'yes' },
  };

  /** Colony routes only its RWA admins may use: a resident of the colony gets ROLE_FORBIDDEN. */
  const RWA_ONLY = [
    'GET /v1/neighbourhoods/{id}/admin/notices',
    'GET /v1/neighbourhoods/{id}/dashboard',
    'GET /v1/neighbourhoods/{id}/memberships',
    'GET /v1/neighbourhoods/{id}/memberships/{membershipId}',
    'GET /v1/neighbourhoods/{id}/notices/reach',
    'GET /v1/neighbourhoods/{id}/settings',
    'PATCH /v1/neighbourhoods/{id}/settings',
    'PUT /v1/neighbourhoods/{id}/essentials',
    'PUT /v1/neighbourhoods/{id}/timings',
    'GET /v1/neighbourhoods/{id}/tickets/report',
    'GET /v1/neighbourhoods/{id}/verification-documents/{documentId}',
    'POST /v1/neighbourhoods/{id}/memberships/decide',
    'POST /v1/neighbourhoods/{id}/memberships/{membershipId}/remove',
    'POST /v1/neighbourhoods/{id}/verification-documents/{documentId}/decide',
    'POST /v1/neighbourhoods/{id}/notices',
  ];
  /** What every verified resident of the colony reads. */
  const RESIDENT_READS = [
    'GET /v1/neighbourhoods/{id}/essentials',
    'GET /v1/neighbourhoods/{id}/feed',
    'GET /v1/neighbourhoods/{id}/notices',
    'GET /v1/neighbourhoods/{id}/status',
    'GET /v1/neighbourhoods/{id}/tickets',
    'GET /v1/neighbourhoods/{id}/timings',
  ];
  /** What every verified resident of the colony may add. */
  const RESIDENT_WRITES = [
    'POST /v1/neighbourhoods/{id}/posts',
    'POST /v1/neighbourhoods/{id}/status',
    'POST /v1/neighbourhoods/{id}/tickets',
    'PUT /v1/neighbourhoods/{id}/status/follows',
    'PUT /v1/neighbourhoods/{id}/timings/{timingId}/reminder',
  ];
  /** Open to anyone signed in, on purpose: choosing a block while joining the colony. */
  const ANY_USER = ['GET /v1/neighbourhoods/{id}/blocks'];

  const colonyRoutes = () =>
    routes.filter((r) => r.path.startsWith('/v1/neighbourhoods/{id}') && !ANY_USER.includes(r.name));
  /** Required query parameters. */
  const QUERY: Record<string, string> = {
    'GET /v1/neighbourhoods/{id}/notices/reach': '?scope=all',
    'GET /v1/neighbourhoods/{id}/tickets/report': '?month=2026-12',
  };
  const url = (r: Route, ids: Record<string, string> = {}) =>
    r.path.replace(/\{(\w+)\}/g, (_, k: string) => ids[k] ?? randomUUID()) + (QUERY[r.name] ?? '');

  before(async () => {
    const env = loadEnv({
      ...process.env,
      APP_ENV: 'local',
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

    const spec = (await app.inject('/docs/json')).json<{ paths: Record<string, Record<string, unknown>> }>();
    routes = Object.entries(spec.paths)
      .filter(([p]) => p.startsWith('/v1/'))
      .flatMap(([path, ms]) =>
        Object.keys(ms).map((m) => ({
          method: m.toUpperCase() as Method,
          path,
          name: `${m.toUpperCase()} ${path}`,
        })),
      );

    const phones = { residentA: newPhone(), adminA: newPhone(), adminB: newPhone() };
    residentA = await login(phones.residentA, 'Resident A Perm');
    adminA = await login(phones.adminA, 'Admin A Perm');
    adminB = await login(phones.adminB, 'Admin B Perm');
    opsNoCode = await login(newPhone(), 'Ops NoCode Perm');
    ops = await login(newPhone(), 'Ops Perm');
    for (const u of [opsNoCode, ops])
      await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [u.id]);
    await passMfa(app, ops.token);

    for (const [col, label] of [
      [A, 'Perm Colony A'],
      [B, 'Perm Colony B'],
    ] as const) {
      await owner.query(
        `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
           ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
            'neighbourhood', $2)`,
        [col.place, JSON.stringify({ en: label })],
      );
      await owner.query(
        `INSERT INTO neighbourhoods (id, place_id, status, kind) VALUES ($1, $2, 'pilot', 'gated')`,
        [col.nbhd, col.place],
      );
      await owner.query(
        `INSERT INTO units (id, neighbourhood_id, block_place_id, label, type) VALUES ($1, $2, NULL, 'X-1', 'flat')`,
        [col.unit, col.nbhd],
      );
    }
    await owner.query(
      `INSERT INTO units (id, neighbourhood_id, block_place_id, label, type) VALUES ($1, $2, NULL, 'X-2', 'flat')`,
      [A.unit2, A.nbhd],
    );
    made.membership = randomUUID();
    BODY['PATCH /v1/neighbourhoods/{id}/settings'] = {
      committee: [{ membership_id: made.membership, admin_roles: ['committee_member'] }],
    };
    for (const [id, user, nbhd, unit, roles] of [
      [made.membership, residentA, A.nbhd, A.unit2, '{}'],
      [randomUUID(), adminA, A.nbhd, A.unit, '{president}'],
      [randomUUID(), adminB, B.nbhd, B.unit, '{president}'],
    ] as const) {
      await owner.query(
        `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, admin_roles, status,
                                  verification_method, verified_at, consent_at)
         VALUES ($1, $2, $3, $4, 'owner', $5, 'verified', 'founding', now(), now())`,
        [id, user.id, nbhd, unit, roles],
      );
    }
    residentA = await login(phones.residentA);
    adminA = await login(phones.adminA);
    adminB = await login(phones.adminB);

    // Real content in colony A, through the API.
    const post = (u: User, path: string, key: string, body = BODY[key]) => call(u, 'POST', path, body);
    const n = await post(
      adminA,
      `/v1/neighbourhoods/${A.nbhd}/notices`,
      'POST /v1/neighbourhoods/{id}/notices',
    );
    assert.equal(n.statusCode, 200, n.body);
    made.notice = n.json().id;
    const p = await post(
      residentA,
      `/v1/neighbourhoods/${A.nbhd}/posts`,
      'POST /v1/neighbourhoods/{id}/posts',
    );
    assert.equal(p.statusCode, 200, p.body);
    made.post = p.json().id;
    const cm = await call(residentA, 'POST', `/v1/posts/${made.post}/comments`, { body: `Reply ${mark}` });
    assert.equal(cm.statusCode, 200, cm.body);
    made.comment = cm.json().id;
    const tk = await post(
      residentA,
      `/v1/neighbourhoods/${A.nbhd}/tickets`,
      'POST /v1/neighbourhoods/{id}/tickets',
    );
    assert.equal(tk.statusCode, 200, tk.body);
    made.ticket = tk.json().id;
    const st = await post(
      residentA,
      `/v1/neighbourhoods/${A.nbhd}/status`,
      'POST /v1/neighbourhoods/{id}/status',
    );
    assert.equal(st.statusCode, 200, st.body);
    made.status = st.json().id;
  });

  after(async () => {
    if (owner) {
      for (const u of [opsNoCode, ops].filter(Boolean)) {
        await owner.query(`UPDATE staff SET ended_at = now() WHERE user_id = $1`, [u.id]);
        await owner.query(`DELETE FROM staff_mfa WHERE user_id = $1`, [u.id]);
      }
      for (const col of [A, B]) {
        await owner.query(
          `UPDATE memberships SET status = 'ended', ended_at = now(), admin_roles = '{}'
           WHERE neighbourhood_id = $1 AND status = 'verified'`,
          [col.nbhd],
        );
        await owner.query(`UPDATE neighbourhoods SET status = 'paused' WHERE id = $1`, [col.nbhd]);
      }
      await owner.end();
    }
    await app?.close();
    await c?.close();
  });

  it('Padosi team routes: team only, and only after the authenticator code', async () => {
    const admin = routes.filter((r) => r.path.startsWith('/v1/admin/'));
    assert.ok(admin.length >= 28);
    for (const r of admin) {
      for (const u of [residentA, adminA]) {
        const res = await call(u, r.method, url(r), {});
        assert.equal(res.statusCode, 403, `${r.name} as a resident: ${res.body}`);
        assert.equal(res.json().error.code, 'ROLE_FORBIDDEN', r.name);
      }
      const early = await call(opsNoCode, r.method, url(r), {});
      if (r.path.startsWith('/v1/admin/mfa'))
        assert.notEqual(early.statusCode, 403, `${r.name}: ${early.body}`);
      else assert.equal(early.json().error?.code, 'MFA_REQUIRED', `${r.name} before the code: ${early.body}`);
    }
    for (const path of [
      '/v1/admin/banners',
      '/v1/admin/config',
      '/v1/admin/legal',
      '/v1/admin/mfa',
      '/v1/admin/neighbourhoods',
      '/v1/admin/rwa-claims',
      '/v1/admin/verification-documents',
      '/v1/admin/users?q=Perm',
    ]) {
      const res = await call(ops, 'GET', path);
      assert.equal(res.statusCode, 200, `${path} as the team: ${res.body}`);
    }
  });

  it('colony routes: residents read and add, only RWA admins manage', async () => {
    const all = [...RWA_ONLY, ...RESIDENT_READS, ...RESIDENT_WRITES];
    for (const r of colonyRoutes()) assert.ok(all.includes(r.name), `${r.name}: put it in one of the lists`);
    for (const name of all)
      assert.ok(
        routes.some((r) => r.name === name),
        `${name} is not a route any more`,
      );

    const ids = { id: A.nbhd, membershipId: made.membership };
    for (const r of colonyRoutes().filter((x) => RWA_ONLY.includes(x.name))) {
      const res = await call(residentA, r.method, url(r, ids), BODY[r.name]);
      assert.equal(res.statusCode, 403, `${r.name} as a resident: ${res.body}`);
      assert.equal(res.json().error.code, 'ROLE_FORBIDDEN', r.name);
    }
    for (const r of colonyRoutes().filter((x) => RESIDENT_READS.includes(x.name))) {
      for (const u of [residentA, adminA]) {
        const res = await call(u, r.method, url(r, ids));
        assert.equal(res.statusCode, 200, `${r.name}: ${res.body}`);
      }
    }
    for (const path of [
      'dashboard',
      'memberships',
      'settings',
      'admin/notices',
      'tickets/report?month=2026-12',
    ]) {
      const res = await call(adminA, 'GET', `/v1/neighbourhoods/${A.nbhd}/${path}`);
      assert.equal(res.statusCode, 200, `${path} as the RWA admin: ${res.body}`);
    }
    // Inside the colony too: a resident cannot change what others wrote.
    const n = await call(residentA, 'PATCH', `/v1/notices/${made.notice}`, BODY['PATCH /v1/notices/{id}']);
    assert.equal(n.statusCode, 403, n.body);
    const otherPost = await call(adminA, 'PATCH', `/v1/posts/${made.post}`, BODY['PATCH /v1/posts/{id}']);
    assert.ok([403, 404].includes(otherPost.statusCode), otherPost.body);
  });

  it('an RWA admin of colony B gets nothing from colony A through the API', async () => {
    const leaks: string[] = [];
    const check = async (r: Route, ids: Record<string, string>, body?: object) => {
      const res = await call(adminB, r.method, url(r, ids), body ?? BODY[r.name]);
      const code = res.json()?.error?.code;
      if (ok(res.statusCode) || !['MEMBERSHIP_REQUIRED', 'ROLE_FORBIDDEN', 'NOT_FOUND'].includes(code))
        leaks.push(`${r.name} -> ${res.statusCode} ${code ?? ''}`);
      if (res.body.includes(mark)) leaks.push(`${r.name} returned colony A content`);
    };

    for (const r of colonyRoutes())
      await check(r, {
        id: A.nbhd,
        membershipId: made.membership,
        documentId: randomUUID(),
        timingId: randomUUID(),
      });

    const objectIds: Record<string, string> = {
      '/v1/notices/': made.notice,
      '/v1/posts/': made.post,
      '/v1/comments/': made.comment,
      '/v1/tickets/': made.ticket,
      '/v1/status/': made.status,
      '/v1/memberships/': made.membership,
    };
    let objects = 0;
    for (const r of routes) {
      const prefix = Object.keys(objectIds).find((p) => r.path.startsWith(p));
      if (!prefix) continue;
      objects++;
      await check(r, { id: objectIds[prefix]! });
    }
    assert.ok(objects >= 20, `${objects} object routes`);
    await check(
      { method: 'POST', path: '/v1/reports', name: 'POST /v1/reports' },
      {},
      { content_type: 'post', content_id: made.post, reason: 'spam' },
    );
    assert.deepEqual(leaks, []);

    // And nothing changed in colony A.
    const post = await owner.query(`SELECT body, status FROM posts WHERE id = $1`, [made.post]);
    assert.deepEqual(post.rows[0], { body: `Hello ${mark}`, status: 'active' });
    const notice = await owner.query(`SELECT title, status FROM notices WHERE id = $1`, [made.notice]);
    assert.equal(notice.rows[0].title, `Water cut ${mark}`);
    const ticket = await owner.query(`SELECT status FROM tickets WHERE id = $1`, [made.ticket]);
    assert.equal(ticket.rows[0].status, 'open');
    const comments = await owner.query(`SELECT count(*)::int AS n FROM post_comments WHERE post_id = $1`, [
      made.post,
    ]);
    assert.equal(comments.rows[0].n, 1);
  });

  it('the database hides and protects other colonies’ rows (RLS)', async () => {
    // Tables without row-level security, on purpose: no colony data, or only the API's own bookkeeping.
    const NO_RLS = [
      'audit_log', // written by services; never returned to users
      'country_config',
      'idempotency_keys',
      'neighbourhoods', // colony search and invites are public
      'outbox',
      'places',
      'processed_events',
      'schema_migrations',
      'sessions', // one user's logins, read by id only
      'spatial_ref_sys',
      'staff',
      'users', // profiles; other people are shown only through colony routes
    ];
    const tables = (
      await owner.query<{ name: string; rls: boolean; nbhd: boolean }>(`
        SELECT c.relname AS name, c.relrowsecurity AS rls,
          EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public'
                  AND k.table_name = c.relname AND k.column_name = 'neighbourhood_id') AS nbhd
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition`)
    ).rows;
    assert.deepEqual(
      tables
        .filter((t) => !t.rls)
        .map((t) => t.name)
        .sort(),
      [...NO_RLS].sort(),
      'a table without RLS: add a policy, or add it to NO_RLS with the reason',
    );
    const tenant = tables.filter((t) => t.nbhd).map((t) => t.name);
    assert.ok(tenant.length >= 20, tenant.join());

    // Colony A really has rows, so "0 visible" below means something.
    for (const t of [
      'posts',
      'post_comments',
      'notices',
      'tickets',
      'status_updates',
      'memberships',
      'units',
    ]) {
      const r = await owner.query(`SELECT count(*)::int AS n FROM ${t} WHERE neighbourhood_id = $1`, [
        A.nbhd,
      ]);
      assert.ok(r.rows[0].n > 0, `${t} has no colony A rows`);
    }

    // As the app's database role, signed in as colony B's admin: no row of any other colony.
    const seen = await withTenantTx(c.db, { userId: adminB.id, nbhdIds: [B.nbhd] }, async (tx) => {
      const out: Record<string, number> = {};
      for (const t of tenant) {
        // All-colony banners (neighbourhood_id null) are for everyone; colony ones must still be hidden.
        const r = await tx.execute<{ n: number }>(
          sql.raw(
            `SELECT count(*)::int AS n FROM ${t} WHERE ${t === 'app_banners' ? 'neighbourhood_id IS NOT NULL AND ' : ''}neighbourhood_id IS DISTINCT FROM '${B.nbhd}'`,
          ),
        );
        out[t] = Number(r.rows[0]?.n ?? 0);
      }
      return out;
    });
    const visible = Object.entries(seen).filter(([, n]) => n > 0);
    assert.deepEqual(visible, [], 'rows of other colonies visible to colony B');

    // Writing into colony A from colony B is refused by the database itself.
    await assert.rejects(
      withTenantTx(c.db, { userId: adminB.id, nbhdIds: [B.nbhd] }, (tx) =>
        tx.execute(
          sql`INSERT INTO posts (id, neighbourhood_id, author_id, category, body) VALUES (${randomUUID()}, ${A.nbhd}, ${adminB.id}, 'general', 'x')`,
        ),
      ),
      (e: Error & { cause?: Error }) => /row-level security/.test(e.cause?.message ?? e.message),
    );
    const changed = await withTenantTx(c.db, { userId: adminB.id, nbhdIds: [B.nbhd] }, (tx) =>
      tx.execute(sql`UPDATE posts SET body = 'x' WHERE id = ${made.post}`),
    );
    assert.equal(changed.rowCount, 0);

    // The same query in staff mode does see colony A: the check above is not empty by accident.
    const staffSees = await withTenantTx(c.db, { userId: null, nbhdIds: [], staff: true }, (tx) =>
      tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM posts WHERE neighbourhood_id = ${A.nbhd}`),
    );
    assert.ok(Number(staffSees.rows[0]?.n) > 0);
  });
});
