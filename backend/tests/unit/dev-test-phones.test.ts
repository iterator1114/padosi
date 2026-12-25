import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadEnv } from '@/config/env.js';

describe('env: demo test numbers (BE-18)', () => {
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

  it('reads a comma list; empty values mean off', () => {
    const env = loadEnv({ ...base, DEV_TEST_PHONES: ' 9000000001, 9000000002 ,', DEV_TEST_OTP: '123456' });
    assert.deepEqual(env.DEV_TEST_PHONES, ['9000000001', '9000000002']);
    const off = loadEnv({ ...base, DEV_TEST_PHONES: '', DEV_TEST_OTP: '' });
    assert.equal(off.DEV_TEST_PHONES, undefined);
    assert.equal(off.DEV_TEST_OTP, undefined);
  });

  it('needs both values, valid numbers and a 6-digit code', () => {
    assert.throws(() => loadEnv({ ...base, DEV_TEST_PHONES: '9000000001' }), /together/);
    assert.throws(() => loadEnv({ ...base, DEV_TEST_OTP: '123456' }), /together/);
    assert.throws(() => loadEnv({ ...base, DEV_TEST_PHONES: '12345', DEV_TEST_OTP: '123456' }), /10 digits/);
    assert.throws(
      () => loadEnv({ ...base, DEV_TEST_PHONES: '9000000001', DEV_TEST_OTP: '1234' }),
      /6 digits/,
    );
  });

  it('is refused in staging and prod', () => {
    assert.throws(
      () =>
        loadEnv({
          ...base,
          APP_ENV: 'prod',
          NODE_ENV: 'production',
          DEV_TEST_PHONES: '9000000001',
          DEV_TEST_OTP: '123456',
        }),
      /local\/dev only/,
    );
  });
});
