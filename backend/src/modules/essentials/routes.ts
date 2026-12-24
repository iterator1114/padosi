import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  EssentialsBody,
  EssentialsResult,
  LangQuery,
  NeighbourhoodParams,
  ReminderBody,
  ReminderResult,
  TimingParams,
  TimingsBody,
  TimingsResult,
} from './schemas.js';
import { EssentialsService } from './service.js';

/** Essentials card (RES-20) and timings board (RES-19, RWA-08). */
export const essentialsModule: FastifyPluginAsync = async (app) => {
  const svc = new EssentialsService(app.c);

  app.get(
    '/neighbourhoods/:id/essentials',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED'] },
      schema: {
        tags: ['Essentials'],
        summary: 'Essential numbers',
        description: `The Essentials card on Home and its screen (Figma RES-20): tap a number to call.

**Good to know**
- A new colony shows the national numbers (112, 100, 101, 108, 1091, 1098, 1930, 1912, 1906) with \`is_default: true\`. Their names come in \`lang\`.
- The RWA admin can edit or remove any of them and add the colony's own (guard, RWA office, nearby hospital).
- Keep the last list on the phone: it must open without internet.`,
        params: NeighbourhoodParams,
        querystring: LangQuery,
        response: { 200: EssentialsResult },
      },
    },
    async (req) =>
      svc.essentials(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(LangQuery, req.query).lang,
      ),
  );

  app.put(
    '/neighbourhoods/:id/essentials',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED', 'ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Essentials'],
        summary: 'Save the essential numbers (RWA)',
        description: `RWA admin only (\`can_edit\`), anyone else gets \`ROLE_FORBIDDEN\`.

Send the **whole list** in screen order: what is left out is removed, default numbers too. Send \`id\` back for numbers you keep. A default number keeps showing in each reader's language while its name is unchanged. At most 40 numbers.`,
        params: NeighbourhoodParams,
        querystring: LangQuery,
        body: EssentialsBody,
        response: { 200: EssentialsResult },
      },
    },
    async (req) =>
      svc.saveEssentials(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(EssentialsBody, req.body),
        parse(LangQuery, req.query).lang,
        req.ip,
      ),
  );

  app.get(
    '/neighbourhoods/:id/timings',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED'] },
      schema: {
        tags: ['Essentials'],
        summary: 'Timings board',
        description: `Water, garbage van, milk: the board on RWA-08. Residents also get it in \`GET /neighbourhoods/{id}/status\` (\`timings\`).`,
        params: NeighbourhoodParams,
        response: { 200: TimingsResult },
      },
    },
    async (req) => svc.timings(requireAuth(req), parse(NeighbourhoodParams, req.params).id),
  );

  app.put(
    '/neighbourhoods/:id/timings',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED', 'ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Essentials'],
        summary: 'Save the timings board (RWA)',
        description: `RWA admin only, anyone else gets \`ROLE_FORBIDDEN\`.

Send the **whole board**: timings left out are removed, with their reminders. Send \`id\` back for timings you keep, so residents' reminders stay on. Time is 24-hour \`HH:MM\`; \`days\` empty = every day. At most 20.`,
        params: NeighbourhoodParams,
        body: TimingsBody,
        response: { 200: TimingsResult },
      },
    },
    async (req) =>
      svc.saveTimings(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(TimingsBody, req.body),
        req.ip,
      ),
  );

  app.put(
    '/neighbourhoods/:id/timings/:timingId/reminder',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Essentials'],
        summary: 'Remind me',
        description: `The bell on a timing (RES-19). With \`on: true\` this user gets a push 30 minutes before, on the timing's days ("Water supply at 6:30 am"). Off by default. Quiet hours still apply.`,
        params: TimingParams,
        body: ReminderBody,
        response: { 200: ReminderResult },
      },
    },
    async (req) => {
      const p = parse(TimingParams, req.params);
      return svc.setReminder(requireAuth(req), p.id, p.timingId, parse(ReminderBody, req.body).on);
    },
  );
};
