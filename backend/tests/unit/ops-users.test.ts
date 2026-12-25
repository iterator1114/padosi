import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { maskPhone, restrictionOf } from '@/modules/identity/service.js';
import {
  base32Decode,
  base32Encode,
  matchTotp,
  newTotpSecret,
  totpCode,
  totpStep,
  totpUri,
} from '@/platform/security/totp.js';

describe('authenticator codes (TOTP)', () => {
  // RFC 6238 appendix B, SHA-1 secret "12345678901234567890", 8 digits.
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  const vectors: [number, string][] = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
  ];

  it('matches the RFC 6238 test values', () => {
    for (const [t, code] of vectors) assert.equal(totpCode(secret, Math.floor(t / 30), 8), code);
  });

  it('accepts the code of now and one step either side, nothing else', () => {
    const s = newTotpSecret();
    const now = Date.UTC(2026, 11, 25, 10, 0, 15);
    const step = totpStep(now);
    assert.equal(matchTotp(s, totpCode(s, step), now), step);
    assert.equal(matchTotp(s, totpCode(s, step - 1), now), step - 1);
    assert.equal(matchTotp(s, totpCode(s, step + 1), now), step + 1);
    assert.equal(matchTotp(s, totpCode(s, step - 2), now), null);
    assert.equal(matchTotp(s, '12345', now), null);
    assert.equal(matchTotp(s, 'abcdef', now), null);
  });

  it('base32 round-trips and the QR text has the settings apps need', () => {
    const buf = Buffer.from([0, 1, 2, 250, 255, 17, 99]);
    assert.deepEqual(base32Decode(base32Encode(buf)), buf);
    const s = newTotpSecret();
    assert.equal(s.length, 32);
    const uri = totpUri(s, '+91 98xxx xx214');
    assert.match(uri, /^otpauth:\/\/totp\/Padosi%20console%3A/);
    assert.match(uri, new RegExp(`secret=${s}&issuer=Padosi%20console&algorithm=SHA1&digits=6&period=30$`));
  });
});

describe('user lookup helpers', () => {
  it('masks a phone number like the console design', () => {
    assert.equal(maskPhone('+919812345214'), '+91 98xxx xx214');
    assert.equal(maskPhone('+15551234'), 'hidden');
  });

  it('a suspension ends by itself; a ban does not', () => {
    const now = new Date('2026-12-25T10:00:00Z');
    const later = new Date('2026-12-26T10:00:00Z');
    const earlier = new Date('2026-12-24T10:00:00Z');
    assert.equal(restrictionOf({ status: 'active', restrictedUntil: null }, now), null);
    assert.deepEqual(restrictionOf({ status: 'restricted', restrictedUntil: later }, now), {
      status: 'suspended',
      until: later,
    });
    assert.equal(restrictionOf({ status: 'restricted', restrictedUntil: earlier }, now), null);
    assert.deepEqual(restrictionOf({ status: 'banned', restrictedUntil: null }, now), { status: 'banned' });
  });
});
