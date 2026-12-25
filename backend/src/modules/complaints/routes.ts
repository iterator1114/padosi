import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  CreateBody,
  CreateResult,
  DetailResult,
  ListQuery,
  ListResult,
  NeighbourhoodParams,
  PatchBody,
  ReopenBody,
  ReportQuery,
  ReportResult,
  StatusResult,
  TicketParams,
  UpvoteResult,
} from './schemas.js';
import { ComplaintService } from './service.js';

/** Complaints (F19): resident RES-32/33/34, RWA web RWA-12/13. */
export const complaintsModule: FastifyPluginAsync = async (app) => {
  const svc = new ComplaintService(app.c);
  const tags = ['Complaints'];

  app.post(
    '/neighbourhoods/:id/tickets',
    {
      config: { idempotent: true, errors: ['MEMBERSHIP_REQUIRED', 'RATE_LIMITED', 'NOT_FOUND'] },
      schema: {
        tags,
        summary: 'Raise a complaint',
        description: `"Submit complaint" on RES-33. Verified residents only (\`MEMBERSHIP_REQUIRED\`).

**Photos:** for each, \`POST /v1/uploads\` with \`purpose: complaint_photo\`, PUT the file, then send the ids here (at most 4). An id that is unknown, someone else's or already used gives \`NOT_FOUND\`.

**Next:** open the complaint (\`GET /v1/tickets/{id}\`). If \`similar\` is not empty, you may show "Is this the same?" with those complaints.

**Good to know**
- The time limit comes from the category (security 4 h; water, lift, electricity 24 h; garbage, other 72 h; parking 7 days). The RWA can change the priority.
- The RWA admins get a notification.
- At most 5 complaints in 24 hours (\`RATE_LIMITED\`).`,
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
    '/neighbourhoods/:id/tickets',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED'] },
      schema: {
        tags,
        summary: 'Complaints list',
        description: `Residents: RES-32 (Mine / Colony tabs, status chips). RWA admins: the inbox RWA-12, with \`sort=overdue\` for "Most overdue first".

**Who sees what**
- Residents: public complaints and their own private ones. Never someone else's private complaint.
- RWA admins of the colony: all, with \`raised_by\` (name and flat) and \`assignees\` for the filter.

**Good to know**
- \`counts\` fill the chips ("Open · 5"); they ignore the \`status\` filter.
- \`status=resolved\` also lists closed complaints.
- 30 per page; send \`next_cursor\` back as \`cursor\` with the same filters.`,
        params: NeighbourhoodParams,
        querystring: ListQuery,
        response: { 200: ListResult },
      },
    },
    async (req) =>
      svc.list(requireAuth(req), parse(NeighbourhoodParams, req.params).id, parse(ListQuery, req.query)),
  );

  app.get(
    '/neighbourhoods/:id/tickets/report',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED', 'ROLE_FORBIDDEN'] },
      schema: {
        tags,
        summary: 'Monthly complaint report (RWA)',
        description: `For the committee: how many complaints were raised in a month, how many are resolved, and the average time to resolve, by category. RWA admins only.`,
        params: NeighbourhoodParams,
        querystring: ReportQuery,
        response: { 200: ReportResult },
      },
    },
    async (req) =>
      svc.report(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(ReportQuery, req.query).month,
      ),
  );

  app.get(
    '/tickets/:id',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags,
        summary: 'Complaint detail',
        description: `RES-34 for residents, RWA-13 for RWA admins: the complaint, its photos and the timeline ("Raised", "Seen by RWA", updates, "Marked fixed by RWA").

**Good to know**
- The first time an RWA admin opens it, "Seen by RWA" is added to the timeline.
- Buttons: \`can_upvote\` ("Me too"), \`can_confirm\` ("Yes, it’s fixed"), \`can_reopen\` ("Still a problem"), \`can_update\` (RWA "Update complaint").
- A private complaint of someone else gives \`NOT_FOUND\`, as does a complaint in another colony.
- Photo links work for 5 minutes (\`links_expire_at\`).`,
        params: TicketParams,
        response: { 200: DetailResult },
      },
    },
    async (req) => svc.detail(requireAuth(req), parse(TicketParams, req.params).id),
  );

  app.patch(
    '/tickets/:id',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'ROLE_FORBIDDEN', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags,
        summary: 'Update a complaint (RWA)',
        description: `"Save update" and "Mark resolved" on RWA-13. RWA admins of the colony only (\`ROLE_FORBIDDEN\`).

**What you can send** (any of them; one save adds one step to the timeline)
- \`assignee\`: "Ramesh · Plumber" as \`{ name, role }\`; \`null\` to remove. Names used before come in the list's \`assignees\`.
- \`status\`: \`open\`, \`in_progress\` or \`resolved\` ("Mark resolved").
- \`note\`: "Note for residents"; they see it in the timeline.
- \`proof_upload_ids\`: "Proof of work" photos (\`purpose: complaint_photo\`).
- \`priority\`: changes the time limit, counted from when it was raised.

**Good to know**
- A resolved or closed complaint cannot be changed (\`INVALID_STATE_TRANSITION\`); the raiser can reopen it.
- The raiser and everyone who said "Me too" get a notification. On resolved, the raiser is asked to confirm; without an answer it closes after 72 hours.
- The answer is the complaint, as in \`GET /v1/tickets/{id}\`.`,
        params: TicketParams,
        body: PatchBody,
        response: { 200: DetailResult },
      },
    },
    async (req) =>
      svc.update(requireAuth(req), parse(TicketParams, req.params).id, parse(PatchBody, req.body), req.ip),
  );

  app.post(
    '/tickets/:id/upvote',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags,
        summary: '"Me too"',
        description: `Adds this user to "23 neighbours affected". Once per person; sending again changes nothing.

Not on private complaints, your own, or closed ones (\`INVALID_STATE_TRANSITION\`). The person who says "Me too" also gets the RWA's updates.`,
        params: TicketParams,
        response: { 200: UpvoteResult },
      },
    },
    async (req) => svc.upvote(requireAuth(req), parse(TicketParams, req.params).id, true),
  );

  app.delete(
    '/tickets/:id/upvote',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags,
        summary: 'Undo "Me too"',
        description: `Takes this user's "Me too" back. Safe to send again.`,
        params: TicketParams,
        response: { 200: UpvoteResult },
      },
    },
    async (req) => svc.upvote(requireAuth(req), parse(TicketParams, req.params).id, false),
  );

  app.post(
    '/tickets/:id/confirm',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'ROLE_FORBIDDEN', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags,
        summary: '"Yes, it’s fixed"',
        description: `The raiser confirms a resolved complaint: it closes. Only the raiser (\`ROLE_FORBIDDEN\`), only while resolved (\`INVALID_STATE_TRANSITION\`).`,
        params: TicketParams,
        response: { 200: StatusResult },
      },
    },
    async (req) => svc.confirm(requireAuth(req), parse(TicketParams, req.params).id, req.ip),
  );

  app.post(
    '/tickets/:id/reopen',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'ROLE_FORBIDDEN', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags,
        summary: '"Still a problem"',
        description: `The raiser reopens a resolved (or closed) complaint within 7 days of it being resolved. It goes back to In progress with a new time limit, and the RWA admins are told.`,
        params: TicketParams,
        body: ReopenBody,
        response: { 200: StatusResult },
      },
    },
    async (req) =>
      svc.reopen(
        requireAuth(req),
        parse(TicketParams, req.params).id,
        parse(ReopenBody, req.body ?? {}).reason || null,
        req.ip,
      ),
  );
};
