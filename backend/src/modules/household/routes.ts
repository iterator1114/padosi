import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  AcceptBody,
  AcceptResult,
  CodeParams,
  HouseholdResult,
  InviteBody,
  InviteParams,
  InviteResult,
  PreviewResult,
} from './schemas.js';
import { HouseholdService } from './service.js';

/** Household members: "Add your family" (Figma RES-13, BE-09). */
export const householdModule: FastifyPluginAsync = async (app) => {
  const svc = new HouseholdService(app.c);

  app.get(
    '/me/household',
    {
      config: { errors: ['ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Household'],
        summary: 'My household',
        description: `Everyone in the user's flat, and the family members invited but not joined yet (Figma RES-13 "Add your family").

**When to call:** the "Add your family" screen opens, and after an invite is sent.

**Good to know**
- The signed-in user comes first, with \`me: true\` ("You"). Then the others who live there, then open invites.
- Row text: \`name\`, then the relation (or the role for the owner or tenant), then "Senior" when \`senior\` is true. Chip from \`status\`.
- \`can_invite\` is false for a family member: hide "Add a family member" and the WhatsApp button.
- Expired or used invites are not listed.
- Only a verified resident with a flat: \`ROLE_FORBIDDEN\` otherwise (skip this screen while verification is pending).`,
        response: { 200: HouseholdResult },
      },
    },
    async (req) => svc.list(requireAuth(req)),
  );

  app.post(
    '/me/household/invites',
    {
      config: { idempotent: true, errors: ['ROLE_FORBIDDEN', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Household'],
        summary: 'Invite a family member',
        description: `Makes a one-time link for a family member to join the user's flat.

**When to call:** the user fills "Add a family member" and taps "Invite on WhatsApp".

**Next:** open WhatsApp with \`message_hi\` or \`message_en\` (by app language), then reload \`GET /v1/me/household\`: the row shows "Invited".

**Good to know**
- Only the owner or tenant of a verified flat: \`ROLE_FORBIDDEN\` otherwise.
- The link is \`{INVITE_BASE_URL}/family/{code}\`. It works once, for 7 days. The app keeps the code through install and login, then shows \`GET /v1/household-invites/{code}\`.
- The family member is added at once when they accept: the RWA does not approve it again.
- At most 10 invites can wait for one flat: \`INVALID_STATE_TRANSITION\` after that.`,
        body: InviteBody,
        response: { 200: InviteResult },
      },
    },
    async (req) => svc.invite(requireAuth(req), parse(InviteBody, req.body), req.ip),
  );

  app.delete(
    '/me/household/invites/:id',
    {
      config: { errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Household'],
        summary: 'Remove a family invite',
        description: `Removes an "Invited" row: the link stops working at once.

**When to call:** the owner or tenant removes an invite on the "Add your family" screen (sent to the wrong person, or no longer needed).

**Next:** reload \`GET /v1/me/household\`.

**Good to know**
- Only when \`can_invite\` is true: \`ROLE_FORBIDDEN\` otherwise.
- \`INVALID_STATE_TRANSITION\`: they already joined, or the invite was already removed.
- The response has no body.`,
        params: InviteParams,
        response: { 204: { type: 'null', description: 'Done' } },
      },
    },
    async (req, reply) => {
      await svc.cancelInvite(requireAuth(req), parse(InviteParams, req.params).id, req.ip);
      return reply.code(204).send();
    },
  );

  app.get(
    '/household-invites/:code',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Household'],
        summary: 'Open a family invite link',
        description: `What the family invite link is for: the colony, the flat and who sent it.

**When to call:** after login, when the app was opened from a \`…/family/{code}\` link.

**Next:** if \`status\` is \`open\`, show "Join {colony}, {unit_label}" with the consent tick and call \`POST /v1/household-invites/{code}/accept\`.

**Good to know**
- \`NOT_FOUND\`: the code is wrong. Other statuses: say the link no longer works and to ask the family member for a new one.`,
        params: CodeParams,
        response: { 200: PreviewResult },
      },
    },
    async (req) => svc.preview(requireAuth(req), parse(CodeParams, req.params).code),
  );

  app.post(
    '/household-invites/:code/accept',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Household'],
        summary: 'Join my family’s flat',
        description: `Adds the user to the flat as a family member, verified at once.

**When to call:** the user ticks consent and taps Join on the invite screen.

**Next:** refresh the token and reload \`GET /v1/me\`: the colony opens straight away, no verification screen.

**Good to know**
- \`INVALID_STATE_TRANSITION\`: the link was used or has expired, the person who sent it has moved out, or this user already has a home or a pending request on Padosi (cancel a pending one first).
- The person who sent the link gets a notification.`,
        params: CodeParams,
        body: AcceptBody,
        response: { 200: AcceptResult },
      },
    },
    async (req) => {
      const { code } = parse(CodeParams, req.params);
      parse(AcceptBody, req.body);
      return svc.accept(requireAuth(req), code, req.ip);
    },
  );
};
