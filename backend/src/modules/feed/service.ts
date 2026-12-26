import type { NoticeService } from '@/modules/notices/service.js';
import { UploadService } from '@/modules/uploads/service.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog, type PostFile, type ReactionType } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import * as repo from './repo.js';
import { canEdit, dailyPostLimit, decodeCursor, encodeCursor, FEED_RULES } from './rules.js';
import type { CommentInput, CreateInput, FeedInput } from './schemas.js';
import { trackServer } from '@/modules/analytics/track.js';

/** Workers read across colonies: RLS allows it in staff mode only. */
const SYSTEM = { userId: null, nbhdIds: [], staff: true } as const;
const LINK_TTL_MS = 5 * 60 * 1000;

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

interface Viewer {
  userId: string;
  admin: boolean;
  verifiedAt: Date | null;
}

/**
 * The colony feed: verified residents post, reply and react; everyone verified in the colony sees it.
 * Blocked people never see each other's posts or replies. Replies are told to the post's author by
 * the notification worker after the `post.commented` event, at most once per 30 minutes per post.
 */
export class FeedService {
  private readonly uploads: UploadService;

  constructor(
    private readonly c: Container,
    private readonly notices: NoticeService,
  ) {
    this.uploads = new UploadService(c);
  }

  // ---------------------------------------------------------------- posts

  async feed(auth: AuthContext, neighbourhoodId: string, input: FeedInput) {
    const after = this.cursor(input.cursor);
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      const rows = await repo.feed(tx, neighbourhoodId, v.userId, {
        ...(input.category ? { category: input.category } : {}),
        ...(after ? { after } : {}),
        limit: input.limit + 1,
      });
      const page = rows.slice(0, input.limit);
      const last = page.at(-1);
      return {
        data: await Promise.all(page.map((r) => this.postView(r, v))),
        pinned_notice: after ? null : await this.notices.pinnedFor(tx, v.userId, neighbourhoodId),
        next_cursor: rows.length > input.limit && last ? encodeCursor(last.created_at, last.id) : null,
      };
    });
  }

  async create(auth: AuthContext, neighbourhoodId: string, input: CreateInput, ip: string) {
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      const limit = dailyPostLimit(v.verifiedAt);
      if ((await repo.countRecent(tx, 'post', v.userId)) >= limit)
        throw new AppError('RATE_LIMITED', `At most ${limit} posts in 24 hours.`, {
          retry_after_s: 3600,
        });

      const photos: PostFile[] = [];
      for (const id of new Set(input.photo_upload_ids))
        photos.push(this.file(await this.uploads.attach(tx, v.userId, id, 'post_photo')));
      const voice = input.voice_upload_id
        ? this.file(await this.uploads.attach(tx, v.userId, input.voice_upload_id, 'post_voice'))
        : null;

      const id = newId();
      const createdAt = new Date();
      await repo.insert(tx, {
        id,
        neighbourhoodId,
        authorId: v.userId,
        category: input.category,
        body: input.body,
        media: photos,
        voice,
        createdAt,
      });
      await this.audit(tx, v.userId, 'post.created', 'post', id, ip);
      return { id, status: 'active' as const, created_at: createdAt.toISOString() };
    });
  }

  async detail(auth: AuthContext, id: string) {
    return this.onPost(auth, id, async (tx, post, v) => {
      const row = await repo.getView(tx, post.id, v.userId);
      return this.postView(row!, v);
    });
  }

  /** The author fixes the text within 15 minutes. */
  async edit(auth: AuthContext, id: string, body: string) {
    return this.onPost(auth, id, async (tx, post, v) => {
      if (post.authorId !== v.userId)
        throw new AppError('ROLE_FORBIDDEN', 'Only the author can edit a post.');
      if (!canEdit(post.createdAt))
        throw new AppError('INVALID_STATE_TRANSITION', 'A post can be edited for 15 minutes only.');
      if (body === '' && post.media.length === 0 && !post.voice)
        throw invalid('body', 'Write something: this post has no photo or voice note.');
      const editedAt = new Date();
      await repo.update(tx, post.id, { body, editedAt });
      return { id: post.id, edited_at: editedAt.toISOString() };
    });
  }

  /** The author, or an RWA admin of the colony. Kept for review; nobody sees it any more. */
  async remove(auth: AuthContext, id: string, ip: string) {
    await this.onPost(auth, id, async (tx, post, v) => {
      if (post.authorId !== v.userId && !v.admin)
        throw new AppError('ROLE_FORBIDDEN', 'Only the author or an RWA admin can delete a post.');
      await repo.update(tx, post.id, { status: 'removed', removedBy: v.userId });
      await this.audit(
        tx,
        v.userId,
        post.authorId === v.userId ? 'post.deleted' : 'post.removed_by_admin',
        'post',
        post.id,
        ip,
      );
    });
  }

  // ---------------------------------------------------------------- comments

  async comments(auth: AuthContext, postId: string, cursor: string | undefined) {
    const after = this.cursor(cursor);
    return this.onPost(auth, postId, async (tx, post, v) => {
      const top = await repo.topComments(tx, post.id, v.userId, after, FEED_RULES.commentsPage + 1);
      const page = top.slice(0, FEED_RULES.commentsPage);
      const replies = await repo.replies(
        tx,
        page.map((c) => c.id),
        v.userId,
        FEED_RULES.repliesPerComment,
      );
      const view = (c: repo.CommentViewRow) => ({
        id: c.id,
        author: author(c),
        is_post_author: c.author_id === post.authorId,
        body: c.body,
        created_at: c.created_at.toISOString(),
        can_delete: c.author_id === v.userId || v.admin,
      });
      const last = page.at(-1);
      return {
        data: page.map((c) => ({
          ...view(c),
          replies: replies.filter((r) => r.parent_id === c.id).map(view),
        })),
        next_cursor:
          top.length > FEED_RULES.commentsPage && last ? encodeCursor(last.created_at, last.id) : null,
      };
    });
  }

  async comment(auth: AuthContext, postId: string, input: CommentInput, ip: string) {
    return this.onPost(auth, postId, async (tx, post, v) => {
      if ((await repo.countRecent(tx, 'comment', v.userId)) >= FEED_RULES.commentsPerDay)
        throw new AppError('RATE_LIMITED', `At most ${FEED_RULES.commentsPerDay} replies in 24 hours.`, {
          retry_after_s: 3600,
        });

      let parentId: string | null = null;
      if (input.parent_id) {
        const parent = await repo.getComment(tx, input.parent_id);
        if (!parent || parent.postId !== post.id || parent.status !== 'active')
          throw invalid('parent_id', 'That comment is not on this post.');
        if (await repo.isBlockedBetween(tx, v.userId, parent.authorId))
          throw invalid('parent_id', 'That comment is not on this post.');
        // One level only: a reply to a reply goes into the same thread.
        parentId = parent.parentId ?? parent.id;
      }

      const id = newId();
      const createdAt = new Date();
      await repo.insertComment(tx, {
        id,
        postId: post.id,
        neighbourhoodId: post.neighbourhoodId,
        authorId: v.userId,
        parentId,
        body: input.body,
        createdAt,
      });
      const count = await repo.recountComments(tx, post.id);
      await enqueue(tx, 'post.commented', post.id, { comment_id: id, post_id: post.id });
      await trackServer(tx, this.c, {
        name: 'comment_created',
        userId: v.userId,
        nbhdId: post.neighbourhoodId,
        props: { is_reply: parentId !== null },
      });
      await this.audit(tx, v.userId, 'comment.created', 'comment', id, ip);
      return { id, parent_id: parentId, created_at: createdAt.toISOString(), comment_count: count };
    });
  }

  /** The comment's author, or an RWA admin of the colony. Its replies go with it. */
  async removeComment(auth: AuthContext, commentId: string, ip: string) {
    await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const c = await repo.getComment(tx, commentId, true);
      if (!c || c.status !== 'active') throw new AppError('NOT_FOUND');
      const v = await this.viewer(tx, auth.userId, c.neighbourhoodId);
      if (c.authorId !== v.userId && !v.admin)
        throw new AppError('ROLE_FORBIDDEN', 'Only the author or an RWA admin can delete a reply.');
      await repo.removeComment(tx, c.id, v.userId);
      await repo.recountComments(tx, c.postId);
      await this.audit(
        tx,
        v.userId,
        c.authorId === v.userId ? 'comment.deleted' : 'comment.removed_by_admin',
        'comment',
        c.id,
        ip,
      );
    });
  }

  // ---------------------------------------------------------------- reactions

  async react(auth: AuthContext, postId: string, type: ReactionType | null) {
    return this.onPost(auth, postId, async (tx, post, v) => {
      if (type) await repo.setReaction(tx, post, v.userId, type);
      else await repo.deleteReaction(tx, post.id, v.userId);
      const r = await repo.recountReactions(tx, post.id, v.userId);
      return { ...r, reaction_count: r.helpful_count + r.thanks_count };
    });
  }

  // ---------------------------------------------------------------- worker

  /** Who hears about a new comment. Blocked pairs and the commenter themselves are left out. */
  async commentAudience(commentId: string) {
    return withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const ctx = await repo.commentContext(tx, commentId);
      if (!ctx) return null;
      const tell = async (userId: string | null) =>
        userId && userId !== ctx.commenter_id && !(await repo.isBlockedBetween(tx, userId, ctx.commenter_id))
          ? userId
          : null;
      const parentAuthor = await tell(ctx.parent_author_id);
      const postAuthor = await tell(ctx.post_author_id);
      return {
        postId: ctx.post_id,
        threadId: ctx.parent_id,
        commenterName: ctx.commenter_name,
        // A reply tells the person it answers; the post's author hears about every reply too.
        parentAuthor,
        postAuthor: postAuthor === parentAuthor ? null : postAuthor,
      };
    });
  }

  // ---------------------------------------------------------------- helpers

  private async postView(r: repo.FeedRow, v: Viewer) {
    const link = async (f: PostFile) => ({
      url: this.c.storage ? (await this.uploads.viewUrl(f.bucket, f.object_key)).url : null,
      content_type: f.content_type,
      size_bytes: f.size_bytes,
    });
    const files = r.media.length > 0 || r.voice !== null;
    return {
      id: r.id,
      author: author(r),
      category: r.category,
      body: r.body,
      photos: await Promise.all(r.media.map(link)),
      voice: r.voice ? await link(r.voice) : null,
      helpful_count: r.helpful_count,
      thanks_count: r.thanks_count,
      reaction_count: r.helpful_count + r.thanks_count,
      my_reaction: r.my_reaction,
      comment_count: r.comment_count,
      edited: r.edited_at !== null,
      created_at: r.created_at.toISOString(),
      links_expire_at: files && this.c.storage ? new Date(Date.now() + LINK_TTL_MS).toISOString() : null,
      can_edit: r.author_id === v.userId && canEdit(r.created_at),
      can_delete: r.author_id === v.userId || v.admin,
    };
  }

  private file(f: Awaited<ReturnType<UploadService['attach']>>): PostFile {
    return {
      upload_id: f.uploadId,
      bucket: f.bucket,
      object_key: f.objectKey,
      content_type: f.contentType,
      size_bytes: f.sizeBytes,
    };
  }

  private async viewer(tx: Tx, userId: string, neighbourhoodId: string): Promise<Viewer> {
    const homes = await repo.myHomes(tx, userId, neighbourhoodId);
    if (homes.length === 0) throw new AppError('MEMBERSHIP_REQUIRED');
    const dates = homes.map((h) => h.verified_at).filter((d): d is Date => d !== null);
    return {
      userId,
      admin: homes.some((h) => h.admin_roles.length > 0),
      verifiedAt: dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : null,
    };
  }

  /** Colony routes: verified residents of that colony only. */
  private inColony<T>(auth: AuthContext, neighbourhoodId: string, fn: (tx: Tx, v: Viewer) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) =>
      fn(tx, await this.viewer(tx, auth.userId, neighbourhoodId)),
    );
  }

  /**
   * Post routes: found through the user's colonies. Gone, hidden, outside their colonies or written by
   * someone blocked either way: NOT_FOUND.
   */
  private onPost<T>(
    auth: AuthContext,
    id: string,
    fn: (tx: Tx, post: repo.PostRow, v: Viewer) => Promise<T>,
  ) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const post = await repo.get(tx, id);
      if (!post || post.status !== 'active') throw new AppError('NOT_FOUND');
      const homes = await repo.myHomes(tx, auth.userId, post.neighbourhoodId);
      if (homes.length === 0) throw new AppError('NOT_FOUND');
      if (await repo.isBlockedBetween(tx, auth.userId, post.authorId)) throw new AppError('NOT_FOUND');
      return fn(tx, post, await this.viewer(tx, auth.userId, post.neighbourhoodId));
    });
  }

  private cursor(cursor: string | undefined) {
    if (!cursor) return undefined;
    const key = decodeCursor(cursor);
    if (!key) throw invalid('cursor', 'This cursor is not valid. Start from the first page.');
    return key;
  }

  private async audit(
    tx: Tx,
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    ip: string,
  ) {
    await tx
      .insert(auditLog)
      .values({ id: newId(), actorId, actorType: 'user', action, targetType, targetId, ip });
  }
}

function author(r: repo.AuthorCols & { author_id: string }) {
  return {
    id: r.author_id,
    name: r.author_name,
    // A former resident shows no block or roles, only the label.
    block: r.author_former ? null : r.author_block,
    badges: r.author_former ? [] : (r.author_roles ?? []),
    former: r.author_former === true,
  };
}
