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
 * A private test colony (Block A: A-101, A-102; Block B: B-101) with fresh users made verified
 * directly in the database. The colony is paused and the memberships ended at the end.
 */
describe('feed (integration)', () => {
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

  let admin: User; // A-101, secretary
  let amit: User; // A-102 owner
  let neha: User; // B-101 tenant, verified 2 days ago
  let outsider: User;

  const post = async (u: User, body: object) => {
    const r = await call(u, 'POST', `/neighbourhoods/${T.nbhd}/posts`, body);
    assert.equal(r.statusCode, 200, r.body);
    return r.json().id as string;
  };
  const feed = async (u: User, q = '') => {
    const r = await call(u, 'GET', `/neighbourhoods/${T.nbhd}/feed${q}`);
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  const feedIds = async (u: User, q = '') => (await feed(u, q)).data.map((p: { id: string }) => p.id);
  const upload = async (u: User, purpose: string, contentType: string, size: number) => {
    const r = await call(u, 'POST', '/uploads', { purpose, content_type: contentType, size });
    assert.equal(r.statusCode, 200, r.body);
    const key = new URL(r.json().upload_url).pathname.replace(/^\/documents\//, '');
    storage.put('documents', key, { size, contentType });
    return r.json().upload_id as string;
  };
  const worker = (commentId: string) =>
    notificationHandlers['post.commented']!(
      {
        event_id: `test-${randomUUID()}`,
        topic: 'post.commented',
        key: commentId,
        payload: { comment_id: commentId },
        occurred_at: new Date().toISOString(),
      },
      { c, log: c.log },
    );
  const inbox = async (u: User, type: string) =>
    ((await call(u, 'GET', '/me/notifications')).json().data as { type: string; deeplink: string }[]).filter(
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
          'neighbourhood', '{"en":"Feed Test Colony","hi":"फ़ीड टेस्ट कॉलोनी"}'),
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

    admin = await login('Feed Admin Test');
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

  let amitPost: string;
  it('verified residents post with photos and see them; others are kept out', async () => {
    assert.deepEqual((await feed(amit)).data, []);
    const out = await call(outsider, 'GET', `/neighbourhoods/${T.nbhd}/feed`);
    assert.equal(out.statusCode, 403, out.body);
    assert.equal(out.json().error.code, 'MEMBERSHIP_REQUIRED');
    assert.equal(
      (await call(outsider, 'POST', `/neighbourhoods/${T.nbhd}/posts`, { category: 'general', body: 'hi' }))
        .statusCode,
      403,
    );

    const photo = await upload(amit, 'post_photo', 'image/jpeg', 1200);
    amitPost = await post(amit, {
      category: 'question',
      body: 'Can anyone suggest a good AC mechanic?',
      photo_upload_ids: [photo],
    });
    const seen = (await feed(neha)).data[0];
    assert.equal(seen.id, amitPost);
    assert.equal(seen.author.name, 'Amit Test');
    assert.equal(seen.author.block.en, 'Block A');
    assert.equal(seen.photos.length, 1);
    assert.match(seen.photos[0].url, /\?get$/);
    assert.ok(seen.links_expire_at);
    assert.equal(seen.can_edit, false);
    assert.equal(seen.can_delete, false);
    assert.equal((await feed(amit)).data[0].can_edit, true);
    assert.equal((await feed(admin)).data[0].can_delete, true, 'RWA admins moderate');
    assert.deepEqual((await feed(admin)).data[0].author.badges, []);

    const reuse = await call(amit, 'POST', `/neighbourhoods/${T.nbhd}/posts`, {
      category: 'general',
      photo_upload_ids: [photo],
    });
    assert.equal(reuse.statusCode, 400, 'an upload is used once');
  });

  it('voice notes, category chips and the pinned notice', async () => {
    const voice = await upload(admin, 'post_voice', 'audio/mp4', 4000);
    const v = await post(admin, { category: 'info', voice_upload_id: voice });
    const top = (await feed(amit)).data[0];
    assert.equal(top.id, v);
    assert.equal(top.voice.content_type, 'audio/mp4');
    assert.deepEqual(top.author.badges, ['secretary']);

    assert.deepEqual(await feedIds(amit, '?category=question'), [amitPost]);
    assert.equal((await feed(amit)).pinned_notice, null);

    const n = await call(admin, 'POST', `/neighbourhoods/${T.nbhd}/notices`, {
      title: 'Holi in the park',
      body: 'All are invited.',
      priority: 'normal',
      category: 'event',
      pinned: true,
      audience: { scope: 'all' },
    });
    assert.equal(n.statusCode, 200, n.body);
    assert.equal((await feed(neha)).pinned_notice.id, n.json().id);
  });

  it('new members get 3 posts a day', async () => {
    for (let i = 0; i < 3; i++) await post(neha, { category: 'general', body: `Hello ${i}` });
    const r = await call(neha, 'POST', `/neighbourhoods/${T.nbhd}/posts`, {
      category: 'general',
      body: 'one more',
    });
    assert.equal(r.statusCode, 429, r.body);
  });

  it('only the author edits, and only for 15 minutes', async () => {
    assert.equal((await call(neha, 'PATCH', `/posts/${amitPost}`, { body: 'hacked' })).statusCode, 403);
    const ok = await call(amit, 'PATCH', `/posts/${amitPost}`, { body: 'Need a good AC mechanic today' });
    assert.equal(ok.statusCode, 200, ok.body);
    const d = (await call(neha, 'GET', `/posts/${amitPost}`)).json();
    assert.equal(d.body, 'Need a good AC mechanic today');
    assert.equal(d.edited, true);

    await owner.query(`UPDATE posts SET created_at = now() - interval '16 minutes' WHERE id = $1`, [
      amitPost,
    ]);
    assert.equal((await call(amit, 'PATCH', `/posts/${amitPost}`, { body: 'late' })).statusCode, 409);
  });

  let nehaComment: string;
  it('replies go one level deep and tell the right people once per 30 minutes', async () => {
    const c1 = await call(neha, 'POST', `/posts/${amitPost}/comments`, {
      body: 'Ramesh in Block A is good.',
    });
    assert.equal(c1.statusCode, 200, c1.body);
    nehaComment = c1.json().id;
    const c2 = await call(admin, 'POST', `/posts/${amitPost}/comments`, {
      body: 'Yes',
      parent_id: nehaComment,
    });
    assert.equal(c2.json().parent_id, nehaComment);
    const c3 = await call(amit, 'POST', `/posts/${amitPost}/comments`, {
      body: 'Thanks! Calling him now.',
      parent_id: c2.json().id,
    });
    assert.equal(c3.json().parent_id, nehaComment, 'a reply to a reply joins the thread');
    assert.equal(c3.json().comment_count, 3);

    const list = (await call(amit, 'GET', `/posts/${amitPost}/comments`)).json();
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0].replies.length, 2);
    assert.equal(list.data[0].replies[1].is_post_author, true);
    assert.equal(list.data[0].is_post_author, false);

    await worker(nehaComment);
    await worker(c2.json().id);
    await worker(c3.json().id);
    const toAmit = await inbox(amit, 'feed.comment');
    assert.equal(toAmit.length, 1, 'one per post per window');
    assert.equal(toAmit[0]!.deeplink, `padosi://posts/${amitPost}`);
    assert.equal((await inbox(neha, 'feed.reply')).length, 1, 'neha hears about the reply to her comment');
    assert.equal((await inbox(amit, 'feed.reply')).length, 0, 'nobody hears about their own reply');
  });

  it('one reaction per person; switching and taking it back', async () => {
    let r = await call(neha, 'PUT', `/posts/${amitPost}/reaction`, { type: 'helpful' });
    assert.deepEqual(r.json(), {
      helpful_count: 1,
      thanks_count: 0,
      reaction_count: 1,
      my_reaction: 'helpful',
    });
    r = await call(neha, 'PUT', `/posts/${amitPost}/reaction`, { type: 'thanks' });
    assert.deepEqual(r.json(), {
      helpful_count: 0,
      thanks_count: 1,
      reaction_count: 1,
      my_reaction: 'thanks',
    });
    await call(admin, 'PUT', `/posts/${amitPost}/reaction`, { type: 'helpful' });
    r = await call(neha, 'DELETE', `/posts/${amitPost}/reaction`);
    assert.deepEqual(r.json(), { helpful_count: 1, thanks_count: 0, reaction_count: 1, my_reaction: null });
    assert.equal((await call(amit, 'GET', `/posts/${amitPost}`)).json().my_reaction, null);
  });

  it('blocking hides both people from each other', async () => {
    const b = await call(neha, 'POST', '/me/blocks', { user_ref: amit.id });
    assert.equal(b.statusCode, 204, b.body);
    assert.ok(!(await feedIds(neha)).includes(amitPost));
    assert.equal((await call(neha, 'GET', `/posts/${amitPost}`)).statusCode, 404);
    const nehaPosts = (await feed(neha)).data.filter(
      (p: { author: { id: string } }) => p.author.id === neha.id,
    );
    assert.ok(nehaPosts.length > 0);
    const amitSees = await feedIds(amit);
    assert.ok(nehaPosts.every((p: { id: string }) => !amitSees.includes(p.id)));
    const thread = (await call(amit, 'GET', `/posts/${amitPost}/comments`)).json();
    assert.equal(thread.data.length, 0, "neha's comment and its replies are hidden from amit");

    assert.deepEqual(
      (await call(neha, 'GET', '/me/blocks')).json().data.map((x: { name: string }) => x.name),
      ['Amit Test'],
    );
    assert.equal((await call(neha, 'POST', '/me/blocks', { user_ref: neha.id })).statusCode, 400);
    assert.equal((await call(neha, 'DELETE', `/me/blocks/${amit.id}`)).statusCode, 204);
    assert.ok((await feedIds(neha)).includes(amitPost));
  });

  it('reports join one review; the most urgent reason sets the deadline', async () => {
    const body = { content_type: 'post', content_id: amitPost, reason: 'spam' };
    const r1 = await call(neha, 'POST', '/reports', body);
    assert.equal(r1.statusCode, 200, r1.body);
    assert.equal((await call(neha, 'POST', '/reports', body)).json().report_id, r1.json().report_id);
    await call(admin, 'POST', '/reports', { ...body, reason: 'safety', note: 'Asking for OTPs' });

    const { rows } = await owner.query(
      `SELECT report_count, top_reason, due_at < now() + interval '61 minutes' AS soon
       FROM moderation_items WHERE content_id = $1 AND status = 'open'`,
      [amitPost],
    );
    assert.deepEqual(rows, [{ report_count: 2, top_reason: 'safety', soon: true }]);

    assert.equal((await call(amit, 'POST', '/reports', body)).statusCode, 400, 'not your own post');
    assert.equal((await call(outsider, 'POST', '/reports', body)).statusCode, 404, 'only what you can see');
    const user = await call(neha, 'POST', '/reports', {
      content_type: 'user',
      content_id: amit.id,
      reason: 'abuse',
    });
    assert.equal(user.statusCode, 200, user.body);
  });

  it('deleting: authors and RWA admins only', async () => {
    assert.equal((await call(neha, 'DELETE', `/comments/${nehaComment}`)).statusCode, 204);
    assert.equal(
      (await call(amit, 'GET', `/posts/${amitPost}`)).json().comment_count,
      0,
      'its replies went too',
    );

    assert.equal((await call(neha, 'DELETE', `/posts/${amitPost}`)).statusCode, 403);
    assert.equal((await call(admin, 'DELETE', `/posts/${amitPost}`)).statusCode, 204);
    assert.equal((await call(amit, 'GET', `/posts/${amitPost}`)).statusCode, 404);
    assert.ok(!(await feedIds(amit)).includes(amitPost));
    assert.equal((await call(amit, 'POST', `/posts/${amitPost}/comments`, { body: 'x' })).statusCode, 404);
  });

  it('pages with a cursor', async () => {
    const first = await feed(admin, '?limit=2');
    assert.equal(first.data.length, 2);
    assert.ok(first.next_cursor);
    const second = await feed(admin, `?limit=2&cursor=${first.next_cursor}`);
    assert.ok(
      second.data.every((p: { id: string }) => !first.data.some((q: { id: string }) => q.id === p.id)),
    );
    assert.equal(second.pinned_notice, null, 'first page only');
    assert.equal((await call(admin, 'GET', `/neighbourhoods/${T.nbhd}/feed?cursor=junk`)).statusCode, 400);
  });
});
