import { pino, stdTimeFunctions, type Logger, type LoggerOptions } from 'pino';
import type { Env } from '@/config/env.js';

export type { Logger };

/** Never log secrets or personal data. Add new sensitive field names here. */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  '*.phone',
  '*.code',
  '*.otp',
  '*.refresh_token',
  '*.access_token',
  '*.token',
];

type ReqLike = { method?: string; url?: string; ip?: string; id?: string };

export function loggerOptions(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV' | 'APP_ENV'>): LoggerOptions {
  return {
    level: env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    base: { app: 'padosi-backend', env: env.APP_ENV },
    timestamp: stdTimeFunctions.isoTime,
    serializers: {
      // WebSocket auth sends the token in the query string; keep it out of logs.
      req: (req: ReqLike) => ({
        id: req.id,
        method: req.method,
        url: req.url?.replace(/([?&]token=)[^&]+/, '$1[redacted]'),
        ip: req.ip,
      }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
    },
    ...(env.NODE_ENV === 'development'
      ? {
          transport: {
            target: 'pino-pretty',
            options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,app,env' },
          },
        }
      : {}),
  };
}

export function createLogger(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV' | 'APP_ENV'>, service: string): Logger {
  return pino(loggerOptions(env)).child({ service });
}
