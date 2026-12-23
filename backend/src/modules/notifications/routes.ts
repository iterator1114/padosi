import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  InboxQuery,
  InboxResult,
  PrefsBody,
  PrefsResult,
  ReadBody,
  ReadResult,
  type PrefsInput,
} from './schemas.js';
import { NotificationService } from './service.js';

/** In-app inbox and notification settings (Figma RES-21, RES-24). Push tokens live in identity. */
export const notificationsModule: FastifyPluginAsync = async (app) => {
  const svc = new NotificationService(app.c);

  app.get(
    '/me/notifications',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'My notifications (inbox)',
        description: `Newest first, 20 at a time. Every notification is here, also the ones that were not pushed (muted, quiet hours, daily limit).

**When to call:** when the Notifications screen opens, on pull-to-refresh, and with \`cursor\` for the next page.

**Good to know**
- \`title\` and \`body\` are already in the user's language at the time it was sent.
- \`unread_count\` is for the bell badge.
- While the app is open, new ones also arrive on the WebSocket as \`notification.created\` (same shape as an item here). Add it to the top of the list.
- Tapping a push gives \`notification_id\` and \`deeplink\` in its data: open the screen and mark it read.`,
        querystring: InboxQuery,
        response: { 200: InboxResult },
      },
    },
    async (req) => svc.inbox(requireAuth(req), parse(InboxQuery, req.query).cursor),
  );

  app.post(
    '/me/notifications/read',
    {
      config: { idempotent: true },
      schema: {
        tags: ['Notifications'],
        summary: 'Mark notifications read',
        description: `**When to call:** the user opens a notification (\`ids\` with its id), or taps "Mark all read" (\`all: true\`).

Returns the new \`unread_count\` for the badge. Ids that are already read or not the user's are ignored.`,
        body: ReadBody,
        response: { 200: ReadResult },
      },
    },
    async (req) => svc.markRead(requireAuth(req), parse(ReadBody, req.body)),
  );

  app.get(
    '/me/notification-preferences',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'My notification settings',
        description: `Which kinds of notification are pushed, and quiet hours.

**When to call:** when the notification part of Settings opens.

**Good to know**
- Show every key of \`categories\` as a switch. Keys in \`always_on\` (safety, account) are on and cannot be changed: show them disabled.
- Quiet hours default to 22:00–07:00 (India time). Safety alerts and account messages still come in quiet hours.
- At most 8 non-safety pushes in 24 hours; the rest only go to the inbox.`,
        response: { 200: PrefsResult },
      },
    },
    async (req) => svc.getPrefs(requireAuth(req)),
  );

  app.put(
    '/me/notification-preferences',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'Save notification settings',
        description: `Changes only the categories you send, and quiet hours if sent. Returns all settings.

**When to call:** a switch is flipped, or quiet hours are saved.

**Good to know**
- Sending \`safety\` or \`account\` gives \`VALIDATION_FAILED\`: they are always on.
- Same \`from\` and \`to\` turns quiet hours off.`,
        body: PrefsBody,
        response: { 200: PrefsResult },
      },
    },
    async (req) => svc.putPrefs(requireAuth(req), parse(PrefsBody, req.body) as PrefsInput),
  );
};
