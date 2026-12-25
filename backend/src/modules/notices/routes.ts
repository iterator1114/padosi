import { z } from 'zod';
import type { FastifyPluginAsync } from 'fastify';
import { ColonyService } from '@/modules/colony/service.js';
import { AppError, parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  AdminListQuery,
  AdminListResult,
  CreateBody,
  CreateResult,
  ListQuery,
  ListResult,
  NeighbourhoodParams,
  NoticeParams,
  NoticeResult,
  PatchBody,
  ReachQuery,
  ReachResult,
  ReadsResult,
  RemindBody,
  RemindResult,
  SmsWebhookParams,
  SmsWebhookQuery,
} from './schemas.js';
import { NoticeService } from './service.js';
import { parseMessageCentralReceipts, parseMsg91Receipts } from './rules.js';
import { NoticeSmsService } from './sms.js';
import { safeEqual } from '@/platform/security/crypto.js';

const ADMIN_ONLY = 'Only RWA admins of the colony (`ROLE_FORBIDDEN` for anyone else).';

/** RWA notices: write and send (RWA-06), list and read report (RWA-07), residents' list and detail (RES-17, RES-18). */
export const noticesModule: FastifyPluginAsync = async (app) => {
  const svc = new NoticeService(app.c, new ColonyService(app.c));
  const sms = new NoticeSmsService(app.c);

  // ---------------------------------------------------------------- residents

  app.get(
    '/neighbourhoods/:id/notices',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED'] },
      schema: {
        tags: ['Notices'],
        summary: 'Notices list',
        description: `The Notices tab (Figma RES-17): notices this resident gets that are still showing.

**When to call:** when the tab opens, on pull-to-refresh, on a filter chip, and with \`cursor\` for the next page.

**Good to know**
- Pinned notices come first, on the first page only. Then newest first.
- Chips: All = no filter, Urgent = \`priority=urgent\`, Events = \`category=event\`, Maintenance = \`category=maintenance\`.
- \`read\` false shows the unread dot. \`read_percent\` is the "64% read" line.
- Only notices for this resident's home (all residents, their block, owners or tenants). RWA admins see every notice.
- Past "Show until" they leave the list; \`GET /v1/notices/{id}\` still opens them.
- Not a verified member of this colony: \`MEMBERSHIP_REQUIRED\`.`,
        params: NeighbourhoodParams,
        querystring: ListQuery,
        response: { 200: ListResult },
      },
    },
    async (req) =>
      svc.list(requireAuth(req), parse(NeighbourhoodParams, req.params).id, parse(ListQuery, req.query)),
  );

  app.get(
    '/notices/:id',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Notices'],
        summary: 'Notice detail',
        description: `One notice (Figma RES-18), also opened from its push (\`padosi://notices/{id}\`).

**When to call:** when a notice is opened. Then show "Got it" if \`read\` is false.

**Good to know**
- Attachment links work for 5 minutes. Open them right away; get the notice again for new links.
- \`author.colony\` + "RWA" is the sender line; \`author.role\` is "Posted by Secretary".
- Residents only get notices meant for their home; anything else is \`NOT_FOUND\`. RWA admins get drafts too.`,
        params: NoticeParams,
        response: { 200: NoticeResult },
      },
    },
    async (req) => svc.detail(requireAuth(req), parse(NoticeParams, req.params).id),
  );

  app.post(
    '/notices/:id/read',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Notices'],
        summary: 'Mark a notice read ("Got it")',
        description: `**When to call:** the user taps "Got it" on the notice.

Safe to send again. The read counts for the user's home: a home is read when anyone living there read it. No body.`,
        params: NoticeParams,
        response: { 204: { type: 'null', description: 'Marked read' } },
      },
    },
    async (req, reply) => {
      await svc.read(requireAuth(req), parse(NoticeParams, req.params).id);
      return reply.code(204).send();
    },
  );

  // ---------------------------------------------------------------- RWA admin

  app.get(
    '/neighbourhoods/:id/notices/reach',
    {
      config: { errors: ['ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Notices'],
        summary: 'How many homes an audience reaches',
        description: `The "Reach" box on New notice (Figma RWA-06).

**When to call:** when the composer opens (\`scope=all\`), and each time "Who gets it" or the picked blocks change.

${ADMIN_ONLY} Counts homes with at least one verified resident in that audience.`,
        params: NeighbourhoodParams,
        querystring: ReachQuery,
        response: { 200: ReachResult },
      },
    },
    async (req) =>
      svc.reach(requireAuth(req), parse(NeighbourhoodParams, req.params).id, parse(ReachQuery, req.query)),
  );

  app.post(
    '/neighbourhoods/:id/notices',
    {
      config: { idempotent: true, errors: ['ROLE_FORBIDDEN', 'UPSTREAM_UNAVAILABLE'] },
      schema: {
        tags: ['Notices'],
        summary: 'Send a notice, or save a draft',
        description: `New notice (Figma RWA-06). "Send notice" sends at once; "Save draft" sends \`draft: true\`.

**Files:** for each file, \`POST /v1/uploads\` with \`purpose: notice_attachment\`, PUT the file, then list it here with its name. PDF, JPEG or PNG, up to 5 MB, at most 5.

**When sent**
- Residents in the audience get a push and an inbox entry within seconds. Urgent is also pushed in quiet hours and past the daily limit.
- \`recipients\` is the number of homes it went to: the read report counts against these.
- Nobody in the audience yet: \`VALIDATION_FAILED\` on \`audience\`, and nothing is saved.
- Priority, audience and files are fixed once sent. Title, message, category, pin and "Show until" can be corrected with \`PATCH /v1/notices/{id}\`.

${ADMIN_ONLY}`,
        params: NeighbourhoodParams,
        body: CreateBody,
        response: { 200: CreateResult },
      },
    },
    async (req) =>
      svc.create(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(CreateBody, req.body),
        req.ip,
      ),
  );

  app.get(
    '/neighbourhoods/:id/admin/notices',
    {
      config: { errors: ['ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Notices'],
        summary: 'All notices of the colony, for its RWA',
        description: `The Notices table (Figma RWA-07): sent notices and drafts, newest first, with read %.

**When to call:** when Notices opens, after sending or editing, and with \`cursor\` for the next page.

**Good to know**
- Empty list: show "Send your first notice" (Figma RWA-S05).
- Columns: Notice = \`title\`, Sent = \`published_at\` (Draft when null), Priority, Read = \`read_percent\`.
- Click a row: \`GET /v1/notices/{id}/reads\` for the side panel.

${ADMIN_ONLY}`,
        params: NeighbourhoodParams,
        querystring: AdminListQuery,
        response: { 200: AdminListResult },
      },
    },
    async (req) =>
      svc.adminList(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(AdminListQuery, req.query),
      ),
  );

  app.patch(
    '/notices/:id',
    {
      config: { errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION', 'UPSTREAM_UNAVAILABLE'] },
      schema: {
        tags: ['Notices'],
        summary: 'Edit a notice',
        description: `Changes only the fields you send and returns the notice.

**Drafts:** every field. **Sent notices:** title, message, category, pin and "Show until" only, without a new push; priority, audience or files give \`INVALID_STATE_TRANSITION\`.

\`attachments\` is the full new list: files already on the draft stay when listed again.

${ADMIN_ONLY}`,
        params: NoticeParams,
        body: PatchBody,
        response: { 200: NoticeResult },
      },
    },
    async (req) =>
      svc.patch(requireAuth(req), parse(NoticeParams, req.params).id, parse(PatchBody, req.body), req.ip),
  );

  app.post(
    '/notices/:id/publish',
    {
      config: { idempotent: true, errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Notices'],
        summary: 'Send a draft',
        description: `**When to call:** "Send notice" on a saved draft. Same as sending from \`POST /v1/neighbourhoods/{id}/notices\`.

Already sent: \`INVALID_STATE_TRANSITION\`. ${ADMIN_ONLY}`,
        params: NoticeParams,
        response: { 200: CreateResult },
      },
    },
    async (req) => svc.publish(requireAuth(req), parse(NoticeParams, req.params).id, req.ip),
  );

  app.post(
    '/notices/:id/expire',
    {
      config: { idempotent: true, errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Notices'],
        summary: 'Take a notice down',
        description: `Residents stop seeing it in their list now. The read report stays. Returns the notice.

Drafts: \`INVALID_STATE_TRANSITION\` (delete them instead). ${ADMIN_ONLY}`,
        params: NoticeParams,
        response: { 200: NoticeResult },
      },
    },
    async (req) => svc.expire(requireAuth(req), parse(NoticeParams, req.params).id, req.ip),
  );

  app.delete(
    '/notices/:id',
    {
      config: { errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Notices'],
        summary: 'Delete a draft',
        description: `Drafts only. A sent notice gives \`INVALID_STATE_TRANSITION\`: take it down instead. No body. ${ADMIN_ONLY}`,
        params: NoticeParams,
        response: { 204: { type: 'null', description: 'Deleted' } },
      },
    },
    async (req, reply) => {
      await svc.remove(requireAuth(req), parse(NoticeParams, req.params).id, req.ip);
      return reply.code(204).send();
    },
  );

  app.get(
    '/notices/:id/reads',
    {
      config: { errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Notices'],
        summary: 'Read report',
        description: `The side panel on Notices (Figma RWA-07): "78% · 321 of 412 families read it", by block, and who has not read it yet.

**When to call:** when a row is clicked, and again every minute while the panel stays open.

**Good to know**
- Counts homes the notice was sent to, fixed when it was sent. A home is read when anyone there read it.
- \`unread\` lists at most 500 homes; \`unread_count\` is the full number.
- Drafts: \`INVALID_STATE_TRANSITION\`.

${ADMIN_ONLY}`,
        params: NoticeParams,
        response: { 200: ReadsResult },
      },
    },
    async (req) => svc.reads(requireAuth(req), parse(NoticeParams, req.params).id),
  );

  app.post(
    '/notices/:id/remind',
    {
      config: {
        idempotent: true,
        errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION', 'RATE_LIMITED'],
      },
      schema: {
        tags: ['Notices'],
        summary: 'Remind homes that have not read it',
        description: `The button under "Not read yet" in the Notices side panel (Figma RWA-07).

**Which button to show:** from \`GET /v1/notices/{id}/reads\` → \`reminders\`.
- \`sms_available\` false (normal, important): **"Remind {x} on the app"** → \`channel: push\`. Everyone living in a home that has not read it gets a push and an inbox item. Again only after 6 hours: \`push_next_at\`; earlier gives \`RATE_LIMITED\` with \`retry_after_s\`.
- \`sms_available\` true (urgent): **"Send SMS to {x} who haven’t read"** → \`channel: sms\`. One SMS to one person per home (the owner first), once per notice. When \`sms_sent_at\` is set, show "SMS sent" with \`sms\` counts instead of the button. If nobody presses it, the SMS goes out by itself 24 hours after the notice (BR-20, \`sms_sent_by: auto\`).

{x} is \`unread_count\`.

**Errors**
- \`VALIDATION_FAILED\` (path \`channel\`): SMS for a notice that is not urgent.
- \`INVALID_STATE_TRANSITION\`: a draft, a notice no longer showing, every home has read it, or the SMS already went out.

People who turned notices off in their settings get no push and no SMS. Returns at once; the sending runs in the background.

${ADMIN_ONLY}`,
        params: NoticeParams,
        body: RemindBody,
        response: { 200: RemindResult },
      },
    },
    async (req) =>
      svc.remind(requireAuth(req), parse(NoticeParams, req.params).id, parse(RemindBody, req.body), req.ip),
  );

  // ---------------------------------------------------------------- SMS vendors

  app.post(
    '/webhooks/sms/:vendor',
    {
      config: { public: true, errors: ['TOKEN_INVALID'] },
      schema: {
        tags: ['Webhooks'],
        summary: 'SMS delivery reports',
        description: `Called by the SMS vendors, never by the apps. Marks notice SMS as delivered or failed; with no report in \`SMS_RECEIPT_WAIT_S\` seconds the fallback vendor sends it again.

**Setup** (URL: \`https://<api>/v1/webhooks/sms/<vendor>?key=<SMS_WEBHOOK_KEY>\`)
- \`msg91\`: MSG91 dashboard → SMS → Webhook (New), method POST, JSON body with \`requestId\`, \`status\` and \`failureReason\`.
- \`messagecentral\`: ask Message Central support to send delivery reports (DLR) to this URL. Body: \`{ messageId, status, errorCode }\`.

A wrong or missing key gives 401 \`TOKEN_INVALID\`. Anything else gets 200, even reports for unknown messages, so the vendor does not pause the webhook.`,
        params: SmsWebhookParams,
        querystring: SmsWebhookQuery,
        response: { 200: z.object({ received: z.literal(true) }) },
      },
    },
    async (req) => {
      const { vendor } = parse(SmsWebhookParams, req.params);
      const { key } = parse(SmsWebhookQuery, req.query);
      const expected = app.c.env.SMS_WEBHOOK_KEY;
      if (!expected || !key || !safeEqual(Buffer.from(key), Buffer.from(expected)))
        throw new AppError('TOKEN_INVALID', 'Wrong webhook key.');
      const reports =
        vendor === 'msg91' ? parseMsg91Receipts(req.body) : parseMessageCentralReceipts(req.body);
      const changed = await sms.receipts(vendor, reports);
      req.log.info({ vendor, reports: reports.length, changed }, 'sms delivery reports');
      return { received: true as const };
    },
  );
};
