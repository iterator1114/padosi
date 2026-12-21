import { loadEnv } from '@/config/env.js';
import { createContainer } from '@/platform/container.js';
import { buildApp } from '@/platform/http/app.js';
import { RealtimeHub } from '@/platform/realtime/hub.js';
import { exitOnFatal, onShutdown } from '@/platform/shutdown.js';

/** Core API: REST + WebSocket. Stateless, so ECS can run as many tasks as traffic needs. */
const env = loadEnv();
const c = await createContainer(env, 'api');
exitOnFatal(c.log);

const sub = c.redis.duplicate();
sub.on('error', (err) => c.log.error({ err }, 'redis subscriber error'));
const hub = new RealtimeHub(sub, c.log);
const app = await buildApp(c, { hub });

await app.listen({ host: env.HOST, port: env.PORT });

onShutdown(async () => {
  await app.close(); // stops accepting, waits for in-flight requests
  await sub.quit();
  await c.close();
}, c.log);
