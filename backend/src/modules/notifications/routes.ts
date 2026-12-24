import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { InboxQuery, InboxResult, PrefsBody, PrefsResult, ReadBody, ReadResult } from './schemas.js';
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
- \`title\` and \`body\` are in the user's language at the time it was sent. Send \`lang\` to get them in the language the screen shows instead.
- \`unread_count\` is for the bell badge.
- While the app is open, new ones also arrive on the WebSocket as \`notification.created\` (same shape as an item here). Add it to the top of the list.
- Tapping a push gives \`notification_id\` and \`deeplink\` in its data: open the screen and mark it read.`,
        querystring: InboxQuery,
        response: { 200: InboxResult },
      },
    },
    async (req) => {
      const q = parse(InboxQuery, req.query);
      return svc.inbox(requireAuth(req), q.cursor, q.lang);
    },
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
        description: `The Quiet hours switch and the "Notify me about" switches on the Settings screen.

**When to call:** when Settings opens.

**Good to know**
- \`categories\` has one key per switch, in screen order: notices, complaints, feed, safety. Defaults: on, on, off, on.
- Keys in \`always_on\` (safety) are shown on and disabled.
- Quiet hours default to on. Caption: \`from\`–\`to\` (India time). SOS, safety alerts and account messages still come in quiet hours.
- Join and verification updates have no switch: they are always on.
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
        description: `Changes only what you send, and returns all settings.

**When to call:** a switch is flipped. Examples: \`{ "categories": { "feed": true } }\`, \`{ "quiet_hours": { "enabled": false } }\`

**Good to know**
- Sending \`safety\` gives \`VALIDATION_FAILED\`: it is always on.
- The quiet hours window cannot be changed, only turned on or off.`,
        body: PrefsBody,
        response: { 200: PrefsResult },
      },
    },
    async (req) => svc.putPrefs(requireAuth(req), parse(PrefsBody, req.body)),
  );
};
