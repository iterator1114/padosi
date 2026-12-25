import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { pino } from 'pino';
import { loadEnv } from '@/config/env.js';
import type { Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { TokenService } from '@/platform/security/tokens.js';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

async function appWith(extra: Record<string, string>) {
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://unused',
    SQS_DEFAULT_QUEUE_URL: 'q',
    SQS_SOS_QUEUE_URL: 'q',
    JWT_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    JWT_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    PHONE_HASH_PEPPER: 'p'.repeat(32),
    OTP_HMAC_SECRET: 'o'.repeat(32),
    PII_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    ...extra,
  });
  const chain = { incr: () => chain, expire: () => chain, exec: async () => [[null, 1]] };
  return buildApp({
    env,
    log: pino({ level: 'silent' }),
    redis: { exists: async () => 0, multi: () => chain },
    tokens: await TokenService.create(env),
  } as unknown as Container);
}

interface Operation {
  tags?: string[];
  summary?: string;
  description?: string;
  security?: unknown[];
  parameters?: { name: string; in: string }[];
  requestBody?: { content: Record<string, { schema: { required?: string[] } }> };
  responses: Record<string, { description: string }>;
}
interface Spec {
  openapi: string;
  paths: Record<string, Record<string, Operation>>;
}

describe('api docs', () => {
  it('local: open, and every /v1 route is documented', async () => {
    const app = await appWith({ APP_ENV: 'local' });
    assert.equal((await app.inject('/docs/')).statusCode, 200);
    const spec = (await app.inject('/docs/json')).json<Spec>();
    assert.equal(spec.openapi, '3.1.0');

    const ops = Object.entries(spec.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, op]) => ({ name: `${method} ${path}`, path, op })),
    );
    const v1 = ops.filter((o) => o.path.startsWith('/v1/'));
    assert.equal(v1.length, 120);
    for (const { name, op } of v1) {
      assert.ok(op.tags?.length && op.summary && op.description, `${name} needs tags, summary, description`);
      assert.ok(
        Object.keys(op.responses).some((s) => s.startsWith('2')),
        `${name} needs a success response`,
      );
    }
    assert.ok(!ops.some((o) => o.path.startsWith('/docs')), 'docs must not list themselves');
    await app.close();
  });

  it('takes login, idempotency and errors from the route config', async () => {
    const app = await appWith({ APP_ENV: 'local' });
    const { paths } = (await app.inject('/docs/json')).json<Spec>();
    const verify = paths['/v1/auth/otp/verify']!.post!;
    assert.deepEqual(verify.security, []);
    assert.ok(verify.parameters?.some((p) => p.name === 'Idempotency-Key' && p.in === 'header'));
    assert.deepEqual(verify.requestBody?.content['application/json']?.schema.required, [
      'otp_session_id',
      'code',
      'device',
    ]);
    assert.match(verify.responses['401']!.description, /OTP_INVALID, OTP_EXPIRED/);
    const me = paths['/v1/me']!.get!;
    assert.deepEqual(me.security, [{ bearerAuth: [] }]);
    assert.match(me.responses['401']!.description, /TOKEN_EXPIRED/);
    await app.close();
  });

  it('dev: off without a password, asks for it when set', async () => {
    const off = await appWith({ APP_ENV: 'dev' });
    assert.equal((await off.inject('/docs/json')).statusCode, 404);
    await off.close();

    const app = await appWith({ APP_ENV: 'dev', DOCS_PASSWORD: 'correct-horse-1' });
    const get = (url: string, cred?: string) =>
      app.inject({
        url,
        headers: cred ? { authorization: `Basic ${Buffer.from(cred).toString('base64')}` } : {},
      });
    for (const url of ['/docs', '/docs/', '/docs/json', '/docs/yaml', '/docs/static/swagger-ui.css']) {
      assert.equal((await get(url)).statusCode, 401, url);
      assert.equal((await get(url, 'padosi:wrong')).statusCode, 401, url);
    }
    assert.match(String((await get('/docs/json')).headers['www-authenticate']), /^Basic/);
    assert.equal((await get('/docs/json', 'padosi:correct-horse-1')).statusCode, 200);
    await app.close();
  });

  it('prod: always off', async () => {
    const app = await appWith({
      APP_ENV: 'prod',
      NODE_ENV: 'production',
      DOCS_PASSWORD: 'correct-horse-1',
      SMS_PROVIDER: 'msg91',
      PUSH_PROVIDER: 'expo',
      MSG91_AUTH_KEY: 'k',
      MSG91_OTP_TEMPLATE_ID: 't',
    });
    assert.equal((await app.inject('/docs/')).statusCode, 404);
    assert.equal((await app.inject('/docs/json')).statusCode, 404);
    await app.close();
  });
});
