import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { AuditList, AuditQuery } from './schemas.js';
import { AuditService } from './service.js';

const STAFF_ONLY =
  'Only the Padosi team (`ROLE_FORBIDDEN` for anyone else), after the authenticator code of this login (`MFA_REQUIRED`: open the code screen, see `/admin/mfa`).';

/** Audit log search (BE-13). Figma CON-13 "Audit log". */
export const auditModule: FastifyPluginAsync = async (app) => {
  const svc = new AuditService(app.c);

  app.get(
    '/admin/audit-log',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Audit log',
        description: `CON-13: who did what, to what, and why. Newest first, 50 at a time.

**Show**
- Time · Who ("Aman · Ops", "Rajiv Mehta · RWA", "System") · Action · Target · Reason.
- Target: the parts there are, joined by " · ": \`name\`, \`ref\`, \`place\`. A flag with \`scope: country\` is for all colonies.
- "Showing 6 of 1,284" from \`total\`. More: send \`next_cursor\` back as \`cursor\`.
- Click a row: \`ip\`, \`before\` and \`after\`.

**Good to know**
- ${STAFF_ONLY}
- Append-only: rows cannot be edited or deleted, not even by the team.
- Phone numbers, emails and secrets show as •••, also inside \`before\` / \`after\`.`,
        querystring: AuditQuery,
        response: { 200: AuditList },
      },
    },
    async (req) => svc.search(requireAuth(req), parse(AuditQuery, req.query)),
  );

  app.get(
    '/admin/audit-log/export',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Audit log as CSV',
        description: `CON-13 "Export CSV": the same filters as \`GET /v1/admin/audit-log\`, newest first, up to 5,000 rows. Opens in Excel (UTF-8, Hindi names keep).

**Good to know**
- ${STAFF_ONLY}
- The export itself is in the audit log (\`audit.exported\`).`,
        querystring: AuditQuery,
        produces: ['text/csv'],
        response: { 200: z.string().describe('CSV: time, who, role, action, target, reason, ip') },
      },
    },
    async (req, reply) => {
      const csv = await svc.exportCsv(requireAuth(req), parse(AuditQuery, req.query), req.ip);
      const day = new Date().toISOString().slice(0, 10);
      return reply
        .type('text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="padosi-audit-${day}.csv"`)
        .header('cache-control', 'no-store')
        .send(csv);
    },
  );
};
