import { loadEnv } from '@/config/env.js';
import { jobs } from '@/jobs/index.js';
import { createContainer } from '@/platform/container.js';

/** Usage: node dist/main/jobs.js <job-name>. Exit code 0 = success, so the scheduler can alert on failure. */
const name = process.argv[2] ?? '';
const job = jobs[name];

const env = loadEnv();
const c = await createContainer(env, `job:${name || 'unknown'}`);

if (!job) {
  c.log.error({ available: Object.keys(jobs) }, `unknown job "${name}"`);
  await c.close();
  process.exit(2);
}

const started = Date.now();
try {
  const result = await job(c);
  c.log.info({ ...result, ms: Date.now() - started }, 'job finished');
  await c.close();
  process.exit(0);
} catch (err) {
  c.log.error({ err }, 'job failed');
  await c.close();
  process.exit(1);
}
