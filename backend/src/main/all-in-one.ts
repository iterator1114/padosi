import { setTimeout as sleep } from 'node:timers/promises';
import { loadEnv } from '@/config/env.js';
import { jobs } from '@/jobs/index.js';
import { createContainer, type Container } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { runRelay } from '@/platform/outbox/relay.js';
import { runConsumer } from '@/platform/queue/consumer.js';
import { RealtimeHub } from '@/platform/realtime/hub.js';
import { exitOnFatal, onShutdown } from '@/platform/shutdown.js';
import { alertHandlers } from '@/workers/alert-handlers.js';
import { notificationHandlers } from '@/workers/notification-handlers.js';

/**
 * Local and dev only: the API, outbox relay, both queue consumers and the scheduled jobs in one process,
 * so dev runs on a single free web service. Staging and prod run each one as its own service.
 */
const env = loadEnv();
if (env.APP_ENV === 'staging' || env.APP_ENV === 'prod') {
  process.stderr.write(
    'all-in-one is for local/dev only. Run api, relay, worker and alerts-worker separately.\n',
  );
  process.exit(1);
}

const c = await createContainer(env, 'all-in-one');
exitOnFatal(c.log);
const ac = new AbortController();

const sub = c.redis.duplicate();
sub.on('error', (err) => c.log.error({ err }, 'redis subscriber error'));
const app = await buildApp(c, { hub: new RealtimeHub(sub, c.log) });
await app.listen({ host: env.HOST, port: env.PORT });

const running = [
  runRelay(c.pool, c.queue, c.log, ac.signal, env.RELAY_LISTEN_DATABASE_URL ?? env.DATABASE_URL),
  runConsumer({
    c,
    queue: 'default',
    name: 'notification-worker',
    handlers: notificationHandlers,
    signal: ac.signal,
  }),
  runConsumer({ c, queue: 'sos', name: 'alerts-fanout', handlers: alertHandlers, signal: ac.signal }),
  runJobs(c, ac.signal),
];

/** Every job is safe to run twice. SMS fallback every minute, timing reminders every 5, receipts every 15, the rest once an hour. */
async function runJobs(c: Container, signal: AbortSignal): Promise<void> {
  const every: Record<string, number> = {
    'check-push-receipts': 15 * 60_000,
    'timing-reminders': 5 * 60_000,
    'escalate-complaints': 15 * 60_000,
    'sms-fallback': 60_000,
  };
  const lastRun = new Map<string, number>();
  while (!signal.aborted) {
    for (const [name, job] of Object.entries(jobs)) {
      if (signal.aborted) break;
      const gap = every[name] ?? 60 * 60_000;
      if (Date.now() - (lastRun.get(name) ?? 0) < gap) continue;
      lastRun.set(name, Date.now());
      const started = Date.now();
      try {
        const result = await job(c);
        c.log.info({ job: name, ...result, ms: Date.now() - started }, 'job finished');
      } catch (err) {
        c.log.error({ err, job: name }, 'job failed');
      }
    }
    await sleep(60_000, undefined, { signal }).catch(() => undefined);
  }
}

onShutdown(async () => {
  ac.abort();
  await app.close();
  await Promise.all(running);
  await sub.quit();
  await c.close();
}, c.log);
