import { loadEnv } from '@/config/env.js';
import { createContainer } from '@/platform/container.js';
import { runConsumer } from '@/platform/queue/consumer.js';
import { exitOnFatal, onShutdown } from '@/platform/shutdown.js';
import { alertHandlers } from '@/workers/alert-handlers.js';

/** Alerts fan-out: consumes the SOS queue only. Separate deploy, min 1 task always. */
const env = loadEnv();
const c = await createContainer(env, 'alerts-fanout');
exitOnFatal(c.log);

const ac = new AbortController();
const running = runConsumer({
  c,
  queue: 'sos',
  name: 'alerts-fanout',
  handlers: alertHandlers,
  signal: ac.signal,
});

onShutdown(async () => {
  ac.abort();
  await running;
  await c.close();
}, c.log);
