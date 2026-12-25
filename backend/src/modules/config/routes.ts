import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  AdminConfigPatch,
  AdminConfigResult,
  AdminLegalResult,
  BannerBody,
  BannerList,
  BannerParams,
  BannerResult,
  ConfigQuery,
  ConfigResult,
  ConsentBody,
  ConsentList,
  ConsentResult,
  LegalParams,
  LegalQuery,
  LegalResult,
  PublishBody,
  PublishResult,
} from './schemas.js';
import { ConfigService } from './service.js';

const STAFF_ONLY =
  'Only the Padosi team (`ROLE_FORBIDDEN` for anyone else), after the authenticator code of this login (`MFA_REQUIRED`: open the code screen, see `/admin/mfa`). Add someone with `npm run dev:make-ops` (dev only).';

/** App config (BE-14), legal pages (BE-44), consents (BE-10). Figma RES-02, RES-26, RES-27a, RES-46. */
export const configModule: FastifyPluginAsync = async (app) => {
  const svc = new ConfigService(app.c);

  app.get(
    '/config',
    {
      config: { public: true },
      schema: {
        tags: ['App config'],
        summary: 'Start-up config',
        description: `Everything the app needs before the first screen: versions, banner, emergency numbers, legal versions.

**When to call:** on every app start and when the app comes back to the front. Send \`If-None-Match\` with the last \`ETag\`: an unchanged config answers \`304\` with no body.

**What to do with it**
- App version below \`min_supported_version\`: block with RES-27a "Update required" (\`update.size_mb\`, \`update.whats_new\`). SOS still dials 112 from there.
- Below \`recommended_version\`: a "New version" banner the user can close.
- \`banner\` not null: show it at the top of Home (info blue, warning yellow, outage red) until \`hide_at\`. If the user closes it, keep it closed until \`banner.id\` changes.
- Send \`neighbourhood_id\` of the open home: a banner for that colony then wins over the one for all colonies.
- \`emergency_numbers\`: keep a copy. SOS and the offline screen (RES-27c) need them without the internet.
- \`terms_version\`: RES-02 says "By continuing, you agree to our Terms and Privacy Policy". Login records this version.
- \`grievance\` null: hide the Grievance Officer card on RES-26.

**Good to know**
- No login needed. Cached for 60 seconds, so a new banner shows within a minute.`,
        querystring: ConfigQuery,
        response: { 200: ConfigResult, 304: z.null().describe('Unchanged since that ETag: keep the copy') },
      },
    },
    async (req, reply) => {
      const { body, etag } = await svc.publicConfig(parse(ConfigQuery, req.query).neighbourhood_id);
      reply.header('etag', etag).header('cache-control', 'public, max-age=60');
      if (req.headers['if-none-match'] === etag) return reply.code(304).send(null);
      return body;
    },
  );

  app.get(
    '/legal/:page',
    {
      config: { public: true, errors: ['NOT_FOUND'] },
      schema: {
        tags: ['App config'],
        summary: 'Guidelines, privacy or terms',
        description: `One tab of RES-26 (Guidelines · Privacy · Terms), as HTML for a WebView.

**When to call:** when the tab opens, and from the "Terms" and "Privacy Policy" links on the phone screen (RES-02).

**Good to know**
- No login needed.
- \`updated_at\` → "Last updated 1 Oct 2025".
- \`lang=hi\` gives Hindi where the team wrote it, else English: check \`lang\` in the answer.
- \`NOT_FOUND\`: not published yet.`,
        params: LegalParams,
        querystring: LegalQuery,
        response: { 200: LegalResult },
      },
    },
    async (req) => svc.legal(parse(LegalParams, req.params).page, parse(LegalQuery, req.query).lang),
  );

  app.get(
    '/me/consents',
    {
      schema: {
        tags: ['Consent'],
        summary: 'Consent history',
        description: `RES-46 "Consent history": one row per purpose with "Allowed" or "Withdrawn" and the date.

**When to call:** when Privacy & data opens, and after login to check \`terms_outdated\`.

**Good to know**
- Purposes: \`terms_privacy\` ("Terms & privacy v2.3", recorded at every login), \`sos_location\` ("Location during SOS"), \`whatsapp_updates\` ("WhatsApp updates").
- \`terms_outdated: true\`: the team published new terms or privacy. Show them and send \`POST /v1/me/consents\` with the new \`terms_version\`.`,
        response: { 200: ConsentList },
      },
    },
    async (req) => svc.consents(requireAuth(req)),
  );

  app.post(
    '/me/consents',
    {
      config: { idempotent: true, errors: ['INVALID_STATE_TRANSITION', 'NOT_FOUND'] },
      schema: {
        tags: ['Consent'],
        summary: 'Allow or withdraw',
        description: `Records what the user allowed or withdrew, with the version of the text they saw.

**When to call:** when the user turns a permission on or off (for example "Location during SOS"), or accepts new terms.

**Good to know**
- Withdrawing is one call, as easy as allowing.
- Allowing the same version again changes nothing.
- \`INVALID_STATE_TRANSITION\`: \`terms_privacy\` with an old version (send \`terms_version\` from \`/v1/config\`), or withdrawing \`terms_privacy\` (that means deleting the account).
- \`NOT_FOUND\`: withdrawing something never allowed.`,
        body: ConsentBody,
        response: { 200: ConsentResult },
      },
    },
    async (req) => svc.recordConsent(requireAuth(req), parse(ConsentBody, req.body), req.ip),
  );

  // ---------------------------------------------------------------- Padosi team

  app.get(
    '/admin/config',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'App config',
        description: `The values behind \`GET /v1/config\`, for the console's config page.

**Good to know**
- ${STAFF_ONLY}`,
        response: { 200: AdminConfigResult },
      },
    },
    async (req) => svc.adminConfig(requireAuth(req)),
  );

  app.patch(
    '/admin/config',
    {
      config: { staff: true, idempotent: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Change the app config',
        description: `Versions, the RES-27a update text and the Grievance Officer. Send only what changes. The banner (\`/v1/admin/banners\`) and feature flags (\`/v1/admin/feature-flags\`) have their own routes.

**Good to know**
- ${STAFF_ONLY}
- Live in the app within a minute.
- \`grievance: null\` hides the card.
- Raise \`min_supported_version\` only for security fixes: everyone below it is blocked.
- \`recommended_version\` cannot be below \`min_supported_version\` (\`VALIDATION_FAILED\`).
- In the audit log.`,
        body: AdminConfigPatch,
        response: { 200: AdminConfigResult },
      },
    },
    async (req) => svc.patchConfig(requireAuth(req), parse(AdminConfigPatch, req.body), req.ip),
  );

  app.get(
    '/admin/banners',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'App banners',
        description: `CON-14 "App banner & broadcast": what shows now, and the History list.

**Good to know**
- ${STAFF_ONLY}
- History rows: "Outage · SMS OTP delayed · 2 Dec · 25 min · Priya" from \`severity\`, \`text\`, \`created_at\`, \`minutes\`, \`created_by\`.`,
        response: { 200: BannerList },
      },
    },
    async (req) => svc.banners(requireAuth(req)),
  );

  app.post(
    '/admin/banners',
    {
      config: { staff: true, idempotent: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Publish a banner',
        description: `"Publish banner" on CON-14. For outages and planned maintenance, not for marketing.

**Good to know**
- ${STAFF_ONLY}
- Replaces the banner showing to the same colonies (one for all colonies, one per colony).
- Shows in the app within a minute and hides by itself at \`hide_at\` (at most 7 days away).
- \`notify_rwa\`: a push to the RWA admins of those colonies (no email yet).
- In the audit log.`,
        body: BannerBody,
        response: { 200: BannerResult },
      },
    },
    async (req) => svc.publishBanner(requireAuth(req), parse(BannerBody, req.body), req.ip),
  );

  app.post(
    '/admin/banners/:id/end',
    {
      config: {
        staff: true,
        idempotent: true,
        errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED', 'NOT_FOUND', 'INVALID_STATE_TRANSITION'],
      },
      schema: {
        tags: ['Padosi team'],
        summary: 'Take a banner down',
        description: `Ends a banner before "Hide after", for example when the outage is over.

**Good to know**
- ${STAFF_ONLY}
- \`INVALID_STATE_TRANSITION\`: it already ended.`,
        params: BannerParams,
        response: { 200: BannerResult },
      },
    },
    async (req) => svc.endBanner(requireAuth(req), parse(BannerParams, req.params).id, req.ip),
  );

  app.get(
    '/admin/legal',
    {
      config: { staff: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Legal pages',
        description: `The latest text of Guidelines, Privacy and Terms, for the console editor.

**Good to know**
- ${STAFF_ONLY}
- \`version: 0\`: never published; the app gets \`NOT_FOUND\` for it.`,
        response: { 200: AdminLegalResult },
      },
    },
    async (req) => svc.adminLegal(requireAuth(req)),
  );

  app.post(
    '/admin/legal/:page',
    {
      config: { staff: true, idempotent: true, errors: ['ROLE_FORBIDDEN', 'MFA_REQUIRED'] },
      schema: {
        tags: ['Padosi team'],
        summary: 'Publish a legal page',
        description: `Publishes a new version of one page. Old versions are kept: a consent always points at what the user saw.

**Good to know**
- ${STAFF_ONLY}
- Write plain text: blank line = new paragraph, \`# \` heading, \`## \` smaller heading, \`- \` list item. No HTML.
- Publishing \`terms\` or \`privacy\` changes \`terms_version\`: users accept it at their next login, and \`GET /v1/me/consents\` shows \`terms_outdated\` until then.
- Have the lawyer check the text first. In the audit log.`,
        params: LegalParams,
        body: PublishBody,
        response: { 200: PublishResult },
      },
    },
    async (req) =>
      svc.publish(
        requireAuth(req),
        parse(LegalParams, req.params).page,
        parse(PublishBody, req.body),
        req.ip,
      ),
  );
};
