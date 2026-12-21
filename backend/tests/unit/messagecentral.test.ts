import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { Redis } from 'ioredis';
import { pino } from 'pino';
import { loadEnv } from '@/config/env.js';
import { IdentityService } from '@/modules/identity/service.js';
import type { Container } from '@/platform/container.js';
import { MessageCentralError, MessageCentralSmsProvider } from '@/platform/providers/messagecentral.js';
import type { OtpCheck, SmsProvider } from '@/platform/providers/sms.js';

const silent = pino({ level: 'silent' });

/** A fake Message Central on localhost, so tests never send a real SMS or need a real token. */
describe('MessageCentralSmsProvider', () => {
  let server: http.Server;
  let baseUrl = '';
  let seen: { method?: string; path?: string; query?: Record<string, string>; token?: unknown } = {};
  let reply: { status: number; body: unknown; delayMs?: number } = { status: 200, body: {} };

  before(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      seen = {
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        token: req.headers.authtoken,
      };
      setTimeout(() => res.writeHead(reply.status).end(JSON.stringify(reply.body)), reply.delayMs ?? 0);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));

  const provider = (timeoutMs = 2_000) =>
    new MessageCentralSmsProvider({ authToken: 'test-token', countryCode: '91', baseUrl, timeoutMs }, silent);
  const send = (timeoutMs?: number) =>
    provider(timeoutMs).sendOtp({ to: '+919812345678', code: '111111', channel: 'sms' });

  it('asks for a 6-digit SMS code and returns the verification id', async () => {
    reply = {
      status: 200,
      body: {
        responseCode: 200,
        message: 'SUCCESS',
        data: { verificationId: 2949, responseCode: '200', errorMessage: null, timeout: '60' },
      },
    };
    assert.deepEqual(await send(), { verificationId: '2949', resendAfterS: 60 });
    assert.deepEqual(seen, {
      method: 'POST',
      path: '/verification/v3/send',
      query: { countryCode: '91', flowType: 'SMS', mobileNumber: '9812345678', otpLength: '6' },
      token: 'test-token',
    });
  });

  it('fails on a bad token without leaking the token or the phone', async () => {
    reply = { status: 401, body: { responseCode: 401, message: 'Token is invalid for 9812345678' } };
    await assert.rejects(send(), (err) => {
      assert.ok(err instanceof MessageCentralError);
      assert.equal(err.code, 401);
      assert.doesNotMatch(err.message, /test-token|9812345678/);
      return true;
    });
  });

  it('fails when a 200 carries an inner error code', async () => {
    reply = { status: 200, body: { responseCode: 200, data: { responseCode: '800', verificationId: '1' } } };
    await assert.rejects(send(), /800/);
  });

  it('gives up after the timeout', async () => {
    reply = { status: 200, body: {}, delayMs: 500 };
    await assert.rejects(send(100), /timed out/);
  });

  const cases: [string, number, unknown, OtpCheck][] = [
    [
      'right code',
      200,
      { responseCode: 200, data: { responseCode: '200', verificationStatus: 'VERIFICATION_COMPLETED' } },
      'ok',
    ],
    ['wrong code', 400, { responseCode: 702, message: 'WRONG_OTP_PROVIDED', data: null }, 'wrong'],
    ['already verified', 400, { responseCode: 703, data: null }, 'expired'],
    ['expired', 400, { responseCode: 705, data: null }, 'expired'],
    ['unknown id', 400, { responseCode: 505, data: null }, 'expired'],
  ];
  for (const [name, status, body, expected] of cases) {
    it(`check: ${name} → ${expected}`, async () => {
      reply = { status, body };
      assert.equal(await provider().checkOtp('2949', '482913'), expected);
      assert.deepEqual(seen.query, { verificationId: '2949', code: '482913' });
      assert.equal(seen.path, '/verification/v3/validateOtp');
    });
  }

  it('check: a 200 without VERIFICATION_COMPLETED is not a success', async () => {
    reply = { status: 200, body: { responseCode: 200, data: { verificationStatus: 'PENDING' } } };
    await assert.rejects(provider().checkOtp('1', '482913'), MessageCentralError);
  });
});

/** Just the Redis commands OtpStore uses. */
function fakeRedis() {
  const hashes = new Map<string, Record<string, string>>();
  const strings = new Map<string, string>();
  const ttls = new Map<string, number>();
  const ops = {
    get: (key: string) => strings.get(key) ?? null,
    ttl: (key: string) => ttls.get(key) ?? -2,
    set: (key: string, v: string, _ex: string, s: number) => (strings.set(key, v), ttls.set(key, s), 'OK'),
    incr: () => 1,
    expire: () => 1,
    del: (key: string) => (hashes.delete(key) || strings.delete(key) ? 1 : 0),
    hset: (key: string, v: Record<string, unknown>) => {
      const next = Object.fromEntries(Object.entries(v).map(([f, x]) => [f, String(x)]));
      hashes.set(key, { ...hashes.get(key), ...next });
      return 1;
    },
    hdel: (key: string, f: string) => (delete hashes.get(key)?.[f], 1),
    hgetall: (key: string) => ({ ...hashes.get(key) }),
    hincrby: (key: string, f: string, n: number) => {
      const h = hashes.get(key) ?? {};
      h[f] = String(Number(h[f] ?? 0) + n);
      hashes.set(key, h);
      return Number(h[f]);
    },
  };
  type Fn = (...args: unknown[]) => unknown;
  const table = ops as unknown as Record<string, Fn>;
  const redis: Record<string, Fn> = {};
  for (const [name, fn] of Object.entries(table)) redis[name] = async (...a) => fn(...a);
  redis.multi = () => {
    const out: [null, unknown][] = [];
    const chain: Record<string, Fn> = { exec: async () => out };
    for (const [name, fn] of Object.entries(table))
      chain[name] = (...a) => (out.push([null, fn(...a)]), chain);
    return chain;
  };
  return redis as unknown as Redis;
}

describe('login when the vendor owns the code', () => {
  let checks: string[] = [];
  let ownCode = '';
  let service: IdentityService;

  beforeEach(() => {
    checks = [];
    const sms: SmsProvider = {
      sendOtp: async (m) => {
        ownCode = m.code;
        return { verificationId: 'v1', resendAfterS: 60 };
      },
      // Like the real vendor: a code can be verified only once.
      checkOtp: async (_id, code) => {
        checks.push(code);
        if (code !== '482913') return 'wrong';
        return checks.filter((x) => x === code).length === 1 ? 'ok' : 'expired';
      },
    };
    const query = { from: () => query, where: () => query, limit: async () => [{ status: 'banned' }] };
    service = new IdentityService({
      env: { PHONE_HASH_PEPPER: 'p'.repeat(32), OTP_HMAC_SECRET: 's'.repeat(32) },
      log: silent,
      redis: fakeRedis(),
      db: { select: () => query },
      pii: { encrypt: () => Buffer.from('x') },
      sms,
    } as unknown as Container);
  });

  const request = () =>
    service.requestOtp({ phone: '9812345678', country_code: 'IN', channel: 'sms' }, { ip: '1.1.1.1' });
  const verify = (sid: string, code: string) =>
    service.verifyOtp(
      {
        otp_session_id: sid,
        code,
        device: { device_id: 'd', platform: 'android', app_version: '1.0.0' },
      } as Parameters<IdentityService['verifyOtp']>[0],
      { ip: '1.1.1.1' },
    );

  it('uses the longer resend wait of the vendor', async () => {
    assert.equal((await request()).resend_after_s, 60);
    await assert.rejects(request(), { code: 'RATE_LIMITED' });
  });

  it('counts wrong codes, and never accepts the unused local code', async () => {
    const { otp_session_id } = await request();
    const wrong = ownCode === '482913' ? '000000' : ownCode;
    await assert.rejects(verify(otp_session_id, wrong), { code: 'OTP_INVALID' });
    for (let i = 0; i < 4; i++)
      await assert.rejects(verify(otp_session_id, '000000'), { code: 'OTP_INVALID' });
    await assert.rejects(verify(otp_session_id, '482913'), { code: 'OTP_EXPIRED' });
  });

  it('passes the code step when the vendor accepts it', async () => {
    const { otp_session_id } = await request();
    // The fake user is banned, so reaching USER_RESTRICTED proves the code was accepted.
    await assert.rejects(verify(otp_session_id, '482913'), { code: 'USER_RESTRICTED' });
    assert.deepEqual(checks, ['482913']);
  });
});

describe('env: messagecentral', () => {
  const base = {
    DATABASE_URL: 'postgres://x',
    SQS_DEFAULT_QUEUE_URL: 'q',
    SQS_SOS_QUEUE_URL: 'q',
    JWT_PRIVATE_KEY: 'k',
    JWT_PUBLIC_KEY: 'k',
    PHONE_HASH_PEPPER: 'p'.repeat(32),
    OTP_HMAC_SECRET: 's'.repeat(32),
    PII_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
    SMS_PROVIDER: 'messagecentral',
  };

  it('needs the token, and an empty value counts as missing', () => {
    assert.throws(() => loadEnv({ ...base, MESSAGECENTRAL_AUTH_TOKEN: '' }), /MESSAGECENTRAL_AUTH_TOKEN/);
  });

  it('loads with the token, and is refused in prod', () => {
    const ok = { ...base, MESSAGECENTRAL_AUTH_TOKEN: 't', MSG91_AUTH_KEY: '' };
    assert.equal(loadEnv(ok).MESSAGECENTRAL_COUNTRY_CODE, '91');
    assert.throws(() => loadEnv({ ...ok, APP_ENV: 'prod', NODE_ENV: 'production' }), /SMS_PROVIDER/);
  });
});
