import type { Logger } from '@/platform/logger.js';
import type { OtpCheck, OtpMessage, OtpReceipt, SmsProvider } from './sms.js';

export interface MessageCentralConfig {
  authToken: string;
  /** Digits only, e.g. "91". */
  countryCode: string;
  baseUrl: string;
  timeoutMs: number;
}

export class MessageCentralError extends Error {
  constructor(
    message: string,
    /** Message Central responseCode, or the HTTP status when the body has none. */
    readonly code?: number,
  ) {
    super(message);
    this.name = 'MessageCentralError';
  }
}

interface Reply {
  code: number;
  message: string;
  data: Record<string, unknown>;
}

const OTP_LENGTH = 6; // must match OtpVerifyBody.code
const OK = 200;
const INVALID_VERIFICATION_ID = 505;
const VERIFICATION_FAILED = 700;
const WRONG_OTP = 702;
const ALREADY_VERIFIED = 703;
const VERIFICATION_EXPIRED = 705;
const MAX_LIMIT_REACHED = 800;

/**
 * Message Central VerifyNow v3. Unlike MSG91, the vendor creates the code and also checks it,
 * so `msg.code` is ignored: sendOtp returns a verificationId and checkOtp asks the vendor.
 *
 * The token goes only in the `authToken` header. The phone and code travel in the query string
 * (that is their API), so URLs must never be logged or put in an error.
 */
export class MessageCentralSmsProvider implements SmsProvider {
  constructor(
    private readonly cfg: MessageCentralConfig,
    private readonly log: Logger,
  ) {}

  async sendOtp(msg: OtpMessage): Promise<OtpReceipt> {
    if (msg.channel !== 'sms')
      this.log.warn({ channel: msg.channel }, 'messagecentral: channel not supported, sending SMS');

    const prefix = `+${this.cfg.countryCode}`;
    if (!msg.to.startsWith(prefix))
      throw new MessageCentralError(`messagecentral: number is not in country ${prefix}`);

    const res = await this.call('POST', '/verification/v3/send', {
      countryCode: this.cfg.countryCode,
      flowType: 'SMS',
      mobileNumber: msg.to.slice(prefix.length),
      otpLength: String(OTP_LENGTH),
    });
    const id = res.data.verificationId;
    if (res.code !== OK || (typeof id !== 'string' && typeof id !== 'number')) throw this.rejected(res);

    this.log.info({ verification_id: String(id) }, 'messagecentral: otp sms accepted');
    const timeoutS = Number(res.data.timeout);
    return {
      verificationId: String(id),
      ...(Number.isFinite(timeoutS) && timeoutS > 0 ? { resendAfterS: Math.ceil(timeoutS) } : {}),
    };
  }

  async checkOtp(verificationId: string, code: string): Promise<OtpCheck> {
    const res = await this.call('GET', '/verification/v3/validateOtp', { verificationId, code });
    switch (res.code) {
      case OK:
        // Never trust a 200 alone: the status field is what says the code was right.
        if (res.data.verificationStatus === 'VERIFICATION_COMPLETED') return 'ok';
        throw this.rejected(res);
      case WRONG_OTP:
      case VERIFICATION_FAILED:
        return 'wrong';
      // Already verified must NOT count as success: it says nothing about the code just sent.
      case ALREADY_VERIFIED:
      case VERIFICATION_EXPIRED:
      case INVALID_VERIFICATION_ID:
      case MAX_LIMIT_REACHED:
        return 'expired';
      default:
        throw this.rejected(res);
    }
  }

  /**
   * A plain text SMS (not an OTP), e.g. the urgent-notice SMS. India needs the DLT template and
   * entity ids, and `message` must match that template. Returns the transaction id that comes back
   * in the delivery report.
   */
  async sendText(
    to: string,
    sms: { message: string; senderId: string; templateId: string; entityId: string },
  ): Promise<string | null> {
    const prefix = `+${this.cfg.countryCode}`;
    if (!to.startsWith(prefix))
      throw new MessageCentralError(`messagecentral: number is not in country ${prefix}`);

    const res = await this.call('POST', '/verification/v3/send', {
      countryCode: this.cfg.countryCode,
      type: 'SMS',
      flowType: 'SMS',
      mobileNumber: to.slice(prefix.length),
      senderId: sms.senderId,
      message: sms.message,
      messageType: 'TRANSACTION',
      templateId: sms.templateId,
      entityId: sms.entityId,
    });
    if (res.code !== OK) throw this.rejected(res);
    const ref = res.data.transactionId ?? res.data.verificationId;
    return typeof ref === 'string' || typeof ref === 'number' ? String(ref) : null;
  }

  private rejected(res: Reply): MessageCentralError {
    const hint = res.code === 401 ? ' (check MESSAGECENTRAL_AUTH_TOKEN)' : '';
    // Long digit runs could be a phone number or a code.
    const text = res.message.replace(/\d{4,}/g, '***');
    return new MessageCentralError(
      `messagecentral rejected the request: ${res.code} ${text}${hint}`,
      res.code,
    );
  }

  private async call(method: 'GET' | 'POST', path: string, query: Record<string, string>): Promise<Reply> {
    const url = `${this.cfg.baseUrl.replace(/\/$/, '')}${path}?${new URLSearchParams(query).toString()}`;
    let status: number;
    let text: string;
    try {
      const res = await fetch(url, {
        method,
        headers: { authToken: this.cfg.authToken, accept: 'application/json' },
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
      status = res.status;
      text = await res.text();
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'TimeoutError';
      throw new MessageCentralError(
        timedOut ? `messagecentral timed out after ${this.cfg.timeoutMs} ms` : 'messagecentral unreachable',
      );
    }

    let body: { responseCode?: unknown; message?: unknown; data?: unknown } = {};
    try {
      body = (JSON.parse(text) ?? {}) as typeof body;
    } catch {
      // Non-JSON body: judged by the HTTP status alone.
    }
    const data = (body.data ?? {}) as Record<string, unknown>;
    // Errors come as HTTP 400 with the real code in the body. An error code at either level wins over a 200.
    const codes = [data.responseCode, body.responseCode, status].map(Number).filter((n) => n > 0);
    const message = data.errorMessage ?? body.message;
    return {
      code: codes.find((n) => n !== OK) ?? OK,
      message: typeof message === 'string' ? message : '',
      data,
    };
  }
}
