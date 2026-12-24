import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { pino } from 'pino';
import { loadEnv } from '@/config/env.js';
import type { Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { MemorySmsProvider } from '@/platform/providers/sms.js';
import { PiiCipher } from '@/platform/security/crypto.js';
import { TokenService } from '@/platform/security/tokens.js';

const pem = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    JWT_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    JWT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
};

/** HTTP behaviour that needs no database: routing, auth guard, error envelope, health. */
describe('http app', () => {
  let app: FastifyInstance;

  before(async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      CORS_ORIGINS: 'http://localhost:8081',
      LOG_LEVEL: 'silent',
      DATABASE_URL: 'postgres://unused',
      SQS_DEFAULT_QUEUE_URL: 'http://unused/default',
      SQS_SOS_QUEUE_URL: 'http://unused/sos',
      ...pem(),
      PHONE_HASH_PEPPER: 'p'.repeat(32),
      OTP_HMAC_SECRET: 'o'.repeat(32),
      PII_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      SMS_PROVIDER: 'memory',
    });
    const fakeRedis = {
      exists: async () => 0,
      ping: async () => 'PONG',
      multi: () => {
        const chain = { incr: () => chain, expire: () => chain, exec: async () => [[null, 1]] };
        return chain;
      },
    };
    const c = {
      env,
      log: pino({ level: 'silent' }),
      pool: { query: async () => ({ rows: [] }) },
      db: {},
      redis: fakeRedis,
      queue: {},
      tokens: await TokenService.create(env),
      pii: new PiiCipher(env.PII_ENCRYPTION_KEY),
      sms: new MemorySmsProvider(),
      storage: null,
      close: async () => undefined,
    } as unknown as Container;
    app = await buildApp(c);
  });

  after(() => app.close());

  it('allows profile and membership writes only for configured browser origins', async () => {
    const preflight = (origin: string, method: string) =>
      app.inject({
        method: 'OPTIONS',
        url: '/v1/me',
        headers: {
          origin,
          'access-control-request-method': method,
          'access-control-request-headers': 'authorization,content-type,idempotency-key',
        },
      });
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const origin = 'http://localhost:8081';
      const ok = await preflight(origin, method);
      assert.equal(ok.statusCode, 204);
      assert.equal(ok.headers['access-control-allow-origin'], origin);
      assert.ok(String(ok.headers['access-control-allow-methods']).includes(method));
      const other = await preflight('https://example.invalid', method);
      assert.equal(other.headers['access-control-allow-origin'], undefined);
    }
  });

  it('liveness is public', async () => {
    const res = await app.inject({ method: 'GET', url: '/health/live' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: 'ok' });
  });

  it('protected routes need a token, with the standard error envelope', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/me' });
    assert.equal(res.statusCode, 401);
    const body = res.json();
    assert.equal(body.error.code, 'TOKEN_INVALID');
    assert.equal(body.error.request_id, res.headers['x-request-id']);
  });

  it('rejects a token signed by another key', async () => {
    const other = await TokenService.create({ ...pem(), JWT_ISSUER: 'padosi' });
    const forged = await other.signAccess({ sub: 'u', sid: 's', ver: 1, nbhd: [] });
    const res = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: { authorization: `Bearer ${forged}` },
    });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, 'TOKEN_INVALID');
  });

  it('writes need an Idempotency-Key before anything else runs', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      payload: { phone: '9812345678', country_code: 'IN' },
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'VALIDATION_FAILED');
  });

  it('unknown routes return NOT_FOUND', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/nope' });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error.code, 'NOT_FOUND');
  });

  it('honours a request id from the load balancer', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': 'lb-req-123456' },
    });
    assert.equal(res.headers['x-request-id'], 'lb-req-123456');
  });
});
