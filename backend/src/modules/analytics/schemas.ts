import { z } from 'zod';

/** At most this many events in one call. The app sends every 20 events or 30 seconds. */
export const MAX_EVENTS = 100;

export const EventsBody = z.object({
  events: z
    .array(
      z.object({
        event_name: z
          .string()
          .min(1)
          .max(64)
          .describe('From the event catalogue, snake_case, like `post_created`. Unknown names are rejected')
          .meta({ examples: ['post_created'] }),
        event_id: z
          .uuid()
          .describe('Made by the app for each event. Sending it again does not count it twice'),
        event_ts: z.iso
          .datetime({ offset: true })
          .describe('When it happened on the phone. Up to 30 days old; not in the future')
          .meta({ examples: ['2026-12-26T10:15:00+05:30'] }),
        props: z
          .record(z.string(), z.unknown())
          .optional()
          .describe(
            'Only the props the catalogue lists for this event: true/false, whole numbers or one of its fixed values. Never names, phone numbers, flat numbers or typed text',
          )
          .meta({ examples: [{ category: 'question', media_type: 'photo', audience: 'colony' }] }),
      }),
    )
    .min(1)
    .max(MAX_EVENTS)
    .describe(`1 to ${MAX_EVENTS} events`),
});

export type EventInput = z.infer<typeof EventsBody>['events'][number];

/** Responses (API docs). */

export const EventsResult = z.object({
  accepted: z.int().describe('Saved, or already saved before (same event_id)'),
  rejected: z.int().describe('Not saved. Do not send these again'),
  errors: z
    .array(
      z.object({
        event_id: z.uuid(),
        reason: z
          .string()
          .describe(
            '`unknown_event`, `server_only` (the server writes this event itself), `unknown_prop:<name>`, `bad_value:<name>`, `bad_time` (too old or in the future) or `no_consent`',
          ),
      }),
    )
    .describe('One entry per rejected event, to fix the app in debug builds'),
});

/** Signup funnel for the Padosi team (DATA-02). */
export const FUNNEL_MAX_DAYS = 366;

export const FunnelQuery = z.object({
  from: z.iso
    .date()
    .optional()
    .describe('First signup day, India time. Missing = 29 days before `to`')
    .meta({ examples: ['2026-12-01'] }),
  to: z.iso
    .date()
    .optional()
    .describe('Last signup day, India time, included. Missing = today')
    .meta({ examples: ['2026-12-26'] }),
  neighbourhood_id: z.uuid().optional().describe('Colony filter. Missing = all colonies'),
});

export const FUNNEL_STEPS = ['signed_up', 'colony_chosen', 'verified', 'active_this_week'] as const;

export const FunnelResult = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  neighbourhood_id: z.uuid().nullable(),
  steps: z
    .array(
      z.object({
        key: z.enum(FUNNEL_STEPS),
        users: z.int().describe('People who reached this step. Each person is counted once'),
        pct_of_start: z.number().describe('Share of the first step, 0–100, one decimal'),
        drop_off_pct: z
          .number()
          .nullable()
          .describe('Lost since the step before, 0–100, one decimal. null on the first step'),
      }),
    )
    .describe('In funnel order. With a colony filter the list starts at `colony_chosen`'),
});

export type FunnelInput = z.infer<typeof FunnelQuery>;
