import { Redis } from 'ioredis';
import type pg from 'pg';
import type { Env } from '@/config/env.js';
import { createDb, type Db } from './db/client.js';
import { createLogger, type Logger } from './logger.js';
import { createNoticeSmsSenders, type NoticeSmsSenders } from './providers/notice-sms.js';
import { createPushProvider, type PushProvider } from './providers/push.js';
import { createSmsProvider, type SmsProvider } from './providers/sms.js';
import { createStorage, type ObjectStorage } from './providers/storage.js';
import { QueueClient } from './queue/sqs.js';
import { PiiCipher } from './security/crypto.js';
import { TokenService } from './security/tokens.js';

/**
 * Everything a process needs, built once at startup and passed down explicitly.
 * No module-level singletons: tests build their own container with fakes.
 */
export interface Container {
  env: Env;
  log: Logger;
  pool: pg.Pool;
  db: Db;
  redis: Redis;
  queue: QueueClient;
  tokens: TokenService;
  pii: PiiCipher;
  sms: SmsProvider;
  /** Urgent-notice SMS (BE-35): a primary vendor and an optional fallback. */
  noticeSms: NoticeSmsSenders;
  push: PushProvider;
  /** null when R2 is not configured. */
  storage: ObjectStorage | null;
  close(): Promise<void>;
}

export async function createContainer(env: Env, service: string): Promise<Container> {
  const log = createLogger(env, service);
  const { pool, db } = createDb(env, log);
  // Fail fast when Redis is down: callers (auth denylist, rate limit) fall back instead of hanging.
  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    commandTimeout: 1_000,
    connectTimeout: 3_000,
    enableAutoPipelining: true,
  });
  redis.on('error', (err) => log.error({ err }, 'redis error'));

  const queue = new QueueClient(env);

  return {
    env,
    log,
    pool,
    db,
    redis,
    queue,
    tokens: await TokenService.create(env),
    pii: new PiiCipher(env.PII_ENCRYPTION_KEY),
    sms: createSmsProvider(env, log),
    noticeSms: createNoticeSmsSenders(env, log),
    push: createPushProvider(env, log),
    storage: createStorage(env),
    async close() {
      await Promise.allSettled([pool.end(), redis.quit()]);
      queue.client.destroy();
    },
  };
}
