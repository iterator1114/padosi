import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  ClaimBody,
  ClaimCreated,
  ClaimDetail,
  ClaimParams,
  DecideBody,
  DecideResult,
  MyClaims,
  QueueQuery,
  QueueResult,
} from './schemas.js';
import { ClaimService } from './service.js';

const STAFF_ONLY =
  'Only the Padosi team (`ROLE_FORBIDDEN` for anyone else), after the authenticator code of this login (`MFA_REQUIRED`: open the code screen, see `/admin/mfa`). Add someone with `npm run dev:make-ops` (dev only).';

/** RWA admin claim (RWA-02) and its review by the Padosi team. */
export const claimsModule: FastifyPluginAsync = async (app) => {
  const svc = new ClaimService(app.c);

  app.post(
    '/rwa/claims',
    {
      config: {
        idempotent: true,
        errors: ['MEMBERSHIP_REQUIRED', 'INVALID_STATE_TRANSITION', 'UPSTREAM_UNAVAILABLE'],
      },
      schema: {
        tags: ['RWA admin'],
        summary: 'Claim RWA admin',
        description: `"Become your colony's RWA admin" (Figma RWA-02), for someone who logs in to RWA web and is not an admin yet.

**Proof:** a committee letter, registration certificate or AGM minutes (\`POST /v1/uploads\` with \`purpose: rwa_claim_proof\`, then PUT), and/or the mobile numbers of 2 other committee members. At least one document, or 2 numbers.

**What happens next**
- The Padosi team checks the documents and calls. Then the claim is \`approved\` (they are an admin now: load \`GET /v1/me\` again) or \`rejected\` with a \`reason\`. They get a notification either way.
- If two people claim the same colony, nobody becomes admin until the team decides both (BR-05).

**Good to know**
- They must have a home in that colony first (joined in the Padosi app, even if not verified yet): else \`MEMBERSHIP_REQUIRED\`.
- Already an admin, or a claim already waiting: \`INVALID_STATE_TRANSITION\`. After a rejection they can claim again.`,
        body: ClaimBody,
        response: { 200: ClaimCreated },
      },
    },
    async (req) => svc.create(requireAuth(req), parse(ClaimBody, req.body), req.ip),
  );

  app.get(
    '/rwa/claims/mine',
    {
      schema: {
        tags: ['RWA admin'],
        summary: 'My admin claims',
        description: `The "waiting for Padosi review" and "not approved" states of RWA-02. Newest first.

**When to call:** when a non-admin logs in to RWA web, and when they come back to the page.`,
        response: { 200: MyClaims },
      },
    },
    async (req) => svc.mine(requireAuth(req)),
  );

  app.get(
    '/admin/rwa-claims',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'RWA admin claims',
        description: `Claims to review: oldest first for \`pending_ops\`, newest first for decided ones. 50 per page.

**Good to know**
- ${STAFF_ONLY}
- \`other_claims\` > 0: someone else claims the same colony. Show it as a dispute and decide them together (BR-05).
- \`current_admins\` > 0: the colony has admins already: a change of committee. Check with them too.`,
        querystring: QueueQuery,
        response: { 200: QueueResult },
      },
    },
    async (req) => {
      const q = parse(QueueQuery, req.query);
      return svc.queue(requireAuth(req), q.status, q.cursor);
    },
  );

  app.get(
    '/admin/rwa-claims/:id',
    {
      config: {
        staff: true,
        errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND', 'UPSTREAM_UNAVAILABLE'],
      },
      schema: {
        tags: ['Padosi team'],
        summary: 'Open a claim',
        description: `The documents (links work 5 minutes), the claimant's number and the committee members' numbers to call, and the other open claims for the colony. Every call is in the audit log.

${STAFF_ONLY}`,
        params: ClaimParams,
        response: { 200: ClaimDetail },
      },
    },
    async (req) => svc.detail(requireAuth(req), parse(ClaimParams, req.params).id, req.ip),
  );

  app.post(
    '/admin/rwa-claims/:id/decide',
    {
      config: {
        staff: true,
        idempotent: true,
        errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'],
      },
      schema: {
        tags: ['Padosi team'],
        summary: 'Approve or reject a claim',
        description: `- \`approve\`: their home in the colony is verified (if it was waiting) and gets the committee position. They are an RWA admin now.
- \`reject\`: they see \`reason\` and can claim again.

**Good to know**
- ${STAFF_ONLY}
- Approving one claim does not decide the others for that colony: reject them separately.
- \`INVALID_STATE_TRANSITION\`: already decided, or their home is no longer open.`,
        params: ClaimParams,
        body: DecideBody,
        response: { 200: DecideResult },
      },
    },
    async (req) =>
      svc.decide(requireAuth(req), parse(ClaimParams, req.params).id, parse(DecideBody, req.body), req.ip),
  );
};
