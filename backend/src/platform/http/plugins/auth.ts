import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import type { AccessClaims } from '@/platform/security/tokens.js';

export const denylistKey = (sessionId: string) => `deny:sid:${sessionId}`;

export function toAuthContext(c: AccessClaims): AuthContext {
  return {
    userId: c.sub,
    sessionId: c.sid,
    ver: c.ver,
    memberships: c.nbhd,
    nbhdIds: c.nbhd.map((m) => m.n),
  };
}

/** For handlers on protected routes: the hook guarantees auth is set, this narrows the type. */
export function requireAuth(req: FastifyRequest): AuthContext {
  if (!req.auth) throw new AppError('TOKEN_INVALID');
  return req.auth;
}

/** Secure by default: every matched route needs a valid access token unless `config.public` is set. */
export const authPlugin = fp(async (app) => {
  app.decorateRequest('auth', null);

  app.addHook('onRequest', async (req) => {
    if (!req.routeOptions.url || req.routeOptions.config.public) return;

    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer '))
      throw new AppError('TOKEN_INVALID', 'A Bearer access token is required.');
    const claims = await app.c.tokens.verifyAccess(header.slice(7));

    // Logout, ban and move-out revoke a session before its token expires (TR-AUTH-11/12).
    try {
      if (await app.c.redis.exists(denylistKey(claims.sid))) throw new AppError('TOKEN_INVALID');
    } catch (err) {
      if (err instanceof AppError) throw err;
      // Redis down: allow (token still expires in ≤15 min) rather than take the whole app offline.
      req.log.error({ err }, 'denylist check failed, allowing request');
    }
    req.auth = toAuthContext(claims);
  });
});
