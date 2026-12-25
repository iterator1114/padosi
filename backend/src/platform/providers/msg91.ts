import http from 'node:http';
import https from 'node:https';
import type { Logger } from '@/platform/logger.js';
import type { OtpMessage, SmsProvider } from './sms.js';

export interface Msg91Config {
  authKey: string;
  templateId: string;
  /** Template variable that holds the code, e.g. "otp" for ##otp##. */
  otpVar: string;
  baseUrl: string;
  timeoutMs: number;
}

export class Msg91Error extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'Msg91Error';
  }
}

interface RawResponse {
  status: number;
  body: string;
}

/**
 * Sends the OTP through MSG91's v5 Flow API. We generate and check the code ourselves;
 * MSG91 only delivers it, using a DLT-approved template.
 *
 * Connects over IPv4 only, so MSG91 always sees the IPv4 address that is whitelisted on the auth key.
 * The auth key goes only in a request header and never into logs or error messages.
 */
export class Msg91SmsProvider implements SmsProvider {
  constructor(
    private readonly cfg: Msg91Config,
    private readonly log: Logger,
  ) {}

  async sendOtp(msg: OtpMessage): Promise<void> {
    // Only SMS is wired today. A WhatsApp OTP needs MSG91's separate WhatsApp template and number.
    if (msg.channel !== 'sms')
      this.log.warn({ channel: msg.channel }, 'msg91: channel not supported, sending SMS');

    const requestId = await this.flow(this.cfg.templateId, msg.to, { [this.cfg.otpVar]: msg.code });
    this.log.info({ request_id: requestId }, 'msg91: otp sms accepted');
  }

  /**
   * Any other DLT template through the same Flow API, e.g. the urgent-notice SMS.
   * Returns MSG91's request id: its delivery-report webhook sends it back as `requestId`.
   */
  async flow(templateId: string, to: string, vars: Record<string, string>): Promise<string | null> {
    const body = JSON.stringify({
      template_id: templateId,
      short_url: '0',
      recipients: [{ mobiles: to.replace(/^\+/, ''), ...vars }],
    });

    const res = await this.post('/flow', body);
    let parsed: { type?: string; message?: string } = {};
    try {
      parsed = JSON.parse(res.body) as typeof parsed;
    } catch {
      // Non-JSON body: judged by status code alone below.
    }

    if (res.status < 200 || res.status >= 300 || parsed.type === 'error') {
      throw new Msg91Error(
        `msg91 rejected the request: ${parsed.message ?? `HTTP ${res.status}`}`,
        res.status,
      );
    }
    return typeof parsed.message === 'string' && parsed.message ? parsed.message : null;
  }

  private post(path: string, body: string): Promise<RawResponse> {
    const url = new URL(this.cfg.baseUrl.replace(/\/$/, '') + path);
    const client = url.protocol === 'http:' ? http : https;

    return new Promise((resolve, reject) => {
      const req = client.request(
        url,
        {
          method: 'POST',
          family: 4,
          timeout: this.cfg.timeoutMs,
          headers: {
            authkey: this.cfg.authKey,
            'content-type': 'application/json',
            accept: 'application/json',
            'content-length': Buffer.byteLength(body),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () =>
            resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
          );
          res.on('error', (err) => reject(new Msg91Error(`msg91 response failed: ${err.message}`)));
        },
      );
      req.on('timeout', () => req.destroy(new Msg91Error(`msg91 timed out after ${this.cfg.timeoutMs} ms`)));
      req.on('error', (err) =>
        reject(err instanceof Msg91Error ? err : new Msg91Error(`msg91 unreachable: ${err.message}`)),
      );
      req.end(body);
    });
  }
}
