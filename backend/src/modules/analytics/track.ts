import { sql } from 'drizzle-orm';
import type { Env } from '@/config/env.js';
import type { Tx } from '@/platform/db/client.js';
import type { Logger } from '@/platform/logger.js';
import { hmac } from '@/platform/security/crypto.js';
import { CATALOGUE_VERSION, checkEvent } from './catalogue.js';

/** Pseudonymous id: the same for one user, and not reversible to their id without the server secret. */
export const anonId = (env: Pick<Env, 'PHONE_HASH_PEPPER'>, userId: string) =>
  hmac(env.PHONE_HASH_PEPPER, `analytics:${userId}`).toString('hex').slice(0, 32);

export interface ServerEvent {
  /** A catalogue event with source 'server'. */
  name: string;
  /** Whose action it is (or whom it is about): counted for this person, if they gave consent. */
  userId: string;
  nbhdId: string | null;
  props?: Record<string, string | number | boolean>;
}

/**
 * Writes an analytics event inside the action's own transaction (TR-DATA-01): saved together with
 * the action, so it is counted exactly once, and gone if the action rolls back. It runs in a
 * savepoint and never fails the action: a problem is logged and the event is skipped.
 */
export async function trackServer(
  tx: Tx,
  c: { env: Pick<Env, 'PHONE_HASH_PEPPER'>; log: Logger },
  e: ServerEvent,
): Promise<void> {
  const props = e.props ?? {};
  const reason = checkEvent(e.name, props, 'server');
  if (reason) {
    c.log.error({ event: e.name, reason }, 'server analytics event does not match the catalogue');
    return;
  }
  try {
    await tx.transaction((sp) =>
      sp.execute(sql`SELECT track_server_event(${e.name}, ${e.userId}::uuid, ${anonId(c.env, e.userId)},
        ${e.nbhdId}::uuid, ${JSON.stringify(props)}::jsonb, ${CATALOGUE_VERSION})`),
    );
  } catch (err) {
    c.log.warn({ err, event: e.name }, 'server analytics event skipped');
  }
}
