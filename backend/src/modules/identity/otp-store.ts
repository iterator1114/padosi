import type { Redis } from 'ioredis';
import { AppError } from '@/platform/http/errors.js';
import { newId } from '@/platform/ids.js';

/** OTP rules from TRD TR-AUTH-01..03. Change here, nowhere else. */
export const OTP_RULES = {
  ttlS: 300,
  resendAfterS: 30,
  maxAttempts: 5,
  perPhone15m: 3,
  perPhoneDay: 100,
  perIpHour: 10,
} as const;

export interface OtpSession {
  /** hex HMAC of the phone (never the phone itself) */
  phoneHash: string;
  /** base64 AES-GCM encrypted E.164 phone, needed to create a new user */
  phoneEnc: string;
  /** hex HMAC of phoneHash + code */
  codeHash: string;
  /** Set when the SMS vendor owns the code: it must be checked there, not against codeHash. */
  verificationId?: string;
  attempts: number;
}

const k = {
  session: (sid: string) => `otp:s:${sid}`,
  current: (ph: string) => `otp:cur:${ph}`,
  resend: (ph: string) => `otp:resend:${ph}`,
  phone15m: (ph: string) => `otp:rl:15m:${ph}`,
  phoneDay: (ph: string) => `otp:rl:day:${ph}`,
  ip: (ip: string) => `otp:rl:ip:${ip}`,
};

/** Short-lived OTP state lives only in Redis. Losing it just means "request a new code". */
export class OtpStore {
  constructor(private readonly redis: Redis) {}

  /** Throws RATE_LIMITED with retry_after_s. Counts the attempt when it passes. */
  async checkLimits(phoneHash: string, ip: string): Promise<void> {
    const resendTtl = await this.redis.ttl(k.resend(phoneHash));
    if (resendTtl > 0)
      throw new AppError('RATE_LIMITED', 'Wait before requesting another code.', {
        retry_after_s: resendTtl,
      });

    const res = await this.redis
      .multi()
      .incr(k.phone15m(phoneHash))
      .expire(k.phone15m(phoneHash), 15 * 60, 'NX')
      .incr(k.phoneDay(phoneHash))
      .expire(k.phoneDay(phoneHash), 24 * 3600, 'NX')
      .incr(k.ip(ip))
      .expire(k.ip(ip), 3600, 'NX')
      .exec();
    const count = (i: number) => Number(res?.[i]?.[1] ?? 0);

    const breached: [string, boolean][] = [
      [k.phone15m(phoneHash), count(0) > OTP_RULES.perPhone15m],
      [k.phoneDay(phoneHash), count(2) > OTP_RULES.perPhoneDay],
      [k.ip(ip), count(4) > OTP_RULES.perIpHour],
    ];
    const hit = breached.find(([, over]) => over);
    if (hit) {
      const ttl = await this.redis.ttl(hit[0]);
      throw new AppError('RATE_LIMITED', 'Too many codes requested.', { retry_after_s: Math.max(ttl, 1) });
    }
  }

  /** A new code replaces the previous one for the same phone (TR-AUTH-02). */
  async create(s: Omit<OtpSession, 'attempts'>): Promise<string> {
    const sid = newId();
    const previous = await this.redis.get(k.current(s.phoneHash));
    const tx = this.redis.multi();
    if (previous) tx.del(k.session(previous));
    tx.hset(k.session(sid), { ph: s.phoneHash, pe: s.phoneEnc, ch: s.codeHash, a: 0 })
      .expire(k.session(sid), OTP_RULES.ttlS)
      .set(k.current(s.phoneHash), sid, 'EX', OTP_RULES.ttlS)
      .set(k.resend(s.phoneHash), '1', 'EX', OTP_RULES.resendAfterS);
    await tx.exec();
    return sid;
  }

  async get(sid: string): Promise<OtpSession | null> {
    const h = await this.redis.hgetall(k.session(sid));
    if (!h.ph || !h.pe || !h.ch) return null;
    return {
      phoneHash: h.ph,
      phoneEnc: h.pe,
      codeHash: h.ch,
      ...(h.vid ? { verificationId: h.vid } : {}),
      attempts: Number(h.a ?? 0),
    };
  }

  /** The vendor created its own code: remember its id, and wait as long as it needs before a resend. */
  async setVerification(sid: string, phoneHash: string, id: string, resendAfterS: number): Promise<void> {
    await this.redis
      .multi()
      .hset(k.session(sid), { vid: id })
      .expire(k.session(sid), OTP_RULES.ttlS)
      .set(k.resend(phoneHash), '1', 'EX', resendAfterS)
      .exec();
  }

  /** Returns the attempt count after this failure. */
  recordFailure(sid: string): Promise<number> {
    return this.redis.hincrby(k.session(sid), 'a', 1);
  }

  /** Single use: only one concurrent verify can win. */
  async consume(sid: string): Promise<boolean> {
    return (await this.redis.del(k.session(sid))) === 1;
  }

  async discard(sid: string): Promise<void> {
    await this.redis.del(k.session(sid));
  }
}
