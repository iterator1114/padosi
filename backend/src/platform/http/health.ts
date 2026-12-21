import type { FastifyPluginAsync } from 'fastify';

const CHECK_TIMEOUT_MS = 1_500;

/** Resolves true/false within the timeout; a hung dependency must not hang the health check. */
async function check(probe: () => Promise<unknown>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      probe().then(
        () => true,
        () => false,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * /health/live: the process is up (ECS restarts the task if this fails).
 * /health/ready: dependencies reachable (ALB stops sending traffic if this fails).
 */
export const healthRoutes: FastifyPluginAsync = async (app) => {
  const config = { public: true, rateLimit: false };

  app.get(
    '/health/live',
    {
      config,
      logLevel: 'silent',
      schema: {
        tags: ['Health'],
        summary: 'Is the server running?',
        description: 'Answers 200 while the process is up. Does not check the database.',
      },
    },
    async () => ({ status: 'ok' }),
  );

  app.get(
    '/health/ready',
    {
      config,
      logLevel: 'warn',
      schema: {
        tags: ['Health'],
        summary: 'Are the database and Redis reachable?',
        description: 'Answers 200 when both work, 503 with the failing one marked false otherwise.',
      },
    },
    async (_req, reply) => {
      const [db, redis] = await Promise.all([
        check(() => app.c.pool.query('select 1')),
        check(() => app.c.redis.ping()),
      ]);
      const ok = db && redis;
      return reply.code(ok ? 200 : 503).send({ status: ok ? 'ok' : 'degraded', checks: { db, redis } });
    },
  );
};
