import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { loadEnv } from '@/config/env.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';

/** Needs the sample colony (npm run seed). Two fresh users; their join requests are cancelled at the end. */
describe('colony (integration)', () => {
  let c: Container;
  let app: FastifyInstance;
  const sms = new MemorySmsProvider();
  const nbhd = '01900000-0000-7000-8000-000000000010';
  let blockC = '';

  const login = async () => {
    const phone = `9${randomInt(100_000_000, 999_999_999)}`;
    const send = (url: string, payload: object) =>
      app.inject({
        method: 'POST',
        url,
        payload,
        headers: { 'idempotency-key': randomUUID() },
        remoteAddress: `10.${randomInt(255)}.${randomInt(255)}.${randomInt(255)}`,
      });
    const r = await send('/v1/auth/otp/request', { phone, country_code: 'IN' });
    assert.equal(r.statusCode, 200, r.body);
    const v = await send('/v1/auth/otp/verify', {
      otp_session_id: r.json().otp_session_id,
      code: sms.sent.get(`+91${phone}`),
      device: { device_id: randomUUID(), platform: 'android', app_version: '1.0.0' },
    });
    assert.equal(v.statusCode, 200, v.body);
    return v.json().access_token as string;
  };
  const call = (token: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({
      method,
      url,
      ...(payload ? { payload } : {}),
      headers: {
        authorization: `Bearer ${token}`,
        ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
      },
    });
  const address = (flat_no: string) => ({
    neighbourhood_id: nbhd,
    block_id: blockC,
    flat_no,
    role: 'owner',
    consent: true,
  });

  let asha = '';
  let ravi = '';

  before(async () => {
    const env = loadEnv({ ...process.env, LOG_LEVEL: 'silent', NODE_ENV: 'test', SMS_PROVIDER: 'memory' });
    c = await createContainer(env, 'test');
    c.sms = sms;
    app = await buildApp(c);
    asha = await login();
    ravi = await login();
  });
  after(async () => {
    for (const token of [asha, ravi]) {
      for (const m of (await call(token, 'GET', '/v1/me')).json().memberships)
        await call(token, 'DELETE', `/v1/me/memberships/${m.id}`);
    }
    await app.close();
    await c.close();
  });

  it('finds the colony by name, area, city and Hindi name', async () => {
    for (const q of ['sushant', 'Sector 56', 'lok gurgaon', 'सुशांत']) {
      const r = await call(asha, 'GET', `/v1/places/search?q=${encodeURIComponent(q)}`);
      assert.equal(r.statusCode, 200, r.body);
      const hit = r.json().items.find((x: { id: string }) => x.id === nbhd);
      assert.ok(hit, q);
      assert.equal(hit.city.en, 'Gurgaon');
      assert.equal(hit.area.en, 'Sector 56');
    }
    for (const q of ['%%', '__', 'zzzz'])
      assert.deepEqual(
        (await call(asha, 'GET', `/v1/places/search?q=${encodeURIComponent(q)}`)).json().items,
        [],
      );
    assert.equal((await call(asha, 'GET', '/v1/places/search?q=a')).statusCode, 400);
  });

  it('lists blocks, and never flats or residents', async () => {
    const r = await call(asha, 'GET', `/v1/neighbourhoods/${nbhd}/blocks`);
    const { items } = r.json();
    assert.deepEqual(
      items.map((b: { name: { en: string } }) => b.name.en),
      ['Block A', 'Block C'],
    );
    assert.deepEqual(Object.keys(items[0]).sort(), ['id', 'name']);
    blockC = items[1].id;
    assert.equal((await call(asha, 'GET', `/v1/neighbourhoods/${randomUUID()}/blocks`)).statusCode, 404);
  });

  it('rejects a wrong flat, a missing block and missing consent', async () => {
    const issue = async (body: object) => {
      const r = await call(asha, 'POST', '/v1/me/memberships', body);
      assert.equal(r.statusCode, 400, r.body);
      return r.json().error.details.issues[0].path;
    };
    assert.equal(await issue(address('999')), 'flat_no');
    assert.equal(await issue({ ...address('201'), block_id: undefined }), 'block_id');
    assert.equal(await issue({ ...address('201'), block_id: randomUUID() }), 'block_id');
    assert.equal(await issue({ ...address('201'), consent: false }), 'consent');
  });

  it('joins once, even with two taps at the same moment, and shows in the profile', async () => {
    const both = await Promise.all([
      call(asha, 'POST', '/v1/me/memberships', address('c 201')),
      call(asha, 'POST', '/v1/me/memberships', address('202')),
    ]);
    assert.deepEqual(both.map((r) => r.statusCode).sort(), [200, 409]);

    const { memberships } = (await call(asha, 'GET', '/v1/me')).json();
    assert.equal(memberships.length, 1);
    assert.equal(memberships[0].status, 'pending');
    assert.equal(memberships[0].colony.en, 'Sushant Lok Phase 2');
    assert.equal(memberships[0].city.hi, 'गुड़गांव');
    assert.equal(memberships[0].block.en, 'Block C');
  });

  it("nobody can see or cancel another user's request", async () => {
    const { memberships } = (await call(asha, 'GET', '/v1/me')).json();
    assert.equal((await call(ravi, 'DELETE', `/v1/me/memberships/${memberships[0].id}`)).statusCode, 404);
    assert.deepEqual((await call(ravi, 'GET', '/v1/me')).json().memberships, []);
  });

  it('cancels a pending request and can join again', async () => {
    const [m] = (await call(asha, 'GET', '/v1/me')).json().memberships;
    assert.equal((await call(asha, 'DELETE', `/v1/me/memberships/${m.id}`)).statusCode, 204);
    const again = await call(asha, 'POST', '/v1/me/memberships', address('C-301'));
    assert.equal(again.statusCode, 200, again.body);
    assert.equal(again.json().unit_label, 'C-301');
  });

  it('takes a colony request, returns the same id for a repeat, and stops at 3', async () => {
    const ask = (name: string) =>
      call(ravi, 'POST', '/v1/neighbourhoods/founding-requests', {
        name,
        city: 'Test City',
        pincode: '110016',
        requester_role: 'resident',
      });
    const first = await ask('Test Colony 1');
    assert.equal(first.statusCode, 200, first.body);
    assert.equal((await ask('test colony 1')).json().id, first.json().id);
    await ask('Test Colony 2');
    await ask('Test Colony 3');
    assert.equal((await ask('Test Colony 4')).json().error.code, 'INVALID_STATE_TRANSITION');
  });
});
