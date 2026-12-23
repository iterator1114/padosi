import { loadEnv } from '@/config/env.js';
import { createContainer } from '@/platform/container.js';
import { runRelay } from '@/platform/outbox/relay.js';
import { exitOnFatal, onShutdown } from '@/platform/shutdown.js';

/** Outbox relay: moves committed events from Postgres to SQS. Safe to run more than one. */
const env = loadEnv();
const c = await createContainer(env, 'outbox-relay');
exitOnFatal(c.log);

const ac = new AbortController();
const running = runRelay(
  c.pool,
  c.queue,
  c.log,
  ac.signal,
  env.RELAY_LISTEN_DATABASE_URL ?? env.DATABASE_URL,
);

onShutdown(async () => {
  ac.abort();
  await running;
  await c.close();
}, c.log);
