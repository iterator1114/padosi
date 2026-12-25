import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { MAX_UNITS } from './rules.js';
import {
  CitiesResult,
  CreateBody,
  CreateResult,
  Detail,
  IdParams,
  InviteParams,
  InviteResult,
  ListQuery,
  ListResult,
  PatchBody,
  PlacesQuery,
  PlacesResult,
  UnitsBody,
  UnitsResult,
} from './schemas.js';
import { ColonySetupService } from './service.js';

const STAFF_ONLY =
  'Only the Padosi team (`ROLE_FORBIDDEN` for anyone else), after the authenticator code of this login (`MFA_REQUIRED`: open the code screen, see `/admin/mfa`). Add someone with `npm run dev:make-ops` (dev only).';

/** Colony setup in the Padosi team console (CON-03, CON-04) and the public invite link. */
export const colonySetupModule: FastifyPluginAsync = async (app) => {
  const svc = new ColonySetupService(app.c);

  app.post(
    '/admin/neighbourhoods',
    {
      config: {
        staff: true,
        idempotent: true,
        errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'INVALID_STATE_TRANSITION'],
      },
      schema: {
        tags: ['Padosi team'],
        summary: 'Create a colony',
        description: `Adds a colony with its blocks and flats (Figma CON-03). Residents can find and join it at once when \`status\` is \`pilot\`.

**When to call:** "Create colony" on the console.

**Next:** open \`GET /v1/admin/neighbourhoods/{id}\` for the invite link, the poster and the RWA claim link.

**Good to know**
- ${STAFF_ONLY}
- The city and the area are matched by English name and made if new. Pick the city from \`GET /v1/admin/cities\`.
- \`status: setup\` saves a draft: residents cannot find it until it is changed to \`pilot\`.
- \`units\`: up to ${MAX_UNITS}. Residents must find their flat to join, so add them now or later with \`POST /v1/admin/neighbourhoods/{id}/units\`. Labels are unique in the colony: flat 101 in "Block A" is saved as \`A-101\`; residents can still type "101".
- If the colony has blocks, every flat needs one.
- \`warnings\` (overlapping boundary, pin outside it) do not stop the save: show them.
- \`INVALID_STATE_TRANSITION\`: a colony with this name is already in this area.`,
        body: CreateBody,
        response: { 200: CreateResult },
      },
    },
    async (req) => svc.create(requireAuth(req), parse(CreateBody, req.body), req.ip),
  );

  app.post(
    '/admin/neighbourhoods/:id/units',
    {
      config: { staff: true, idempotent: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Add flats to a colony',
        description: `Adds more blocks and flats, from a CSV or a range. Flats already there are skipped, so the same sheet can be sent again.

**Good to know**
- ${STAFF_ONLY}
- A flat listed twice in one call: \`VALIDATION_FAILED\` with \`units.{row}.label\`.`,
        params: IdParams,
        body: UnitsBody,
        response: { 200: UnitsResult },
      },
    },
    async (req) =>
      svc.addUnits(
        requireAuth(req),
        parse(IdParams, req.params).id,
        parse(UnitsBody, req.body).units,
        req.ip,
      ),
  );

  app.get(
    '/admin/neighbourhoods',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Colonies',
        description: `Every colony, newest first, 50 per page, with flats, residents, admins and open RWA claims. \`q\` also matches the PIN code.

${STAFF_ONLY}`,
        querystring: ListQuery,
        response: { 200: ListResult },
      },
    },
    async (req) => svc.list(requireAuth(req), parse(ListQuery, req.query)),
  );

  app.get(
    '/admin/neighbourhoods/:id',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Open a colony',
        description: `Numbers, blocks, the invite link, the poster and the RWA claim link (Figma CON-04).

**Good to know**
- ${STAFF_ONLY}
- \`poster_pdf_url\` needs the access token: fetch it and save the file (or open it to print).
- \`claim_url\` is for the RWA committee: they log in with their phone and claim admin access.
- Activation = \`verified_homes\` / \`units\`. The colony is ready for \`live\` at 60%.
- \`joins_from_link\` counts join requests that sent this colony's invite code (\`invite.code\` in \`POST /v1/memberships\`).`,
        params: IdParams,
        response: { 200: Detail },
      },
    },
    async (req) => svc.detail(requireAuth(req), parse(IdParams, req.params).id),
  );

  app.get(
    '/admin/cities',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Cities',
        description: `Cities that have colonies or areas, A to Z, for the City field of New colony (Figma CON-03).

**Good to know**
- ${STAFF_ONLY}
- \`center\` centres the boundary map. A new city is made when a colony is created with its name.`,
        response: { 200: CitiesResult },
      },
    },
    async (req) => svc.cities(requireAuth(req)),
  );

  app.get(
    '/admin/places',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'UPSTREAM_UNAVAILABLE'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Find a place on the map',
        description: `Suggestions while typing in the map search of New colony (Figma CON-03), from Ola Maps. Each has coordinates: zoom the map there.

**Good to know**
- ${STAFF_ONLY}
- Call it about 300 ms after the last key, from 3 letters. Send \`lat\`/\`lng\` of the chosen city to get nearby places first.
- \`UPSTREAM_UNAVAILABLE\`: place search is not set up on this server (no Ola Maps key) or Ola is not answering. Fall back to OpenStreetMap search.`,
        querystring: PlacesQuery,
        response: { 200: PlacesResult },
      },
    },
    async (req) => {
      const q = parse(PlacesQuery, req.query);
      const near = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null;
      return svc.places(requireAuth(req), q.q, near);
    },
  );

  app.patch(
    '/admin/neighbourhoods/:id',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Change a colony',
        description: `Changes only the fields sent and returns the colony.

**Good to know**
- ${STAFF_ONLY}
- \`polygon\` + \`location\` together: new boundary and pin ("Edit boundary"). A shape that crosses itself: \`VALIDATION_FAILED\` with \`polygon\`.
- \`status\`: \`setup\` → \`pilot\` launches it (residents can find it). \`paused\` hides it from search and invite links; residents already in keep their home.`,
        params: IdParams,
        body: PatchBody,
        response: { 200: Detail },
      },
    },
    async (req) =>
      svc.update(requireAuth(req), parse(IdParams, req.params).id, parse(PatchBody, req.body), req.ip),
  );

  app.get(
    '/admin/neighbourhoods/:id/poster',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Invite poster (PDF)',
        description: `A4 poster, ready to print: the colony's name, a large QR for the invite link and three steps, in English and Hindi.

**Good to know**
- ${STAFF_ONLY}
- The answer is a PDF file, not JSON. Fetch with the access token and save it as a blob.`,
        params: IdParams,
        response: {
          200: {
            description: 'The poster',
            content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } },
          },
        },
      },
    },
    async (req, reply) => {
      const { pdf, fileName } = await svc.poster(requireAuth(req), parse(IdParams, req.params).id);
      return reply
        .type('application/pdf')
        .header('content-disposition', `attachment; filename="${fileName}"`)
        .header('cache-control', 'no-store')
        .send(pdf);
    },
  );

  app.get(
    '/invites/:code',
    {
      config: { public: true, errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Colony'],
        summary: 'Open a colony invite link',
        description: `What an invite link or poster QR opens: the colony, so the app can skip "Find colony".

**When to call:** the app is opened from \`https://…/join/{code}\` (or after install, with the code it kept).

**Next:** after login, go straight to the address screen of \`neighbourhood_id\` (\`GET /v1/neighbourhoods/{id}/blocks\`).

**Good to know**
- No login needed. The code is not case-sensitive.
- \`NOT_FOUND\`: wrong code, or the colony is not open yet. Fall back to "Find colony".`,
        params: InviteParams,
        response: { 200: InviteResult },
      },
    },
    async (req) => svc.invite(parse(InviteParams, req.params).code),
  );
};
