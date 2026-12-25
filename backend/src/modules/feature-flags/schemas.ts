import { z } from 'zod';
import { COHORTS, FLAG_KEY, FLAG_LIMITS, FLAG_SCOPES } from './rules.js';

/** Feature flags (BE-14). Figma CON-12. */

const TextOut = z.object({ en: z.string(), hi: z.string().optional() });
const Key = z
  .string()
  .regex(FLAG_KEY, 'Small letters, digits and _, starting with a letter')
  .describe('Like `in_app_bills`. What the app checks in `GET /config` → `flags`');
const Reason = z
  .string()
  .trim()
  .min(3)
  .max(FLAG_LIMITS.reasonChars)
  .describe('CON-12 "Reason": goes in the audit log');

const Scope = z
  .enum(FLAG_SCOPES)
  .describe(
    'country = everyone · city = colonies in one city · cohort = colonies at one stage · neighbourhood = one colony. The most specific rule wins',
  );

const RuleOut = z.object({
  scope: Scope,
  scope_id: z.string().describe("country: 'IN' · cohort: 'pilot' | 'live' · city / neighbourhood: its id"),
  name: TextOut.nullable().describe('City or colony name. null for country and cohort'),
  enabled: z.boolean(),
  updated_at: z.iso.datetime(),
  updated_by: z.string().nullable().describe('Name of the team member'),
});

export const Flag = z.object({
  key: z.string(),
  description: TextOut.describe('The grey line under the key'),
  locked: z.boolean().describe('"cannot be turned off": no changes from the console'),
  rules: z.array(RuleOut).describe('Widest first. No rule = off'),
  reach: z
    .object({ on: z.int(), of: z.int() })
    .describe('"Rollout": pilot and live colonies where it is on, out of all of them'),
  updated_at: z.iso.datetime().describe('"Last change": the latest rule, or when the flag was added'),
  updated_by: z.string().nullable(),
});

export const FlagList = z.object({
  data: z.array(Flag),
  targets: z
    .object({
      cohorts: z.array(z.enum(COHORTS)),
      cities: z.array(z.object({ id: z.uuid(), name: TextOut })),
      colonies: z.array(
        z.object({ id: z.uuid(), name: TextOut, status: z.enum(COHORTS), city_id: z.uuid().nullable() }),
      ),
    })
    .describe('What a rule can point at: for the "Who gets it" picker'),
});

export const FlagRuleBody = z
  .object({
    key: Key,
    scope: Scope,
    scope_id: z
      .string()
      .min(1)
      .max(64)
      .describe("country: 'IN' · cohort: 'pilot' | 'live' · city: places id · neighbourhood: colony id"),
    enabled: z
      .boolean()
      .nullable()
      .describe('true = on, false = off, null = remove this rule: the wider rule applies again'),
    reason: Reason,
  })
  .refine((b) => b.scope !== 'country' || b.enabled !== null, {
    path: ['enabled'],
    message: 'The country rule can be on or off, not removed',
  });

export const NewFlagBody = z.object({
  key: Key,
  description: z.object({
    en: z.string().trim().min(3).max(FLAG_LIMITS.descriptionChars),
    hi: z
      .string()
      .trim()
      .max(FLAG_LIMITS.descriptionChars)
      .optional()
      .describe('Hindi. Empty = the console shows the English text'),
  }),
});

export type FlagRuleInput = z.infer<typeof FlagRuleBody>;
export type NewFlagInput = z.infer<typeof NewFlagBody>;
