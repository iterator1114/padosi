import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { jobs } from '@/jobs/index.js';
import { createContainer, type Container } from '@/platform/container.js';
import { memberships, uploads } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { MemoryStorage } from '@/platform/providers/storage.js';
import { passMfa } from './helpers/ops-mfa.js';

/**
 * Needs the sample colony (npm run seed). Fresh users join, some are made verified directly in the
 * database (as if verified 40 days ago), and every membership they made is ended at the end.
 */
describe('verification (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  const sms = new MemorySmsProvider();
  const storage = new MemoryStorage();
  const nbhd = '01900000-0000-7000-8000-000000000010';
  const blocks: Record<string, string> = {};

  interface User {
    id: string;
    token: string;
    refresh: string;
    device: string;
    phone: string;
    membership: string;
  }
  const users: User[] = [];

  const send = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'idempotency-key': randomUUID() },
      remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
    });
  const call = (token: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({
      method,
      url,
      ...(payload ? { payload } : {}),
      headers: {
        authorization: `Bearer ${token}`,
        ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
      },
    });

  const login = async () => {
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
    return {
      token: v.json().access_token as string,
      refresh: v.json().refresh_token as string,
      device,
      phone,
    };
  };

  /** Logs in, sets a name and joins the flat. */
  const newUser = async (name: string, block: 'A' | 'C', flat: string): Promise<User> => {
    const { token, refresh, device, phone } = await login();
    const me = await call(token, 'PATCH', '/v1/me', { name });
    const j = await call(token, 'POST', '/v1/me/memberships', {
      neighbourhood_id: nbhd,
      block_id: blocks[block],
      flat_no: flat,
      role: 'owner',
      consent: true,
    });
    assert.equal(j.statusCode, 200, j.body);
    const u = { id: me.json().id, token, refresh, device, phone, membership: j.json().id };
    users.push(u);
    return u;
  };

  /** Test shortcut: mark verified as if it happened `days` ago, then get a token that carries the colony. */
  const makeVerified = async (u: User, days: number, adminRoles: string[] = []) => {
    await withTenantTx(c.db, { userId: u.id, nbhdIds: [] }, (tx) =>
      tx
        .update(memberships)
        .set({
          status: 'verified',
          verificationMethod: 'founding',
          verifiedAt: new Date(Date.now() - days * 86_400_000),
          adminRoles,
        })
        .where(eq(memberships.id, u.membership)),
    );
    await refresh(u);
  };
  const refresh = async (u: User) => {
    const r = await send('/v1/auth/token/refresh', { refresh_token: u.refresh, device_id: u.device });
    assert.equal(r.statusCode, 200, r.body);
    u.token = r.json().access_token;
    u.refresh = r.json().refresh_token;
  };
  const status = async (u: User) => (await call(u.token, 'GET', '/v1/me/verification')).json();

  let asha: User; // joining
  let anita: User; // verified 40 days, other home
  let rohit: User; // verified 40 days, other home
  let sameHome: User; // verified 40 days, same flat as Asha
  let fresh: User; // verified 2 days ago
  let admin: User;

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
    app = await buildApp(c);

    const { token } = await login();
    const b = (await call(token, 'GET', `/v1/neighbourhoods/${nbhd}/blocks`)).json().items;
    blocks.A = b[0].id;
    blocks.C = b[1].id;
  });

  after(async () => {
    const ids = users.map((u) => u.membership);
    for (const u of users)
      await withTenantTx(c.db, { userId: u.id, nbhdIds: [] }, (tx) =>
        tx
          .update(memberships)
          .set({ status: 'ended', endedAt: new Date(), adminRoles: [] })
          .where(and(eq(memberships.userId, u.id), inArray(memberships.id, ids))),
      );
    await app.close();
    await c.close();
  });

  it('sets up a colony with verified neighbours and an RWA admin', async () => {
    asha = await newUser('Asha Test', 'C', '101');
    anita = await newUser('Anita Test', 'C', '102');
    rohit = await newUser('Rohit Test', 'A', '101');
    sameHome = await newUser('Same Home Test', 'C', '101');
    fresh = await newUser('Fresh Test', 'A', '102');
    admin = await newUser('Admin Test', 'A', '201');
    await makeVerified(anita, 40);
    await makeVerified(rohit, 40);
    await makeVerified(sameHome, 40);
    await makeVerified(fresh, 2);
    await makeVerified(admin, 400, ['secretary']);
  });

  it('shows the pending status with both options', async () => {
    const s = await status(asha);
    assert.equal(s.status, 'pending');
    assert.equal(s.method, null);
    assert.deepEqual(s.methods_available, ['vouch', 'rwa_approval', 'document']);
    assert.equal(s.document, null);
    assert.equal(s.document_blocked_until, null);
    assert.ok(new Date(s.expires_at).getTime() > Date.now() + 29 * 86_400_000);
    assert.deepEqual(s.vouches, { needed: 2, confirmed: 0, items: [] });

    const picked = await call(asha.token, 'POST', `/v1/me/memberships/${asha.membership}/verification`, {
      method: 'vouch',
    });
    assert.equal(picked.statusCode, 200, picked.body);
    assert.equal(picked.json().method, 'vouch');
  });

  it('lists only neighbours who can vouch, with name and block only', async () => {
    const { items } = (await call(asha.token, 'GET', '/v1/me/verification/neighbours')).json();
    const ids = items.map((i: { id: string }) => i.id);
    assert.ok(ids.includes(anita.membership));
    assert.ok(ids.includes(rohit.membership));
    assert.ok(!ids.includes(sameHome.membership), 'same home');
    assert.ok(!ids.includes(fresh.membership), 'verified 2 days ago');
    assert.deepEqual(Object.keys(items[0]).sort(), ['block', 'id', 'name']);

    const search = (await call(asha.token, 'GET', '/v1/me/verification/neighbours?q=anita')).json().items;
    assert.ok(search.some((i: { id: string }) => i.id === anita.membership));
    assert.ok(!search.some((i: { id: string }) => i.id === rohit.membership));
  });

  it('sends vouch requests only to neighbours who can vouch', async () => {
    const bad = await call(asha.token, 'POST', '/v1/me/vouch-requests', {
      membership_ids: [sameHome.membership],
    });
    assert.equal(bad.statusCode, 400, bad.body);

    const ok = await call(asha.token, 'POST', '/v1/me/vouch-requests', {
      membership_ids: [anita.membership],
    });
    assert.equal(ok.statusCode, 200, ok.body);
    await call(asha.token, 'POST', '/v1/me/vouch-requests', { membership_ids: [anita.membership] });
    assert.deepEqual(
      (await status(asha)).vouches.items.map((v: { name: string; status: string }) => [v.name, v.status]),
      [['Anita Test', 'sent']],
    );

    const incoming = (await call(anita.token, 'GET', '/v1/me/vouch-requests')).json().items;
    const mine = incoming.find((i: { membership_id: string }) => i.membership_id === asha.membership);
    assert.equal(mine.name, 'Asha Test');
    assert.equal(mine.unit_label, 'C-101');
  });

  it('refuses vouches from the same home, a new member, the person themself, or a stranger', async () => {
    const card = async (u: User) =>
      (await call(u.token, 'GET', `/v1/memberships/${asha.membership}/vouch`)).json();
    assert.equal((await card(sameHome)).why_not, 'same_home');
    assert.equal((await card(fresh)).why_not, 'too_new');
    assert.equal((await card(asha)).why_not, 'own_request');
    const yes = (u: User) =>
      call(u.token, 'POST', `/v1/memberships/${asha.membership}/vouch`, { answer: 'yes' });
    assert.equal((await yes(sameHome)).json().error.code, 'ROLE_FORBIDDEN');
    assert.equal((await yes(fresh)).json().error.code, 'ROLE_FORBIDDEN');

    const stranger = await newUser('Stranger Test', 'A', '202');
    assert.equal((await yes(stranger)).json().error.code, 'MEMBERSHIP_REQUIRED');
  });

  it('verifies after two yes votes from two homes, the second one from a shared link', async () => {
    const yes = (u: User) =>
      call(u.token, 'POST', `/v1/memberships/${asha.membership}/vouch`, { answer: 'yes' });
    const first = await yes(anita);
    assert.equal(first.statusCode, 200, first.body);
    assert.deepEqual(first.json(), { vouch_count: 1, status: 'pending' });
    assert.deepEqual((await yes(anita)).json(), { vouch_count: 1, status: 'pending' });

    const card = (await call(rohit.token, 'GET', `/v1/memberships/${asha.membership}/vouch`)).json();
    assert.equal(card.can_vouch, true);
    assert.deepEqual((await yes(rohit)).json(), { vouch_count: 2, status: 'verified' });

    const s = await status(asha);
    assert.equal(s.status, 'verified');
    assert.equal(s.method, 'vouch');
    assert.equal(s.vouches.confirmed, 2);
    assert.equal((await yes(rohit)).json().error.code, 'INVALID_STATE_TRANSITION');

    await refresh(asha);
    assert.equal((await call(asha.token, 'GET', '/v1/me')).json().memberships[0].status, 'verified');
  });

  it('lets only the RWA admin list, approve and reject', async () => {
    const priya = await newUser('Priya Test', 'A', '301');
    const imran = await newUser('Imran Test', 'A', '302');

    assert.equal(
      (await call(anita.token, 'GET', `/v1/neighbourhoods/${nbhd}/memberships`)).json().error.code,
      'ROLE_FORBIDDEN',
    );
    const list = await call(admin.token, 'GET', `/v1/neighbourhoods/${nbhd}/memberships?status=pending`);
    assert.equal(list.statusCode, 200, list.body);
    const ids = list.json().items.map((i: { id: string }) => i.id);
    assert.ok(ids.includes(priya.membership) && ids.includes(imran.membership));
    assert.ok(!ids.includes(asha.membership));

    const decide = (body: object) =>
      call(admin.token, 'POST', `/v1/neighbourhoods/${nbhd}/memberships/decide`, body);
    assert.equal((await decide({ ids: [imran.membership], decision: 'reject' })).statusCode, 400);

    const rejected = await decide({ ids: [imran.membership], decision: 'reject', reason: 'Not in A-302' });
    assert.deepEqual(rejected.json(), { updated: 1, failed: [] });
    const s = await status(imran);
    assert.equal(s.status, 'rejected');
    assert.equal(s.reason, 'Not in A-302');

    const approved = await decide({
      ids: [priya.membership, imran.membership, randomUUID()],
      decision: 'approve',
    });
    assert.equal(approved.json().updated, 1);
    assert.deepEqual(
      approved.json().failed.map((f: { reason: string }) => f.reason),
      ['not_pending', 'not_found'],
    );
    const p = await status(priya);
    assert.equal(p.status, 'verified');
    assert.equal(p.method, 'rwa_approval');

    // A rejected user can join again.
    const again = await call(imran.token, 'POST', '/v1/me/memberships', {
      neighbourhood_id: nbhd,
      block_id: blocks.A,
      flat_no: '402',
      role: 'tenant',
      consent: true,
    });
    assert.equal(again.statusCode, 200, again.body);
    imran.membership = again.json().id;
    users.push({ ...imran });
  });

  it('gives the RWA dashboard, member search and the side panel to admins only', async () => {
    const meeta = await newUser('Meeta Dash Test', 'C', '402');
    const home = (await call(admin.token, 'GET', '/v1/me')).json().memberships[0];
    assert.deepEqual(home.admin_roles, ['secretary']);
    assert.deepEqual((await call(meeta.token, 'GET', '/v1/me')).json().memberships[0].admin_roles, []);

    assert.equal(
      (await call(anita.token, 'GET', `/v1/neighbourhoods/${nbhd}/dashboard`)).json().error.code,
      'ROLE_FORBIDDEN',
    );
    const d = await call(admin.token, 'GET', `/v1/neighbourhoods/${nbhd}/dashboard`);
    assert.equal(d.statusCode, 200, d.body);
    const dash = d.json();
    assert.equal(dash.colony.name.en, 'Sushant Lok Phase 2');
    assert.ok(dash.colony.families >= 5 && dash.colony.people >= dash.colony.families);
    assert.deepEqual(dash.me.admin_roles, ['secretary']);
    assert.ok(dash.approvals.pending >= 1);
    assert.ok(dash.approvals.items.length >= 1 && dash.approvals.items.length <= 4);
    assert.deepEqual(dash.complaints, { open: 0, overdue: 0 });

    const list = async (query: string) => {
      const r = await call(admin.token, 'GET', `/v1/neighbourhoods/${nbhd}/memberships?${query}`);
      assert.equal(r.statusCode, 200, r.body);
      return r.json();
    };
    const pending = await list('status=pending');
    assert.equal(pending.total, dash.approvals.pending);

    const byName = await list('status=pending&q=meeta%20dash');
    assert.deepEqual(
      byName.items.map((i: { id: string }) => i.id),
      [meeta.membership],
    );
    assert.equal(byName.total, 1);
    const row = byName.items[0];
    assert.equal(row.phone_masked, `+91 ${meeta.phone.slice(0, 2)}xxx xx${meeta.phone.slice(7)}`);
    assert.ok(!JSON.stringify(row).includes(meeta.phone));

    assert.equal((await list(`status=pending&q=${meeta.phone}`)).items[0].id, meeta.membership);
    assert.equal(
      (await list('status=pending&q=C-402')).items.some((i: { id: string }) => i.id === meeta.membership),
      true,
    );
    assert.equal((await list(`status=pending&q=meeta&block_id=${blocks.A}`)).total, 0);
    assert.equal((await list('status=pending&q=meeta&role=tenant')).total, 0);

    const verified = await list('status=verified&q=anita%20test');
    assert.equal(verified.items[0].id, anita.membership);

    const panel = await call(admin.token, 'GET', `/v1/neighbourhoods/${nbhd}/memberships/${asha.membership}`);
    assert.equal(panel.statusCode, 200, panel.body);
    assert.equal(panel.json().verification_method, 'vouch');
    assert.equal(panel.json().unit_label, 'C-101');
    assert.equal(
      (await call(admin.token, 'GET', `/v1/neighbourhoods/${nbhd}/memberships/${randomUUID()}`)).statusCode,
      404,
    );
  });

  /** Gets an upload link and "uploads" the file. Returns the upload id and the storage key. */
  const upload = async (u: User, put = true) => {
    const r = await call(u.token, 'POST', '/v1/uploads', {
      purpose: 'verification_document',
      content_type: 'image/jpeg',
      size: 1000,
    });
    assert.equal(r.statusCode, 200, r.body);
    const key = new URL(r.json().upload_url).pathname.replace(/^\/documents\//, '');
    assert.match(key, new RegExp(`^documents/${u.id}/`));
    if (put) storage.put('documents', key, { size: 1000, contentType: 'image/jpeg' });
    return { id: r.json().upload_id as string, key };
  };
  const submitDocument = (u: User, uploadId: string) =>
    call(u.token, 'POST', `/v1/me/memberships/${u.membership}/verification`, {
      method: 'document',
      upload_id: uploadId,
      doc_type: 'electricity_bill',
    });
  const waitingDocument = async (u: User) => {
    const panel = await call(admin.token, 'GET', `/v1/neighbourhoods/${nbhd}/memberships/${u.membership}`);
    assert.equal(panel.statusCode, 200, panel.body);
    return panel.json().document as { id: string; doc_type: string } | null;
  };
  const decideDocument = (docId: string, body: object, by = admin) =>
    call(by.token, 'POST', `/v1/neighbourhoods/${nbhd}/verification-documents/${docId}/decide`, body);

  it('takes a document, shows it only to the RWA admin, and deletes it after the decision', async () => {
    const dora = await newUser('Dora Document Test', 'C', '301');

    const early = await upload(dora, false);
    const notYet = await submitDocument(dora, early.id);
    assert.equal(notYet.statusCode, 400, 'file not uploaded yet');

    const first = await upload(dora);
    const sent = await submitDocument(dora, first.id);
    assert.equal(sent.statusCode, 200, sent.body);
    assert.equal(sent.json().method, 'document');
    assert.equal(sent.json().document.status, 'submitted');
    assert.equal((await submitDocument(dora, first.id)).statusCode, 400, 'an upload is used once');

    const { items } = (
      await call(
        admin.token,
        'GET',
        `/v1/neighbourhoods/${nbhd}/memberships?status=pending&q=dora%20document`,
      )
    ).json();
    assert.equal(items[0].requested_method, 'document');
    assert.equal(items[0].document.doc_type, 'electricity_bill');
    const docId = items[0].document.id as string;

    const viewUrl = `/v1/neighbourhoods/${nbhd}/verification-documents/${docId}`;
    assert.equal((await call(anita.token, 'GET', viewUrl)).statusCode, 403, 'not an admin');
    const view = await call(admin.token, 'GET', viewUrl);
    assert.equal(view.statusCode, 200, view.body);
    assert.equal(view.json().content_type, 'image/jpeg');

    assert.equal((await decideDocument(docId, { decision: 'reject' })).statusCode, 400, 'reason required');
    assert.equal((await decideDocument(docId, { decision: 'approve' }, anita)).statusCode, 403);
    const rejected = await decideDocument(docId, {
      decision: 'reject',
      reason: 'Bill is older than 3 months',
    });
    assert.equal(rejected.statusCode, 200, rejected.body);
    assert.deepEqual(rejected.json(), { document_status: 'rejected', membership_status: 'pending' });
    assert.equal(await storage.head('documents', first.key), null, 'file deleted after the decision');
    assert.equal((await call(admin.token, 'GET', viewUrl)).statusCode, 404);
    assert.equal((await decideDocument(docId, { decision: 'approve' })).statusCode, 409);

    const s = await status(dora);
    assert.equal(s.status, 'pending');
    assert.equal(s.document.status, 'rejected');
    assert.equal(s.document.reason, 'Bill is older than 3 months');

    const second = await upload(dora);
    assert.equal((await submitDocument(dora, second.id)).statusCode, 200);
    const again = await waitingDocument(dora);
    const approved = await decideDocument(again!.id, { decision: 'approve' });
    assert.equal(approved.statusCode, 200, approved.body);
    assert.deepEqual(approved.json(), { document_status: 'approved', membership_status: 'verified' });
    assert.equal(await storage.head('documents', second.key), null);
    assert.equal((await status(dora)).status, 'verified');
    const panel = await call(admin.token, 'GET', `/v1/neighbourhoods/${nbhd}/memberships/${dora.membership}`);
    assert.equal(panel.json().verification_method, 'document');
    assert.equal(panel.json().document, null);
  });

  it('replaces a waiting document, and closes it when the RWA decides the request', async () => {
    const dev = await newUser('Dev Document Test', 'A', '301');
    const a = await upload(dev);
    await submitDocument(dev, a.id);
    const b = await upload(dev);
    await submitDocument(dev, b.id);
    assert.equal(await storage.head('documents', a.key), null, 'the replaced file is deleted');
    assert.ok(await storage.head('documents', b.key));

    const r = await call(admin.token, 'POST', `/v1/neighbourhoods/${nbhd}/memberships/decide`, {
      ids: [dev.membership],
      decision: 'approve',
    });
    assert.equal(r.json().updated, 1, r.body);
    assert.equal(await storage.head('documents', b.key), null);
    assert.equal((await status(dev)).document.status, 'closed');
  });

  it('blocks documents for 30 days after 3 rejections (BR-04)', async () => {
    const eve = await newUser('Eve Document Test', 'C', '302');
    for (let i = 0; i < 3; i++) {
      const f = await upload(eve);
      assert.equal((await submitDocument(eve, f.id)).statusCode, 200);
      const doc = await waitingDocument(eve);
      assert.equal(
        (await decideDocument(doc!.id, { decision: 'reject', reason: 'Not readable' })).statusCode,
        200,
      );
    }
    const s = await status(eve);
    assert.ok(!s.methods_available.includes('document'));
    assert.ok(new Date(s.document_blocked_until).getTime() > Date.now() + 29 * 86_400_000);

    const f = await upload(eve);
    const blocked = await submitDocument(eve, f.id);
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.ok(blocked.json().error.details.document_blocked_until);
    assert.equal(
      (
        await call(eve.token, 'POST', `/v1/me/memberships/${eve.membership}/verification`, {
          method: 'vouch',
        })
      ).statusCode,
      200,
      'vouch still works',
    );
  });

  describe('Padosi team (colony without an RWA on Padosi)', () => {
    const T = {
      place: '01900000-0000-7000-8000-00000000f001',
      block: '01900000-0000-7000-8000-00000000f002',
      nbhd: '01900000-0000-7000-8000-00000000f010',
      unit: '01900000-0000-7000-8000-00000000f101',
    };
    let owner: pg.Client;
    let ops: User;
    let ola: User;

    before(async () => {
      // The app role cannot add staff or places; use the migration connection, like the dev scripts.
      owner = new pg.Client({
        connectionString: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL,
      });
      await owner.connect();
      await owner.query(
        `INSERT INTO places (id, country_code, parent_id, level, name) VALUES
           ($1, 'IN', (SELECT parent_id FROM places WHERE id = '01900000-0000-7000-8000-000000000003'),
            'neighbourhood', '{"en":"Ops Test Colony","hi":"ऑप्स टेस्ट कॉलोनी"}'),
           ($2, 'IN', $1, 'block', '{"en":"Block T","hi":"ब्लॉक T"}')
         ON CONFLICT DO NOTHING`,
        [T.place, T.block],
      );
      await owner.query(
        `INSERT INTO neighbourhoods (id, place_id, status, kind) VALUES ($1, $2, 'pilot', 'gated')
         ON CONFLICT (id) DO UPDATE SET status = 'pilot'`,
        [T.nbhd, T.place],
      );
      await owner.query(
        `INSERT INTO units (id, neighbourhood_id, block_place_id, label, type) VALUES ($1, $2, $3, 'T-101', 'flat')
         ON CONFLICT DO NOTHING`,
        [T.unit, T.nbhd, T.block],
      );

      const o = await login();
      const me = await call(o.token, 'PATCH', '/v1/me', { name: 'Ops Team Test' });
      ops = { id: me.json().id, ...o, membership: '' };
      await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [ops.id]);
      await passMfa(app, ops.token);

      const r = await login();
      const me2 = await call(r.token, 'PATCH', '/v1/me', { name: 'Ola Ops Test' });
      const j = await call(r.token, 'POST', '/v1/me/memberships', {
        neighbourhood_id: T.nbhd,
        block_id: T.block,
        flat_no: '101',
        role: 'tenant',
        consent: true,
      });
      assert.equal(j.statusCode, 200, j.body);
      ola = { id: me2.json().id, ...r, membership: j.json().id };
      users.push(ola);
    });

    after(async () => {
      await owner.query(`UPDATE neighbourhoods SET status = 'paused' WHERE id = $1`, [T.nbhd]);
      await owner.query('DELETE FROM staff WHERE user_id = $1', [ops.id]);
      await owner.end();
    });

    it('offers documents but not RWA approval', async () => {
      assert.deepEqual((await status(ola)).methods_available, ['vouch', 'document']);
    });

    it('puts the document in the Padosi queue, and only staff can review it', async () => {
      const f = await upload(ola);
      assert.equal((await submitDocument(ola, f.id)).statusCode, 200);

      assert.equal((await call(ops.token, 'GET', '/v1/me')).json().is_staff, true);
      assert.equal((await call(admin.token, 'GET', '/v1/me')).json().is_staff, false);

      const queueUrl = '/v1/admin/verification-documents';
      assert.equal((await call(admin.token, 'GET', queueUrl)).statusCode, 403, 'an RWA admin is not staff');
      const q = await call(ops.token, 'GET', queueUrl);
      assert.equal(q.statusCode, 200, q.body);
      const item = q
        .json()
        .items.find(
          (i: { resident: { membership_id: string } }) => i.resident.membership_id === ola.membership,
        );
      assert.ok(item, 'in the queue');
      assert.equal(item.colony.name.en, 'Ops Test Colony');
      assert.equal(item.resident.unit_label, 'T-101');
      assert.ok(
        q.json().items.every((i: { colony: { id: string } }) => i.colony.id !== nbhd),
        'colonies with an RWA admin review their own documents',
      );

      const view = await call(ops.token, 'GET', `${queueUrl}/${item.id}`);
      assert.equal(view.statusCode, 200, view.body);
      assert.equal((await call(ola.token, 'GET', `${queueUrl}/${item.id}`)).statusCode, 403);

      const ok = await call(ops.token, 'POST', `${queueUrl}/${item.id}/decide`, { decision: 'approve' });
      assert.equal(ok.statusCode, 200, ok.body);
      assert.equal(ok.json().membership_status, 'verified');
      assert.equal(await storage.head('documents', f.key), null);
      assert.equal((await status(ola)).status, 'verified');
    });

    it('shows who is verified in the same flat, and can reject the resident', async () => {
      const r = await login();
      const me = await call(r.token, 'PATCH', '/v1/me', { name: 'Pia Flatmate Test' });
      const j = await call(r.token, 'POST', '/v1/me/memberships', {
        neighbourhood_id: T.nbhd,
        block_id: T.block,
        flat_no: '101',
        role: 'owner',
        consent: true,
      });
      assert.equal(j.statusCode, 200, j.body);
      const pia: User = { id: me.json().id, ...r, membership: j.json().id };
      users.push(pia);
      const f = await upload(pia);
      assert.equal((await submitDocument(pia, f.id)).statusCode, 200);

      const queueUrl = '/v1/admin/verification-documents';
      const item = (await call(ops.token, 'GET', queueUrl))
        .json()
        .items.find(
          (i: { resident: { membership_id: string } }) => i.resident.membership_id === pia.membership,
        );
      assert.ok(item, 'in the queue');
      assert.equal(item.resident.role, 'owner');

      const view = await call(ops.token, 'GET', `${queueUrl}/${item.id}`);
      assert.equal(view.statusCode, 200, view.body);
      assert.deepEqual(
        view.json().same_flat.map((m: { name: string; role: string }) => [m.name, m.role]),
        [['Ola Ops Test', 'tenant']],
      );

      const decide = `${queueUrl}/${item.id}/decide`;
      assert.equal((await call(ops.token, 'POST', decide, { decision: 'reject_resident' })).statusCode, 400);
      const no = await call(ops.token, 'POST', decide, {
        decision: 'reject_resident',
        reason: 'Not living in T-101',
      });
      assert.equal(no.statusCode, 200, no.body);
      assert.deepEqual(no.json(), { document_status: 'closed', membership_status: 'rejected' });
      assert.equal(await storage.head('documents', f.key), null);
      const s = await status(pia);
      assert.equal(s.status, 'rejected');
      assert.equal(s.reason, 'Not living in T-101');
      assert.equal((await call(ops.token, 'POST', decide, { decision: 'approve' })).statusCode, 409);
    });

    it('cleanup removes files nobody used within 24 hours', async () => {
      const f = await upload(ops);
      await withTenantTx(c.db, { userId: ops.id, nbhdIds: [] }, (tx) =>
        tx
          .update(uploads)
          .set({ createdAt: sql`now() - interval '25 hours'` })
          .where(eq(uploads.id, f.id)),
      );
      const r = await jobs['cleanup-uploads']!(c);
      assert.ok(r.affected >= 1);
      assert.equal(await storage.head('documents', f.key), null);
      const [row] = await withTenantTx(c.db, { userId: ops.id, nbhdIds: [] }, (tx) =>
        tx.select({ status: uploads.status }).from(uploads).where(eq(uploads.id, f.id)),
      );
      assert.equal(row!.status, 'deleted');
    });
  });

  it('expires requests nobody verified in 30 days', async () => {
    const old = await newUser('Old Request Test', 'C', '401');
    await withTenantTx(c.db, { userId: old.id, nbhdIds: [] }, (tx) =>
      tx
        .update(memberships)
        .set({ createdAt: sql`now() - interval '31 days'` })
        .where(eq(memberships.id, old.membership)),
    );
    const r = await jobs['expire-pending-memberships']!(c);
    assert.ok(r.affected >= 1);
    assert.equal((await status(old)).status, 'expired');
    assert.equal((await status(asha)).status, 'verified');
  });
});
