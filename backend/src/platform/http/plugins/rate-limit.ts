import fp from 'fastify-plugin';
import { AppError } from '@/platform/http/errors.js';

/**
 * Fixed one-minute window in Redis, per user (signed in) or per IP. Shared by all API tasks.
 * Runs after auth, so a signed-in user is limited by account and not by a shared office IP.
 * Endpoint-specific limits (OTP, posts, alerts) live in their services.
 */
export const rateLimitPlugin = fp(async (app) => {
  const limit = app.c.env.RATE_LIMIT_PER_MIN;

  app.addHook('onRequest', async (req, reply) => {
    if (!req.routeOptions.url || req.routeOptions.config.rateLimit === false) return;

    const who = req.auth ? `u:${req.auth.userId}` : `ip:${req.ip}`;
    const now = Date.now();
    const key = `rl:${who}:${Math.floor(now / 60_000)}`;
    let count: number;
    try {
      const res = await app.c.redis.multi().incr(key).expire(key, 70).exec();
      count = Number(res?.[0]?.[1] ?? 0);
    } catch (err) {
      req.log.warn({ err }, 'rate limiter unavailable, allowing request');
      return;
    }
    reply.header('x-ratelimit-limit', limit);
    reply.header('x-ratelimit-remaining', Math.max(0, limit - count));
    if (count > limit) {
      throw new AppError('RATE_LIMITED', undefined, { retry_after_s: 60 - Math.floor((now / 1000) % 60) });
    }
  });
});
