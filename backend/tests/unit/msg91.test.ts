import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { pino } from 'pino';
import { loadEnv } from '@/config/env.js';
import { Msg91Error, Msg91SmsProvider } from '@/platform/providers/msg91.js';

/** A fake MSG91 on localhost, so tests never send a real SMS or need a real key. */
interface Seen {
  method?: string;
  url?: string;
  authkey?: string;
  body?: Record<string, unknown>;
}

describe('Msg91SmsProvider', () => {
  let server: http.Server;
  let baseUrl = '';
  let seen: Seen = {};
  let reply: { status: number; body: string; delayMs?: number } = { status: 200, body: '' };

  before(async () => {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => (raw += c.toString()));
      req.on('end', () => {
        seen = {
          method: req.method,
          url: req.url,
          authkey: req.headers.authkey as string,
          body: JSON.parse(raw) as Record<string, unknown>,
        };
        setTimeout(
          () => res.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body),
          reply.delayMs ?? 0,
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v5`;
  });

  after(() => new Promise<void>((r) => server.close(() => r())));

  beforeEach(() => {
    seen = {};
    reply = { status: 200, body: JSON.stringify({ type: 'success', message: 'req-123' }) };
  });

  const provider = (timeoutMs = 2_000) =>
    new Msg91SmsProvider(
      { authKey: 'test-key', templateId: 'tpl-1', otpVar: 'otp', baseUrl, timeoutMs },
      pino({ level: 'silent' }),
    );

  it('posts the template, number without + and the code under the template variable', async () => {
    await provider().sendOtp({ to: '+919812345678', code: '482913', channel: 'sms' });
    assert.equal(seen.method, 'POST');
    assert.equal(seen.url, '/api/v5/flow');
    assert.equal(seen.authkey, 'test-key');
    assert.deepEqual(seen.body, {
      template_id: 'tpl-1',
      short_url: '0',
      recipients: [{ mobiles: '919812345678', otp: '482913' }],
    });
  });

  it('fails when MSG91 answers type=error, without leaking the key', async () => {
    reply = { status: 200, body: JSON.stringify({ type: 'error', message: 'IP not whitelisted' }) };
    await assert.rejects(provider().sendOtp({ to: '+919812345678', code: '1', channel: 'sms' }), (err) => {
      assert.ok(err instanceof Msg91Error);
      assert.match(err.message, /IP not whitelisted/);
      assert.doesNotMatch(err.message, /test-key/);
      return true;
    });
  });

  it('fails on a non-2xx status', async () => {
    reply = { status: 401, body: 'unauthorised' };
    await assert.rejects(provider().sendOtp({ to: '+919812345678', code: '1', channel: 'sms' }), /HTTP 401/);
  });

  it('gives up after the timeout', async () => {
    reply = { status: 200, body: '{}', delayMs: 500 };
    await assert.rejects(
      provider(100).sendOtp({ to: '+919812345678', code: '1', channel: 'sms' }),
      /timed out/,
    );
  });
});

describe('env: msg91', () => {
  const base = {
    DATABASE_URL: 'postgres://x',
    SQS_DEFAULT_QUEUE_URL: 'q',
    SQS_SOS_QUEUE_URL: 'q',
    JWT_PRIVATE_KEY: 'k',
    JWT_PUBLIC_KEY: 'k',
    PHONE_HASH_PEPPER: 'p'.repeat(32),
    OTP_HMAC_SECRET: 's'.repeat(32),
    PII_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
  };

  it('requires the key and template id when SMS_PROVIDER=msg91', () => {
    assert.throws(
      () => loadEnv({ ...base, SMS_PROVIDER: 'msg91' }),
      /MSG91_AUTH_KEY[\s\S]*MSG91_OTP_TEMPLATE_ID/,
    );
  });

  it('loads with both set', () => {
    const env = loadEnv({ ...base, SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'k', MSG91_OTP_TEMPLATE_ID: 't' });
    assert.equal(env.MSG91_OTP_VAR, 'otp');
    assert.equal(env.MSG91_BASE_URL, 'https://control.msg91.com/api/v5');
  });
});
