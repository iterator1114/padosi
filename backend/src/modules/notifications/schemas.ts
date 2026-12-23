import { z } from 'zod';
import { CATEGORIES, MUTABLE_CATEGORIES } from './templates.js';

const Time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24-hour')
  .meta({ examples: ['22:00'] });

export const InboxQuery = z.object({
  cursor: z.uuid().optional().describe('next_cursor from the previous page'),
});

export const ReadBody = z
  .object({
    ids: z.array(z.uuid()).min(1).max(100).optional().describe('Notifications to mark read'),
    all: z.boolean().optional().describe('true marks every notification read'),
  })
  .refine((b) => b.all === true || (b.ids?.length ?? 0) > 0, 'send ids, or all: true');

export const PrefsBody = z.object({
  categories: z
    .object(Object.fromEntries(MUTABLE_CATEGORIES.map((c) => [c, z.boolean().optional()])))
    .strict()
    .describe('Only the ones you send change. safety and account are always on and cannot be sent'),
  quiet_hours: z
    .object({ from: Time, to: Time })
    .optional()
    .describe('No push in this window, except safety and account. Same from and to = quiet hours off'),
});

const Category = z.enum(CATEGORIES);

const InboxItem = z.object({
  id: z.uuid(),
  type: z.string().describe('What happened, e.g. verification.verified. Pick the icon from it'),
  category: Category,
  title: z.string().describe('Already in the user’s language'),
  body: z.string().nullable(),
  deeplink: z
    .string()
    .nullable()
    .describe('Screen to open on tap, like padosi://verification. null = just mark read'),
  read: z.boolean(),
  created_at: z.iso.datetime(),
});

export const InboxResult = z.object({
  data: z.array(InboxItem),
  unread_count: z.int().describe('For the bell badge'),
  next_cursor: z.uuid().nullable().describe('Send as cursor for the next page. null = last page'),
});

export const ReadResult = z.object({ unread_count: z.int() });

export const PrefsResult = z.object({
  categories: z.record(Category, z.boolean()).describe('Every category, true = push on'),
  always_on: z.array(Category).describe('Show these switches on and disabled'),
  quiet_hours: z.object({ from: Time, to: Time }),
});

export type ReadInput = z.infer<typeof ReadBody>;
export type PrefsInput = {
  categories: Partial<Record<(typeof MUTABLE_CATEGORIES)[number], boolean>>;
  quiet_hours?: { from: string; to: string } | undefined;
};
