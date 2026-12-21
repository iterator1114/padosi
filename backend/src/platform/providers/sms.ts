import type { Env } from '@/config/env.js';
import type { Logger } from '@/platform/logger.js';
import { MessageCentralSmsProvider } from './messagecentral.js';
import { Msg91SmsProvider } from './msg91.js';

export interface OtpMessage {
  /** E.164, e.g. +919812345678 */
  to: string;
  code: string;
  channel: 'sms' | 'whatsapp';
}

/** Returned by vendors that create and check the code themselves. */
export interface OtpReceipt {
  verificationId: string;
  /** The vendor refuses a new code for this long. */
  resendAfterS?: number;
}

export type OtpCheck = 'ok' | 'wrong' | 'expired';

/**
 * Every SMS/WhatsApp vendor sits behind this interface; switching vendors changes only the adapter.
 * - Delivery-only vendors (MSG91): send `msg.code`, return nothing; we check the code.
 * - Vendors that own the code (Message Central): return a receipt and implement checkOtp.
 */
export interface SmsProvider {
  sendOtp(msg: OtpMessage): Promise<OtpReceipt | void>;
  checkOtp?(verificationId: string, code: string): Promise<OtpCheck>;
}

const mask = (phone: string) => `${phone.slice(0, 3)}******${phone.slice(-2)}`;

/** Local/dev only: prints the code so developers can log in without a real SMS. */
export class ConsoleSmsProvider implements SmsProvider {
  constructor(private readonly log: Logger) {}

  async sendOtp(msg: OtpMessage): Promise<void> {
    this.log.warn(
      { to: mask(msg.to), channel: msg.channel },
      `DEV OTP ${msg.code} (console provider, never in prod)`,
    );
  }
}

/** Tests: keeps the last code per phone in memory. */
export class MemorySmsProvider implements SmsProvider {
  readonly sent = new Map<string, string>();

  async sendOtp(msg: OtpMessage): Promise<void> {
    this.sent.set(msg.to, msg.code);
  }
}

type SmsEnv = Pick<
  Env,
  | 'SMS_PROVIDER'
  | 'MSG91_AUTH_KEY'
  | 'MSG91_OTP_TEMPLATE_ID'
  | 'MSG91_OTP_VAR'
  | 'MSG91_BASE_URL'
  | 'MSG91_TIMEOUT_MS'
  | 'MESSAGECENTRAL_AUTH_TOKEN'
  | 'MESSAGECENTRAL_COUNTRY_CODE'
  | 'MESSAGECENTRAL_BASE_URL'
  | 'SMS_TIMEOUT_MS'
>;

export function createSmsProvider(env: SmsEnv, log: Logger): SmsProvider {
  switch (env.SMS_PROVIDER) {
    case 'console':
      return new ConsoleSmsProvider(log);
    case 'memory':
      return new MemorySmsProvider();
    case 'messagecentral':
      if (!env.MESSAGECENTRAL_AUTH_TOKEN) {
        throw new Error('MESSAGECENTRAL_AUTH_TOKEN is required for SMS_PROVIDER=messagecentral');
      }
      return new MessageCentralSmsProvider(
        {
          authToken: env.MESSAGECENTRAL_AUTH_TOKEN,
          countryCode: env.MESSAGECENTRAL_COUNTRY_CODE,
          baseUrl: env.MESSAGECENTRAL_BASE_URL,
          timeoutMs: env.SMS_TIMEOUT_MS,
        },
        log,
      );
    case 'msg91':
      // loadEnv already requires both values when SMS_PROVIDER=msg91.
      if (!env.MSG91_AUTH_KEY || !env.MSG91_OTP_TEMPLATE_ID) {
        throw new Error('MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required for SMS_PROVIDER=msg91');
      }
      // Later: no delivery report within 20 s → retry through a fallback vendor (TRD auth flow).
      return new Msg91SmsProvider(
        {
          authKey: env.MSG91_AUTH_KEY,
          templateId: env.MSG91_OTP_TEMPLATE_ID,
          otpVar: env.MSG91_OTP_VAR,
          baseUrl: env.MSG91_BASE_URL,
          timeoutMs: env.MSG91_TIMEOUT_MS,
        },
        log,
      );
  }
}
