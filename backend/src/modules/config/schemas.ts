import { z } from 'zod';
import { BANNER_LIMITS, BANNER_SEVERITIES, LEGAL_PAGES, LIMITS, LOCALES, PURPOSES } from './rules.js';

/** App config (BE-14), legal pages (BE-44) and consents (BE-10). Figma RES-02, RES-26, RES-27a, RES-46. */

const Version = z
  .string()
  .regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/, 'Use 1.2.3')
  .describe('App version, like 1.4.0');

const Text = (max: number) =>
  z.object({
    en: z.string().trim().min(1).max(max),
    hi: z.string().trim().max(max).optional().describe('Hindi. Empty = the app shows the English text'),
  });
const TextOut = z.object({ en: z.string(), hi: z.string().optional() });

const Severity = z
  .enum(BANNER_SEVERITIES)
  .describe('CON-14 "Type": info = blue, warning = yellow, outage = red');
const Grievance = z.object({
  name: z.string().trim().min(2).max(60).describe('Grievance Officer, as shown on RES-26'),
  email: z.email().max(120).describe('Where grievances go'),
  reply_days: z.int().min(1).max(30).describe('"We reply within 7 days"'),
});
const UpdateInfo = z.object({
  size_mb: z.int().min(1).max(500).nullable().describe('"About 20 MB" under Update now. null = hidden'),
  whats_new: z
    .array(Text(LIMITS.whatsNewChars))
    .max(LIMITS.whatsNew)
    .describe('"What’s new in 2.4": up to 5 lines'),
});

const PageInfo = z
  .object({ version: z.int(), updated_at: z.iso.datetime() })
  .nullable()
  .describe('null until the team publishes the page');

export const ConfigResult = z.object({
  min_supported_version: Version.describe('Below this: block the app with RES-27a (SOS still dials 112)'),
  recommended_version: Version.describe('Below this: a "New version" banner the user can close'),
  update: z
    .object({ version: Version, size_mb: z.int().nullable(), whats_new: z.array(TextOut) })
    .describe('For RES-27a: `version` is recommended_version'),
  flags: z.record(z.string(), z.unknown()).describe('Feature switches. A missing flag means off'),
  banner: z
    .object({
      id: z
        .uuid()
        .describe('Remember it if the user closes the banner: show it again only when the id changes'),
      text: TextOut,
      severity: Severity,
      hide_at: z.iso.datetime().describe('Hide it at this time even without a new config'),
    })
    .nullable()
    .describe('Show at the top of Home while not null. For all colonies, or for `neighbourhood_id`'),
  emergency_numbers: z
    .array(z.object({ key: z.string(), label: TextOut, number: z.string() }))
    .describe('National numbers. Keep a copy: SOS and RES-27c (offline) use them without the internet'),
  locales: z.array(z.enum(LOCALES)),
  legal: z
    .object({ guidelines: PageInfo, privacy: PageInfo, terms: PageInfo })
    .describe('Latest version of each RES-26 page'),
  terms_version: z
    .string()
    .describe('"Terms & privacy v2.3": what a login accepts now. "0.0" before anything is published'),
  grievance: Grievance.nullable().describe('RES-26 card. null = not set yet: hide the card'),
});

export const ConfigQuery = z.object({
  neighbourhood_id: z
    .uuid()
    .optional()
    .describe('The home the app has open: also gets a banner meant for that colony only'),
});

export const LegalParams = z.object({ page: z.enum(LEGAL_PAGES) });
export const LegalQuery = z.object({
  lang: z.enum(['en', 'hi']).default('en').describe('Hindi falls back to English where it is not written'),
});
export const LegalResult = z.object({
  page: z.enum(LEGAL_PAGES),
  version: z.int(),
  lang: z.enum(['en', 'hi']).describe('The language actually returned'),
  title: z.string(),
  updated_at: z.iso.datetime().describe('"Last updated 1 Oct 2025"'),
  html: z.string().describe('Safe HTML (headings, paragraphs, lists) for a WebView'),
});

// ---------------------------------------------------------------- Padosi team

export const AdminConfigPatch = z
  .object({
    min_supported_version: Version.optional(),
    recommended_version: Version.optional(),
    update: UpdateInfo.optional(),
    flags: z
      .record(
        z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
        z.union([z.boolean(), z.string().max(100), z.number()]),
      )
      .optional()
      .describe('Replaces all flags'),
    grievance: Grievance.nullable().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Change at least one thing');

export const AdminConfigResult = z.object({
  min_supported_version: Version,
  recommended_version: Version,
  update: UpdateInfo,
  flags: z.record(z.string(), z.unknown()),
  grievance: Grievance.nullable(),
  updated_at: z.iso.datetime(),
  updated_by: z.string().nullable().describe('Name of the team member'),
});

// CON-14 App banner & broadcast.

export const BannerBody = z.object({
  severity: Severity,
  text: Text(BANNER_LIMITS.textChars).describe('"Message · English" and "Message · Hindi"'),
  neighbourhood_id: z
    .uuid()
    .nullable()
    .default(null)
    .describe('"Who sees it": null = all colonies, or one colony from GET /v1/admin/neighbourhoods'),
  hide_at: z.iso
    .datetime({ offset: true })
    .describe(`"Hide after": in the future, at most ${BANNER_LIMITS.maxDays} days away`),
  notify_rwa: z
    .boolean()
    .default(false)
    .describe('"Also send to RWA admins": a push to the RWA admins of those colonies'),
});
export const BannerParams = z.object({ id: z.uuid() });

const BannerItem = z.object({
  id: z.uuid(),
  severity: Severity,
  text: TextOut,
  neighbourhood: z.object({ id: z.uuid(), name: TextOut }).nullable().describe('null = all colonies'),
  hide_at: z.iso.datetime(),
  notify_rwa: z.boolean(),
  created_at: z.iso.datetime(),
  created_by: z.string().nullable().describe('Team member name'),
  ended_at: z.iso.datetime().nullable().describe('Taken down early'),
  ended_by: z.string().nullable(),
  live: z.boolean().describe('Showing in the app now'),
  minutes: z.int().describe('How long it showed (or will show): "25 min", "1 day"'),
});
export const BannerResult = BannerItem;
export const BannerList = z.object({
  live: z.array(BannerItem).describe('Showing now: at most one for all colonies and one per colony'),
  history: z.array(BannerItem).describe('The last 20 that ended, newest first'),
});

export const PublishBody = z.object({
  title: Text(LIMITS.titleChars),
  body: Text(LIMITS.bodyChars).describe(
    'Plain text. Blank line = new paragraph, "# " heading, "## " smaller heading, "- " list item',
  ),
  note: z.string().trim().max(200).optional().describe('What changed, for the team'),
});
export const AdminLegalResult = z.object({
  pages: z.array(
    z.object({
      page: z.enum(LEGAL_PAGES),
      version: z.int().describe('0 = never published'),
      title: TextOut.nullable(),
      body: TextOut.nullable().describe('The text as written, for the editor'),
      note: z.string().nullable(),
      published_at: z.iso.datetime().nullable(),
      published_by: z.string().nullable(),
    }),
  ),
  terms_version: z.string(),
});
export const PublishResult = z.object({
  page: z.enum(LEGAL_PAGES),
  version: z.int(),
  published_at: z.iso.datetime(),
  terms_version: z.string().describe('Changes when terms or privacy is published'),
});

// ---------------------------------------------------------------- consents

const Purpose = z
  .enum(PURPOSES)
  .describe('terms_privacy (recorded at login), sos_location, whatsapp_updates');

export const ConsentBody = z.object({
  purpose: Purpose,
  granted: z.boolean().describe('true = allow, false = withdraw'),
  notice_version: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .describe('The version of the text the user saw. For terms_privacy: `terms_version` from /config'),
});

export const ConsentItem = z.object({
  purpose: Purpose,
  notice_version: z.string(),
  allowed: z.boolean().describe('"Allowed" or "Withdrawn"'),
  given_at: z.iso.datetime(),
  withdrawn_at: z.iso.datetime().nullable(),
});
export const ConsentResult = ConsentItem.extend({
  recorded_at: z.iso.datetime(),
});
export const ConsentList = z.object({
  data: z.array(ConsentItem).describe('Latest record of each purpose, newest first'),
  terms_version: z.string().describe('Current terms version'),
  terms_outdated: z
    .boolean()
    .describe('true: terms or privacy changed since the user accepted. Show them and record again'),
});

export type AdminConfigPatchInput = z.infer<typeof AdminConfigPatch>;
export type BannerInput = z.infer<typeof BannerBody>;
export type PublishInput = z.infer<typeof PublishBody>;
export type ConsentInput = z.infer<typeof ConsentBody>;
