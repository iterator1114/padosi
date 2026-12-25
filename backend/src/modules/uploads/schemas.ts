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
  post_photo: {
    bucket: 'documents',
    folder: 'posts',
    maxBytes: 5 * 1024 * 1024,
    types: { 'image/jpeg': 'jpg', 'image/png': 'png' },
  },
  post_voice: {
    bucket: 'documents',
    folder: 'voice',
    maxBytes: 2 * 1024 * 1024,
    types: { 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3' },
  },
  rwa_claim_proof: {
    bucket: 'documents',
    folder: 'claims',
    maxBytes: 5 * 1024 * 1024,
    types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' },
  },
  // A complaint's photos (RES-33) and the RWA's proof of work (RWA-13).
  complaint_photo: {
    bucket: 'documents',
    folder: 'complaints',
    maxBytes: 5 * 1024 * 1024,
    types: { 'image/jpeg': 'jpg', 'image/png': 'png' },
  },
} as const;

export type UploadPurposeName = keyof typeof UPLOAD_RULES;
const PURPOSES = Object.keys(UPLOAD_RULES) as [UploadPurposeName, ...UploadPurposeName[]];
const CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'application/pdf',
  'audio/mp4',
  'audio/aac',
  'audio/mpeg',
] as const;
export type UploadContentType = (typeof CONTENT_TYPES)[number];

/** File extension for this purpose and type, or undefined when the purpose does not take that type. */
export function extensionFor(purpose: UploadPurposeName, type: UploadContentType): string | undefined {
  return (UPLOAD_RULES[purpose].types as Partial<Record<UploadContentType, string>>)[type];
}

export const UploadBody = z
  .object({
    purpose: z
      .enum(PURPOSES)
      .describe(
        'verification_document: a bill or rent agreement for "Upload a document" (JPEG, PNG, PDF; 5 MB). notice_attachment: a PDF or photo for a notice, RWA admins (JPEG, PNG, PDF; 5 MB). post_photo: a photo on a feed post (JPEG, PNG; 5 MB). post_voice: a voice note on a feed post (audio/mp4 for .m4a, audio/aac, audio/mpeg; 2 MB). rwa_claim_proof: committee letter or registration certificate for an RWA admin claim (JPEG, PNG, PDF; 5 MB)',
      ),
    content_type: z
      .enum(CONTENT_TYPES)
      .describe(
        'Type of the file the app will send. Photos: compress to JPEG first. Voice notes: .m4a is audio/mp4',
      ),
    size: z
      .int()
      .min(1)
      .max(5 * 1024 * 1024)
      .describe('Exact size of the file in bytes. At most 5 MB (5242880); voice notes at most 2 MB')
      .meta({ examples: [834211] }),
  })
  .superRefine((b, ctx) => {
    if (!extensionFor(b.purpose, b.content_type))
      ctx.addIssue({
        code: 'custom',
        path: ['content_type'],
        message: `${b.purpose} does not take ${b.content_type}`,
      });
    if (b.size > UPLOAD_RULES[b.purpose].maxBytes)
      ctx.addIssue({ code: 'custom', path: ['size'], message: `Too big for ${b.purpose}` });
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
