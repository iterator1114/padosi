import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { BlockBody, BlocksResult, ReportBody, ReportResult, UserParams } from './schemas.js';
import { ModerationService } from './service.js';

/** Report and block (Figma RES-25 sheet). */
export const moderationModule: FastifyPluginAsync = async (app) => {
  const svc = new ModerationService(app.c);

  app.post(
    '/reports',
    {
      config: { idempotent: true, errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Safety'],
        summary: 'Report a post, reply or person',
        description: `"Report" on the ⋯ sheet (Figma RES-25).

**Good to know**
- Only things the user can see: anything else is \`NOT_FOUND\`. Their own: \`VALIDATION_FAILED\`.
- Reporting the same thing again gives the same \`report_id\`.
- The Padosi team reviews it: safety within 1 hour, abuse within 12 hours, the rest within 48 hours.
- The post stays up until the review. Offer "Block" too, to hide the person at once.`,
        body: ReportBody,
        response: { 200: ReportResult },
      },
    },
    async (req) => svc.report(requireAuth(req), parse(ReportBody, req.body)),
  );

  app.post(
    '/me/blocks',
    {
      config: { idempotent: true, errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Safety'],
        summary: 'Block a person',
        description: `"Block" on the ⋯ sheet (RES-25). Both people stop seeing each other's posts and replies, everywhere. The other person is not told. Safe to send again. No body.`,
        body: BlockBody,
        response: { 204: { type: 'null', description: 'Blocked' } },
      },
    },
    async (req, reply) => {
      await svc.block(requireAuth(req), parse(BlockBody, req.body).user_ref);
      return reply.code(204).send();
    },
  );

  app.get(
    '/me/blocks',
    {
      schema: {
        tags: ['Safety'],
        summary: 'People I blocked',
        description: 'For "Blocked people" in settings.',
        response: { 200: BlocksResult },
      },
    },
    async (req) => svc.blocks(requireAuth(req)),
  );

  app.delete(
    '/me/blocks/:id',
    {
      schema: {
        tags: ['Safety'],
        summary: 'Unblock a person',
        description: 'Safe to send again. No body.',
        params: UserParams,
        response: { 204: { type: 'null', description: 'Unblocked' } },
      },
    },
    async (req, reply) => {
      await svc.unblock(requireAuth(req), parse(UserParams, req.params).id);
      return reply.code(204).send();
    },
  );
};
