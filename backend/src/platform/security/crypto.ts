import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

export const hmac = (secret: string, data: string): Buffer =>
  createHmac('sha256', secret).update(data).digest();

export const sha256 = (data: string | Buffer): Buffer => createHash('sha256').update(data).digest();

/** Constant-time compare; different lengths return false without leaking timing. */
export function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/** 6-digit, cryptographically random (TR-AUTH-01). */
export const randomOtp = (): string => randomInt(0, 1_000_000).toString().padStart(6, '0');

/**
 * AES-256-GCM for personal data at rest (phone numbers, push tokens).
 * Layout: [version 1 byte][iv 12][tag 16][ciphertext]. The version byte allows key rotation later (KMS).
 */
export class PiiCipher {
  private readonly key: Buffer;

  constructor(keyBase64: string) {
    this.key = Buffer.from(keyBase64, 'base64');
    if (this.key.length !== 32) throw new Error('PII key must be 32 bytes');
  }

  encrypt(plain: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]);
  }

  decrypt(blob: Buffer): string {
    if (blob[0] !== 1) throw new Error('Unknown PII cipher version');
    const decipher = createDecipheriv('aes-256-gcm', this.key, blob.subarray(1, 13));
    decipher.setAuthTag(blob.subarray(13, 29));
    return Buffer.concat([decipher.update(blob.subarray(29)), decipher.final()]).toString('utf8');
  }
}
