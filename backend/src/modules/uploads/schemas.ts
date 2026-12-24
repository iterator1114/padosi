import { z } from 'zod';

/** What each kind of upload may be. The app should compress photos before asking for a link. */
export const UPLOAD_RULES = {
  verification_document: {
    bucket: 'documents',
    folder: 'documents',
    maxBytes: 5 * 1024 * 1024,
    types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' },
  },
  notice_attachment: {
    bucket: 'documents',
    folder: 'notices',
    maxBytes: 5 * 1024 * 1024,
    types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' },
  },
} as const;

export type UploadPurposeName = keyof typeof UPLOAD_RULES;

export const UploadBody = z
  .object({
    purpose: z
      .enum(['verification_document', 'notice_attachment'])
      .describe(
        'verification_document: a bill or rent agreement for "Upload a document". notice_attachment: a PDF or photo for a notice (RWA admins)',
      ),
    content_type: z
      .enum(['image/jpeg', 'image/png', 'application/pdf'])
      .describe('Type of the file the app will send. Photos: compress to JPEG first'),
    size: z
      .int()
      .min(1)
      .max(UPLOAD_RULES.verification_document.maxBytes)
      .describe('Exact size of the file in bytes. At most 5 MB (5242880)')
      .meta({ examples: [834211] }),
  })
  .describe('The file the app is about to upload');

export const UploadResult = z.object({
  upload_id: z.uuid().describe('Send this with the request that uses the file'),
  upload_url: z.url().describe('PUT the file here, as the raw request body. Works once, for 5 minutes'),
  method: z.literal('PUT'),
  headers: z
    .object({ 'Content-Type': z.string() })
    .describe('Send exactly these headers with the PUT. Content-Length must equal `size`'),
  expires_at: z.iso.datetime().describe('Ask for a new link after this'),
});

export type UploadInput = z.infer<typeof UploadBody>;
