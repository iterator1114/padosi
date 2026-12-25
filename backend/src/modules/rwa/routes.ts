import type { FastifyPluginAsync } from 'fastify';
import { ColonyService } from '@/modules/colony/service.js';
import { NoticeService } from '@/modules/notices/service.js';
import { VerificationService } from '@/modules/verification/service.js';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { DashboardResult, NeighbourhoodParams } from './schemas.js';
import { RwaService } from './service.js';

/** RWA web dashboard home (Figma RWA-03). Approvals and Members are in the verification module. */
export const rwaModule: FastifyPluginAsync = async (app) => {
  const colony = new ColonyService(app.c);
  const svc = new RwaService(
    app.c,
    colony,
    new VerificationService(app.c, colony),
    new NoticeService(app.c, colony),
  );

  app.get(
    '/neighbourhoods/:id/dashboard',
    {
      config: { errors: ['ROLE_FORBIDDEN', 'NOT_FOUND'] },
      schema: {
        tags: ['RWA admin'],
        summary: 'RWA dashboard home',
        description: `Everything on the dashboard home in one call: the header, the cards and "Needs your attention".

**When to call:** when the dashboard opens, after approving or rejecting from it, and every minute or two while it stays open.

**Which colony:** after login, \`GET /v1/me\` → \`memberships\` where \`status\` is \`verified\` and \`admin_roles\` is not empty. If there are none, this user is not an RWA admin: show "Claim admin" (not built yet).

**Good to know**
- Only RWA admins of this colony (\`ROLE_FORBIDDEN\` for anyone else).
- \`approvals.items\` are the 4 oldest waiting residents. Approve / Reject with \`POST /v1/neighbourhoods/{id}/memberships/decide\`. "View all" opens Approvals (\`GET /v1/neighbourhoods/{id}/memberships\`).
- \`last_notice\` is the newest sent notice with its read %; null until the first one is sent.
- \`complaints\`: open complaints and how many are overdue. The list is \`GET /v1/neighbourhoods/{id}/tickets?sort=overdue\`.
- \`collections\`, \`colony_status\` and \`plan\` are null until those modules are built. Hide those cards.`,
        params: NeighbourhoodParams,
        response: { 200: DashboardResult },
      },
    },
    async (req) => svc.dashboard(requireAuth(req), parse(NeighbourhoodParams, req.params).id),
  );
};
