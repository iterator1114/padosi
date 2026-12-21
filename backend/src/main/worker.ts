import { loadEnv } from '@/config/env.js';
import { createContainer } from '@/platform/container.js';
import { runConsumer } from '@/platform/queue/consumer.js';
import { exitOnFatal, onShutdown } from '@/platform/shutdown.js';
import { notificationHandlers } from '@/workers/notification-handlers.js';

/** Notification worker: consumes the default queue. Scales on queue depth. */
const env = loadEnv();
const c = await createContainer(env, 'notification-worker');
exitOnFatal(c.log);

const ac = new AbortController();
const running = runConsumer({
  c,
  queue: 'default',
  name: 'notification-worker',
  handlers: notificationHandlers,
  signal: ac.signal,
});

onShutdown(async () => {
  ac.abort();
  await running;
  await c.close();
}, c.log);
