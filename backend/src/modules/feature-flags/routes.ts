import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { Flag, FlagList, FlagRuleBody, NewFlagBody } from './schemas.js';
import { FeatureFlagsService } from './service.js';

const STAFF_ONLY =
  'Only the Padosi team (`ROLE_FORBIDDEN` for anyone else), after the authenticator code of this login (`MFA_REQUIRED`: open the code screen, see `/admin/mfa`).';

/** Feature flags (BE-14). Figma CON-12 "Feature flags". The app reads them in GET /config. */
export const featureFlagsModule: FastifyPluginAsync = async (app) => {
  const svc = new FeatureFlagsService(app.c);

  app.get(
    '/admin/feature-flags',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Feature flags',
        description: `CON-12 Flags tab: every flag with its rules, and what a rule can point at.

**Show**
- "Who gets it" from \`rules\`: no rule = "Nobody yet"; one country rule on = "Everyone"; otherwise name the cohorts, cities and colonies that are on.
- "Rollout" from \`reach\`: pilot and live colonies where it is on, out of all of them.
- "On": the country rule (everyone), or on in at least one colony.
- \`locked\`: "cannot be turned off", no toggle.

**Good to know**
- ${STAFF_ONLY}`,
        response: { 200: FlagList },
      },
    },
    async (req) => svc.list(requireAuth(req)),
  );

  app.post(
    '/admin/feature-flags',
    {
      config: { staff: true, idempotent: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'New flag',
        description: `CON-12 "+ New flag". It starts off everywhere: turn it on with \`PUT /v1/admin/feature-flags\`.

**Good to know**
- ${STAFF_ONLY}
- A key that exists already: \`VALIDATION_FAILED\` on \`key\`.
- In the audit log.`,
        body: NewFlagBody,
        response: { 201: Flag },
      },
    },
    async (req, reply) => {
      const out = await svc.create(requireAuth(req), parse(NewFlagBody, req.body), req.ip);
      return reply.code(201).send(out);
    },
  );

  app.put(
    '/admin/feature-flags',
    {
      config: {
        staff: true,
        errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'],
      },
      schema: {
        tags: ['Padosi team'],
        summary: 'Turn a flag on or off',
        description: `CON-12 toggle and "Turn on in_app_bills for Green Park Ext.?": sets one rule, with a reason.

**Which rule wins**
A colony gets the most specific rule that matches it: its own (\`neighbourhood\`), then its stage (\`cohort\` pilot / live), then its city, then \`country\`. No rule = off.

**Good to know**
- ${STAFF_ONLY}
- Live in the app within a minute (\`GET /v1/config\` → \`flags\`).
- \`enabled: null\` removes a city, cohort or colony rule. The country rule can only be on or off.
- A locked flag: \`INVALID_STATE_TRANSITION\`. An unknown key: \`NOT_FOUND\`.
- Safe to repeat: the same body sets the same rule. Each call is in the audit log, with the reason.`,
        body: FlagRuleBody,
        response: { 200: Flag },
      },
    },
    async (req) => svc.setRule(requireAuth(req), parse(FlagRuleBody, req.body), req.ip),
  );
};
