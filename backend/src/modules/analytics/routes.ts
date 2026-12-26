import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { CATALOGUE, SERVER_EVENTS } from './catalogue.js';
import { EventsBody, EventsResult, MAX_EVENTS } from './schemas.js';
import { AnalyticsService } from './service.js';

const catalogueTable = Object.entries(CATALOGUE)
  .filter(([, spec]) => spec.source !== 'server')
  .map(([name, spec]) => {
    const props = Object.entries(spec.props)
      .map(([k, t]) => `${k}: ${typeof t === 'string' ? t : t.join(' / ')}`)
      .join('; ');
    return `| \`${name}\` | ${spec.owner} | ${props || '—'} |`;
  })
  .join('\n');

/** App analytics events (BE-17). */
export const analyticsModule: FastifyPluginAsync = async (app) => {
  const svc = new AnalyticsService(app.c);

  app.post(
    '/events',
    {
      config: { idempotent: true },
      schema: {
        tags: ['Analytics'],
        summary: 'Send analytics events',
        description: `Saves a batch of app events for the pilot dashboards (activation, DAU / MAU, funnels).

**When to call:** every 20 events or every 30 seconds, whichever comes first, and when the app goes to the background. Up to ${MAX_EVENTS} events per call. Keep up to 500 events while offline and send them later.

**Good to know**
- Signed-in users only. The server adds the platform, app version, language and colony: do not send them.
- Events are kept only while the user's Terms and Privacy consent is live; otherwise every event comes back as \`no_consent\`.
- A bad event does not fail the call: it is counted in \`rejected\` with a reason in \`errors\`. Do not send it again. \`VALIDATION_FAILED\` only when the body itself is wrong (missing fields, bad \`event_id\` or time, more than ${MAX_EVENTS} events).
- Never put typed text, names, phone numbers, flat numbers or exact locations in props.
- **Do not send** these: the server writes them itself when the action is saved, so each is counted exactly once. From the app they come back as \`server_only\`: ${SERVER_EVENTS.map((e) => `\`${e}\``).join(', ')}.

**Events the app sends** (every prop is optional)

| Event | Area | Props |
|---|---|---|
${catalogueTable}`,
        body: EventsBody,
        response: { 200: EventsResult },
      },
    },
    async (req) => svc.ingest(requireAuth(req), parse(EventsBody, req.body).events),
  );
};
