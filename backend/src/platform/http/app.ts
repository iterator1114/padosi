import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance } from 'fastify';
import { registerModules } from '@/modules/index.js';
import type { Container } from '@/platform/container.js';
import { newId } from '@/platform/ids.js';
import type { RealtimeHub } from '@/platform/realtime/hub.js';
import { registerDocs, registerDocsUi } from './docs.js';
import { AppError, errorBody } from './errors.js';
import { healthRoutes } from './health.js';
import { authPlugin } from './plugins/auth.js';
import { idempotencyPlugin } from './plugins/idempotency.js';
import { rateLimitPlugin } from './plugins/rate-limit.js';
import { staffPlugin } from './plugins/staff.js';
import { realtimeRoutes } from './realtime-routes.js';
import './types.js';

export interface BuildAppOptions {
  /** Present in the API process; omitted in tests that don't need WebSockets. */
  hub?: RealtimeHub;
}

const REQUEST_ID_RE = /^[\w-]{6,64}$/;

export async function buildApp(c: Container, opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: c.log as FastifyBaseLogger,
    trustProxy: c.env.TRUST_PROXY,
    bodyLimit: 1_048_576,
    genReqId: (req) => {
      const fromLb = req.headers['x-request-id'];
      return typeof fromLb === 'string' && REQUEST_ID_RE.test(fromLb) ? fromLb : newId();
    },
  });

  app.decorate('c', c);
  await registerDocs(app);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: c.env.CORS_ORIGINS.length ? c.env.CORS_ORIGINS : false,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // The console names a downloaded file (audit log CSV) from it.
    exposedHeaders: ['content-disposition'],
    credentials: true,
  });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-request-id', req.id);
    return payload;
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof AppError) {
      if (error.status >= 500) req.log.error({ err: error }, error.message);
      const retry = error.details.retry_after_s;
      if (error.code === 'RATE_LIMITED' && typeof retry === 'number')
        reply.header('retry-after', String(retry));
      return reply.status(error.status).send(errorBody(error.code, error.message, error.details, req.id));
    }
    const fe = error as FastifyError;
    if (fe.statusCode && fe.statusCode < 500) {
      // Malformed JSON, wrong content type, body too large: framework-level client errors.
      return reply.status(fe.statusCode).send(errorBody('VALIDATION_FAILED', fe.message, {}, req.id));
    }
    req.log.error({ err: error }, 'unhandled error');
    return reply.status(500).send(errorBody('INTERNAL', 'Something went wrong.', {}, req.id));
  });

  app.setNotFoundHandler((req, reply) =>
    reply.status(404).send(errorBody('NOT_FOUND', 'Route not found.', {}, req.id)),
  );

  await app.register(healthRoutes);
  // Order matters: auth sets req.auth, rate limit keys on it, idempotency scopes by it.
  await app.register(authPlugin);
  await app.register(rateLimitPlugin);
  await app.register(staffPlugin);
  await app.register(idempotencyPlugin);
  await registerDocsUi(app);

  await app.register(registerModules, { prefix: '/v1' });
  if (opts.hub) await app.register(realtimeRoutes(opts.hub), { prefix: '/v1' });

  return app;
}
