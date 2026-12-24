import assert from 'node:assert/strict'
import { randomUUID, randomInt } from 'node:crypto'
import { loadEnv } from '../../../backend/src/config/env.js'
import { createContainer } from '../../../backend/src/platform/container.js'
import { buildApp } from '../../../backend/src/platform/http/app.js'
import { MemorySmsProvider } from '../../../backend/src/platform/providers/sms.js'
import { MemoryStorage } from '../../../backend/src/platform/providers/storage.js'
import { withTenantTx } from '../../../backend/src/platform/db/tx.js'
import { memberships } from '../../../backend/src/platform/db/schema.js'
import { createRequire } from 'node:module'
import { createApi } from '../src/api/client.ts'
// Run from backend/ with the local test environment and seeded migrations.
// This writes fixture rows. Refuse remote databases or non-test environments.
assert.equal(process.env.NODE_ENV, 'test')
assert.equal(process.env.APP_ENV ?? 'local', 'local')
for (const key of ['DATABASE_URL', 'REDIS_URL']) {
  const host = new URL(process.env[key]).hostname
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(host), key + ' must target a local service')
}
const c = await createContainer(loadEnv({ ...process.env, SMS_PROVIDER: 'memory' }), 'test')
const sms = new MemorySmsProvider()
c.sms = sms
const storage = new MemoryStorage()
c.storage = storage
const app = await buildApp(c)
try {
  await new Promise((resolve, reject) => {
    if (c.redis.status === 'ready') return resolve()
    c.redis.once('ready', resolve)
    c.redis.once('error', reject)
  })
  const base = await app.listen({ port: 0, host: '127.0.0.1' })
  let session = null
  const opt = {
    device: { device_id: randomUUID(), app_version: '0.1.0', platform: 'android' },
    base,
    uuid: randomUUID,
    save: async (s) => {
      session = s
    },
    expired: () => {},
  }
  const a = createApi(opt)
  assert.equal((await a.ready()).status, 'ok')
  assert.equal((await a.live()).status, 'ok')
  const phone = '9' + randomInt(100000000, 999999999)
  const otp = await a.request(phone)
  const code = sms.sent.get('+91' + phone)
  await assert.rejects(a.verify(otp.otp_session_id, code === '123456' ? '654321' : '123456'), {
    code: 'OTP_INVALID',
  })
  assert.equal(await a.verify(otp.otp_session_id, code), true)
  assert.equal((await a.me()).name, null)
  assert.equal(
    (
      await a.update({
        name: 'Test User',
        about: 'Test',
        locale: 'hi-IN',
        add_role: 'resident',
        active_mode: 'resident',
      })
    ).locale,
    'hi-IN',
  )
  const p = (await a.search('Sushant')).items[0]
  const block = (await a.blocks(p.id)).items.find((b) => b.name.en === 'Block C')
  await a.requestColony({ name: 'Test Colony', city: 'Delhi', pincode: '110016', requester_role: 'resident' })
  const join = await a.join({
    neighbourhood_id: p.id,
    block_id: block.id,
    flat_no: '201',
    role: 'tenant',
    consent: true,
  })
  assert.equal((await a.me()).memberships[0].id, join.id)
  const fresh = createApi(opt),
    last = session
  await fresh.restore(session)
  assert.notEqual(session.refresh_token, last.refresh_token)
  assert.equal((await fresh.verification()).membership_id, join.id)
  // Make two neighbours in different units eligible, as in the backend fixtures.
  const { eq } = createRequire(new URL('../../../backend/package.json', import.meta.url))('drizzle-orm')
  async function neighbour(name, flat_no, admin_roles) {
    const api = createApi({
      ...opt,
      device: { ...opt.device, device_id: randomUUID() },
      save: async () => {},
    })
    const phone = '9' + randomInt(100000000, 999999999)
    const ticket = await api.request(phone)
    await api.verify(ticket.otp_session_id, sms.sent.get('+91' + phone))
    const user = await api.update({ name, active_mode: 'resident', add_role: 'resident' })
    const member = await api.join({
      neighbourhood_id: p.id,
      block_id: block.id,
      flat_no,
      role: 'owner',
      consent: true,
    })
    await withTenantTx(c.db, { userId: user.id, nbhdIds: [] }, (tx) =>
      tx
        .update(memberships)
        .set({
          status: 'verified',
          verificationMethod: 'founding',
          verifiedAt: new Date(Date.now() - 40 * 86400000),
          adminRoles: admin_roles,
        })
        .where(eq(memberships.id, member.id)),
    )
    await api.refresh()
    return { api, id: member.id }
  }
  const n1 = await neighbour('Anita Test', '102', ['secretary'])
  const n2 = await neighbour('Rohit Test', '101', [])
  assert.equal((await fresh.choose(join.id, { method: 'rwa_approval' })).method, 'rwa_approval')
  const bytes = new TextEncoder().encode('%PDF-1.4 mock').buffer
  const submitted = await fresh.submitProof(
    join.id,
    'rent_agreement',
    { bytes, type: 'application/pdf' },
    async (url, file) => {
      const dest = new URL(url)
      assert.equal(dest.hostname, 'storage.test')
      storage.put('documents', dest.pathname.slice('/documents/'.length), {
        size: file.bytes.byteLength,
        contentType: file.type,
      })
      return 200
    },
  )
  assert.equal(submitted.document.status, 'submitted')
  await fresh.cancel(join.id)
  assert.equal((await fresh.me()).memberships.filter((m) => m.status === 'pending').length, 0)
  assert.equal((await fresh.update({ active_mode: 'worker', add_role: 'worker' })).active_mode, 'worker')
  const second = createApi({
    ...opt,
    device: { ...opt.device, device_id: randomUUID() },
    save: async () => {},
  })
  // Respect the API's resend cooldown before exercising a second device.
  await new Promise((resolve) => setTimeout(resolve, (otp.resend_after_s + 1) * 1000))
  const again = await second.request(phone)
  assert.equal(await second.verify(again.otp_session_id, sms.sent.get('+91' + phone)), false)
  const devices = (await fresh.sessions()).items
  assert.equal(devices.length, 2)
  await fresh.revoke(devices.find((s) => !s.current).id)
  await assert.rejects(second.me(), { code: 'TOKEN_INVALID' })
  await fresh.update({ active_mode: 'resident' })
  const next = await fresh.join({
    neighbourhood_id: p.id,
    block_id: block.id,
    flat_no: '202',
    role: 'tenant',
    consent: true,
  })
  assert.equal((await fresh.choose(next.id, { method: 'vouch' })).method, 'vouch')
  assert.ok((await fresh.neighbours('Anita')).items.some((m) => m.id === n1.id))
  const sent = await fresh.requestVouches([n1.id, n2.id])
  assert.equal(sent.vouches.items.length, 2)
  assert.ok((await n1.api.incoming()).items.some((m) => m.membership_id === next.id))
  assert.equal((await n1.api.vouchCard(next.id)).can_vouch, true)
  assert.equal((await n1.api.answer(next.id, 'no')).vouch_count, 0)
  assert.equal((await n1.api.answer(next.id, 'yes')).vouch_count, 1)
  assert.equal((await fresh.verification()).vouches.confirmed, 1)
  assert.equal((await n2.api.answer(next.id, 'yes')).status, 'verified')
  assert.equal((await fresh.verification()).status, 'verified')
  await fresh.refresh()
  assert.equal((await fresh.me()).memberships[0].status, 'verified')
  assert.equal((await n2.api.vouchCard(next.id)).can_vouch, false)
  await fresh.logout(true)
  assert.equal(session, null)
  console.log('Mobile client passed all 21 endpoints and both health checks')
} finally {
  await app.close()
  await c.close()
}
