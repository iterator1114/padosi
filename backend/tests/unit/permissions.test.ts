import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { pino } from 'pino';
import { loadEnv } from '@/config/env.js';
import type { Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { TokenService } from '@/platform/security/tokens.js';

/**
 * Permission matrix, first column (BE-11): someone who is not signed in. Every route needs a login
 * except the few listed here, and the route list comes from the API docs, so a new route is
 * covered without touching this test.
 */
const PUBLIC = [
  'GET /v1/config',
  'GET /v1/invites/{code}',
  'GET /v1/legal/{page}',
  'POST /v1/auth/otp/request',
  'POST /v1/auth/otp/verify',
  'POST /v1/auth/token/refresh',
  // SMS vendors' delivery reports: checked with SMS_WEBHOOK_KEY instead of a login.
  'POST /v1/webhooks/sms/{vendor}',
];

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

async function app() {
  const env = loadEnv({
    NODE_ENV: 'test',
    APP_ENV: 'local',
    DATABASE_URL: 'postgres://unused',
    SQS_DEFAULT_QUEUE_URL: 'q',
    SQS_SOS_QUEUE_URL: 'q',
    JWT_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    JWT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    PHONE_HASH_PEPPER: 'p'.repeat(32),
    OTP_HMAC_SECRET: 'o'.repeat(32),
    PII_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  });
  const chain = { incr: () => chain, expire: () => chain, exec: async () => [[null, 1]] };
  return buildApp({
    env,
    log: pino({ level: 'silent' }),
    redis: { exists: async () => 0, multi: () => chain },
    tokens: await TokenService.create(env),
  } as unknown as Container);
}

type Spec = { paths: Record<string, Record<string, { security?: unknown[] }>> };

describe('permission matrix: signed out (BE-11)', () => {
  it('every route needs a login, except the public list', async () => {
    const a = await app();
    const spec = (await a.inject('/docs/json')).json<Spec>();
    const routes = Object.entries(spec.paths)
      .filter(([p]) => p.startsWith('/v1/'))
      .flatMap(([p, ms]) =>
        Object.entries(ms).map(([m, op]) => ({ name: `${m.toUpperCase()} ${p}`, p, m, op })),
      );
    assert.ok(routes.length > 100);

    const open = routes.filter((r) => !r.op.security?.length).map((r) => r.name);
    assert.deepEqual(open.sort(), [...PUBLIC].sort(), 'public routes changed: update PUBLIC on purpose');

    for (const r of routes.filter((x) => !PUBLIC.includes(x.name))) {
      const url = r.p.replace(/\{[^}]+\}/g, randomUUID());
      for (const authorization of [undefined, 'Bearer not-a-token']) {
        const res = await a.inject({
          method: r.m.toUpperCase() as 'GET',
          url,
          payload: r.m === 'get' || r.m === 'delete' ? undefined : {},
          headers: { 'idempotency-key': randomUUID(), ...(authorization ? { authorization } : {}) },
        });
        assert.equal(res.statusCode, 401, `${r.name} without a valid token: ${res.body}`);
        assert.equal(res.json().error.code, 'TOKEN_INVALID', r.name);
      }
    }
    await a.close();
  });
});
