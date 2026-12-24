import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  ConfirmResult,
  FollowBody,
  FollowResult,
  NeighbourhoodParams,
  StatusParams,
  StatusQuery,
  StatusResult,
  UpdateBody,
  UpdateResult,
} from './schemas.js';
import { StatusService } from './service.js';

/** Colony Status: Home card (RES-14), status screen (RES-19), RWA status updates (RWA-08). */
export const statusModule: FastifyPluginAsync = async (app) => {
  const svc = new StatusService(app.c);

  app.get(
    '/neighbourhoods/:id/status',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED'] },
      schema: {
        tags: ['Colony Status'],
        summary: 'Power, water, gas, internet and lift',
        description: `The status card on Home (Figma RES-14) and the Colony Status screen (RES-19). Also the history on RWA-08.

**When to call:** when Home or the status screen opens, on pull-to-refresh, and when the app gets the \`status.changed\` live event on the colony channel.

**Good to know**
- \`current\` has the latest report of each kind from the last 6 hours, problems first. Empty means nobody reported anything: show "All fine".
- A kind with \`state: restored\` or \`ok\` is working again: show it in green until it drops off.
- \`can_confirm\` shows the "Same problem here" button. 2 households = \`confirmed\`.
- \`history\` covers 30 days. \`timings\` is the RWA's board (water, garbage van, milk). \`remind\` shows this user's "Remind me" (\`PUT /v1/neighbourhoods/{id}/timings/{timingId}/reminder\`).
- Verified residents of this colony only: \`MEMBERSHIP_REQUIRED\` for anyone else.`,
        params: NeighbourhoodParams,
        querystring: StatusQuery,
        response: { 200: StatusResult },
      },
    },
    async (req) =>
      svc.list(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(StatusQuery, req.query).kind,
      ),
  );

  app.post(
    '/neighbourhoods/:id/status',
    {
      config: { idempotent: true, errors: ['MEMBERSHIP_REQUIRED', 'RATE_LIMITED'] },
      schema: {
        tags: ['Colony Status'],
        summary: 'Report a status',
        description: `"Update status" on RES-19 (any verified resident, no approval) and on RWA-08 (RWA admin).

**What happens**
- \`issue\` when nothing is open for that kind starts a new problem: followers get a push, also in quiet hours.
- \`issue\` when a problem is already open adds to it (\`merged: true\`). A new \`eta\` or \`note\` replaces the old one; leave them out to keep them. The reporter's home counts as "same problem".
- \`restored\` (or \`ok\`) closes the open problem: followers get a "back" push. With nothing open it is just an "all fine" report.
- Each report keeps the status showing for 6 more hours.

**Good to know**
- An update by an RWA admin shows the "RWA" badge (\`by_rwa\`).
- \`eta\` must be in the future and is for \`issue\` only. \`note\` up to 140 characters.
- Limit: 10 reports per person in 24 hours, then \`RATE_LIMITED\`.`,
        params: NeighbourhoodParams,
        body: UpdateBody,
        response: { 200: UpdateResult },
      },
    },
    async (req) =>
      svc.update(requireAuth(req), parse(NeighbourhoodParams, req.params).id, parse(UpdateBody, req.body)),
  );

  app.post(
    '/status/:id/confirm',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Colony Status'],
        summary: 'Same problem here',
        description: `"Same problem here" on a status card. One vote per household: a second tap from the same flat changes nothing.

Already fixed or no longer showing: \`INVALID_STATE_TRANSITION\`. Not in this colony: \`NOT_FOUND\`.`,
        params: StatusParams,
        response: { 200: ConfirmResult },
      },
    },
    async (req) => svc.confirm(requireAuth(req), parse(StatusParams, req.params).id),
  );

  app.put(
    '/neighbourhoods/:id/status/follows',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED'] },
      schema: {
        tags: ['Colony Status'],
        summary: 'Choose which kinds to follow',
        description: `The follow (bell) toggle on each status card. Send the full list of followed kinds; it replaces the old one. \`[]\` stops all.

Followers get a push when a problem starts and when it is fixed. Nobody follows anything until they choose.`,
        params: NeighbourhoodParams,
        body: FollowBody,
        response: { 200: FollowResult },
      },
    },
    async (req) =>
      svc.follow(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(FollowBody, req.body).kinds,
      ),
  );
};
