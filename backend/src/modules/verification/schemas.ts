import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';

export const MembershipParams = z.object({
  id: z.uuid().describe('Membership id (the join request)'),
});

export const NeighbourhoodParams = z.object({
  id: z.uuid().describe('Colony id'),
});

export const MethodBody = z.object({
  method: z
    .enum(['vouch', 'rwa_approval'])
    .describe('The option picked on "Last step: get verified". Document upload comes later'),
});

export const NeighboursQuery = z.object({
  q: z
    .string()
    .trim()
    .max(60)
    .optional()
    .describe('Name or block, as the user types. Leave out to list everyone')
    .meta({ examples: ['Anita'] }),
});

export const VouchRequestBody = z.object({
  membership_ids: z
    .array(z.uuid())
    .min(1)
    .max(2)
    .describe('Neighbours picked from GET /v1/me/verification/neighbours (their id)'),
});

export const VouchBody = z.object({
  answer: z.enum(['yes', 'no']).describe('yes = "I confirm they live here"'),
});

export const MembersQuery = z.object({
  status: z
    .enum(['pending', 'verified'])
    .default('pending')
    .describe('pending = Approvals, verified = Members'),
  q: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .optional()
    .describe('Name or flat (part of it is enough), or a full 10-digit phone number')
    .meta({ examples: ['Priya'] }),
  role: z.enum(['owner', 'tenant', 'family']).optional().describe('The Owners / Tenants chips'),
  block_id: z.uuid().optional().describe('The Block chips. Ids from GET /v1/neighbourhoods/{id}/blocks'),
  cursor: z.uuid().optional().describe('next_cursor from the previous page'),
});

export const MemberParams = z.object({
  id: z.uuid().describe('Colony id'),
  membershipId: z.uuid().describe('Membership id from the list'),
});

export const DecideBody = z
  .object({
    ids: z.array(z.uuid()).min(1).max(50).describe('Membership ids from the list. At most 50'),
    decision: z.enum(['approve', 'reject']),
    reason: z
      .string()
      .trim()
      .min(3)
      .max(200)
      .optional()
      .describe('Required to reject. The resident sees it')
      .meta({ examples: ['No such resident in C-312'] }),
  })
  .refine((b) => b.decision === 'approve' || b.reason, { path: ['reason'], message: 'required to reject' });

/** Responses (API docs). */

const VouchStatus = z.enum(['sent', 'vouched', 'declined', 'expired']);

export const VerificationResult = z.object({
  membership_id: z.uuid(),
  status: z
    .enum(['pending', 'verified', 'rejected', 'expired'])
    .describe('rejected and expired: show the reason and let the user join again'),
  method: z
    .enum(['vouch', 'rwa_approval'])
    .nullable()
    .describe(
      'Pending: the option the user picked (null = not picked yet). Verified: how they were verified',
    ),
  reason: z.string().nullable().describe('Why the RWA rejected the request'),
  expires_at: z.iso.datetime().nullable().describe('A pending request expires 30 days after joining'),
  methods_available: z
    .array(z.enum(['vouch', 'rwa_approval']))
    .describe('Options to show. rwa_approval only where the RWA uses Padosi'),
  vouches: z.object({
    needed: z.int().describe('Always 2 today'),
    confirmed: z.int().describe('"1 of 2 confirmed"'),
    items: z.array(
      z.object({
        id: z.uuid(),
        name: z.string().nullable(),
        status: VouchStatus.describe('sent = Waiting, vouched = Confirmed, declined = said no'),
      }),
    ),
  }),
});

export const NeighboursResult = z.object({
  items: z.array(
    z.object({
      id: z.uuid().describe('Send this in membership_ids'),
      name: z.string().nullable(),
      block: LocalText.nullable(),
    }),
  ),
});

const Person = {
  membership_id: z.uuid(),
  name: z
    .string()
    .nullable()
    .describe('null if they have not set a name yet: show "Resident of {unit_label}"'),
  unit_label: z.string().nullable(),
  block: LocalText.nullable(),
  role: z.enum(['owner', 'tenant', 'family']),
};

export const IncomingResult = z.object({
  items: z.array(z.object({ ...Person, asked_at: z.iso.datetime() })),
});

export const VouchCard = z.object({
  ...Person,
  status: z.enum(['pending', 'verified', 'rejected', 'expired', 'ended']),
  vouch_count: z.int(),
  my_answer: VouchStatus.nullable().describe('What this user already answered'),
  can_vouch: z.boolean(),
  why_not: z
    .enum(['not_pending', 'own_request', 'too_new', 'same_home', 'monthly_limit'])
    .nullable()
    .describe(
      'Why can_vouch is false. too_new: verified less than 30 days ago. monthly_limit: 5 vouches in 30 days',
    ),
});

export const VouchResult = z.object({
  vouch_count: z.int(),
  status: z.enum(['pending', 'verified']).describe('verified: this was the 2nd vouch'),
});

const MemberRow = z.object({
  id: z.uuid().describe('Membership id. Use it to approve, reject or open the side panel'),
  name: z.string().nullable(),
  unit_label: z.string().nullable(),
  block: LocalText.nullable(),
  role: z.enum(['owner', 'tenant', 'family']).describe('Type column: Owner or Tenant'),
  phone_masked: z.string().nullable().describe('Like +91 98xxx xx104. The full number is never sent'),
  requested_at: z.iso.datetime().describe('"Requested 2 days ago"'),
  verified_at: z.iso.datetime().nullable().describe('"Joined 14 Mar 2025". null while pending'),
  requested_method: z.enum(['vouch', 'rwa_approval']).nullable().describe('What the resident picked'),
  vouch_count: z.int().describe('Neighbours who already confirmed'),
});

export const MembersResult = z.object({
  total: z.int().describe('Rows matching the filters: "12 residents waiting", the Approvals badge'),
  items: z.array(MemberRow),
  next_cursor: z.uuid().nullable().describe('Send as cursor for the next page. null = last page'),
});

export const MemberResult = MemberRow.extend({
  status: z.enum(['pending', 'verified', 'rejected', 'expired', 'ended']),
  admin_roles: z.array(z.string()).describe('RWA committee roles, like secretary'),
  verification_method: z
    .enum(['vouch', 'rwa_approval', 'founding'])
    .nullable()
    .describe('How they were verified. founding = by the Padosi team'),
  verified_by: z.string().nullable().describe('Name of the RWA admin who approved or rejected'),
  reason: z.string().nullable().describe('Reject reason'),
});

export const ApprovalsSummary = z.object({
  pending: z.int().describe('"Pending approvals 12" and the sidebar badge'),
  waiting_over_2_days: z.int().describe('"3 waiting over 2 days"'),
  items: z.array(MemberRow).describe('"Needs your attention": the 4 oldest, with Approve / Reject'),
});

export const DecideResult = z.object({
  updated: z.int(),
  failed: z.array(
    z.object({
      id: z.uuid(),
      reason: z.enum(['not_found', 'not_pending']).describe('not_pending: someone already decided it'),
    }),
  ),
});

export type DecideInput = z.infer<typeof DecideBody>;
export type MembersInput = z.infer<typeof MembersQuery>;
