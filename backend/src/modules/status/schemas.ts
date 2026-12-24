import { z } from 'zod';
import { TimingItem } from '@/modules/essentials/schemas.js';

/** Colony Status (Figma RES-14 status card, RES-19, RWA-08; BE-37, BE-38; rule BR-35). */

export const KINDS = ['power', 'water', 'gas', 'internet', 'lift', 'other'] as const;
export const STATES = ['ok', 'issue', 'restored'] as const;
export type StatusKind = (typeof KINDS)[number];
export type StatusState = (typeof STATES)[number];
export const NOTE_MAX = 140;

export const NeighbourhoodParams = z.object({ id: z.uuid().describe('Colony id') });
export const StatusParams = z.object({ id: z.uuid().describe('Status id (`current[].id`)') });

const Kind = z.enum(KINDS).describe('Power, water, gas, internet, lift or other');
const State = z
  .enum(STATES)
  .describe('`issue` = not working, `restored` = back after a problem, `ok` = working fine');

// ---------------------------------------------------------------- inputs

export const StatusQuery = z.object({
  kind: Kind.optional().describe('Only this kind, for its detail screen. Leave out for all'),
});

export const UpdateBody = z.object({
  kind: Kind,
  state: State,
  eta: z.iso
    .datetime({ offset: true })
    .nullable()
    .optional()
    .describe('"Expected back by", a time in the future. For `issue` only')
    .meta({ examples: ['2026-12-25T18:30:00+05:30'] }),
  note: z
    .string()
    .trim()
    .max(NOTE_MAX)
    .nullable()
    .optional()
    .describe('Up to 140 characters')
    .meta({ examples: ['Transformer repair, BSES says 2 hours'] }),
});

export const FollowBody = z.object({
  kinds: z
    .array(Kind)
    .max(KINDS.length)
    .describe('Every kind this user wants a push for. Send [] to stop all'),
});

// ---------------------------------------------------------------- results

export const StatusItem = z.object({
  id: z.uuid(),
  kind: Kind,
  state: State,
  eta: z.iso.datetime().nullable(),
  note: z.string().nullable(),
  confirm_count: z.int().describe('Households that have this problem'),
  confirmed: z.boolean().describe('2 or more households: show "Confirmed"'),
  i_confirmed: z.boolean().describe('This user’s household already counted: disable "Same problem here"'),
  can_confirm: z
    .boolean()
    .describe('Show "Same problem here": an open problem not yet confirmed by this home'),
  by_rwa: z.boolean().describe('Last update by an RWA admin: show the "RWA" badge'),
  updated_at: z.iso.datetime(),
  expires_at: z.iso.datetime().describe('Stops showing at this time unless someone updates it'),
});

export const StatusResult = z.object({
  current: z
    .array(StatusItem)
    .describe('Latest report per kind from the last 6 hours, problems first. Empty = all fine'),
  history: z
    .array(z.object({ kind: Kind, state: State, by_rwa: z.boolean(), at: z.iso.datetime() }))
    .describe('Reports of the last 30 days, newest first (at most 200)'),
  timings: z
    .array(TimingItem)
    .describe('Timings board set by the RWA (water, garbage van, milk), with this user\'s "Remind me"'),
  following: z.array(Kind).describe('Kinds this user gets a push for'),
});

export const UpdateResult = z.object({
  id: z.uuid().describe('The status row this report went into'),
  merged: z.boolean().describe('true = added to a report already open for this kind'),
  state: State,
});

export const ConfirmResult = z.object({
  confirm_count: z.int(),
  confirmed: z.boolean(),
});

export const FollowResult = z.object({ kinds: z.array(Kind) });

export type UpdateInput = z.infer<typeof UpdateBody>;
