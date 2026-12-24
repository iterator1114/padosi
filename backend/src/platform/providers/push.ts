import type { Env } from '@/config/env.js';
import type { Logger } from '@/platform/logger.js';

/**
 * Android notification channels the app creates at start-up (expo-notifications setNotificationChannelAsync).
 * `sos` must be created with max importance and its own sound, so it rings even in Do Not Disturb when allowed.
 */
export type PushChannel = 'default' | 'sos';

export interface PushMessage {
  /** Device token, e.g. ExponentPushToken[xxxx]. */
  to: string;
  title: string;
  body?: string;
  /** Small and without personal data: ids and a deeplink only. */
  data: Record<string, string>;
  /** SOS and safety: high priority, `sos` channel, short time-to-live. */
  urgent: boolean;
}

export type PushResult =
  | { ok: true; ticketId?: string }
  /** `gone`: the token is dead, remove it. `retry`: try again later. `drop`: this message can never be sent. */
  | { ok: false; reason: 'gone' | 'retry' | 'drop'; error: string };

/** Thrown when the provider could not be reached or refused the whole request. The caller retries. */
export class PushUnavailableError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'PushUnavailableError';
  }
}

/** Every push vendor sits behind this interface. */
export interface PushProvider {
  /** Most messages accepted in one `send` call. */
  readonly maxBatch: number;
  /** Results are in the same order as `messages`. Throws PushUnavailableError when nothing was sent. */
  send(messages: PushMessage[]): Promise<PushResult[]>;
  /** Final delivery result for earlier tickets. Missing ids are not ready yet. */
  receipts(ticketIds: string[]): Promise<Map<string, PushResult>>;
}

export const EXPO_TOKEN_RE = /^Expo(nent)?PushToken\[[\w-]+\]$/;

const mask = (token: string) => `${token.slice(0, 22)}…`;

/** Local/dev: logs what would be sent. */
export class ConsolePushProvider implements PushProvider {
  readonly maxBatch = 100;
  constructor(private readonly log: Logger) {}

  async send(messages: PushMessage[]): Promise<PushResult[]> {
    for (const m of messages)
      this.log.info({ to: mask(m.to), title: m.title, urgent: m.urgent }, 'DEV push (console provider)');
    return messages.map(() => ({ ok: true }));
  }

  async receipts(): Promise<Map<string, PushResult>> {
    return new Map();
  }
}

/** Tests: keeps every message; tokens in `dead` answer like an uninstalled app. */
export class MemoryPushProvider implements PushProvider {
  readonly maxBatch = 100;
  readonly sent: PushMessage[] = [];
  readonly dead = new Set<string>();

  async send(messages: PushMessage[]): Promise<PushResult[]> {
    this.sent.push(...messages);
    return messages.map((m) =>
      this.dead.has(m.to)
        ? { ok: false, reason: 'gone', error: 'DeviceNotRegistered' }
        : { ok: true, ticketId: `t-${this.sent.length}-${m.to}` },
    );
  }

  async receipts(): Promise<Map<string, PushResult>> {
    return new Map();
  }
}

interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface ExpoConfig {
  baseUrl: string;
  accessToken?: string;
  timeoutMs: number;
}

/** Expo error codes → what we do. https://docs.expo.dev/push-notifications/sending-notifications/ */
export function classifyExpoError(code: string | undefined): 'gone' | 'retry' | 'drop' {
  switch (code) {
    case 'DeviceNotRegistered':
      return 'gone';
    case 'MessageRateExceeded':
      return 'retry';
    default:
      // MessageTooBig, InvalidCredentials, MismatchSenderId: sending again will not help.
      return 'drop';
  }
}

/**
 * Expo Push Service: one API for FCM (Android) and APNs (iOS). Up to 100 messages a request.
 * The access token, when set, goes only in a header and never into logs.
 */
export class ExpoPushProvider implements PushProvider {
  readonly maxBatch = 100;

  constructor(
    private readonly cfg: ExpoConfig,
    private readonly log: Logger,
  ) {}

  async send(messages: PushMessage[]): Promise<PushResult[]> {
    if (messages.length === 0) return [];
    const body = messages.map((m) => ({
      to: m.to,
      title: m.title,
      ...(m.body ? { body: m.body } : {}),
      data: m.data,
      sound: 'default',
      priority: m.urgent ? 'high' : 'default',
      channelId: (m.urgent ? 'sos' : 'default') satisfies PushChannel,
      // A safety alert that arrives an hour late does more harm than good.
      ttl: m.urgent ? 600 : 86_400,
      ...(m.urgent ? { interruptionLevel: 'time-sensitive' } : {}),
    }));
    const json = (await this.post('/send', body)) as { data?: ExpoTicket[] };
    const tickets = json.data;
    if (!Array.isArray(tickets) || tickets.length !== messages.length)
      throw new PushUnavailableError('expo: unexpected response shape');

    return tickets.map((t): PushResult => {
      if (t.status === 'ok') return { ok: true, ...(t.id ? { ticketId: t.id } : {}) };
      const code = t.details?.error ?? 'Unknown';
      return { ok: false, reason: classifyExpoError(code), error: code };
    });
  }

  async receipts(ticketIds: string[]): Promise<Map<string, PushResult>> {
    const out = new Map<string, PushResult>();
    if (ticketIds.length === 0) return out;
    const json = (await this.post('/getReceipts', { ids: ticketIds })) as {
      data?: Record<string, ExpoTicket>;
    };
    for (const [id, r] of Object.entries(json.data ?? {})) {
      if (r.status === 'ok') out.set(id, { ok: true });
      else {
        const code = r.details?.error ?? 'Unknown';
        out.set(id, { ok: false, reason: classifyExpoError(code), error: code });
      }
    }
    return out;
  }

  private async post(path: string, payload: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(this.cfg.baseUrl.replace(/\/$/, '') + path, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...(this.cfg.accessToken ? { authorization: `Bearer ${this.cfg.accessToken}` } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (err) {
      throw new PushUnavailableError(`expo: request failed (${(err as Error).name})`);
    }
    const text = await res.text();
    if (!res.ok) {
      this.log.warn({ status: res.status, body: text.slice(0, 300) }, 'expo: request refused');
      throw new PushUnavailableError(`expo: HTTP ${res.status}`, res.status);
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new PushUnavailableError('expo: response is not JSON');
    }
  }
}

type PushEnv = Pick<Env, 'PUSH_PROVIDER' | 'EXPO_ACCESS_TOKEN' | 'EXPO_PUSH_BASE_URL' | 'PUSH_TIMEOUT_MS'>;

export function createPushProvider(env: PushEnv, log: Logger): PushProvider {
  switch (env.PUSH_PROVIDER) {
    case 'console':
      return new ConsolePushProvider(log);
    case 'memory':
      return new MemoryPushProvider();
    case 'expo':
      return new ExpoPushProvider(
        {
          baseUrl: env.EXPO_PUSH_BASE_URL,
          timeoutMs: env.PUSH_TIMEOUT_MS,
          ...(env.EXPO_ACCESS_TOKEN ? { accessToken: env.EXPO_ACCESS_TOKEN } : {}),
        },
        log,
      );
  }
}
