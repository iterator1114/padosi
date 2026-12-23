import { ColonyService } from '@/modules/colony/service.js';
import { NotificationService, type NotifyInput } from '@/modules/notifications/service.js';
import { VerificationService } from '@/modules/verification/service.js';
import type { Container } from '@/platform/container.js';
import type { HandlerContext, HandlerMap } from '@/platform/queue/consumer.js';

/**
 * Consumers of the default queue. One entry per topic; handlers must be idempotent.
 * `notify` is: the same event id never creates a second notification, and a retry only finishes
 * the pushes that did not go out.
 */

// Services are built once per process, on first use.
const services = new WeakMap<Container, { notify: NotificationService; verification: VerificationService }>();
function svc(c: Container) {
  let s = services.get(c);
  if (!s) {
    s = {
      notify: new NotificationService(c),
      verification: new VerificationService(c, new ColonyService(c)),
    };
    services.set(c, s);
  }
  return s;
}

async function send(ctx: HandlerContext, input: NotifyInput): Promise<void> {
  const r = await svc(ctx.c).notify.notify(input);
  ctx.log.info({ type: input.type, ...r }, 'notification sent');
}

export const notificationHandlers: HandlerMap = {
  // TR-AUTH-15: tell the user's other devices about the new login.
  'identity.session_created': async (event, ctx) => {
    const p = event.payload as { user_id: string; session_id: string; is_new_user: boolean };
    if (p.is_new_user) return;
    await send(ctx, {
      type: 'account.new_login',
      userIds: [p.user_id],
      eventId: event.event_id,
      exceptSessionId: p.session_id,
    });
  },

  // TR-AUTH-09: an old refresh token came back; the session is already revoked.
  'identity.refresh_reuse_detected': async (event, ctx) => {
    const p = event.payload as { user_id: string; session_id: string };
    await send(ctx, {
      type: 'account.login_reuse',
      userIds: [p.user_id],
      eventId: event.event_id,
      exceptSessionId: p.session_id,
    });
  },

  'identity.role_added': async (event, { log }) => {
    const p = event.payload as { user_id: string; role: string };
    log.info(p, 'role added');
  },

  'colony.join_requested': async (event, ctx) => {
    const p = event.payload as { neighbourhood_id: string };
    const admins = await svc(ctx.c).verification.rwaAdminIds(p.neighbourhood_id);
    if (admins.length === 0) return;
    await send(ctx, { type: 'rwa.join_requested', userIds: admins, eventId: event.event_id });
  },

  'verification.document_submitted': async (event, ctx) => {
    const p = event.payload as { neighbourhood_id: string };
    const admins = await svc(ctx.c).verification.rwaAdminIds(p.neighbourhood_id);
    if (admins.length === 0) return;
    await send(ctx, { type: 'rwa.document_submitted', userIds: admins, eventId: event.event_id });
  },

  'verification.vouch_requested': async (event, ctx) => {
    const p = event.payload as { membership_id: string; voucher_user_id: string };
    await send(ctx, {
      type: 'verification.vouch_requested',
      userIds: [p.voucher_user_id],
      eventId: event.event_id,
      params: { membership_id: p.membership_id },
    });
  },

  'verification.vouched': async (event, ctx) => {
    const p = event.payload as { user_id?: string; vouch_count: number; vouches_needed?: number };
    if (!p.user_id) return; // events from before user_id was added
    await send(ctx, {
      type: 'verification.vouched',
      userIds: [p.user_id],
      eventId: event.event_id,
      params: { count: p.vouch_count, needed: p.vouches_needed ?? 2 },
    });
  },

  'verification.decided': async (event, ctx) => {
    const p = event.payload as { user_id: string; membership_id: string; status: 'verified' | 'rejected' };
    await send(ctx, {
      type: p.status === 'verified' ? 'verification.verified' : 'verification.rejected',
      userIds: [p.user_id],
      eventId: event.event_id,
      params: { membership_id: p.membership_id },
    });
  },

  'verification.document_rejected': async (event, ctx) => {
    const p = event.payload as { user_id: string; membership_id: string };
    await send(ctx, {
      type: 'verification.document_rejected',
      userIds: [p.user_id],
      eventId: event.event_id,
      params: { membership_id: p.membership_id },
    });
  },
};
