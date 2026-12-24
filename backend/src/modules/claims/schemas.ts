import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';

/** RWA admin claim (Figma RWA-02) and its review by the Padosi team (CON-05); BE-24, rule BR-05. */

export const POSITIONS = ['president', 'secretary', 'treasurer', 'committee_member'] as const;
export const STATUSES = ['pending_ops', 'approved', 'rejected'] as const;
export const MAX_FILES = 3;
export const MAX_PHONES = 3;

const Position = z
  .enum(POSITIONS)
  .describe('Role in the RWA committee: president, secretary, treasurer or committee member');
const Status = z
  .enum(STATUSES)
  .describe('`pending_ops` = waiting for the Padosi team, `approved` = admin now, `rejected` = see `reason`');

export const ClaimParams = z.object({ id: z.uuid().describe('Claim id') });

// ---------------------------------------------------------------- claimant

export const ClaimBody = z
  .object({
    neighbourhood_id: z.uuid().describe('The colony: one of the user’s homes in GET /v1/me'),
    position: Position,
    proof_upload_ids: z
      .array(z.uuid())
      .max(MAX_FILES)
      .default([])
      .describe(
        'Committee letter, registration certificate or AGM minutes: POST /v1/uploads with purpose rwa_claim_proof, PUT, then list here (up to 3)',
      ),
    other_member_phones: z
      .array(z.string().trim().max(20))
      .max(MAX_PHONES)
      .default([])
      .describe('Mobile numbers of other committee members the Padosi team can call to confirm')
      .meta({ examples: [['9876543210', '9812345678']] }),
  })
  .refine((b) => b.proof_upload_ids.length > 0 || b.other_member_phones.length >= 2, {
    message: 'Add a document, or the numbers of 2 committee members',
    path: ['proof_upload_ids'],
  });

export const ClaimCreated = z.object({
  claim_id: z.uuid(),
  status: z.literal('pending_ops'),
});

export const MyClaim = z.object({
  id: z.uuid(),
  neighbourhood_id: z.uuid(),
  colony: LocalText,
  position: Position,
  status: Status,
  reason: z.string().nullable().describe('Why it was rejected. Show it on the rejected state'),
  created_at: z.iso.datetime(),
  decided_at: z.iso.datetime().nullable(),
});
export const MyClaims = z.object({ data: z.array(MyClaim).describe('Newest first') });

// ---------------------------------------------------------------- Padosi team

export const QueueQuery = z.object({
  status: Status.default('pending_ops'),
  cursor: z.string().max(200).optional().describe('next_cursor from the previous page'),
});

const Claimant = z.object({
  user_id: z.uuid(),
  name: z.string().nullable(),
  phone_masked: z.string().nullable().describe('Like +91 98xxx xx104'),
  unit_label: z.string().nullable(),
  block: LocalText.nullable(),
  home_status: z.enum(['pending', 'verified']).describe('Their home in this colony'),
});

export const QueueItem = z.object({
  id: z.uuid(),
  colony: z.object({ id: z.uuid(), name: LocalText }),
  claimant: Claimant,
  position: Position,
  status: Status,
  files: z.int().describe('Proof documents attached'),
  member_phones: z.int().describe('Committee members to call'),
  other_claims: z
    .int()
    .describe('Other open claims for this colony. More than 0: a dispute (BR-05). Decide them together'),
  current_admins: z.int().describe('Admins this colony has now. More than 0: a change of committee'),
  reason: z.string().nullable(),
  created_at: z.iso.datetime(),
  decided_at: z.iso.datetime().nullable(),
});
export const QueueResult = z.object({ data: z.array(QueueItem), next_cursor: z.string().nullable() });

export const ClaimDetail = QueueItem.extend({
  claimant_phone: z.string().nullable().describe('Full number, to call. Opening this is in the audit log'),
  member_phones_full: z.array(z.string()).describe('Committee members’ numbers, to call'),
  proof: z
    .array(
      z.object({
        url: z.string().describe('Works for 5 minutes'),
        content_type: z.string(),
        expires_at: z.iso.datetime(),
      }),
    )
    .describe('The documents, to look at'),
  others: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string().nullable(),
        position: Position,
        created_at: z.iso.datetime(),
      }),
    )
    .describe('The other open claims for this colony'),
});

export const DecideBody = z
  .object({
    decision: z.enum(['approve', 'reject']),
    reason: z
      .string()
      .trim()
      .max(300)
      .optional()
      .describe('Needed to reject: the claimant sees it')
      .meta({ examples: ['The committee letter is not signed. Upload the signed letter.'] }),
  })
  .refine((b) => b.decision === 'approve' || Boolean(b.reason), {
    message: 'Say why, so they can fix it',
    path: ['reason'],
  });

export const DecideResult = z.object({ id: z.uuid(), status: Status });

export type ClaimInput = z.infer<typeof ClaimBody>;
export type DecideInput = z.infer<typeof DecideBody>;
export type Position = (typeof POSITIONS)[number];
export type ClaimStatus = (typeof STATUSES)[number];
