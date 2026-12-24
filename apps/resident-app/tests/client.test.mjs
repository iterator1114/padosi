import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApi, apiBase, apiTarget, indianPhone, vouchId, maxProofSize } from '../src/api/client.ts'

const base = 'https://example.invalid'
const device = { device_id: randomUUID(), platform: 'android', app_version: '0.1.0' }
const response = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status })
const failure = (code) => response({ error: { code } }, 401)
const tokens = (n) => ({ access_token: 'access-' + n, refresh_token: 'refresh-' + n, expires_in: 900 })
const stored = { refresh_token: 'original', rotationKey: randomUUID() }
function harness(handler) {
  const calls = [],
    saved = []
  let expirations = 0
  const api = createApi({
    base,
    device,
    uuid: randomUUID,
    save: async (s) => {
      saved.push(s)
    },
    expired: () => expirations++,
    fetcher: async (url, opts) => {
      const call = {
        path: url.slice(base.length),
        method: opts.method,
        headers: opts.headers,
        body: opts.body && JSON.parse(opts.body),
      }
      calls.push(call)
      return handler(call)
    },
  })
  return { api, calls, saved, expired: () => expirations }
}

test('Render is the default, explicit overrides win and an empty value keeps the demo offline', () => {
  assert.equal(apiBase(apiTarget(undefined), false), 'https://padosi-api-dev.onrender.com')
  assert.equal(apiBase(apiTarget(' https://example.invalid/v1 '), false), base)
  assert.equal(apiTarget(''), '')
  assert.equal(apiTarget('   '), '')
})

test('base URLs support development and strip duplicate v1 prefixes', () => {
  assert.equal(apiBase('https://example.invalid/v1/', false), base)
  assert.equal(apiBase('http://10.0.2.2:3000/', true), 'http://10.0.2.2:3000')
  for (const value of [
    'http://localhost:3000',
    'http://example.invalid',
    'https://user:pass@example.invalid',
    'https://example.invalid?q=x',
  ])
    assert.throws(() => apiBase(value, false))
})
test('Indian phone inputs normalize to ten digits', () => {
  for (const n of ['+91-98765 43210', '919876543210', '09876543210', '9876543210'])
    assert.equal(indianPhone(n), '9876543210')
  for (const n of ['abcdefghij', '1234567890', '9876', '+44 9876543210']) assert.equal(indianPhone(n), null)
})
test('a dropped OTP response reuses its original idempotency key and never sends a bearer', async () => {
  const { api, calls } = harness(() => {
    if (calls.length === 1) throw new TypeError('network')
    return response({ otp_session_id: 'session', resend_after_s: 30 })
  })
  assert.equal((await api.request('9876543210')).resend_after_s, 30)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], calls[1])
  assert.ok(calls[0].headers['Idempotency-Key'])
  assert.equal(calls[0].headers.Authorization, undefined)
  assert.deepEqual(calls[0].body, { phone: '9876543210', country_code: 'IN', channel: 'sms' })
})
test('incorrect code exposes attempts left and never creates a session', async () => {
  const { api, calls, saved } = harness(() =>
    response({ error: { code: 'OTP_INVALID', details: { attempts_left: 4 } } }, 401),
  )
  await assert.rejects(api.verify('sid', '123456'), { code: 'OTP_INVALID', details: { attempts_left: 4 } })
  assert.deepEqual(calls[0].body, { device, otp_session_id: 'sid', code: '123456' })
  assert.equal(saved.length, 0)
  assert.equal(calls.length, 1)
})
test('simultaneous expired reads and writes rotate once and preserve the original request key', async () => {
  let n = 0
  const { api, calls, saved } = harness(async (c) => {
    if (c.path.endsWith('refresh')) return response(tokens(++n))
    if (c.headers.Authorization === 'Bearer access-1') return failure('TOKEN_EXPIRED')
    assert.equal(c.headers.Authorization, 'Bearer access-2')
    return response({ name: 'Demo' })
  })
  await api.restore(stored)
  assert.equal(calls[0].headers['Idempotency-Key'], stored.rotationKey)
  await Promise.all([api.me(), api.update({ locale: 'hi-IN' }), api.me()])
  assert.equal(n, 2)
  const writes = calls.filter((c) => c.method === 'PATCH')
  assert.equal(writes.length, 2)
  assert.equal(writes[0].headers['Idempotency-Key'], writes[1].headers['Idempotency-Key'])
  assert.equal(
    calls.find((c) => c.body?.refresh_token === 'refresh-1').headers['Idempotency-Key'],
    saved[0].rotationKey,
  )
  assert.equal(saved.at(-1).refresh_token, 'refresh-2')
  assert.equal(saved.at(-1).access_token, undefined)
})
test('invalid refresh clears storage and protected requests stay local', async () => {
  const { api, calls, saved, expired } = harness(() => failure('TOKEN_INVALID'))
  await assert.rejects(api.restore(stored), { code: 'TOKEN_INVALID' })
  await assert.rejects(api.me(), { code: 'TOKEN_INVALID' })
  assert.deepEqual(saved, [null])
  assert.equal(expired(), 1)
  assert.equal(calls.length, 1)
})
test('search encodes input, join omits missing block and 204 actions handle empty bodies', async () => {
  const { api, calls, saved } = harness((c) =>
    c.path.endsWith('refresh')
      ? response(tokens(1))
      : c.method === 'DELETE' || c.path.endsWith('logout')
        ? response(null, 204)
        : response({ items: [] }),
  )
  await api.restore(stored)
  const q = 'सेक्टर 12 & A'
  await api.search(q)
  assert.equal(calls.at(-1).path, '/v1/places/search?q=' + encodeURIComponent(q))
  await api.join({ neighbourhood_id: 'id', flat_no: '123', role: 'owner', consent: true })
  assert.equal('block_id' in calls.at(-1).body, false)
  await api.cancel('one')
  assert.equal(calls.at(-1).path, '/v1/me/memberships/one')
  await api.revoke('two')
  assert.equal(calls.at(-1).path, '/v1/me/sessions/two')
  await api.logout(true)
  assert.deepEqual(calls.at(-1).body, { all_devices: true })
  assert.equal(saved.at(-1), null)
})

test('shared requests accept only a vouch link with a single membership UUID', () => {
  const id = randomUUID()
  assert.equal(vouchId('padosi://vouch/' + id), id)
  for (const link of [
    'padosi://vouch/abc',
    'padosi://vouch/' + id + '?answer=yes',
    'https://example.com/vouch/' + id,
    'padosi://other/' + id,
  ])
    assert.equal(vouchId(link), undefined)
})

const proof = { bytes: new Uint8Array([1, 2, 3]).buffer, type: 'image/jpeg' }
const signed = (n, changes = {}) =>
  response({
    upload_id: 'link-' + n,
    upload_url: 'https://storage.test/' + n,
    method: 'PUT',
    headers: { 'Content-Type': proof.type },
    expires_at: new Date(Date.now() + 300000).toISOString(),
    ...changes,
  })
test('document PUT retries the same URL on disconnect and obtains a new URL on 403', async () => {
  let links = 0
  const { api, calls } = harness(({ path }) => {
    if (path.endsWith('/refresh')) return response(tokens(1))
    if (path.endsWith('/uploads')) return signed(++links)
    return response({ status: 'pending' })
  })
  await api.restore(stored)
  const seen = []
  await api.submitProof('member', 'electricity_bill', proof, async (url, file) => {
    seen.push(url)
    assert.equal(file, proof)
    if (seen.length === 1) throw new Error('offline')
    return seen.length === 2 ? 403 : 200
  })
  assert.deepEqual(seen, ['https://storage.test/1', 'https://storage.test/1', 'https://storage.test/2'])
  assert.deepEqual(calls[1].body, { purpose: 'verification_document', content_type: 'image/jpeg', size: 3 })
  assert.equal(calls.at(-1).path, '/v1/me/memberships/member/verification')
  assert.deepEqual(calls.at(-1).body, {
    method: 'document',
    doc_type: 'electricity_bill',
    upload_id: 'link-2',
  })
  assert.notEqual(calls[1].headers['Idempotency-Key'], calls[2].headers['Idempotency-Key'])
})
test('invalid file, expired link, insecure storage and failed PUT never attach proof', async () => {
  let opts = {}
  const { api, calls } = harness(({ path }) =>
    path.endsWith('/refresh') ? response(tokens(1)) : signed(1, opts),
  )
  await api.restore(stored)
  const upload = (file, put = () => assert.fail('unexpected PUT')) =>
    api.submitProof('m', 'rent_agreement', file, put)
  for (const file of [
    { ...proof, type: 'image/gif' },
    { ...proof, bytes: new ArrayBuffer(0) },
    { ...proof, bytes: new ArrayBuffer(maxProofSize + 1) },
  ])
    await assert.rejects(upload(file), { code: 'BAD_PROOF' })
  assert.equal(calls.length, 1)
  for (const bad of [
    { upload_url: 'http://storage.test/' },
    { expires_at: new Date(0).toISOString() },
    { headers: { 'Content-Type': 'image/png' } },
  ]) {
    opts = bad
    await assert.rejects(upload(proof), { code: 'UPLOAD_FAILED' })
  }
  opts = {}
  await assert.rejects(
    upload(proof, async () => 500),
    { code: 'UPLOAD_FAILED' },
  )
  await assert.rejects(
    upload(proof, async () => {
      throw Error('offline')
    }),
    { code: 'NETWORK' },
  )
  assert.ok(calls.slice(1).every((x) => x.path === '/v1/uploads'))
})
test('vouch answers reuse the original key across a token refresh', async () => {
  let i = 0
  const { api, calls } = harness(({ path }) =>
    path.endsWith('/refresh')
      ? response(tokens(++i))
      : i === 1
        ? failure('TOKEN_EXPIRED')
        : response({ status: 'verified' }),
  )
  await api.restore(stored)
  assert.equal((await api.answer('a/b', 'yes')).status, 'verified')
  const attempts = calls.filter((c) => c.path === '/v1/memberships/a%2Fb/vouch')
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0].body, { answer: 'yes' })
  assert.equal(attempts[0].headers['Idempotency-Key'], attempts[1].headers['Idempotency-Key'])
})
