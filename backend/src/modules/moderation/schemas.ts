import { z } from 'zod';

/** Report and block (Figma RES-25 sheet; BE-30, BE-100). */

export const REASONS = ['spam', 'abuse', 'privacy', 'fake', 'safety', 'other'] as const;
export type Reason = (typeof REASONS)[number];

/** How fast the Padosi team must look at a report (API spec: safety 1 h, abuse 12 h, the rest 48 h). */
export const SLA_HOURS: Record<Reason, number> = {
  safety: 1,
  abuse: 12,
  privacy: 48,
  fake: 48,
  spam: 48,
  other: 48,
};

export const ReportBody = z
  .object({
    content_type: z.enum(['post', 'comment', 'user']).describe('What is reported'),
    content_id: z.uuid().describe('The post id, comment id, or for a person their author.id'),
    reason: z
      .enum(REASONS)
      .describe(
        'spam, abuse (rude or hateful), privacy (shares someone’s details), fake, safety (danger), other',
      ),
    note: z.string().trim().max(500).optional().describe('Optional: anything the team should know'),
  })
  .describe('A report from the "Report" sheet');

export const ReportResult = z.object({
  report_id: z.uuid().describe('The same id when this user reports the same thing again'),
});

export const BlockBody = z.object({
  user_ref: z.uuid().describe('author.id from a post or reply'),
});

export const UserParams = z.object({ id: z.uuid().describe('The blocked person’s id') });

export const BlocksResult = z.object({
  data: z
    .array(z.object({ user_id: z.uuid(), name: z.string().nullable(), blocked_at: z.iso.datetime() }))
    .describe('Newest first'),
});

export type ReportInput = z.infer<typeof ReportBody>;
