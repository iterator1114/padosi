import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { totpCode, totpStep } from '@/platform/security/totp.js';

/**
 * Staff routes need the authenticator code of the login (Figma CON-01). Sets up an authenticator
 * for a user already in `staff` and passes the check, as the console does on first login.
 */
export async function passMfa(app: FastifyInstance, token: string): Promise<string> {
  const post = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url: `/v1${url}`,
      payload,
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() },
    });
  const setup = await post('/admin/mfa/setup', {});
  assert.equal(setup.statusCode, 200, setup.body);
  const secret: string = setup.json().secret;
  const ok = await post('/admin/mfa/verify', { code: totpCode(secret, totpStep()) });
  assert.equal(ok.statusCode, 200, ok.body);
  return secret;
}
