import { z } from 'zod';
import { POSITIONS } from '@/modules/claims/schemas.js';
import { LocalText } from '@/modules/colony/schemas.js';

/** Colony settings on RWA web (Figma RWA-14, BE-41): the profile and the committee. */

export const NeighbourhoodParams = z.object({
  id: z.uuid().describe('Colony id: a membership in GET /v1/me with admin_roles not empty'),
});

export const COMMITTEE_RULES = {
  /** One PATCH changes at most this many people. */
  maxChanges: 20,
} as const;

const Position = z.enum(POSITIONS).describe('President, secretary, treasurer or committee member');

export const SettingsPatchBody = z.object({
  committee: z
    .array(
      z.object({
        membership_id: z
          .uuid()
          .describe('A verified resident of this colony: from the committee list or from Members'),
        admin_roles: z
          .array(Position)
          .max(POSITIONS.length)
          .describe('The new roles. Empty = take this person off the committee'),
      }),
    )
    .min(1)
    .max(COMMITTEE_RULES.maxChanges)
    .describe('Only the people whose roles change. Everyone else keeps their roles'),
});
export type SettingsPatchInput = z.infer<typeof SettingsPatchBody>;

export const SettingsResult = z.object({
  colony: z
    .object({
      id: z.uuid(),
      name: LocalText,
      area: LocalText.nullable(),
      city: LocalText.nullable(),
      families: z.int().describe('Homes with a verified resident'),
    })
    .describe('Profile tab. Read only: name and blocks change through Padosi support'),
  committee: z
    .array(
      z.object({
        membership_id: z.uuid(),
        name: z.string().nullable(),
        flat: z.string().nullable().describe('Flat or house number'),
        block: LocalText.nullable(),
        admin_roles: z.array(z.string()).describe('president, secretary, treasurer or committee_member'),
        is_me: z.boolean().describe('Show "You" after the name'),
      }),
    )
    .describe('Committee tab: residents with an RWA role, presidents first'),
  can_edit: z
    .boolean()
    .describe(
      'Every RWA admin may change the committee. false only after taking yourself off it: leave the dashboard',
    ),
});
