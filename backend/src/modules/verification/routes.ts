import type { FastifyPluginAsync } from 'fastify';
import { EndedResult, RemoveBody } from '@/modules/colony/schemas.js';
import { ColonyService } from '@/modules/colony/service.js';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  DecideBody,
  DecideResult,
  DocumentDecideBody,
  DocumentDecideResult,
  DocumentParams,
  DocumentView,
  IncomingResult,
  MemberParams,
  MemberResult,
  MembersQuery,
  MembersResult,
  MembershipParams,
  MethodBody,
  NeighbourhoodParams,
  NeighboursQuery,
  NeighboursResult,
  VerificationResult,
  VouchBody,
  VouchCard,
  VouchRequestBody,
  VouchResult,
} from './schemas.js';
import { VerificationService } from './service.js';

const AFTER_VERIFIED =
  'When `status` becomes `verified`, call `POST /v1/auth/token/refresh` once: the new access token opens the colony.';

/** Getting verified (Figma RES-07 to RES-10) and approving residents (RWA-04, RWA-05). */
export const verificationModule: FastifyPluginAsync = async (app) => {
  const svc = new VerificationService(app.c, new ColonyService(app.c));

  app.get(
    '/me/verification',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Verification'],
        summary: 'My verification status',
        description: `Everything the "Last step: get verified" and "We're checking your details" screens show.

**When to call:** when those screens open, when Home shows "Verification in progress", and after a push about verification.

**Good to know**
- \`methods_available\` lists the options to show. \`document\` is missing for 30 days after 3 rejected documents (\`document_blocked_until\`).
- \`document\`: the latest document sent. \`rejected\` → show \`reason\` ("Ask for another document") and let the user upload again.
- \`vouches.items\` is the "1 of 2 confirmed" list: \`vouched\` = Confirmed, \`sent\` = Waiting.
- \`rejected\` or \`expired\`: show \`reason\` (rejected) and a button to enter the address again (\`POST /v1/me/memberships\`).
- ${AFTER_VERIFIED}
- \`NOT_FOUND\`: the user has not joined a colony yet.`,
        response: { 200: VerificationResult },
      },
    },
    async (req) => svc.status(requireAuth(req)),
  );

  app.post(
    '/me/memberships/:id/verification',
    {
      config: {
        idempotent: true,
        errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION', 'UPSTREAM_UNAVAILABLE'],
      },
      schema: {
        tags: ['Verification'],
        summary: 'Pick how to get verified (or send a document)',
        description: `Saves the option picked on "Last step: get verified", so the status screen and the RWA see it.

**When to call:** the user taps the button under the options, or "Change verification method".

**Next:** \`vouch\` → open "Ask 2 neighbours". \`rwa_approval\` or \`document\` → open the status screen.

**Document (RES-08 "Upload a document")**
1. \`POST /v1/uploads\` with \`purpose: verification_document\`, then PUT the file to the link.
2. "Submit for verification" → this call with \`method: document\`, \`upload_id\` and \`doc_type\`.
- The RWA admin checks it (Approvals → Proof). A new document replaces the one still waiting.
- The file is deleted from storage once the RWA decides.
- \`VALIDATION_FAILED\` on \`upload_id\`: the file is not uploaded yet, was already used, or does not match. Upload again.
- \`INVALID_STATE_TRANSITION\` with \`details.document_blocked_until\`: 3 documents were rejected in 30 days (BR-04). Offer vouch or RWA approval.

**Good to know**
- Picking one does not stop the other: the RWA can approve anyone who is pending, and vouches still count.
- \`rwa_approval\` where the RWA is not on Padosi gives \`INVALID_STATE_TRANSITION\`.`,
        params: MembershipParams,
        body: MethodBody,
        response: { 200: VerificationResult },
      },
    },
    async (req) =>
      svc.chooseMethod(requireAuth(req), parse(MembershipParams, req.params).id, parse(MethodBody, req.body)),
  );

  app.get(
    '/me/verification/neighbours',
    {
      config: { errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Verification'],
        summary: 'Neighbours who can vouch for me',
        description: `The "Pick verified neighbours" list. Only people who can vouch right now are listed.

**When to call:** when "Ask 2 neighbours" opens, and as the user types in "Search by name or block" (wait about 300 ms).

**Next:** \`POST /v1/me/vouch-requests\` with the ids the user ticked.

**Good to know**
- Shows name and block only. Flat numbers and phone numbers are never shared.
- Can be empty in a new colony (a neighbour must be verified for 30 days to vouch). Then suggest the share link or RWA approval.`,
        querystring: NeighboursQuery,
        response: { 200: NeighboursResult },
      },
    },
    async (req) => svc.neighbours(requireAuth(req), parse(NeighboursQuery, req.query).q),
  );

  app.post(
    '/me/vouch-requests',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'INVALID_STATE_TRANSITION', 'RATE_LIMITED'] },
      schema: {
        tags: ['Verification'],
        summary: 'Ask neighbours to vouch for me',
        description: `Sends a request to each picked neighbour. They see it in \`GET /v1/me/vouch-requests\`.

**When to call:** "Send to {name}" on "Ask 2 neighbours".

**Good to know**
- Asking the same neighbour again does nothing new.
- "Share link on WhatsApp" needs no call: share a link to \`/vouch/{membership_id}\` in the app. Any verified neighbour who opens it can vouch.
- At most 5 requests can wait at once (\`RATE_LIMITED\`).
- \`VALIDATION_FAILED\`: someone in the list cannot vouch any more. Reload the list.`,
        body: VouchRequestBody,
        response: { 200: VerificationResult },
      },
    },
    async (req) => svc.requestVouches(requireAuth(req), parse(VouchRequestBody, req.body).membership_ids),
  );

  app.get(
    '/me/vouch-requests',
    {
      schema: {
        tags: ['Verification'],
        summary: 'Neighbours asking me to vouch',
        description: `Requests sent to this user that still wait for an answer. Oldest first, at most 50.

**When to call:** on Home or Notifications, and after a push about a vouch request.

**Next:** tap one → \`GET /v1/memberships/{membership_id}/vouch\`.`,
        response: { 200: IncomingResult },
      },
    },
    async (req) => svc.incoming(requireAuth(req)),
  );

  app.get(
    '/memberships/:id/vouch',
    {
      config: { errors: ['NOT_FOUND', 'MEMBERSHIP_REQUIRED'] },
      schema: {
        tags: ['Verification'],
        summary: 'A request to vouch for someone',
        description: `Who is asking and whether this user can vouch: "{name} says they live in {unit_label}. Do they?"

**When to call:** from the list of requests, or when a shared \`/vouch/{id}\` link opens the app.

**Good to know**
- \`can_vouch\` false: hide Yes/No and show \`why_not\`.
- \`MEMBERSHIP_REQUIRED\`: this user is not a verified member of that colony.`,
        params: MembershipParams,
        response: { 200: VouchCard },
      },
    },
    async (req) => svc.card(requireAuth(req), parse(MembershipParams, req.params).id),
  );

  app.post(
    '/memberships/:id/vouch',
    {
      config: {
        idempotent: true,
        errors: [
          'NOT_FOUND',
          'MEMBERSHIP_REQUIRED',
          'ROLE_FORBIDDEN',
          'INVALID_STATE_TRANSITION',
          'RATE_LIMITED',
        ],
      },
      schema: {
        tags: ['Verification'],
        summary: 'Vouch for a neighbour',
        description: `"Yes, they live here" or "No". The second yes from a different home verifies the person.

**When to call:** the user taps Yes or No on the vouch request.

**Good to know (BR-02)**
- Only neighbours verified for 30 days can vouch, and not for someone in their own home (\`ROLE_FORBIDDEN\`, \`details.why_not\` says why).
- At most 5 vouches in 30 days (\`RATE_LIMITED\`).
- The answer can be changed while the request is pending.`,
        params: MembershipParams,
        body: VouchBody,
        response: { 200: VouchResult },
      },
    },
    async (req) =>
      svc.vouch(
        requireAuth(req),
        parse(MembershipParams, req.params).id,
        parse(VouchBody, req.body).answer,
        req.ip,
      ),
  );

  app.get(
    '/neighbourhoods/:id/memberships',
    {
      config: { errors: ['ROLE_FORBIDDEN'] },
      schema: {
        tags: ['RWA admin'],
        summary: 'Residents waiting for approval, or verified members',
        description: `The Approvals table (\`status=pending\`) and the Members table (\`status=verified\`). Oldest first, 50 per page.

**When to call:** when the RWA admin opens Approvals or Members, on search (wait about 300 ms after typing), on a chip, and with \`cursor\` for the next page.

**Good to know**
- Only RWA admins of this colony (\`ROLE_FORBIDDEN\` for anyone else).
- \`total\` is for the page title and the sidebar badge. Totals for the chips (Owners 268 …) come from \`GET /v1/neighbourhoods/{id}/dashboard\`.
- \`q\` finds a name or flat by part of it. A phone number must be complete (10 digits).
- Proof column: \`document\` is the document waiting for review ("Electricity bill ↗"). Open it with \`GET /v1/neighbourhoods/{id}/verification-documents/{documentId}\`.`,
        params: NeighbourhoodParams,
        querystring: MembersQuery,
        response: { 200: MembersResult },
      },
    },
    async (req) =>
      svc.members(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(MembersQuery, req.query),
      ),
  );

  app.get(
    '/neighbourhoods/:id/memberships/:membershipId',
    {
      config: { errors: ['ROLE_FORBIDDEN', 'NOT_FOUND'] },
      schema: {
        tags: ['RWA admin'],
        summary: 'One resident (side panel)',
        description: `The side panel when the RWA admin clicks a row in Members or Approvals.

**When to call:** on a row click.

**Good to know**
- Family members and vehicles are not here yet: they come with the household module.
- "Remove from colony": \`POST /v1/neighbourhoods/{id}/memberships/{membershipId}/remove\`.`,
        params: MemberParams,
        response: { 200: MemberResult },
      },
    },
    async (req) => {
      const p = parse(MemberParams, req.params);
      return svc.member(requireAuth(req), p.id, p.membershipId);
    },
  );

  app.post(
    '/neighbourhoods/:id/memberships/:membershipId/remove',
    {
      config: { idempotent: true, errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['RWA admin'],
        summary: 'Remove a resident from the colony',
        description: `"Remove from colony" in the member panel (RWA-05). RWA admins only (\`ROLE_FORBIDDEN\` for anyone else).

**When to call:** the admin confirms with a reason, such as "Moved out last month".

**Next:** close the panel and reload Members and the dashboard.

**Good to know**
- Only a verified resident (\`INVALID_STATE_TRANSITION\` otherwise). A waiting request is rejected in Approvals instead.
- Not your own home (\`INVALID_STATE_TRANSITION\`): to step down use Colony settings; to leave, move out in the app.
- Their access to the colony ends at once and their RWA roles go. Their posts stay, as "Former resident".
- The resident gets a notification without the reason. The reason stays in the audit log.
- If they were the last owner or tenant of the flat, its family members are removed too (each gets a notification), and their open family invites stop working. If one of them is the only RWA admin you get \`INVALID_STATE_TRANSITION\`.`,
        params: MemberParams,
        body: RemoveBody,
        response: { 200: EndedResult },
      },
    },
    async (req) => {
      const p = parse(MemberParams, req.params);
      return svc.removeMember(
        requireAuth(req),
        p.id,
        p.membershipId,
        parse(RemoveBody, req.body).reason,
        req.ip,
      );
    },
  );

  app.post(
    '/neighbourhoods/:id/memberships/decide',
    {
      config: { idempotent: true, errors: ['ROLE_FORBIDDEN'] },
      schema: {
        tags: ['RWA admin'],
        summary: 'Approve or reject residents',
        description: `Approve or reject one or many (up to 50) waiting residents.

**When to call:** Approve / Reject on a row, "Approve 3" for the selected rows, or "Reject with reason".

**Good to know**
- \`reason\` is required to reject. The resident sees it.
- Rows someone already decided come back in \`failed\` with \`not_pending\`; the rest still go through.`,
        params: NeighbourhoodParams,
        body: DecideBody,
        response: { 200: DecideResult },
      },
    },
    async (req) =>
      svc.decide(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(DecideBody, req.body),
        req.ip,
      ),
  );

  app.get(
    '/neighbourhoods/:id/verification-documents/:documentId',
    {
      config: { errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'UPSTREAM_UNAVAILABLE'] },
      schema: {
        tags: ['RWA admin'],
        summary: "Open a resident's document",
        description: `A link to look at the document a resident sent ("Electricity bill ↗" in the Proof column).

**When to call:** when the RWA admin clicks the document. Do not call it ahead of time: every call is recorded in the audit log.

**Good to know**
- \`url\` works for 5 minutes. Open it in a new tab, or show it in an \`<img>\` (\`image/*\`) or \`<iframe>\` (\`application/pdf\`). Expired? Call again.
- Check before approving: the address matches the flat, the name matches, and a bill is from the last 3 months.
- \`same_flat\`: who is already verified in this flat.
- \`NOT_FOUND\`: already decided. The file is deleted after the decision.`,
        params: DocumentParams,
        response: { 200: DocumentView },
      },
    },
    async (req) => {
      const p = parse(DocumentParams, req.params);
      return svc.viewDocument(requireAuth(req), { role: 'rwa', neighbourhoodId: p.id }, p.documentId, req.ip);
    },
  );

  app.post(
    '/neighbourhoods/:id/verification-documents/:documentId/decide',
    {
      config: {
        idempotent: true,
        errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION', 'UPSTREAM_UNAVAILABLE'],
      },
      schema: {
        tags: ['RWA admin'],
        summary: 'Approve a document, or ask for another',
        description: `The decision on a resident's document.

**When to call:** "Approve" or "Ask for another document" in the Proof panel.

**Good to know**
- \`approve\`: the resident is verified (verification method \`document\`).
- \`reject\`: the resident stays pending and sees \`reason\`, so they can send another document, or pick vouch / RWA approval. 3 rejections in 30 days block documents for 30 days (BR-04).
- \`reject_resident\`: the person does not live here. The request is closed (same as Reject in Approvals) and the document is not counted for BR-04.
- The file is deleted from storage after either decision.
- \`INVALID_STATE_TRANSITION\`: someone already decided it, or the request is no longer pending.`,
        params: DocumentParams,
        body: DocumentDecideBody,
        response: { 200: DocumentDecideResult },
      },
    },
    async (req) => {
      const p = parse(DocumentParams, req.params);
      return svc.decideDocument(
        requireAuth(req),
        { role: 'rwa', neighbourhoodId: p.id },
        p.documentId,
        parse(DocumentDecideBody, req.body),
        req.ip,
      );
    },
  );
};
