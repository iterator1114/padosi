import type { HandlerMap } from '@/platform/queue/consumer.js';

/**
 * Consumers of the default queue. One entry per topic; handlers must be idempotent.
 * Push/SMS sending gets wired in once the notifications module and the push provider exist.
 */
export const notificationHandlers: HandlerMap = {
  'identity.session_created': async (event, { log }) => {
    const p = event.payload as { user_id: string; session_id: string; is_new_user: boolean };
    if (p.is_new_user) return;
    // TR-AUTH-15: tell the user's other devices about the new login.
    log.info({ user_id: p.user_id, session_id: p.session_id }, 'new-device login notice queued');
  },

  'identity.refresh_reuse_detected': async (event, { log }) => {
    const p = event.payload as { user_id: string; session_id: string };
    log.warn({ user_id: p.user_id, session_id: p.session_id }, 'refresh token reuse, session revoked');
  },

  'identity.role_added': async (event, { log }) => {
    const p = event.payload as { user_id: string; role: string };
    log.info(p, 'role added');
  },
};
