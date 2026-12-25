import type { FastifyPluginAsync } from 'fastify';
import { ColonyService } from '@/modules/colony/service.js';
import { DocumentDecideBody, DocumentDecideResult, DocumentView } from '@/modules/verification/schemas.js';
import { VerificationService } from '@/modules/verification/service.js';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { OpsDocumentParams, QueueQuery, QueueResult } from './schemas.js';

const STAFF_ONLY =
  'Only the Padosi team (`ROLE_FORBIDDEN` for anyone else), after the authenticator code of this login (`MFA_REQUIRED`: open the code screen, see `/admin/mfa`). Add someone with `npm run dev:make-ops` (dev only).';

/** Padosi team console: document review for colonies whose RWA is not on Padosi (Figma CON-05 Verification queue). */
export const opsModule: FastifyPluginAsync = async (app) => {
  const svc = new VerificationService(app.c, new ColonyService(app.c));

  app.get(
    '/admin/verification-documents',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Document review queue',
        description: `Documents from residents of colonies whose RWA is not on Padosi. Oldest first, 50 per page.

**When to call:** when the review page opens, after each decision, and with \`cursor\` for the next page.

**Good to know**
- ${STAFF_ONLY}
- Where the RWA is on Padosi, the RWA admin reviews in Approvals instead, so those documents are not here.
- \`due_at\`: the 24-hour target. Show the late ones first in red.`,
        querystring: QueueQuery,
        response: { 200: QueueResult },
      },
    },
    async (req) => svc.opsQueue(requireAuth(req), parse(QueueQuery, req.query).cursor),
  );

  app.get(
    '/admin/verification-documents/:documentId',
    {
      config: {
        staff: true,
        errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND', 'UPSTREAM_UNAVAILABLE'],
      },
      schema: {
        tags: ['Padosi team'],
        summary: 'Open a document',
        description: `A link to look at the document. Works for 5 minutes. Every call is in the audit log.

**When to call:** when a row in the queue is opened.

**Check:** "Name matches the bill", "Address shows C-207", "Bill is newer than 3 months", and "No other owner on C-207" from \`same_flat\` (who is already verified in that flat).

**Good to know**
- ${STAFF_ONLY}
- \`NOT_FOUND\`: already decided (the file is deleted after the decision).`,
        params: OpsDocumentParams,
        response: { 200: DocumentView },
      },
    },
    async (req) =>
      svc.viewDocument(
        requireAuth(req),
        { role: 'ops' },
        parse(OpsDocumentParams, req.params).documentId,
        req.ip,
      ),
  );

  app.post(
    '/admin/verification-documents/:documentId/decide',
    {
      config: {
        staff: true,
        idempotent: true,
        errors: [
          'ROLE_FORBIDDEN',
          'MFA_REQUIRED',
          'NOT_FOUND',
          'INVALID_STATE_TRANSITION',
          'UPSTREAM_UNAVAILABLE',
        ],
      },
      schema: {
        tags: ['Padosi team'],
        summary: 'Approve, reject, or ask for another document',
        description: `The three buttons of the review screen.

- \`approve\` ("Approve · next"): the resident is verified.
- \`reject\` ("Ask for another document"): they stay pending and see \`reason\`.
- \`reject_resident\` ("Reject"): they do not live here. The request is closed and they see \`reason\`.

**Good to know**
- ${STAFF_ONLY}
- 3 rejections in 30 days block documents for that resident for 30 days (BR-04).
- The file is deleted from storage after either decision.
- \`INVALID_STATE_TRANSITION\`: already decided, by the RWA or someone else on the team.`,
        params: OpsDocumentParams,
        body: DocumentDecideBody,
        response: { 200: DocumentDecideResult },
      },
    },
    async (req) =>
      svc.decideDocument(
        requireAuth(req),
        { role: 'ops' },
        parse(OpsDocumentParams, req.params).documentId,
        parse(DocumentDecideBody, req.body),
        req.ip,
      ),
  );
};
