import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { hmac, PiiCipher, randomOtp, safeEqual } from '@/platform/security/crypto.js';

describe('crypto', () => {
  it('encrypts and decrypts personal data, with a fresh IV each time', () => {
    const cipher = new PiiCipher(randomBytes(32).toString('base64'));
    const a = cipher.encrypt('+919812345678');
    const b = cipher.encrypt('+919812345678');
    assert.equal(a.equals(b), false);
    assert.equal(cipher.decrypt(a), '+919812345678');
  });

  it('rejects tampered ciphertext', () => {
    const cipher = new PiiCipher(randomBytes(32).toString('base64'));
    const blob = cipher.encrypt('secret');
    blob[blob.length - 1] = (blob[blob.length - 1] ?? 0) ^ 1;
    assert.throws(() => cipher.decrypt(blob));
  });

  it('hashes deterministically and compares safely', () => {
    assert.ok(hmac('k'.repeat(32), 'x').equals(hmac('k'.repeat(32), 'x')));
    assert.equal(safeEqual(Buffer.from('ab'), Buffer.from('abc')), false);
  });

  it('makes 6-digit codes', () => {
    for (let i = 0; i < 200; i++) assert.match(randomOtp(), /^\d{6}$/);
  });
});
