import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Authenticator-app codes (RFC 6238 TOTP): SHA-1, 6 digits, 30-second steps. These are the
 * settings every app supports (Google Authenticator, Microsoft Authenticator, Authy, 1Password).
 */
export const TOTP = { digits: 6, stepS: 30, window: 1 } as const;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Not base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new secret: 20 random bytes (160 bits, as RFC 4226 recommends), base32 for the app. */
export const newTotpSecret = (): string => base32Encode(randomBytes(20));

export const totpStep = (atMs = Date.now()): number => Math.floor(atMs / 1000 / TOTP.stepS);

/** The code for one time step. */
export function totpCode(secret: string, step: number, digits: number = TOTP.digits): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = h[h.length - 1]! & 15;
  const bin = (h.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return bin.toString().padStart(digits, '0');
}

/**
 * The step the code belongs to (now, or one step either side for clock drift), or null.
 * The caller saves the step and refuses that step or older next time, so a code works once.
 */
export function matchTotp(secret: string, code: string, atMs = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(atMs);
  let found: number | null = null;
  for (let d = -TOTP.window; d <= TOTP.window; d++) {
    const expected = Buffer.from(totpCode(secret, now + d));
    // Check every step, so the time taken does not say which one matched.
    if (timingSafeEqual(expected, Buffer.from(code)) && found === null) found = now + d;
  }
  return found;
}

/** What the QR code holds. Apps show "Padosi console (label)". */
export function totpUri(secret: string, label: string): string {
  const issuer = 'Padosi console';
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${label}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP.digits}&period=${TOTP.stepS}`;
}
