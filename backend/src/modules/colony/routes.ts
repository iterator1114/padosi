import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  BlocksResult,
  EndedResult,
  FoundingRequestBody,
  FoundingRequestResult,
  InviteResult,
  JoinBody,
  JoinResult,
  MembershipParams,
  MoveOutBody,
  NeighbourhoodParams,
  SearchQuery,
  SearchResult,
} from './schemas.js';
import { ColonyService } from './service.js';

/** Finding and joining a colony (Figma RES-04, 05, 06). */
export const colonyModule: FastifyPluginAsync = async (app) => {
  const svc = new ColonyService(app.c);

  app.get(
    '/places/search',
    {
      schema: {
        tags: ['Colony'],
        summary: 'Search for a colony',
        description: `Finds colonies by name, area or city. Returns at most 20.

**When to call:** on the "Find colony" screen, while the user types. Wait about 300 ms after the last letter.

**Next:** when the user picks one, call \`GET /v1/neighbourhoods/{id}/blocks\` and open the address screen.

**Good to know**
- If \`items\` is empty, offer "Can't find your colony?".
- \`families\` is the "412 families already here" number. Hide the line when it is 0.`,
        querystring: SearchQuery,
        response: { 200: SearchResult },
      },
    },
    async (req) => svc.search(requireAuth(req), parse(SearchQuery, req.query).q),
  );

  app.get(
    '/neighbourhoods/:id/blocks',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Colony'],
        summary: 'List the blocks of a colony',
        description: `Fills the "Block / Tower" dropdown on the address screen.

**When to call:** when the address screen opens.

**Good to know**
- If \`items\` is empty the colony has no blocks: hide the dropdown and do not send \`block_id\`.`,
        params: NeighbourhoodParams,
        response: { 200: BlocksResult },
      },
    },
    async (req) => {
      requireAuth(req);
      return svc.blocks(parse(NeighbourhoodParams, req.params).id);
    },
  );

  app.post(
    '/neighbourhoods/founding-requests',
    {
      config: { idempotent: true, errors: ['INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Colony'],
        summary: 'Request a colony that is not on Padosi',
        description: `Tells the Padosi team to add a colony.

**When to call:** the user taps "Request this colony" on the "Can't find your colony?" screen.

**Next:** show a thank-you message. The user cannot join until the colony is added.

**Good to know**
- Sending the same colony again returns the same \`id\`.
- A user can have 3 requests waiting. After that you get \`INVALID_STATE_TRANSITION\`.`,
        body: FoundingRequestBody,
        response: { 200: FoundingRequestResult },
      },
    },
    async (req) => svc.requestColony(requireAuth(req), parse(FoundingRequestBody, req.body)),
  );

  app.post(
    '/me/memberships',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Colony'],
        summary: 'Join a colony with my address',
        description: `Saves the user's home and starts verification. The status is \`pending\` until neighbours or the RWA confirm it.

**When to call:** the user taps Continue on the "Tell us about your home" screen.

**Next:** open the verification screen. Home can already be shown with "Verification in progress".

**Good to know**
- \`VALIDATION_FAILED\` with \`flat_no\` in \`details.issues\` means there is no such flat in that block: show the error under the flat field.
- One user has one home. If there is already a pending or verified one you get \`INVALID_STATE_TRANSITION\`.
- To correct a wrong address while it is pending, cancel it with \`DELETE /v1/me/memberships/{id}\` and join again.
- A pending user cannot see colony content yet.
- Opened from an invite link or poster QR? Send \`invite\` with its code (and \`r\`, if the link has one) so the join is counted for the colony and the neighbour who shared it.`,
        body: JoinBody,
        response: { 200: JoinResult },
      },
    },
    async (req) => svc.join(requireAuth(req), parse(JoinBody, req.body), req.ip),
  );

  app.get(
    '/me/invite',
    {
      config: { errors: ['ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Colony'],
        summary: 'My invite link',
        description: `The user's own link to invite neighbours, with WhatsApp messages and how many joined from it (Figma RES-22).

**When to call:** the "Invite neighbours" screen opens.

**Good to know**
- Only a verified resident: \`ROLE_FORBIDDEN\` otherwise (hide the entry while verification is pending).
- The link is the colony's invite link with \`?r=\` for this user. It stays the same, so it can be shared many times.
- When someone opens it, the app keeps the code and \`r\` through install and login and sends them as \`invite\` in \`POST /v1/me/memberships\`.`,
        response: { 200: InviteResult },
      },
    },
    async (req) => svc.myInvite(requireAuth(req)),
  );

  app.delete(
    '/me/memberships/:id',
    {
      config: { errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Colony'],
        summary: 'Cancel my pending join request',
        description: `Removes a join request that is still \`pending\`, so the user can enter the address again.

**When to call:** the user picked the wrong colony or flat.

**Good to know**
- A verified home cannot be removed with this call: you get \`INVALID_STATE_TRANSITION\`.
- The response has no body.`,
        params: MembershipParams,
        response: { 204: { type: 'null', description: 'Done' } },
      },
    },
    async (req, reply) => {
      await svc.cancelJoin(requireAuth(req), parse(MembershipParams, req.params).id, req.ip);
      return reply.code(204).send();
    },
  );
  app.post(
    '/me/memberships/:id/move-out',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Colony'],
        summary: 'Leave my colony (move-out)',
        description: `"Colony chhod di" on Profile (RES-23): ends the user's verified home in this colony.

**When to call:** the user confirms they have moved out.

**Next:** reload \`GET /v1/me\` and refresh the token: the colony is gone from both. The user can join another colony.

**Good to know**
- Colony content closes at once. Their posts and replies stay, with \`author.former: true\` ("Former resident").
- Their RWA roles end too. The only RWA admin of a colony gets \`INVALID_STATE_TRANSITION\`: add another admin in Colony settings first.
- Family invites they sent stop working. If they were the last owner or tenant of the flat, the family members there leave too and get a notification: show this in the confirm dialog when \`GET /v1/me/household\` has other people. If one of them is the colony's only RWA admin you get \`INVALID_STATE_TRANSITION\`: add another admin first.
- A pending request is not moved out: cancel it with \`DELETE /v1/me/memberships/{id}\`.`,
        params: MembershipParams,
        body: MoveOutBody,
        response: { 200: EndedResult },
      },
    },
    async (req) =>
      svc.moveOut(
        requireAuth(req),
        parse(MembershipParams, req.params).id,
        parse(MoveOutBody, req.body ?? {}).reason || null,
        req.ip,
      ),
  );
};
