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

/**
 * The Padosi team creates colonies with random names (so runs never clash) in a test city. At the end
 * the colonies are paused, memberships ended and the staff row closed.
 */
describe('colony setup (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  let owner: pg.Client;
  const sms = new MemorySmsProvider();
  const tag = randomUUID().slice(0, 8);
  const created: string[] = [];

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
  const call = (u: User | null, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({
      method,
      url: `/v1${url}`,
      ...(payload ? { payload } : {}),
      headers: {
        ...(u ? { authorization: `Bearer ${u.token}` } : {}),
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
    return u;
  };

  // A square of about 500 m somewhere new each run, far from real colonies.
  const lng = 70 + randomInt(1000) / 100;
  const lat = 20 + randomInt(1000) / 100;
  const square = (x: number, y: number, d = 0.005) => ({
    type: 'Polygon',
    coordinates: [
      [
        [x, y],
        [x + d, y],
        [x + d, y + d],
        [x, y + d],
        [x, y],
      ],
    ],
  });

  const body = (extra: object = {}) => ({
    name: { en: `Setup Test ${tag}`, hi: `सेटअप टेस्ट ${tag}` },
    area: { en: `Test Area ${tag}`, hi: `टेस्ट एरिया ${tag}` },
    city: { en: 'Padosi Test City', hi: 'पड़ोसी टेस्ट सिटी' },
    pincode: '122011',
    location: { lat: lat + 0.002, lng: lng + 0.002 },
    polygon: square(lng, lat),
    units: [
      { block: 'Block A', label: '101' },
      { block: 'Block A', label: '102' },
      { block: 'Block B', label: '101' },
      { block: 'Tower 1', label: '104', type: 'flat' },
    ],
    ...extra,
  });

  let ops: User;
  let resident: User;
  let colonyId: string;
  let code: string;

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
    ops = await login('Ops Setup Test');
    resident = await login('Resident Setup Test');
    await owner.query(`INSERT INTO staff (user_id, role) VALUES ($1, 'ops')`, [ops.id]);
    await passMfa(app, ops.token);
  });

  after(async () => {
    if (owner) {
      if (created.length) {
        await owner.query(
          `UPDATE memberships SET status = 'ended', ended_at = now()
           WHERE neighbourhood_id = ANY ($1::uuid[]) AND status IN ('pending', 'verified')`,
          [created],
        );
        await owner.query(`UPDATE neighbourhoods SET status = 'paused' WHERE id = ANY ($1::uuid[])`, [
          created,
        ]);
      }
      if (ops) await owner.query(`UPDATE staff SET ended_at = now() WHERE user_id = $1`, [ops.id]);
      await owner.end();
    }
    await app.close();
    await c.close();
  });

  it('only the Padosi team creates colonies, and the sheet is checked', async () => {
    const no = await call(resident, 'POST', '/admin/neighbourhoods', body());
    assert.equal(no.statusCode, 403, no.body);
    assert.equal(no.json().error.code, 'ROLE_FORBIDDEN');

    const twice = await call(
      ops,
      'POST',
      '/admin/neighbourhoods',
      body({
        units: [
          { block: 'Block A', label: '101' },
          { block: 'block a', label: 'A-101' },
        ],
      }),
    );
    assert.equal(twice.statusCode, 400, twice.body);
    assert.equal(twice.json().error.details.issues[0].path, 'units.1.label');

    const noBlock = await call(
      ops,
      'POST',
      '/admin/neighbourhoods',
      body({ units: [{ block: 'Block A', label: '101' }, { label: '7' }] }),
    );
    assert.equal(noBlock.statusCode, 400, noBlock.body);
    assert.equal(noBlock.json().error.details.issues[0].path, 'units.1.block');
  });

  it('creates a colony with blocks and flats, and a resident joins it with "101"', async () => {
    const r = await call(ops, 'POST', '/admin/neighbourhoods', body());
    assert.equal(r.statusCode, 200, r.body);
    const out = r.json();
    colonyId = out.id;
    code = out.invite_code;
    created.push(colonyId);
    assert.equal(out.units_imported, 4);
    assert.equal(out.blocks_created, 3);
    assert.match(code, /^[A-Z2-9]{7}$/);
    assert.equal(out.invite_url, `${c.env.INVITE_BASE_URL}/${code}`);
    assert.deepEqual(out.warnings, { overlaps: [], pin_outside: false });

    const again = await call(ops, 'POST', '/admin/neighbourhoods', body({ units: [] }));
    assert.equal(again.statusCode, 409, 'same name in the same area');

    const labels = await owner.query(`SELECT label FROM units WHERE neighbourhood_id = $1 ORDER BY label`, [
      colonyId,
    ]);
    assert.deepEqual(
      labels.rows.map((x) => x.label),
      ['1-104', 'A-101', 'A-102', 'B-101'],
    );

    const blocks = (await call(resident, 'GET', `/neighbourhoods/${colonyId}/blocks`)).json().items as {
      id: string;
      name: { en: string; hi?: string };
    }[];
    const b = blocks.find((x) => x.name.en === 'Block B')!;
    assert.equal(b.name.hi, 'ब्लॉक B');
    const join = await call(resident, 'POST', '/me/memberships', {
      neighbourhood_id: colonyId,
      block_id: b.id,
      flat_no: '101',
      role: 'owner',
      consent: true,
      invite: { code: code.toLowerCase() },
    });
    assert.equal(join.statusCode, 200, join.body);
    assert.equal(join.json().unit_label, 'B-101');
  });

  it('shows the colony in the list and its detail, and adds more flats', async () => {
    const list = await call(ops, 'GET', `/admin/neighbourhoods?q=${encodeURIComponent(`setup test ${tag}`)}`);
    assert.equal(list.statusCode, 200, list.body);
    const row = list.json().data.find((x: { id: string }) => x.id === colonyId);
    assert.equal(row.units, 4);
    assert.equal(row.residents, 1);
    assert.equal(row.verified, 0);
    assert.equal(row.area.en, `Test Area ${tag}`);
    assert.equal(row.city.en, 'Padosi Test City');
    assert.equal(row.pincode, '122011');
    const byPin = await call(ops, 'GET', `/admin/neighbourhoods?q=122011%20${tag}`);
    assert.ok(
      byPin.json().data.some((x: { id: string }) => x.id === colonyId),
      'q matches the PIN code',
    );

    const more = await call(ops, 'POST', `/admin/neighbourhoods/${colonyId}/units`, {
      units: [
        { block: 'Block A', label: 'A-101' },
        { block: 'Block C', label: '301' },
      ],
    });
    assert.equal(more.statusCode, 200, more.body);
    assert.deepEqual(more.json(), { units_imported: 1, blocks_created: 1, skipped: 1 });

    const d = await call(ops, 'GET', `/admin/neighbourhoods/${colonyId}`);
    assert.equal(d.statusCode, 200, d.body);
    const detail = d.json();
    assert.equal(detail.units, 5);
    assert.equal(detail.has_polygon, true);
    // The pin comes back through PostGIS, so allow float rounding (29.902 vs 29.901999999999997).
    assert.ok(Math.abs(detail.location.lat - (lat + 0.002)) < 1e-9, `lat ${detail.location.lat}`);
    assert.deepEqual(
      detail.blocks.map((x: { name: { en: string }; units: number }) => [x.name.en, x.units]),
      [
        ['Block A', 2],
        ['Block B', 1],
        ['Block C', 1],
        ['Tower 1', 1],
      ],
    );
    assert.equal(detail.poster_pdf_url, `/v1/admin/neighbourhoods/${colonyId}/poster`);
    assert.equal(detail.claim_url, `${c.env.RWA_WEB_URL}/login`);
    assert.ok(detail.launched_at, 'pilot colonies are launched');
    assert.equal(detail.created_by.id, ops.id);
    assert.equal(detail.created_by.name, 'Ops Setup Test');
    assert.equal(detail.pending, 1);
    assert.equal(detail.pending_over_sla, 0);
    assert.equal(detail.verified_homes, 0);
    assert.equal(detail.joins_from_link, 1, 'the join sent the invite code');
    assert.deepEqual(detail.rwa_admins, []);

    const cities = await call(ops, 'GET', '/admin/cities');
    assert.equal(cities.statusCode, 200, cities.body);
    const city = cities.json().data.find((x: { name: { en: string } }) => x.name.en === 'Padosi Test City');
    assert.ok(city.colonies >= 1);
    assert.ok(city.center, 'centre of the colony pins');
    assert.equal((await call(resident, 'GET', '/admin/cities')).statusCode, 403);
  });

  it('warns about an overlapping boundary and a pin outside it', async () => {
    const r = await call(
      ops,
      'POST',
      '/admin/neighbourhoods',
      body({
        name: { en: `Setup Overlap ${tag}` },
        status: 'setup',
        polygon: square(lng + 0.003, lat + 0.003),
        location: { lat: lat + 0.02, lng: lng + 0.02 },
        units: [],
      }),
    );
    assert.equal(r.statusCode, 200, r.body);
    created.push(r.json().id);
    assert.ok(r.json().warnings.overlaps.some((o: { id: string }) => o.id === colonyId));
    assert.equal(r.json().warnings.pin_outside, true);

    const bad = await call(
      ops,
      'POST',
      '/admin/neighbourhoods',
      body({
        name: { en: `Setup Bowtie ${tag}` },
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [lng, lat],
              [lng + 0.01, lat + 0.01],
              [lng + 0.01, lat],
              [lng, lat + 0.01],
              [lng, lat],
            ],
          ],
        },
        units: [],
      }),
    );
    assert.equal(bad.statusCode, 400, bad.body);
    assert.equal(bad.json().error.details.issues[0].path, 'polygon');
  });

  it('opens the invite link without login, only while the colony is open', async () => {
    const open = await call(null, 'GET', `/invites/${code.toLowerCase()}`);
    assert.equal(open.statusCode, 200, open.body);
    assert.equal(open.json().neighbourhood_id, colonyId);
    assert.equal(open.json().name.hi, `सेटअप टेस्ट ${tag}`);
    assert.equal(open.json().families, 0);

    const paused = await call(ops, 'PATCH', `/admin/neighbourhoods/${colonyId}`, { status: 'paused' });
    assert.equal(paused.statusCode, 200, paused.body);
    assert.equal(paused.json().status, 'paused');
    assert.equal((await call(null, 'GET', `/invites/${code}`)).statusCode, 404);

    const back = await call(ops, 'PATCH', `/admin/neighbourhoods/${colonyId}`, {
      status: 'pilot',
      name: { en: `Setup Test ${tag}`, hi: `सेटअप टेस्ट ${tag} नया` },
    });
    assert.equal(back.json().name.hi, `सेटअप टेस्ट ${tag} नया`);
    assert.equal((await call(null, 'GET', `/invites/${code}`)).statusCode, 200);
    assert.equal((await call(null, 'GET', '/invites/NOPE234')).statusCode, 404);
  });

  it("counts a join from a neighbour's link for them, and shows admins and late requests (BE-15)", async () => {
    assert.equal((await call(resident, 'GET', '/me/invite')).statusCode, 403, 'pending cannot invite yet');
    await owner.query(
      `UPDATE memberships SET status = 'verified', verified_at = now(), admin_roles = '{president}'
       WHERE user_id = $1 AND neighbourhood_id = $2 AND status = 'pending'`,
      [resident.id, colonyId],
    );

    const mine = await call(resident, 'GET', '/me/invite');
    assert.equal(mine.statusCode, 200, mine.body);
    const inv = mine.json();
    const ref = new URL(inv.url).searchParams.get('r')!;
    assert.match(ref, /^[A-Z2-9]{7}$/);
    assert.ok(inv.url.startsWith(`${c.env.INVITE_BASE_URL}/${code}?r=`));
    assert.equal(inv.qr_url, inv.url);
    assert.ok(inv.message_hi.includes(inv.url) && inv.message_en.includes(inv.url));
    assert.equal(inv.joined_count, 0);
    assert.equal((await call(resident, 'GET', '/me/invite')).json().url, inv.url, 'same link every time');

    const blocks = (await call(resident, 'GET', `/neighbourhoods/${colonyId}/blocks`)).json().items as {
      id: string;
      name: { en: string };
    }[];
    const a = blocks.find((x) => x.name.en === 'Block A')!;
    const friend = await login('Friend Setup Test');
    const join = await call(friend, 'POST', '/me/memberships', {
      neighbourhood_id: colonyId,
      block_id: a.id,
      flat_no: '102',
      role: 'tenant',
      consent: true,
      invite: { code, ref: ref.toLowerCase() },
    });
    assert.equal(join.statusCode, 200, join.body);
    assert.equal((await call(resident, 'GET', '/me/invite')).json().joined_count, 1);

    // A request older than the 24-hour target counts as over SLA.
    await owner.query(`UPDATE memberships SET created_at = now() - interval '25 hours' WHERE id = $1`, [
      join.json().id,
    ]);
    const d = (await call(ops, 'GET', `/admin/neighbourhoods/${colonyId}`)).json();
    assert.equal(d.verified_homes, 1);
    assert.equal(d.pending, 1);
    assert.equal(d.pending_over_sla, 1);
    assert.equal(d.joins_from_link, 2);
    assert.deepEqual(d.rwa_admins, [
      { user_id: resident.id, name: 'Resident Setup Test', roles: ['president'] },
    ]);

    const other = await login('Stranger Setup Test');
    const wrong = await call(other, 'POST', '/me/memberships', {
      neighbourhood_id: colonyId,
      block_id: blocks.find((x) => x.name.en === 'Tower 1')!.id,
      flat_no: '104',
      role: 'owner',
      consent: true,
      invite: { code: 'ZZZZ999', ref },
    });
    assert.equal(wrong.statusCode, 200, 'a code of another colony is ignored');
    const row = await owner.query(`SELECT joined_via, invited_by FROM memberships WHERE id = $1`, [
      wrong.json().id,
    ]);
    assert.deepEqual(row.rows[0], { joined_via: null, invited_by: null });

    const pin = await call(ops, 'PATCH', `/admin/neighbourhoods/${colonyId}`, { pincode: null });
    assert.equal(pin.json().pincode, null);

    // Edit boundary: a new shape and pin are saved and come back as GeoJSON.
    const moved = square(lng + 0.001, lat + 0.001, 0.004);
    const reshaped = await call(ops, 'PATCH', `/admin/neighbourhoods/${colonyId}`, {
      polygon: moved,
      location: { lat: lat + 0.003, lng: lng + 0.003 },
    });
    assert.equal(reshaped.statusCode, 200, reshaped.body);
    const geo = reshaped.json().polygon;
    assert.equal(geo.type, 'MultiPolygon');
    assert.ok(Math.abs(geo.coordinates[0][0][1][0] - (lng + 0.005)) < 1e-6, 'second corner moved');
    assert.ok(Math.abs(reshaped.json().location.lat - (lat + 0.003)) < 1e-9);

    const alone = await call(ops, 'PATCH', `/admin/neighbourhoods/${colonyId}`, { polygon: moved });
    assert.equal(alone.statusCode, 400, 'the pin must come with the boundary');
    const bowtie = await call(ops, 'PATCH', `/admin/neighbourhoods/${colonyId}`, {
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [lng, lat],
            [lng + 0.01, lat + 0.01],
            [lng + 0.01, lat],
            [lng, lat + 0.01],
            [lng, lat],
          ],
        ],
      },
      location: { lat, lng },
    });
    assert.equal(bowtie.statusCode, 400, bowtie.body);
    assert.equal(bowtie.json().error.details.issues[0].path, 'polygon');
  });

  it('downloads the A4 poster as a PDF', async () => {
    assert.equal((await call(resident, 'GET', `/admin/neighbourhoods/${colonyId}/poster`)).statusCode, 403);
    const r = await call(ops, 'GET', `/admin/neighbourhoods/${colonyId}/poster`);
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['content-type'], 'application/pdf');
    assert.match(String(r.headers['content-disposition']), /padosi-poster-setup-test-/);
    assert.equal(r.rawPayload.subarray(0, 5).toString(), '%PDF-');
  });
});
