import { z } from 'zod';
import { DAYS, ESSENTIAL_CATEGORIES, ESSENTIALS_RULES } from './rules.js';

/** Essentials card (Figma RES-20) and timings board (RES-19, RWA-08); BE-39. */

export const NeighbourhoodParams = z.object({ id: z.uuid().describe('Colony id') });
export const TimingParams = z.object({
  id: z.uuid().describe('Colony id'),
  timingId: z.uuid().describe('Timing id (`data[].id`)'),
});

const Category = z
  .enum(ESSENTIAL_CATEGORIES)
  .describe('Emergency, police, medical, helpline, utility, RWA, security or other');
const Day = z.enum(DAYS);
const Time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM, like 06:30')
  .describe('24-hour HH:MM in the colony’s time')
  .meta({ examples: ['06:30'] });

const PHONE = /^\+?\d[\d -]{1,18}\d$/;
const Phone = z
  .string()
  .trim()
  .regex(PHONE, 'Only digits, spaces, - and a leading +')
  .refine((p) => {
    const digits = p.replace(/\D/g, '').length;
    return digits >= 3 && digits <= 15;
  }, '3 to 15 digits')
  .describe('Tap to call. Digits, spaces, - and a leading +')
  .meta({ examples: ['0124 4567890'] });

export const LangQuery = z.object({
  lang: z.enum(['en', 'hi']).default('en').describe('Language of the default names'),
});

// ---------------------------------------------------------------- essentials

export const EssentialsBody = z.object({
  items: z
    .array(
      z.object({
        id: z
          .string()
          .max(64)
          .optional()
          .describe('Keep the id of an existing number. Leave out for a new one'),
        category: Category,
        name: z
          .string()
          .trim()
          .min(1)
          .max(60)
          .describe('Up to 60 characters')
          .meta({ examples: ['Main gate guard'] }),
        phone: Phone,
      }),
    )
    .max(ESSENTIALS_RULES.maxNumbers)
    .describe('The whole list in screen order. Numbers left out are removed, defaults too'),
});

export const EssentialsResult = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      category: Category,
      name: z.string(),
      phone: z.string(),
      is_default: z.boolean().describe('A national number from the starting list'),
    }),
  ),
  edited: z.boolean().describe('false = the starting list nobody has changed yet'),
  updated_at: z.iso.datetime().nullable(),
  can_edit: z.boolean().describe('RWA admin of this colony: show Edit'),
});

// ---------------------------------------------------------------- timings

export const TimingItem = z.object({
  id: z.uuid(),
  label: z.string(),
  time: z.string().describe('24-hour HH:MM'),
  days: z.array(Day).describe('[] = every day'),
  remind: z.boolean().describe('This user gets a push 30 minutes before'),
});

export const TimingsBody = z.object({
  items: z
    .array(
      z.object({
        id: z.uuid().optional().describe('Keep the id of an existing timing, so reminders stay on'),
        label: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .describe('Up to 40 characters')
          .meta({ examples: ['Water supply'] }),
        time: Time,
        days: z.array(Day).max(7).default([]).describe('Leave out or [] for every day'),
      }),
    )
    .max(ESSENTIALS_RULES.maxTimings)
    .describe('The whole board in screen order. Timings left out are removed'),
});

export const TimingsResult = z.object({
  data: z.array(TimingItem),
  updated_at: z.iso.datetime().nullable(),
  can_edit: z.boolean(),
});

export const ReminderBody = z.object({ on: z.boolean().describe('true = remind me') });
export const ReminderResult = z.object({ timing_id: z.uuid(), on: z.boolean() });

export type EssentialsInput = z.infer<typeof EssentialsBody>;
export type TimingsInput = z.infer<typeof TimingsBody>;
