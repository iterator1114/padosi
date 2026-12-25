import { ColonyService } from '@/modules/colony/service.js';
import { ConfigService } from '@/modules/config/service.js';
import { notifyBucket } from '@/modules/feed/rules.js';
import { FeedService } from '@/modules/feed/service.js';
import { NoticeService } from '@/modules/notices/service.js';
import { NoticeSmsService } from '@/modules/notices/sms.js';
import { NotificationService, type NotifyInput } from '@/modules/notifications/service.js';
import { StatusService } from '@/modules/status/service.js';
import { VerificationService } from '@/modules/verification/service.js';
import type { Container } from '@/platform/container.js';
import type { HandlerContext, HandlerMap } from '@/platform/queue/consumer.js';
import { publishRealtime } from '@/platform/realtime/hub.js';

/**
 * Consumers of the default queue. One entry per topic; handlers must be idempotent.
 * `notify` is: the same event id never creates a second notification, and a retry only finishes
 * the pushes that did not go out.
 */

// Services are built once per process, on first use.
const services = new WeakMap<
  Container,
  {
    notify: NotificationService;
    verification: VerificationService;
    notices: NoticeService;
    feed: FeedService;
    status: StatusService;
  }
>();
function svc(c: Container) {
  let s = services.get(c);
  if (!s) {
    const colony = new ColonyService(c);
    const notices = new NoticeService(c, colony);
    s = {
      notify: new NotificationService(c),
      verification: new VerificationService(c, colony),
      notices,
      feed: new FeedService(c, notices),
      status: new StatusService(c),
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

  // RWA notice sent: everyone in its audience (not the author). Urgent also goes in quiet hours.
  'notice.published': async (event, ctx) => {
    const p = event.payload as { notice_id: string };
    const n = await svc(ctx.c).notices.audience(p.notice_id);
    if (!n) return;
    // Open apps refresh their Notices list. Only the id: the colony channel also reaches people outside the audience.
    await publishRealtime(ctx.c.redis, `nbhd:${n.neighbourhoodId}`, 'notice.published', { id: n.id }).catch(
      (err: unknown) => ctx.log.warn({ err }, 'realtime publish failed'),
    );
    if (n.userIds.length === 0) return;
    await send(ctx, {
      type: n.priority === 'urgent' ? 'notice.urgent' : 'notice.published',
      userIds: n.userIds,
      eventId: event.event_id,
      params: { notice_id: n.id, title: n.title },
    });
  },

  // BE-35: the RWA's "Remind" button, or the urgent SMS sent by itself after 24 hours.
  'notice.reminder_requested': async (event, ctx) => {
    const p = event.payload as { notice_id: string; channel: 'push' | 'sms' };
    if (p.channel === 'sms') {
      const r = await new NoticeSmsService(ctx.c).sendRound(p.notice_id);
      ctx.log.info({ notice_id: p.notice_id, ...r }, 'notice sms round');
      return;
    }
    const n = await svc(ctx.c).notices.unreadAudience(p.notice_id);
    if (!n || n.userIds.length === 0) return;
    await send(ctx, {
      type: 'notice.reminder',
      userIds: n.userIds,
      eventId: event.event_id,
      params: { notice_id: n.id, title: n.title },
    });
  },

  // RES-16: replies. One notification per post (or thread) per 30 minutes: the event id is the window.
  'post.commented': async (event, ctx) => {
    const p = event.payload as { comment_id: string };
    const a = await svc(ctx.c).feed.commentAudience(p.comment_id);
    if (!a) return;
    const bucket = notifyBucket(new Date(event.occurred_at));
    const params = { post_id: a.postId, name: a.commenterName ?? '' };
    if (a.parentAuthor)
      await send(ctx, {
        type: 'feed.reply',
        userIds: [a.parentAuthor],
        eventId: `feed.reply:${a.threadId}:${bucket}`,
        params,
      });
    if (a.postAuthor)
      await send(ctx, {
        type: 'feed.comment',
        userIds: [a.postAuthor],
        eventId: `feed.comment:${a.postId}:${bucket}`,
        params,
      });
  },

  // Colony Status: open apps refresh on every report. Followers get a push only when a problem starts
  // or is fixed: one per status row, so merged reports never push twice.
  'status.changed': async (event, ctx) => {
    const p = event.payload as {
      status_id: string;
      neighbourhood_id: string;
      kind: string;
      change: 'issue_new' | 'issue_update' | 'restored' | 'ok';
      by_rwa: boolean;
      user_id: string;
    };
    await publishRealtime(ctx.c.redis, `nbhd:${p.neighbourhood_id}`, 'status.changed', {
      id: p.status_id,
      kind: p.kind,
    }).catch((err: unknown) => ctx.log.warn({ err }, 'realtime publish failed'));
    if (p.change !== 'issue_new' && p.change !== 'restored') return;
    const a = await svc(ctx.c).status.audience(p.status_id, p.user_id);
    if (!a || a.userIds.length === 0) return;
    const type = p.change === 'issue_new' ? 'status.issue' : 'status.restored';
    await send(ctx, {
      type,
      userIds: a.userIds,
      eventId: `${type}:${p.status_id}`,
      params: { kind: p.kind, by_rwa: String(p.by_rwa) },
    });
  },

  // A colony made in the Padosi team console (CON-03). Nobody to tell yet: residents join by invite link.
  'colony.created': async (event, { log }) => {
    log.info(
      { neighbourhood_id: (event.payload as { neighbourhood_id: string }).neighbourhood_id },
      'colony created',
    );
  },

  // RES-13: a family invite was sent. The inviter shares it on WhatsApp; nothing to push.
  'household.invited': async (event, { log }) => {
    log.info({ invite_id: (event.payload as { invite_id: string }).invite_id }, 'household invite sent');
  },

  // RES-13: tell the person who sent the link that their family member joined.
  'household.joined': async (event, ctx) => {
    const p = event.payload as { invited_by: string; membership_id: string };
    await send(ctx, {
      type: 'household.joined',
      userIds: [p.invited_by],
      eventId: event.event_id,
      params: { membership_id: p.membership_id },
    });
  },

  // A new RWA admin claim waits in the Padosi team console (CON-05). No push to the team yet.
  'rwa.claim_created': async (event, { log }) => {
    log.info(
      { claim_id: (event.payload as { claim_id: string }).claim_id },
      'rwa admin claim waiting for review',
    );
  },

  // BR-05: the Padosi team decided an RWA admin claim. The claimant's open apps reload their homes.
  'rwa.claim_decided': async (event, ctx) => {
    const p = event.payload as { user_id: string; status: 'approved' | 'rejected'; claim_id: string };
    await send(ctx, {
      type: p.status === 'approved' ? 'rwa.claim_approved' : 'rwa.claim_rejected',
      userIds: [p.user_id],
      eventId: event.event_id,
      params: { claim_id: p.claim_id },
    });
  },

  // BE-41: an RWA admin changed the committee. Tell who was added or taken off, not the one who did it.
  'rwa.committee_changed': async (event, ctx) => {
    const p = event.payload as { changed_by: string; added: string[]; removed: string[] };
    const others = (ids: string[]) => ids.filter((id) => id !== p.changed_by);
    if (others(p.added).length)
      await send(ctx, {
        type: 'rwa.committee_added',
        userIds: others(p.added),
        eventId: event.event_id,
        params: {},
      });
    if (others(p.removed).length)
      await send(ctx, {
        type: 'rwa.committee_removed',
        userIds: others(p.removed),
        eventId: event.event_id,
        params: {},
      });
  },

  // BR-06: removed by the RWA. A move-out is the user's own doing: nothing to tell.
  'membership.ended': async (event, ctx) => {
    const p = event.payload as { user_id: string; by: 'self' | 'rwa' | 'household' };
    if (p.by === 'self') return;
    await send(ctx, {
      type: p.by === 'rwa' ? 'membership.removed' : 'membership.household_ended',
      userIds: [p.user_id],
      eventId: event.event_id,
      params: {},
    });
  },

  // Complaints (F19): a new one goes to the RWA admins; RWA updates to the raiser and "Me too" people.
  'complaint.created': async (event, ctx) => {
    const p = event.payload as {
      ticket_id: string;
      neighbourhood_id: string;
      number: number;
      category: string;
    };
    const admins = await svc(ctx.c).verification.rwaAdminIds(p.neighbourhood_id);
    if (admins.length === 0) return;
    await send(ctx, {
      type: 'complaint.new',
      userIds: admins,
      eventId: event.event_id,
      params: { ticket_id: p.ticket_id, number: p.number, category: p.category },
    });
  },

  'complaint.updated': async (event, ctx) => {
    const p = event.payload as { ticket_id: string; number: number; resolved: boolean; user_ids: string[] };
    await send(ctx, {
      type: p.resolved ? 'complaint.resolved' : 'complaint.updated',
      userIds: p.user_ids,
      eventId: event.event_id,
      params: { ticket_id: p.ticket_id, number: p.number },
    });
  },

  'complaint.reopened': async (event, ctx) => {
    const p = event.payload as { ticket_id: string; neighbourhood_id: string; number: number };
    const admins = await svc(ctx.c).verification.rwaAdminIds(p.neighbourhood_id);
    if (admins.length === 0) return;
    await send(ctx, {
      type: 'complaint.reopened',
      userIds: admins,
      eventId: event.event_id,
      params: { ticket_id: p.ticket_id, number: p.number },
    });
  },

  // BE-67: past the time limit, to the President (or Secretary).
  'complaint.escalated': async (event, ctx) => {
    const p = event.payload as { ticket_id: string; number: number; user_ids: string[] };
    await send(ctx, {
      type: 'complaint.escalated',
      userIds: p.user_ids,
      eventId: event.event_id,
      params: { ticket_id: p.ticket_id, number: p.number },
    });
  },

  'banner.published': async (event, ctx) => {
    const p = event.payload as { banner_id: string };
    const found = await new ConfigService(ctx.c).bannerForRwa(p.banner_id);
    if (!found || found.userIds.length === 0) return;
    await send(ctx, {
      type: 'banner.rwa',
      userIds: found.userIds,
      eventId: event.event_id,
      params: { text_en: found.banner.text.en, text_hi: found.banner.text.hi ?? '' },
    });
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
