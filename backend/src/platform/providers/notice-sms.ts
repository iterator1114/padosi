import { randomUUID } from 'node:crypto';
import type { Env } from '@/config/env.js';
import type { SmsVendor } from '@/platform/db/schema.js';
import type { Logger } from '@/platform/logger.js';
import { MessageCentralSmsProvider } from './messagecentral.js';
import { Msg91SmsProvider } from './msg91.js';

/** One urgent-notice SMS. Variables are already cut to the length the DLT template allows. */
export interface NoticeSms {
  /** E.164, e.g. +919812345678 */
  to: string;
  hindi: boolean;
  colony: string;
  title: string;
}

/**
 * Sends the urgent-notice SMS (BE-35). `send` returns the vendor's message id, which comes back
 * in its delivery report; null when the vendor gave none.
 */
export interface NoticeSmsSender {
  readonly vendor: SmsVendor;
  /** Has a Hindi template. When false, send English only (the caller picks the colony name to match). */
  readonly hindi: boolean;
  send(sms: NoticeSms): Promise<string | null>;
}

export interface NoticeSmsSenders {
  primary: NoticeSmsSender;
  /** Used when the primary vendor fails or sends no delivery report in SMS_RECEIPT_WAIT_S. */
  fallback: NoticeSmsSender | null;
}

/** The SMS text for vendors that take the whole message (Message Central, console). */
export const noticeText = (template: string, sms: Pick<NoticeSms, 'colony' | 'title'>) =>
  template.replaceAll('{colony}', sms.colony).replaceAll('{title}', sms.title);

const mask = (phone: string) => `${phone.slice(0, 3)}******${phone.slice(-2)}`;

/** Local/dev: prints the SMS instead of sending it. */
export class ConsoleNoticeSms implements NoticeSmsSender {
  readonly vendor = 'console' as const;
  readonly hindi = true;
  constructor(
    private readonly log: Logger,
    private readonly text: { en: string; hi: string },
  ) {}

  async send(sms: NoticeSms): Promise<string> {
    const message = noticeText(sms.hindi ? this.text.hi : this.text.en, sms);
    this.log.warn({ to: mask(sms.to) }, `DEV notice SMS: ${message} (console sender, never in prod)`);
    return `console-${randomUUID()}`;
  }
}

/** Tests: keeps every SMS; set `fail` to make the next sends throw. */
export class MemoryNoticeSms implements NoticeSmsSender {
  readonly sent: (NoticeSms & { ref: string })[] = [];
  readonly hindi = true;
  fail = false;
  constructor(readonly vendor: SmsVendor = 'memory') {}

  async send(sms: NoticeSms): Promise<string> {
    if (this.fail) throw new Error(`${this.vendor}: test failure`);
    const ref = `${this.vendor}-${randomUUID()}`;
    this.sent.push({ ...sms, ref });
    return ref;
  }
}

type NoticeSmsEnv = Pick<
  Env,
  | 'SMS_NOTICE_PRIMARY'
  | 'SMS_NOTICE_FALLBACK'
  | 'SMS_NOTICE_TEXT_EN'
  | 'SMS_NOTICE_TEXT_HI'
  | 'MSG91_AUTH_KEY'
  | 'MSG91_OTP_TEMPLATE_ID'
  | 'MSG91_OTP_VAR'
  | 'MSG91_BASE_URL'
  | 'MSG91_TIMEOUT_MS'
  | 'MSG91_NOTICE_TEMPLATE_ID'
  | 'MSG91_NOTICE_TEMPLATE_ID_HI'
  | 'MESSAGECENTRAL_AUTH_TOKEN'
  | 'MESSAGECENTRAL_COUNTRY_CODE'
  | 'MESSAGECENTRAL_BASE_URL'
  | 'MESSAGECENTRAL_SENDER_ID'
  | 'MESSAGECENTRAL_ENTITY_ID'
  | 'MESSAGECENTRAL_NOTICE_TEMPLATE_ID'
  | 'MESSAGECENTRAL_NOTICE_TEMPLATE_ID_HI'
  | 'SMS_TIMEOUT_MS'
>;

function create(vendor: SmsVendor, env: NoticeSmsEnv, log: Logger): NoticeSmsSender {
  const text = { en: env.SMS_NOTICE_TEXT_EN, hi: env.SMS_NOTICE_TEXT_HI };
  switch (vendor) {
    case 'console':
      return new ConsoleNoticeSms(log, text);
    case 'memory':
      return new MemoryNoticeSms();
    case 'msg91': {
      // loadEnv already requires both values for this vendor.
      const templateEn = env.MSG91_NOTICE_TEMPLATE_ID;
      if (!env.MSG91_AUTH_KEY || !templateEn)
        throw new Error('MSG91_AUTH_KEY and MSG91_NOTICE_TEMPLATE_ID are required');
      const msg91 = new Msg91SmsProvider(
        {
          authKey: env.MSG91_AUTH_KEY,
          templateId: env.MSG91_OTP_TEMPLATE_ID ?? '',
          otpVar: env.MSG91_OTP_VAR,
          baseUrl: env.MSG91_BASE_URL,
          timeoutMs: env.MSG91_TIMEOUT_MS,
        },
        log,
      );
      const templateHi = env.MSG91_NOTICE_TEMPLATE_ID_HI;
      return {
        vendor,
        // The Hindi template is optional; without it Hindi users get the English one.
        hindi: Boolean(templateHi),
        send: (sms) =>
          msg91.flow(sms.hindi && templateHi ? templateHi : templateEn, sms.to, {
            colony: sms.colony,
            title: sms.title,
          }),
      };
    }
    case 'messagecentral': {
      const { MESSAGECENTRAL_AUTH_TOKEN: token, MESSAGECENTRAL_SENDER_ID: senderId } = env;
      const { MESSAGECENTRAL_ENTITY_ID: entityId, MESSAGECENTRAL_NOTICE_TEMPLATE_ID: templateEn } = env;
      if (!token || !senderId || !entityId || !templateEn)
        throw new Error('Message Central token, sender id, entity id and notice template id are required');
      const mc = new MessageCentralSmsProvider(
        {
          authToken: token,
          countryCode: env.MESSAGECENTRAL_COUNTRY_CODE,
          baseUrl: env.MESSAGECENTRAL_BASE_URL,
          timeoutMs: env.SMS_TIMEOUT_MS,
        },
        log,
      );
      const templateHi = env.MESSAGECENTRAL_NOTICE_TEMPLATE_ID_HI;
      return {
        vendor,
        // The text must match its DLT template, so Hindi goes out only when a Hindi template exists.
        hindi: Boolean(templateHi),
        send: (sms) => {
          const hindi = sms.hindi && Boolean(templateHi);
          return mc.sendText(sms.to, {
            message: noticeText(hindi ? text.hi : text.en, sms),
            senderId,
            entityId,
            templateId: hindi && templateHi ? templateHi : templateEn,
          });
        },
      };
    }
  }
}

export function createNoticeSmsSenders(env: NoticeSmsEnv, log: Logger): NoticeSmsSenders {
  return {
    primary: create(env.SMS_NOTICE_PRIMARY, env, log),
    fallback: env.SMS_NOTICE_FALLBACK ? create(env.SMS_NOTICE_FALLBACK, env, log) : null,
  };
}
