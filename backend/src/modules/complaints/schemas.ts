import { z } from 'zod';
import { CATEGORIES, PRIORITIES, RULES } from './rules.js';

/** Complaints (F19, BE-63 to BE-68). Figma RES-32/33/34, RWA-12/13. */

export const NeighbourhoodParams = z.object({ id: z.uuid().describe('Colony id') });
export const TicketParams = z.object({ id: z.uuid().describe('Complaint id') });

const Category = z.enum(CATEGORIES).describe('The chips on RES-33, plus other');
const Priority = z
  .enum(PRIORITIES)
  .describe('Sets the time limit: critical 4 h, high 24 h, medium 72 h, low 7 days');
const Visibility = z
  .enum(['public', 'private'])
  .describe('public: neighbours see it and can say "Me too". private: only you and the RWA');
const ListStatus = z
  .enum(['open', 'in_progress', 'resolved'])
  .describe('The chips: Open, In progress, Resolved. Resolved also lists closed complaints');
const Uploads = z
  .array(z.uuid())
  .max(RULES.maxPhotos)
  .default([])
  .describe(`Up to ${RULES.maxPhotos}: POST /v1/uploads with purpose complaint_photo, then PUT the file`);

// ---------------------------------------------------------------- create

export const CreateBody = z.object({
  category: Category,
  description: z
    .string()
    .trim()
    .min(3, 'Describe the problem')
    .max(1000)
    .describe('"Describe it". The first sentence becomes the title in lists')
    .meta({ examples: ['No water in our block since 6 am. The tank seems empty.'] }),
  visibility: Visibility,
  location_text: z
    .string()
    .trim()
    .max(100)
    .optional()
    .describe('"Where?": Block C, near Gate 2')
    .meta({ examples: ['Block C, near Gate 2'] }),
  photo_upload_ids: Uploads,
});
export type CreateInput = z.infer<typeof CreateBody>;

const Similar = z.object({ id: z.uuid(), number: z.int(), title: z.string() });

export const CreateResult = z.object({
  id: z.uuid(),
  number: z.int().describe('"Complaint #214"'),
  status: z.literal('open'),
  sla_due_at: z.iso.datetime(),
  similar: z
    .array(Similar)
    .describe('Open complaints in the same category from the last 48 hours: "Is this the same?"'),
});

// ---------------------------------------------------------------- list

export const ListQuery = z.object({
  scope: z.enum(['colony', 'mine']).default('colony').describe('The Mine / Colony tabs on RES-32'),
  status: ListStatus.optional(),
  category: Category.optional(),
  assignee: z.string().trim().max(60).optional().describe('RWA filter: an assignee name from `assignees`'),
  sort: z
    .enum(['newest', 'overdue'])
    .default('newest')
    .describe('overdue: nearest time limit first (the RWA inbox)'),
  cursor: z.string().max(200).optional(),
});
export type ListInput = z.infer<typeof ListQuery>;

const Person = z.object({
  name: z.string().nullable(),
  flat: z.string().nullable(),
});
const Assignee = z.object({ name: z.string(), role: z.string().nullable() }).describe('"Ramesh · Plumber"');

const Item = z.object({
  id: z.uuid(),
  number: z.int(),
  title: z.string().describe('The first sentence of the description'),
  category: Category,
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']),
  priority: Priority,
  visibility: Visibility,
  location_text: z.string().nullable(),
  raised_by: Person.nullable().describe('RWA admins only: "Water · C-207". null for residents'),
  is_mine: z.boolean().describe('"Raised by you"'),
  affected_count: z.int().describe('"▲ 23": the raiser and everyone who said "Me too"'),
  me_too: z.boolean().describe('This user said "Me too"'),
  assignee: Assignee.nullable(),
  sla_due_at: z.iso.datetime().describe('Time limit. Show "Overdue 1 day", "Due today", "2 days left"'),
  overdue: z.boolean().describe('Still open or in progress after the time limit'),
  created_at: z.iso.datetime(),
});

export const ListResult = z.object({
  data: z.array(Item),
  next_cursor: z.string().nullable(),
  counts: z
    .object({ open: z.int(), in_progress: z.int(), resolved: z.int() })
    .describe('For the chips, in this scope, before the status filter'),
  assignees: z
    .array(z.object({ name: z.string(), role: z.string().nullable() }))
    .describe(
      'RWA admins: people assigned before, newest first, with the role last given: for the Assignee filter and dropdown',
    ),
});

// ---------------------------------------------------------------- detail

const FileView = z.object({
  url: z.string().nullable().describe('Works for 5 minutes. null when file storage is not set up'),
  content_type: z.string(),
  size_bytes: z.int(),
});

const Event = z.object({
  id: z.uuid(),
  kind: z
    .enum(['raised', 'seen', 'updated', 'resolved', 'reopened', 'confirmed', 'auto_closed', 'escalated'])
    .describe(
      'Raised; Seen by RWA; an RWA update; Marked fixed; reopened; confirmed; closed after 72 h; escalated',
    ),
  at: z.iso.datetime(),
  actor: z
    .object({ name: z.string().nullable(), roles: z.array(z.string()) })
    .nullable()
    .describe('"Mr. Verma, Secretary". null for the system and, for residents, for other residents'),
  status: z.string().nullable().describe('The status after this step, when it changed'),
  note: z.string().nullable().describe('"Valve repaired" (note for residents), or the escalation target'),
  assignee: z.string().nullable().describe('"Ramesh · Plumber" when this step assigned someone'),
  photos: z.array(FileView).describe('Proof of work'),
});

export const DetailResult = Item.extend({
  description: z.string(),
  photos: z.array(FileView),
  timeline: z.array(Event).describe('Oldest first'),
  escalated: z.boolean().describe('"Time limit crossed · escalated to President"'),
  links_expire_at: z.iso
    .datetime()
    .nullable()
    .describe('Get the complaint again after this for new photo links'),
  can_update: z.boolean().describe('RWA admin and not resolved or closed: show "Update complaint"'),
  can_confirm: z.boolean().describe('The raiser, while resolved: "Yes, it’s fixed"'),
  can_reopen: z.boolean().describe('The raiser, within 7 days of resolved: "Still a problem"'),
  can_upvote: z.boolean().describe('Public, not yours, not closed: show "Me too"'),
});

// ---------------------------------------------------------------- RWA update

export const PatchBody = z
  .object({
    status: z.enum(['open', 'in_progress', 'resolved']).optional().describe('"Mark resolved" sends resolved'),
    assignee: z
      .object({
        name: z.string().trim().min(1).max(60),
        role: z.string().trim().max(40).optional().describe('Plumber, Electrician, Housekeeping…'),
      })
      .nullable()
      .optional()
      .describe('null takes the assignee off'),
    priority: Priority.optional().describe('Changes the time limit, counted from when it was raised'),
    note: z
      .string()
      .trim()
      .max(300)
      .optional()
      .describe('"Note for residents": they see it in the timeline')
      .meta({ examples: ['Valve replaced. Water back by 6 pm.'] }),
    proof_upload_ids: Uploads.describe('"Proof of work" photos, purpose complaint_photo'),
  })
  .refine(
    (b) =>
      b.status !== undefined ||
      b.assignee !== undefined ||
      b.priority !== undefined ||
      !!b.note ||
      b.proof_upload_ids.length > 0,
    'Change at least one thing',
  );
export type PatchInput = z.infer<typeof PatchBody>;

export const ReopenBody = z.object({
  reason: z.string().trim().max(300).optional().describe('Optional: what is still wrong'),
});

export const StatusResult = z.object({ status: z.enum(['closed', 'in_progress']) });

export const UpvoteResult = z.object({ affected_count: z.int(), me_too: z.boolean() });

// ---------------------------------------------------------------- report

export const ReportQuery = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM')
    .describe('Complaints raised in this month (UTC)')
    .meta({ examples: ['2026-12'] }),
});

export const ReportResult = z.object({
  month: z.string(),
  total: z.int(),
  resolved: z.int().describe('Resolved or closed by now'),
  avg_resolve_hours: z.number().nullable().describe('Raised to marked resolved. null when none was resolved'),
  by_category: z.array(z.object({ category: Category, total: z.int(), open: z.int(), resolved: z.int() })),
});
