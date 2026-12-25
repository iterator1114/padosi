import type { FastifyPluginAsync } from 'fastify';
import { ColonyService } from '@/modules/colony/service.js';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { NeighbourhoodParams, SettingsPatchBody, SettingsResult } from './schemas.js';
import { RwaSettingsService } from './service.js';

/** Colony settings on RWA web (Figma RWA-14, BE-41). */
export const rwaSettingsModule: FastifyPluginAsync = async (app) => {
  const svc = new RwaSettingsService(app.c, new ColonyService(app.c));

  app.get(
    '/neighbourhoods/:id/settings',
    {
      config: { errors: ['ROLE_FORBIDDEN', 'NOT_FOUND'] },
      schema: {
        tags: ['RWA admin'],
        summary: 'Colony settings',
        description: `The Profile and Committee tabs of Colony settings (Figma RWA-14). RWA admins of this colony only (\`ROLE_FORBIDDEN\` for anyone else).

**Good to know**
- The profile is read only: to change the name or blocks, the RWA writes to Padosi support. Blocks come from \`GET /v1/neighbourhoods/{id}/blocks\`.
- The Essential numbers tab uses \`GET/PUT /v1/neighbourhoods/{id}/essentials\`.
- Volunteers and Bank account are not built yet: show "coming soon".`,
        params: NeighbourhoodParams,
        response: { 200: SettingsResult },
      },
    },
    async (req) => svc.settings(requireAuth(req), parse(NeighbourhoodParams, req.params).id),
  );

  app.patch(
    '/neighbourhoods/:id/settings',
    {
      config: {
        idempotent: true,
        errors: ['ROLE_FORBIDDEN', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'],
      },
      schema: {
        tags: ['RWA admin'],
        summary: 'Change the committee',
        description: `Give a resident an RWA role, change it, or take it away. Any RWA admin of this colony may do this. Needs an \`Idempotency-Key\` header (UUID).

**How to use**
- "+ Add member": pick a verified resident in Members (\`GET /v1/neighbourhoods/{id}/memberships?status=verified\`, its \`id\` is the \`membership_id\`) and send their \`membership_id\` with the roles.
- Change roles: send the person with their new \`admin_roles\`.
- Remove: send \`admin_roles: []\`.
- Send only the people who change; the answer is the whole settings screen again.

**Rules**
- Only verified residents of this colony (\`NOT_FOUND\` for anyone else, \`INVALID_STATE_TRANSITION\` if not verified).
- The colony must keep at least one RWA admin (\`INVALID_STATE_TRANSITION\`).
- An admin may take themselves off; the answer then has \`can_edit: false\`: leave the dashboard.
- People added or removed get a notification. Their open apps should reload \`GET /v1/me\`; the next token refresh carries the new roles.`,
        params: NeighbourhoodParams,
        body: SettingsPatchBody,
        response: { 200: SettingsResult },
      },
    },
    async (req) =>
      svc.update(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(SettingsPatchBody, req.body),
        req.ip,
      ),
  );
};
