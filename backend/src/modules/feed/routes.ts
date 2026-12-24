import type { FastifyPluginAsync } from 'fastify';
import { ColonyService } from '@/modules/colony/service.js';
import { NoticeService } from '@/modules/notices/service.js';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import {
  CommentBody,
  CommentCreated,
  CommentParams,
  CommentsQuery,
  CommentsResult,
  CreateBody,
  CreateResult,
  EditResult,
  FeedQuery,
  FeedResult,
  NeighbourhoodParams,
  PatchBody,
  PostItem,
  PostParams,
  ReactionBody,
  ReactionResult,
} from './schemas.js';
import { FeedService } from './service.js';

const HIDDEN =
  'Deleted posts, posts outside the user’s colonies and posts by someone blocked (either way) give `NOT_FOUND`.';

/** Colony feed: home list (RES-14), new post (RES-15), post with replies and reactions (RES-16). */
export const feedModule: FastifyPluginAsync = async (app) => {
  const svc = new FeedService(app.c, new NoticeService(app.c, new ColonyService(app.c)));

  app.get(
    '/neighbourhoods/:id/feed',
    {
      config: { errors: ['MEMBERSHIP_REQUIRED'] },
      schema: {
        tags: ['Feed'],
        summary: 'Colony feed',
        description: `Posts of the colony, newest first (Figma RES-14 "From your neighbours").

**When to call:** when Home opens, on pull-to-refresh, on a category chip, and with \`cursor\` for the next page.

**Good to know**
- Verified residents of this colony only: \`MEMBERSHIP_REQUIRED\` for anyone else.
- People this user blocked, and people who blocked this user, are left out.
- \`pinned_notice\` (first page only) is a pinned RWA notice for this resident: show it above the posts.
- Photo and voice links work for 5 minutes (\`links_expire_at\`). Load the list again for new links.`,
        params: NeighbourhoodParams,
        querystring: FeedQuery,
        response: { 200: FeedResult },
      },
    },
    async (req) =>
      svc.feed(requireAuth(req), parse(NeighbourhoodParams, req.params).id, parse(FeedQuery, req.query)),
  );

  app.post(
    '/neighbourhoods/:id/posts',
    {
      config: {
        idempotent: true,
        errors: ['MEMBERSHIP_REQUIRED', 'RATE_LIMITED', 'UPSTREAM_UNAVAILABLE'],
      },
      schema: {
        tags: ['Feed'],
        summary: 'New post',
        description: `"Post to Shanti Nagar" on the composer (Figma RES-15).

**Files:** for each photo, \`POST /v1/uploads\` with \`purpose: post_photo\` (JPEG/PNG, 5 MB), PUT it, then list the ids here (at most 4). A voice note: \`purpose: post_voice\` (.m4a as \`audio/mp4\`, 2 MB).

**Good to know**
- Text up to 500 characters. It may be empty when there is a photo or voice note.
- Limit: 10 posts in 24 hours; 3 in 24 hours during the first 7 days after verification. Then \`RATE_LIMITED\`.
- Only verified residents of this colony can post, and only they see it.`,
        params: NeighbourhoodParams,
        body: CreateBody,
        response: { 200: CreateResult },
      },
    },
    async (req) =>
      svc.create(
        requireAuth(req),
        parse(NeighbourhoodParams, req.params).id,
        parse(CreateBody, req.body),
        req.ip,
      ),
  );

  app.get(
    '/posts/:id',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Feed'],
        summary: 'Post detail',
        description: `One post (Figma RES-16), also opened from a reply notification (\`padosi://posts/{id}\`).

Get the replies with \`GET /v1/posts/{id}/comments\`. ${HIDDEN}`,
        params: PostParams,
        response: { 200: PostItem },
      },
    },
    async (req) => svc.detail(requireAuth(req), parse(PostParams, req.params).id),
  );

  app.patch(
    '/posts/:id',
    {
      config: { errors: ['NOT_FOUND', 'ROLE_FORBIDDEN', 'INVALID_STATE_TRANSITION'] },
      schema: {
        tags: ['Feed'],
        summary: 'Edit a post',
        description: `The author corrects the text within 15 minutes of posting (\`can_edit\`). Later: \`INVALID_STATE_TRANSITION\`. Anyone else: \`ROLE_FORBIDDEN\`. Category, photos and voice note stay.`,
        params: PostParams,
        body: PatchBody,
        response: { 200: EditResult },
      },
    },
    async (req) =>
      svc.edit(requireAuth(req), parse(PostParams, req.params).id, parse(PatchBody, req.body).body),
  );

  app.delete(
    '/posts/:id',
    {
      config: { errors: ['NOT_FOUND', 'ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Feed'],
        summary: 'Delete a post',
        description: `The author, or an RWA admin of the colony (\`can_delete\`). Nobody sees it any more; it is kept for review. No body.`,
        params: PostParams,
        response: { 204: { type: 'null', description: 'Deleted' } },
      },
    },
    async (req, reply) => {
      await svc.remove(requireAuth(req), parse(PostParams, req.params).id, req.ip);
      return reply.code(204).send();
    },
  );

  app.get(
    '/posts/:id/comments',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Feed'],
        summary: 'Replies on a post',
        description: `"Replies · 6" on RES-16: comments oldest first, 20 a page, each with its replies (one level).

\`is_post_author\` shows the "Author" tag. Replies by someone blocked (either way) are left out. ${HIDDEN}`,
        params: PostParams,
        querystring: CommentsQuery,
        response: { 200: CommentsResult },
      },
    },
    async (req) =>
      svc.comments(
        requireAuth(req),
        parse(PostParams, req.params).id,
        parse(CommentsQuery, req.query).cursor,
      ),
  );

  app.post(
    '/posts/:id/comments',
    {
      config: { idempotent: true, errors: ['NOT_FOUND', 'RATE_LIMITED'] },
      schema: {
        tags: ['Feed'],
        summary: 'Reply to a post',
        description: `"Write a reply…" on RES-16. Send \`parent_id\` for "Reply" under a comment.

**Good to know**
- Up to 500 characters. Limit: 50 replies in 24 hours, then \`RATE_LIMITED\`.
- The post's author (and for a reply, the person answered) gets a notification, at most one per 30 minutes for the same post.`,
        params: PostParams,
        body: CommentBody,
        response: { 200: CommentCreated },
      },
    },
    async (req) =>
      svc.comment(requireAuth(req), parse(PostParams, req.params).id, parse(CommentBody, req.body), req.ip),
  );

  app.delete(
    '/comments/:id',
    {
      config: { errors: ['NOT_FOUND', 'ROLE_FORBIDDEN'] },
      schema: {
        tags: ['Feed'],
        summary: 'Delete a reply',
        description: `The reply's author, or an RWA admin of the colony (\`can_delete\`). Replies under it go with it. No body.`,
        params: CommentParams,
        response: { 204: { type: 'null', description: 'Deleted' } },
      },
    },
    async (req, reply) => {
      await svc.removeComment(requireAuth(req), parse(CommentParams, req.params).id, req.ip);
      return reply.code(204).send();
    },
  );

  app.put(
    '/posts/:id/reaction',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Feed'],
        summary: 'React to a post',
        description: `"Helpful" or "Thanks" on RES-16. One per person: sending the other one switches it. Safe to send again.`,
        params: PostParams,
        body: ReactionBody,
        response: { 200: ReactionResult },
      },
    },
    async (req) =>
      svc.react(requireAuth(req), parse(PostParams, req.params).id, parse(ReactionBody, req.body).type),
  );

  app.delete(
    '/posts/:id/reaction',
    {
      config: { errors: ['NOT_FOUND'] },
      schema: {
        tags: ['Feed'],
        summary: 'Take back a reaction',
        description: `Tapping the chosen reaction again. Safe to send again.`,
        params: PostParams,
        response: { 200: ReactionResult },
      },
    },
    async (req) => svc.react(requireAuth(req), parse(PostParams, req.params).id, null),
  );
};
