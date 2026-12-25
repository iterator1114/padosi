import { z } from 'zod';

export const SearchQuery = z.object({
  q: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .describe('Colony, area or city name, in English or Hindi. At least 2 letters')
    .meta({ examples: ['Sushant'] }),
});

export const NeighbourhoodParams = z.object({
  id: z.uuid().describe('Colony id from GET /v1/places/search'),
});

export const MembershipParams = z.object({
  id: z.uuid().describe('Membership id from the join response or GET /v1/me'),
});

export const FoundingRequestBody = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .describe('Colony or society name')
    .meta({ examples: ['Green Park Extension'] }),
  city: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .meta({ examples: ['New Delhi'] }),
  pincode: z
    .string()
    .regex(/^[1-9]\d{5}$/, 'must be a 6-digit pincode')
    .meta({ examples: ['110016'] }),
  requester_role: z.enum(['resident', 'rwa_member']).describe('"I am": a resident or an RWA member'),
});

const InviteCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{6,12}$/)
  .transform((s) => s.toUpperCase());

export const JoinBody = z.object({
  neighbourhood_id: z.uuid().describe('Colony id from the search'),
  block_id: z
    .uuid()
    .optional()
    .describe('From GET /v1/neighbourhoods/{id}/blocks. Leave out only if that list is empty'),
  flat_no: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .describe('As the user types it: 204, C-204 and c 204 all work')
    .meta({ examples: ['204'] }),
  role: z.enum(['owner', 'tenant', 'family']).describe('"I am": owner, tenant or family member'),
  consent: z
    .literal(true, 'must be accepted')
    .describe('The "I agree to share these details with my RWA" tick. Must be true'),
  invite: z
    .object({
      code: InviteCode.describe('The code at the end of the invite link: `…/join/{code}`'),
      ref: InviteCode.optional().describe('The `r` value of the link, when a neighbour shared it'),
    })
    .optional()
    .describe(
      'Send it when the app was opened from an invite link or poster QR (kept through install and login). A code of another colony is ignored',
    ),
});

/** Responses (API docs). */

export const InviteResult = z.object({
  neighbourhood_id: z.uuid(),
  url: z.string().describe('The link to share. It names the colony and this user as the one who invited'),
  qr_url: z.string().describe('Same link, to show as a QR code (make the QR in the app)'),
  message_hi: z.string().describe('WhatsApp message in Hindi, with the link'),
  message_en: z.string().describe('WhatsApp message in English, with the link'),
  joined_count: z.int().describe("Neighbours who joined from this user's link (waiting or verified)"),
});

export const LocalText = z
  .object({ en: z.string(), hi: z.string().optional() })
  .describe('Show hi when the app is in Hindi and it is present, otherwise en');

export const SearchResult = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      name: LocalText,
      area: LocalText.nullable(),
      city: LocalText.nullable(),
      families: z.int().describe('Homes with at least one verified resident'),
      rwa_active: z.boolean().describe('The RWA already uses Padosi here'),
    }),
  ),
});

export const BlocksResult = z.object({ items: z.array(z.object({ id: z.uuid(), name: LocalText })) });

export const FoundingRequestResult = z.object({ id: z.uuid() });

export const JoinResult = z.object({
  id: z.uuid().describe('Membership id'),
  status: z.literal('pending'),
  unit_label: z.string().describe('The flat we matched'),
});

export type FoundingRequestInput = z.infer<typeof FoundingRequestBody>;
export type JoinInput = z.infer<typeof JoinBody>;

/** Move-out (BE-26, BR-06). */
export const MoveOutBody = z.object({
  reason: z
    .string()
    .trim()
    .max(300)
    .optional()
    .describe('Optional, up to 300 characters: "Shifted to Pune". Only the Padosi team sees it'),
});

/** RWA admin removes a resident (BE-26, BR-06). */
export const RemoveBody = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Write why, at least 3 characters')
    .max(300)
    .describe('Why, up to 300 characters. Kept in the audit log; the resident does not see it')
    .meta({ examples: ['Moved out last month'] }),
});

export const EndedResult = z.object({ status: z.literal('ended') });
