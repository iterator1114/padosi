import { and, eq } from 'drizzle-orm';
import fp from 'fastify-plugin';
import { idempotencyKeys } from '@/platform/db/schema.js';
import { isUuid } from '@/platform/ids.js';
import { safeEqual, sha256 } from '@/platform/security/crypto.js';
import { AppError } from '@/platform/http/errors.js';

const STALE_AFTER_MS = 60_000;

/**
 * TR-API-04: a retried write (mobile networks drop a lot) must not run twice.
 * The first request claims (scope, key); a repeat with the same body gets the stored response,
 * a repeat with a different body gets 409. Rows are deleted after 24 h by the cleanup job.
 */
export const idempotencyPlugin = fp(async (app) => {
  const { db } = app.c;

  app.addHook('preHandler', async (req, reply) => {
    if (!req.routeOptions.config.idempotent) return;

    const key = req.headers['idempotency-key'];
    if (!isUuid(key)) {
      throw new AppError('VALIDATION_FAILED', 'Idempotency-Key header (UUID) is required.', {
        issues: [{ path: 'Idempotency-Key', message: 'required uuid' }],
      });
    }
    const scope = req.auth ? req.auth.userId : `ip:${req.ip}`;
    const requestHash = sha256(`${req.method} ${req.routeOptions.url} ${JSON.stringify(req.body ?? null)}`);

    const claimed = await db
      .insert(idempotencyKeys)
      .values({ scope, key, requestHash, status: 'processing' })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });
    if (claimed.length > 0) {
      req.idem = { scope, key };
      return;
    }

    const where = and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key));
    const [row] = await db.select().from(idempotencyKeys).where(where).limit(1);
    if (!row || !safeEqual(row.requestHash, requestHash)) {
      throw new AppError('IDEMPOTENCY_CONFLICT', 'This Idempotency-Key was used for a different request.');
    }
    if (row.status === 'processing') {
      // The first attempt died mid-way (client gone, task killed): let this retry take over.
      if (Date.now() - row.createdAt.getTime() > STALE_AFTER_MS) {
        await db.update(idempotencyKeys).set({ createdAt: new Date() }).where(where);
        req.idem = { scope, key };
        return;
      }
      throw new AppError('IDEMPOTENCY_CONFLICT', 'The first request with this key is still running.');
    }
    reply.header('idempotent-replay', 'true');
    reply.code(row.responseStatus ?? 200);
    return reply.send(row.responseBody ?? undefined);
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const idem = req.idem;
    if (!idem) return payload;
    const where = and(eq(idempotencyKeys.scope, idem.scope), eq(idempotencyKeys.key, idem.key));
    try {
      if (reply.statusCode >= 500) {
        // Server-side failure: free the key so the client can retry.
        await db.delete(idempotencyKeys).where(where);
      } else {
        let body: unknown = null;
        if (typeof payload === 'string' && payload.length > 0) {
          try {
            body = JSON.parse(payload);
          } catch {
            body = payload;
          }
        }
        await db
          .update(idempotencyKeys)
          .set({ status: 'done', responseStatus: reply.statusCode, responseBody: body })
          .where(where);
      }
    } catch (err) {
      req.log.error({ err }, 'failed to store idempotent response');
    }
    return payload;
  });
});
