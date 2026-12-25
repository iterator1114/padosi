import { z } from 'zod';
import { HOUSEHOLD_RELATIONS } from '@/platform/db/schema.js';

const Relation = z
  .enum(HOUSEHOLD_RELATIONS)
  .describe('How they are related to the person inviting. Show "Senior" next to it when `senior` is true');

const LocalText = z
  .object({ en: z.string(), hi: z.string().optional() })
  .describe('Show hi when the app is in Hindi and it is present, otherwise en');

export const InviteBody = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .describe('Their name, as the user types it. Shown in the list until they join')
    .meta({ examples: ['Rahul Sharma'] }),
  relation: Relation,
  senior: z.boolean().default(false).describe('The "Senior" tag on the row. Leave out for false'),
});

export const CodeParams = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z2-9]{12}$/, 'not a family invite code')
    .transform((s) => s.toUpperCase())
    .describe('The code at the end of the family invite link: `…/family/{code}`'),
});

export const InviteParams = z.object({
  id: z.uuid().describe('Invite id: `id` of an `invited` row in GET /v1/me/household'),
});

export const AcceptBody = z.object({
  consent: z
    .literal(true, 'must be accepted')
    .describe('The "I agree to share these details with my RWA" tick. Must be true'),
});

export type InviteInput = z.infer<typeof InviteBody>;

/** Responses (API docs). */

export const HouseholdResult = z.object({
  neighbourhood_id: z.uuid(),
  unit_label: z.string().describe('The flat, e.g. "C-204"'),
  can_invite: z
    .boolean()
    .describe('The owner or tenant of the flat can add family. False for a family member: hide "Add"'),
  items: z.array(
    z.object({
      id: z.uuid().describe('Membership id for `added`, invite id for `invited`'),
      name: z.string().nullable().describe('Their Padosi name, or the name typed in the invite'),
      relation: Relation.nullable().describe(
        'Null for the owner or tenant, and for anyone who joined on their own',
      ),
      senior: z.boolean(),
      role: z
        .enum(['owner', 'tenant', 'family'])
        .nullable()
        .describe('Their role in the flat. Null while `invited`'),
      me: z.boolean().describe('The signed-in user: show "You"'),
      status: z
        .enum(['added', 'invited'])
        .describe('`added` = "Added / जुड़ गए" chip, `invited` = "Invited / आमंत्रित" chip'),
      expires_at: z.iso
        .datetime()
        .nullable()
        .describe('When the invite link stops working. Null for `added`'),
      invite_url: z
        .string()
        .nullable()
        .describe('The link again, to share once more. Only for `invited`, and only when `can_invite`'),
    }),
  ),
});

export const InviteResult = z.object({
  id: z.uuid().describe('Invite id'),
  url: z.string().describe('The link to send. Works once, for 7 days'),
  expires_at: z.iso.datetime(),
  message_hi: z.string().describe('WhatsApp message in Hindi, with the link'),
  message_en: z.string().describe('WhatsApp message in English, with the link'),
});

export const PreviewResult = z.object({
  colony: LocalText,
  block: LocalText.nullable(),
  unit_label: z.string(),
  invited_by: z.string().nullable().describe('Name of the person who sent the link'),
  name: z.string().describe('The name they typed for this family member'),
  relation: Relation,
  senior: z.boolean(),
  status: z
    .enum(['open', 'accepted', 'expired', 'cancelled'])
    .describe('Only `open` can be accepted. Otherwise say the link no longer works and to ask for a new one'),
  expires_at: z.iso.datetime(),
});

export const AcceptResult = z.object({
  membership_id: z.uuid(),
  neighbourhood_id: z.uuid(),
  unit_label: z.string(),
  status: z.literal('verified'),
});
