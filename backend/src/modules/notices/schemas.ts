import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';

/** Notices (Figma RWA-06, RWA-07, RES-17, RES-18). Field names match openapi.json where it has them. */

export const PRIORITIES = ['normal', 'important', 'urgent'] as const;
export const CATEGORIES = ['general', 'event', 'maintenance'] as const;
export const SCOPES = ['all', 'blocks', 'owners', 'tenants'] as const;
export const MAX_ATTACHMENTS = 5;

export const NeighbourhoodParams = z.object({ id: z.uuid().describe('Colony id') });
export const NoticeParams = z.object({ id: z.uuid().describe('Notice id') });

const Priority = z
  .enum(PRIORITIES)
  .describe('Normal, Important, or Urgent. Urgent is also pushed in quiet hours');
const Category = z
  .enum(CATEGORIES)
  .describe('The tag on the card and the filter chips on RES-17 (Events, Maintenance). Default general');

const Audience = z
  .object({
    scope: z
      .enum(SCOPES)
      .describe('"Who gets it": all residents, chosen blocks, owners only or tenants only'),
    block_ids: z
      .array(z.uuid())
      .min(1)
      .max(50)
      .optional()
      .describe('Only with scope blocks: ids from GET /v1/neighbourhoods/{id}/blocks'),
  })
  .refine((a) => (a.scope === 'blocks') === Boolean(a.block_ids?.length), {
    message: 'block_ids is needed with scope blocks, and only then',
    path: ['block_ids'],
  });

const Attachment = z.object({
  upload_id: z
    .uuid()
    .describe('From POST /v1/uploads with purpose notice_attachment, after the file was PUT'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe('File name shown to residents')
    .meta({ examples: ['Cleaning_schedule.pdf'] }),
});

const Title = z
  .string()
  .trim()
  .min(3)
  .max(120)
  .meta({ examples: ['Water tank cleaning on Sunday'] });
const Body = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .describe('The message. Plain text; new lines are kept')
  .meta({ examples: ['Tanks of all blocks will be cleaned on Sunday, 14 Dec, 10 am – 2 pm.'] });
const ExpiresAt = z.iso
  .datetime({ offset: true })
  .nullable()
  .describe('"Show until": hidden from the residents’ list after this. null = stays');

export const CreateBody = z.object({
  title: Title,
  body: Body,
  priority: Priority,
  category: Category.default('general'),
  audience: Audience,
  pinned: z.boolean().default(false).describe('Shown at the top of the residents’ list'),
  attachments: z.array(Attachment).max(MAX_ATTACHMENTS).default([]),
  expires_at: ExpiresAt.optional(),
  draft: z
    .boolean()
    .default(false)
    .describe('true = "Save draft": nobody sees it or gets a push until it is published'),
});

export const PatchBody = z
  .object({
    title: Title.optional(),
    body: Body.optional(),
    category: Category.optional(),
    pinned: z.boolean().optional(),
    expires_at: ExpiresAt.optional(),
    priority: Priority.optional().describe('Drafts only'),
    audience: Audience.optional().describe('Drafts only'),
    attachments: z
      .array(Attachment)
      .max(MAX_ATTACHMENTS)
      .optional()
      .describe('Drafts only. The full new list'),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'send at least one field');

export const ReachQuery = z.object({
  scope: z.enum(SCOPES),
  block_ids: z
    .string()
    .optional()
    .describe('Only with scope blocks: block ids separated by commas')
    .transform((s, ctx) => {
      const ids = (s ?? '').split(',').filter(Boolean);
      if (!ids.every((id) => z.uuid().safeParse(id).success)) {
        ctx.addIssue({ code: 'custom', message: 'block ids must be uuids' });
        return z.NEVER;
      }
      return ids;
    }),
});

export const ListQuery = z.object({
  priority: z.enum(PRIORITIES).optional().describe('The Urgent chip: urgent'),
  category: z.enum(CATEGORIES).optional().describe('The Events and Maintenance chips'),
  cursor: z.string().max(200).optional().describe('next_cursor from the previous page'),
});

export const AdminListQuery = z.object({
  status: z.enum(['draft', 'published']).optional().describe('Leave out for both'),
  cursor: z.string().max(200).optional().describe('next_cursor from the previous page'),
});

// ---------------------------------------------------------------- responses

const ReadPercent = z
  .int()
  .min(0)
  .max(100)
  .nullable()
  .describe('Homes that read it, of the homes it was sent to. null for a draft');

export const CreateResult = z.object({
  id: z.uuid(),
  status: z.enum(['draft', 'published']),
  recipients: z.int().describe('Homes it was sent to ("412 families"). 0 for a draft'),
});

export const ReachResult = z.object({
  families: z.int().describe('Homes in this audience: the "Reach" box'),
  people: z.int().describe('Verified residents in those homes'),
});

const ListItem = z.object({
  id: z.uuid(),
  title: z.string(),
  priority: Priority,
  category: Category,
  pinned: z.boolean(),
  read: z.boolean().describe('This user tapped "Got it". Unread cards show a dot'),
  read_percent: ReadPercent,
  published_at: z.iso.datetime(),
});

export const ListResult = z.object({
  data: z.array(ListItem).describe('Pinned first (on the first page only), then newest first'),
  next_cursor: z.string().nullable().describe('Send as cursor for the next page. null = last page'),
});

const AdminItem = z.object({
  id: z.uuid(),
  title: z.string(),
  priority: Priority,
  category: Category,
  pinned: z.boolean(),
  status: z.enum(['draft', 'published']),
  expired: z.boolean().describe('Past "Show until", or taken down'),
  published_at: z.iso.datetime().nullable().describe('The "Sent" column. null for a draft'),
  expires_at: z.iso.datetime().nullable(),
  updated_at: z.iso.datetime(),
  recipients: z.int().describe('Homes it was sent to'),
  read: z.int().describe('Homes that read it'),
  read_percent: ReadPercent,
});

export const AdminListResult = z.object({
  data: z.array(AdminItem).describe('Newest first: by sent time, or last edit for drafts'),
  next_cursor: z.string().nullable(),
});

const AttachmentView = z.object({
  name: z.string(),
  content_type: z.string(),
  size_bytes: z.int().describe('For "PDF · 240 KB"'),
  url: z.string().nullable().describe('Opens the file for 5 minutes. null when file storage is not set up'),
  expires_at: z.iso.datetime().nullable().describe('Get the notice again after this for a new link'),
});

export const NoticeResult = z.object({
  id: z.uuid(),
  neighbourhood_id: z.uuid(),
  title: z.string(),
  body: z.string(),
  priority: Priority,
  category: Category,
  pinned: z.boolean(),
  status: z.enum(['draft', 'published']),
  audience: z.object({ scope: z.enum(SCOPES), block_ids: z.array(z.uuid()) }),
  author: z.object({
    colony: LocalText.describe('"Shanti Nagar" → show "Shanti Nagar RWA"'),
    role: z.string().describe('"Posted by Secretary": secretary, president, treasurer…'),
  }),
  attachments: z.array(AttachmentView),
  published_at: z.iso.datetime().nullable(),
  expires_at: z.iso.datetime().nullable(),
  expired: z.boolean(),
  read: z.boolean().describe('This user tapped "Got it"'),
  recipients: z.int(),
  read_percent: ReadPercent.describe('"64% of colony has read this"'),
});

export const ReadsResult = z.object({
  total: z.int().describe('Homes it was sent to: "of 412 families"'),
  read: z.int().describe('Homes where someone read it: "321"'),
  read_percent: z.int().describe('"78%"'),
  by_block: z
    .array(
      z.object({
        block_id: z.uuid().nullable().describe('null = homes without a block'),
        block: LocalText.nullable(),
        total: z.int(),
        read: z.int(),
        read_percent: z.int(),
      }),
    )
    .describe('"By block", in block order'),
  unread_count: z.int().describe('"Not read yet · 91"'),
  unread: z
    .array(
      z.object({
        unit_id: z.uuid(),
        unit_label: z.string().describe('"B-210"'),
        block: LocalText.nullable(),
        name: z.string().nullable().describe('One resident of that home: the owner if there is one'),
      }),
    )
    .describe('Homes that have not read it, at most 500'),
  reminders: z
    .object({
      push_sent_at: z.iso.datetime().nullable().describe('Last "Remind on the app"; null = never'),
      push_next_at: z.iso
        .datetime()
        .nullable()
        .describe('The app reminder button works again from here (6 hours after the last); null = now'),
      sms_available: z.boolean().describe('Urgent notice: the button sends SMS instead of an app reminder'),
      sms_sent_at: z.iso.datetime().nullable().describe('When the SMS round started; null = not yet'),
      sms_sent_by: z
        .enum(['rwa', 'auto'])
        .nullable()
        .describe('rwa = an admin pressed the button; auto = sent by itself 24 hours after the notice'),
      sms: z
        .object({
          sent: z.int().describe('People texted (one per home)'),
          delivered: z.int().describe('Delivery confirmed by the SMS vendor'),
          failed: z.int().describe('Could not be delivered, fallback vendor included'),
        })
        .nullable()
        .describe(
          'null until the SMS round starts. sent − delivered − failed are still waiting for a report',
        ),
    })
    .describe('The "Remind" button under "Not read yet" (BE-35)'),
});

export const RemindBody = z.object({
  channel: z
    .enum(['push', 'sms'])
    .describe('push = app reminder (any notice). sms = one SMS per home (urgent notices only, once)'),
});
export type RemindInput = z.infer<typeof RemindBody>;

export const RemindResult = z.object({
  channel: z.enum(['push', 'sms']),
  homes: z.int().describe('Homes that have not read it now: the {x} in "Remind {x} on the app"'),
  sent_at: z.iso.datetime(),
});

export type CreateInput = z.infer<typeof CreateBody>;
export type PatchInput = z.infer<typeof PatchBody>;
export type ReachInput = z.infer<typeof ReachQuery>;
export type ListInput = z.infer<typeof ListQuery>;
export type AdminListInput = z.infer<typeof AdminListQuery>;

export const SmsWebhookParams = z.object({
  vendor: z.enum(['msg91', 'messagecentral']).describe('Which vendor is calling'),
});
export const SmsWebhookQuery = z.object({
  key: z.string().max(200).optional().describe('SMS_WEBHOOK_KEY, set in the vendor dashboard URL'),
});
