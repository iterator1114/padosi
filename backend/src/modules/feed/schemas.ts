import { z } from 'zod';
import { LocalText } from '@/modules/colony/schemas.js';

/** Colony feed (Figma RES-14 home, RES-15 composer, RES-16 post + replies; BE-27, BE-28, BE-29). */

export const CATEGORIES = ['question', 'info', 'recommendation', 'general'] as const;
export const REACTIONS = ['helpful', 'thanks'] as const;
export const BODY_MAX = 500;
export const MAX_PHOTOS = 4;

export const NeighbourhoodParams = z.object({ id: z.uuid().describe('Colony id') });
export const PostParams = z.object({ id: z.uuid().describe('Post id') });
export const CommentParams = z.object({ id: z.uuid().describe('Comment id') });

const Category = z
  .enum(CATEGORIES)
  .describe('"What kind of post?": Question, Information, Recommendation or General');

// ---------------------------------------------------------------- inputs

export const FeedQuery = z.object({
  category: Category.optional().describe('A category chip. Leave out for all'),
  cursor: z.string().max(200).optional().describe('next_cursor from the previous page'),
  limit: z.coerce.number().int().min(1).max(50).default(20).describe('Posts per page, 20 if left out'),
});

export const CreateBody = z
  .object({
    category: Category,
    body: z
      .string()
      .trim()
      .max(BODY_MAX)
      .default('')
      .describe('The text, up to 500 characters. May be empty when there is a photo or voice note')
      .meta({ examples: ['Can anyone suggest a good AC mechanic? Need one by tomorrow.'] }),
    photo_upload_ids: z
      .array(z.uuid())
      .max(MAX_PHOTOS)
      .default([])
      .describe('Up to 4 photos: POST /v1/uploads with purpose post_photo, PUT each, then list them here'),
    voice_upload_id: z
      .uuid()
      .nullable()
      .optional()
      .describe('A voice note: POST /v1/uploads with purpose post_voice, PUT it, then send it here'),
  })
  .refine((b) => b.body !== '' || b.photo_upload_ids.length > 0 || Boolean(b.voice_upload_id), {
    message: 'Write something, or add a photo or voice note',
    path: ['body'],
  });

export const PatchBody = z.object({
  body: z.string().trim().max(BODY_MAX).describe('The corrected text'),
});

export const CommentsQuery = z.object({
  cursor: z.string().max(200).optional().describe('next_cursor from the previous page'),
});

export const CommentBody = z.object({
  body: z
    .string()
    .trim()
    .min(1)
    .max(BODY_MAX)
    .describe('The reply, up to 500 characters')
    .meta({ examples: ['Ramesh in Block A is very good. He fixed ours last week.'] }),
  parent_id: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      '"Reply" under a comment: its id. Replies go one level deep; a reply to a reply joins the same thread',
    ),
});

export const ReactionBody = z.object({
  type: z.enum(REACTIONS).describe('"Helpful" or "Thanks"'),
});

// ---------------------------------------------------------------- results

const Author = z.object({
  id: z.uuid().describe('Send as user_ref to block this person'),
  name: z.string().nullable(),
  block: LocalText.nullable().describe('"Block C"'),
  badges: z.array(z.string()).describe('RWA roles: secretary, president, treasurer…'),
  former: z.boolean().describe('Moved out or removed: show "Former resident" instead of the block'),
});

const FileView = z.object({
  url: z.string().nullable().describe('Works for 5 minutes. null when file storage is not set up'),
  content_type: z.string(),
  size_bytes: z.int(),
});

const Counts = z.object({
  helpful_count: z.int(),
  thanks_count: z.int(),
  reaction_count: z.int().describe('helpful_count + thanks_count'),
  my_reaction: z.enum(REACTIONS).nullable().describe('What this user gave. null = nothing'),
});

export const PostItem = z.object({
  id: z.uuid(),
  author: Author,
  category: Category,
  body: z.string(),
  photos: z.array(FileView),
  voice: FileView.nullable(),
  ...Counts.shape,
  comment_count: z.int().describe('"Replies · 6"'),
  edited: z.boolean().describe('Show "edited"'),
  created_at: z.iso.datetime(),
  links_expire_at: z.iso.datetime().nullable().describe('Get the post again after this for new photo links'),
  can_edit: z.boolean().describe('The author, within 15 minutes'),
  can_delete: z.boolean().describe('The author, or an RWA admin of the colony'),
});

export const FeedResult = z.object({
  data: z.array(PostItem).describe('Newest first'),
  pinned_notice: z
    .object({ id: z.uuid(), title: z.string(), priority: z.enum(['normal', 'important', 'urgent']) })
    .nullable()
    .describe('A pinned RWA notice for this resident, shown above the posts. Opens GET /v1/notices/{id}'),
  next_cursor: z.string().nullable().describe('Send as cursor for the next page. null = last page'),
});

export const CreateResult = z.object({
  id: z.uuid(),
  status: z.literal('active'),
  created_at: z.iso.datetime(),
});

export const EditResult = z.object({ id: z.uuid(), edited_at: z.iso.datetime() });

export const ReactionResult = Counts;

const CommentItem = z.object({
  id: z.uuid(),
  author: Author,
  is_post_author: z.boolean().describe('Show the "Author" tag'),
  body: z.string(),
  created_at: z.iso.datetime(),
  can_delete: z.boolean(),
});

export const CommentsResult = z.object({
  data: z
    .array(CommentItem.extend({ replies: z.array(CommentItem).describe('Oldest first') }))
    .describe('Comments oldest first, each with its replies'),
  next_cursor: z.string().nullable(),
});

export const CommentCreated = z.object({
  id: z.uuid(),
  parent_id: z.uuid().nullable().describe('The thread it went into'),
  created_at: z.iso.datetime(),
  comment_count: z.int(),
});

export type FeedInput = z.infer<typeof FeedQuery>;
export type CreateInput = z.infer<typeof CreateBody>;
export type CommentInput = z.infer<typeof CommentBody>;
