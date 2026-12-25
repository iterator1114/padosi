import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadEnv } from '@/config/env.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';

/**
 * "Add your family" (RES-13, BE-09). Needs the sample colony (npm run seed). The head of the flat is
 * made verified directly in the database. At the end every home made here is ended.
 */
describe('household (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();
  const nbhd = '01900000-0000-7000-8000-000000000010';
  const users: User[] = [];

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
  const call = (u: User, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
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
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 200, r.body);
    const v = await send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: randomUUID(), platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(v.statusCode, 200, v.body);
    const u = { id: '', token: v.json().access_token as string };
    const me = await call(u, 'PATCH', '/me', { name });
    assert.equal(me.statusCode, 200, me.body);
    u.id = me.json().id;
    users.push(u);
    return u;
  };
  /** A verified home in a flat (C-402 unless named), made straight in the database. */
  const verify = async (u: User, role: 'owner' | 'tenant', flat = 'C-402') => {
    const r = await owner.query<{ id: string }>(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, status, verification_method,
         verified_at, consent_at)
       SELECT gen_random_uuid(), $1, $2, u.id, $3, 'verified', 'rwa_approval', now(), now()
       FROM units u WHERE u.neighbourhood_id = $2 AND u.label = $4
       RETURNING id`,
      [u.id, nbhd, role, flat],
    );
    return r.rows[0]!.id;
  };
  const codeOf = (url: string) => url.split('/').pop()!;

  let head: User;
  let headHome = '';
  let kamla: User;
  let url = '';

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
    head = await login('Priya Household Test');
    kamla = await login('Kamla Household Test');
  });

  after(async () => {
    if (owner) {
      await owner.query(
        `UPDATE household_invites SET status = 'cancelled' WHERE invited_by = ANY ($1::uuid[]) AND status = 'open'`,
        [users.map((u) => u.id)],
      );
      await owner.query(
        `UPDATE memberships SET status = 'ended', ended_at = now()
         WHERE user_id = ANY ($1::uuid[]) AND status IN ('pending', 'verified')`,
        [users.map((u) => u.id)],
      );
      await owner.end();
    }
    await app.close();
    await c.close();
  });

  it('is only for a verified resident with a flat', async () => {
    assert.equal((await call(head, 'GET', '/me/household')).statusCode, 403);
    const r = await call(head, 'POST', '/me/household/invites', { name: 'Kamla Devi', relation: 'mother' });
    assert.equal(r.statusCode, 403, r.body);
  });

  it('lists the head first and makes a one-time WhatsApp link', async () => {
    headHome = await verify(head, 'owner');
    const list = await call(head, 'GET', '/me/household');
    assert.equal(list.statusCode, 200, list.body);
    const h = list.json();
    assert.equal(h.neighbourhood_id, nbhd);
    assert.equal(h.unit_label, 'C-402');
    assert.equal(h.can_invite, true);
    assert.deepEqual(h.items[0], {
      id: headHome,
      name: 'Priya Household Test',
      relation: null,
      senior: false,
      role: 'owner',
      me: true,
      status: 'added',
      expires_at: null,
      invite_url: null,
    });

    const bad = await call(head, 'POST', '/me/household/invites', { name: 'X', relation: 'cousin' });
    assert.equal(bad.statusCode, 400, bad.body);
    assert.equal(
      (await call(head, 'POST', '/me/household/invites', { name: ' ', relation: 'son' })).statusCode,
      400,
    );

    const r = await call(head, 'POST', '/me/household/invites', {
      name: 'Kamla Devi',
      relation: 'mother',
      senior: true,
    });
    assert.equal(r.statusCode, 200, r.body);
    const inv = r.json();
    url = inv.url;
    assert.match(url, new RegExp(`^${c.env.INVITE_BASE_URL}/family/[A-Z2-9]{12}$`));
    assert.ok(inv.message_hi.includes(url) && inv.message_hi.includes('C-402'));
    assert.ok(inv.message_en.includes(url));
    const days = (new Date(inv.expires_at).getTime() - Date.now()) / 86_400_000;
    assert.ok(days > 6.9 && days <= 7, String(days));

    const row = (await call(head, 'GET', '/me/household'))
      .json()
      .items.find((x: { id: string }) => x.id === inv.id);
    assert.deepEqual(row, {
      id: inv.id,
      name: 'Kamla Devi',
      relation: 'mother',
      senior: true,
      role: null,
      me: false,
      status: 'invited',
      expires_at: inv.expires_at,
      invite_url: url,
    });
  });

  it('shows the link to the family member, who joins verified at once', async () => {
    const code = codeOf(url);
    assert.equal((await call(kamla, 'GET', `/household-invites/${randomInt(9)}AB`)).statusCode, 400);
    assert.equal((await call(kamla, 'GET', '/household-invites/ABCDEFGHJKMN')).statusCode, 404);

    const p = await call(kamla, 'GET', `/household-invites/${code.toLowerCase()}`);
    assert.equal(p.statusCode, 200, p.body);
    const pv = p.json();
    assert.equal(pv.unit_label, 'C-402');
    assert.equal(pv.block.en, 'Block C');
    assert.equal(pv.invited_by, 'Priya Household Test');
    assert.equal(pv.name, 'Kamla Devi');
    assert.equal(pv.relation, 'mother');
    assert.equal(pv.senior, true);
    assert.equal(pv.status, 'open');

    const own = await call(head, 'POST', `/household-invites/${code}/accept`, { consent: true });
    assert.equal(own.statusCode, 409, 'the head cannot use their own link');
    const noConsent = await call(kamla, 'POST', `/household-invites/${code}/accept`, { consent: false });
    assert.equal(noConsent.statusCode, 400, noConsent.body);

    const a = await call(kamla, 'POST', `/household-invites/${code}/accept`, { consent: true });
    assert.equal(a.statusCode, 200, a.body);
    const joined = a.json();
    assert.equal(joined.status, 'verified');
    assert.equal(joined.unit_label, 'C-402');
    assert.equal(joined.neighbourhood_id, nbhd);

    const m = await owner.query(
      `SELECT role, status, verification_method, decided_by, invited_by FROM memberships WHERE id = $1`,
      [joined.membership_id],
    );
    assert.deepEqual(m.rows[0], {
      role: 'family',
      status: 'verified',
      verification_method: 'household',
      decided_by: head.id,
      invited_by: head.id,
    });
    const ev = await owner.query(`SELECT payload FROM outbox WHERE topic = 'household.joined' AND key = $1`, [
      joined.membership_id,
    ]);
    assert.equal(ev.rows[0]?.payload.invited_by, head.id);

    // Both now see the family; the invite row became Kamla's own row.
    const theirs = (await call(kamla, 'GET', '/me/household')).json();
    assert.equal(theirs.can_invite, false);
    assert.deepEqual(
      { ...theirs.items[0], id: undefined },
      {
        id: undefined,
        name: 'Kamla Household Test',
        relation: 'mother',
        senior: true,
        role: 'family',
        me: true,
        status: 'added',
        expires_at: null,
        invite_url: null,
      },
    );
    assert.ok(theirs.items.some((x: { id: string }) => x.id === headHome));
    const mine = (await call(head, 'GET', '/me/household')).json().items;
    assert.equal(mine.filter((x: { status: string }) => x.status === 'invited').length, 0);
    assert.ok(mine.some((x: { id: string }) => x.id === joined.membership_id));

    // Kamla's own verification screen, and the RWA member panel (RWA-05) with the family.
    const v = (await call(kamla, 'GET', '/me/verification')).json();
    assert.equal(v.status, 'verified');
    assert.equal(v.method, 'household');
    const rwa = await login('Admin Household Test');
    await owner.query(
      `INSERT INTO memberships (id, user_id, neighbourhood_id, unit_id, role, admin_roles, status,
         verification_method, verified_at, consent_at)
       SELECT gen_random_uuid(), $1, $2, u.id, 'owner', '{treasurer}', 'verified', 'founding', now(), now()
       FROM units u WHERE u.neighbourhood_id = $2 AND u.label = 'C-201'`,
      [rwa.id, nbhd],
    );
    const panel = await call(rwa, 'GET', `/neighbourhoods/${nbhd}/memberships/${headHome}`);
    assert.equal(panel.statusCode, 200, panel.body);
    assert.deepEqual(
      panel.json().household.find((x: { membership_id: string }) => x.membership_id === joined.membership_id),
      {
        membership_id: joined.membership_id,
        name: 'Kamla Household Test',
        role: 'family',
        relation: 'mother',
        senior: true,
      },
    );
    assert.ok(!panel.json().household.some((x: { membership_id: string }) => x.membership_id === headHome));
    const kp = (await call(rwa, 'GET', `/neighbourhoods/${nbhd}/memberships/${joined.membership_id}`)).json();
    assert.equal(kp.verification_method, 'household');
    assert.equal(kp.verified_by, 'Priya Household Test');

    // Used once: a second person cannot use it, and the link says so.
    const other = await login('Other Household Test');
    const again = await call(other, 'POST', `/household-invites/${code}/accept`, { consent: true });
    assert.equal(again.statusCode, 409, again.body);
    assert.equal((await call(other, 'GET', `/household-invites/${code}`)).json().status, 'accepted');

    // A family member cannot invite more people.
    const fam = await call(kamla, 'POST', '/me/household/invites', { name: 'Rahul', relation: 'son' });
    assert.equal(fam.statusCode, 403, fam.body);
  });

  it('refuses expired links, people with a home, and links of someone who moved out', async () => {
    const make = async () =>
      codeOf(
        (await call(head, 'POST', '/me/household/invites', { name: 'Rahul', relation: 'spouse' })).json().url,
      );

    const expired = await make();
    await owner.query(
      `UPDATE household_invites SET expires_at = now() - interval '1 minute' WHERE code = $1`,
      [expired],
    );
    const late = await login('Late Household Test');
    assert.equal((await call(late, 'GET', `/household-invites/${expired}`)).json().status, 'expired');
    assert.equal(
      (await call(late, 'POST', `/household-invites/${expired}/accept`, { consent: true })).statusCode,
      409,
    );
    assert.equal(
      (await call(head, 'GET', '/me/household'))
        .json()
        .items.some((x: { status: string }) => x.status === 'invited'),
      false,
      'expired invites are not listed',
    );

    // Already waiting for verification elsewhere: one home per person.
    const busy = await login('Busy Household Test');
    const blocks = (await call(busy, 'GET', `/neighbourhoods/${nbhd}/blocks`)).json().items as {
      id: string;
      name: { en: string };
    }[];
    const join = await call(busy, 'POST', '/me/memberships', {
      neighbourhood_id: nbhd,
      block_id: blocks.find((b) => b.name.en === 'Block A')!.id,
      flat_no: '101',
      role: 'tenant',
      consent: true,
    });
    assert.equal(join.statusCode, 200, join.body);
    const code = await make();
    assert.equal(
      (await call(busy, 'POST', `/household-invites/${code}/accept`, { consent: true })).statusCode,
      409,
    );

    // The head moved out: their open link no longer works.
    await owner.query(`UPDATE memberships SET status = 'ended', ended_at = now() WHERE id = $1`, [headHome]);
    assert.equal(
      (await call(late, 'POST', `/household-invites/${code}/accept`, { consent: true })).statusCode,
      409,
    );
  });

  it('lets the owner or tenant remove an invite, and nobody else', async () => {
    const boss = await login('Boss Household Test');
    await verify(boss, 'owner', 'C-401');
    const inv = (
      await call(boss, 'POST', '/me/household/invites', { name: 'Rahul', relation: 'son' })
    ).json();
    const code = codeOf(inv.url);

    const stranger = await login('Stranger Household Test');
    assert.equal((await call(stranger, 'DELETE', `/me/household/invites/${inv.id}`)).statusCode, 403);
    assert.equal((await call(boss, 'DELETE', `/me/household/invites/${randomUUID()}`)).statusCode, 404);

    const del = await call(boss, 'DELETE', `/me/household/invites/${inv.id}`);
    assert.equal(del.statusCode, 204, del.body);
    assert.equal((await call(boss, 'DELETE', `/me/household/invites/${inv.id}`)).statusCode, 409);
    assert.equal((await call(stranger, 'GET', `/household-invites/${code}`)).json().status, 'cancelled');
    assert.equal(
      (await call(stranger, 'POST', `/household-invites/${code}/accept`, { consent: true })).statusCode,
      409,
    );
    assert.equal(
      (await call(boss, 'GET', '/me/household')).json().items.some((x: { id: string }) => x.id === inv.id),
      false,
    );

    // A family member cannot remove invites.
    const second = (
      await call(boss, 'POST', '/me/household/invites', { name: 'Meena', relation: 'spouse' })
    ).json();
    const meena = await login('Meena Household Test');
    const joined = await call(meena, 'POST', `/household-invites/${codeOf(second.url)}/accept`, {
      consent: true,
    });
    assert.equal(joined.statusCode, 200, joined.body);
    const third = (
      await call(boss, 'POST', '/me/household/invites', { name: 'Raju', relation: 'son' })
    ).json();
    assert.equal((await call(meena, 'DELETE', `/me/household/invites/${third.id}`)).statusCode, 403);
    // Joined already: it cannot be removed as an invite.
    assert.equal((await call(boss, 'DELETE', `/me/household/invites/${second.id}`)).statusCode, 409);
  });

  it('ends the family when the last owner or tenant moves out', async () => {
    const ownerA = await login('Owner Household Test');
    const tenantB = await login('Tenant Household Test');
    const homeA = await verify(ownerA, 'owner', 'C-102');
    const homeB = await verify(tenantB, 'tenant', 'C-102');

    const fromA = (
      await call(ownerA, 'POST', '/me/household/invites', { name: 'Dadi', relation: 'grandparent' })
    ).json();
    const spare = (
      await call(ownerA, 'POST', '/me/household/invites', { name: 'Chotu', relation: 'son' })
    ).json();
    const fromB = (
      await call(tenantB, 'POST', '/me/household/invites', { name: 'Bittu', relation: 'son' })
    ).json();
    const dadi = await login('Dadi Household Test');
    const joined = await call(dadi, 'POST', `/household-invites/${codeOf(fromA.url)}/accept`, {
      consent: true,
    });
    assert.equal(joined.statusCode, 200, joined.body);
    const dadiHome = joined.json().membership_id;

    const status = async (id: string) =>
      (await owner.query<{ status: string }>(`SELECT status FROM memberships WHERE id = $1`, [id])).rows[0]!
        .status;
    const inviteStatus = async (url: string) =>
      (
        await owner.query<{ status: string }>(`SELECT status FROM household_invites WHERE code = $1`, [
          codeOf(url),
        ])
      ).rows[0]!.status;

    // The owner leaves; the tenant still lives there, so Dadi stays. The owner's open link stops working.
    const outA = await call(ownerA, 'POST', `/me/memberships/${homeA}/move-out`, {});
    assert.equal(outA.statusCode, 200, outA.body);
    assert.equal(await status(dadiHome), 'verified');
    assert.equal(await inviteStatus(spare.url), 'cancelled');
    assert.equal(await inviteStatus(fromB.url), 'open');

    // The tenant leaves too: nobody heads the flat, so Dadi's home ends, with a notice for her.
    const outB = await call(tenantB, 'POST', `/me/memberships/${homeB}/move-out`, {});
    assert.equal(outB.statusCode, 200, outB.body);
    assert.equal(await status(dadiHome), 'ended');
    assert.equal(await inviteStatus(fromB.url), 'cancelled');
    const ev = await owner.query(`SELECT payload FROM outbox WHERE topic = 'membership.ended' AND key = $1`, [
      dadiHome,
    ]);
    assert.equal(ev.rows[0]?.payload.by, 'household');
    const log = await owner.query(
      `SELECT actor_id FROM audit_log WHERE action = 'membership.household_ended' AND target_id = $1`,
      [dadiHome],
    );
    assert.equal(log.rows[0]?.actor_id, tenantB.id);
    assert.equal((await call(dadi, 'GET', '/me/household')).statusCode, 403);
  });
});
