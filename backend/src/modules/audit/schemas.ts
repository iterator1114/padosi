import { z } from 'zod';
import { ACTOR_KINDS, AUDIT_LIMITS } from './rules.js';

/** Audit log search (BE-13). Figma CON-13. */

const TextOut = z.object({ en: z.string(), hi: z.string().optional() });

export const AuditQuery = z.object({
  actor: z
    .union([z.enum(ACTOR_KINDS), z.uuid()])
    .optional()
    .describe('CON-13 "Who": team · rwa · resident · system, or one person’s id. Missing = anyone'),
  actor_id: z.uuid().optional().describe('Same as `actor` with an id'),
  action: z
    .string()
    .max(300)
    .regex(/^[a-z_.,]+$/)
    .optional()
    .describe(
      'CON-13 "Action": comma-separated. `user.phone_revealed` is one action; `flag.` (ending in a dot) is every flag action',
    ),
  target: z
    .string()
    .trim()
    .min(2)
    .max(AUDIT_LIMITS.query)
    .optional()
    .describe('CON-13 "Target": a person’s or colony’s name, an id, a short id like u_8f21c, or a flag key'),
  target_id: z.uuid().optional(),
  from: z.iso.date().optional().describe('CON-13 "When": rows on or after this day (India time)'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(AUDIT_LIMITS.maxPage).default(AUDIT_LIMITS.page),
});

const Actor = z.object({
  id: z.uuid().nullable(),
  name: z.string().nullable().describe('null: no name yet, or the system'),
  kind: z.enum(ACTOR_KINDS).describe('"Aman · Ops", "Rajiv Mehta · RWA", "System"'),
  role: z.string().nullable().describe('Team role, like ops'),
});

const Target = z
  .object({
    type: z.string().nullable().describe('user, membership, neighbourhood, post, ticket, feature_flag, …'),
    id: z.uuid().nullable(),
    name: z
      .string()
      .nullable()
      .describe('A person’s name, a flag key, a legal page: the first part of "Rohit Joshi · u_8f21c"'),
    ref: z.string().nullable().describe('"u_8f21c", "p_55a1", "#214"'),
    place: TextOut.nullable().describe('Colony or city: "Shanti Nagar"'),
    scope: z
      .string()
      .nullable()
      .describe('Flags and banners: country (all colonies), cohort (pilot / live), city or neighbourhood'),
  })
  .describe('Show the parts there are, joined by " · "');

export const AuditEntry = z.object({
  id: z.uuid(),
  at: z.iso.datetime(),
  actor: Actor,
  action: z.string().describe('Like user.phone_revealed. The console names the ones it knows'),
  target: Target,
  reason: z.string().nullable(),
  ip: z.string().nullable(),
  before: z.unknown().describe('Old values. Phone numbers, emails and secrets show as •••'),
  after: z.unknown().describe('New values, hidden the same way'),
});

export const AuditList = z.object({
  data: z.array(AuditEntry),
  total: z.int().describe('"Showing 6 of 1,284": rows that match, on every page'),
  next_cursor: z.string().nullable(),
  team: z
    .array(z.object({ id: z.uuid(), name: z.string().nullable(), role: z.string() }))
    .describe('Today’s Padosi team, for the "Who" picker'),
});

export type AuditQueryInput = z.infer<typeof AuditQuery>;
