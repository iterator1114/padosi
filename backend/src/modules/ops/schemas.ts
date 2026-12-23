import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';
import { DocType } from '@/modules/verification/schemas.js';

export const QueueQuery = z.object({
  cursor: z.uuid().optional().describe('next_cursor from the previous page'),
});

export const OpsDocumentParams = z.object({
  documentId: z.uuid().describe('`id` from the queue'),
});

export const QueueResult = z.object({
  total: z.int().describe('Documents waiting in the whole queue'),
  items: z.array(
    z.object({
      id: z.uuid(),
      doc_type: DocType,
      content_type: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
      submitted_at: z.iso.datetime(),
      due_at: z.iso.datetime().describe('Target: decided within 24 hours of submitted_at'),
      colony: z.object({ id: z.uuid(), name: LocalText }),
      resident: z.object({
        membership_id: z.uuid(),
        name: z.string().nullable().describe('Check it against the name on the document'),
        unit_label: z.string().nullable().describe('Check it against the address on the document'),
        block: LocalText.nullable(),
        role: z.enum(['owner', 'tenant', 'family']),
      }),
    }),
  ),
  next_cursor: z.uuid().nullable().describe('Send as cursor for the next page. null = last page'),
});
