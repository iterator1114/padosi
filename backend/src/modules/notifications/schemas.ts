import { z } from 'zod';
import { CATEGORIES } from './templates.js';

const Time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM, 24-hour')
  .meta({ examples: ['22:00'] });

export const InboxQuery = z.object({
  cursor: z.uuid().optional().describe('next_cursor from the previous page'),
  lang: z
    .enum(['en', 'hi'])
    .optional()
    .describe(
      'Show title and body in this language (the screen’s language). Leave out for the account language',
    ),
});

export const ReadBody = z
  .object({
    ids: z.array(z.uuid()).min(1).max(100).optional().describe('Notifications to mark read'),
    all: z.boolean().optional().describe('true marks every notification read'),
  })
  .refine((b) => b.all === true || (b.ids?.length ?? 0) > 0, 'send ids, or all: true');

export const PrefsBody = z
  .object({
    categories: z
      .object({
        notices: z.boolean().optional().describe('Notices from RWA'),
        complaints: z.boolean().optional().describe('Updates on my complaints'),
        feed: z.boolean().optional().describe('New posts in Feed'),
      })
      .strict()
      .optional()
      .describe('Only the switches you send change. safety is always on and cannot be sent'),
    quiet_hours: z.object({ enabled: z.boolean() }).strict().optional().describe('The Quiet hours switch'),
  })
  .refine((b) => b.categories !== undefined || b.quiet_hours !== undefined, 'send categories or quiet_hours');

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
  categories: z
    .object({
      notices: z.boolean().describe('Notices from RWA. Default on'),
      complaints: z.boolean().describe('Updates on my complaints. Default on'),
      feed: z.boolean().describe('New posts in Feed. Default off'),
      safety: z.boolean().describe('Safety alerts. Always true'),
    })
    .describe('The "Notify me about" switches, in screen order. true = push on'),
  always_on: z.array(z.enum(['safety'])).describe('Show these switches on and disabled'),
  quiet_hours: z.object({
    enabled: z.boolean().describe('The Quiet hours switch. Default on'),
    from: Time.describe('Start of the window, for the caption (India time)'),
    to: Time.describe('End of the window'),
  }),
});

export type ReadInput = z.infer<typeof ReadBody>;
export type PrefsInput = z.infer<typeof PrefsBody>;
