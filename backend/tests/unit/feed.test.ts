import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CommentBody, CreateBody, FeedQuery } from '@/modules/feed/schemas.js';
import { canEdit, dailyPostLimit, decodeCursor, encodeCursor, notifyBucket } from '@/modules/feed/rules.js';
import { SLA_HOURS } from '@/modules/moderation/schemas.js';
import { UploadBody } from '@/modules/uploads/schemas.js';

const DAY = 86_400_000;

describe('feed rules', () => {
  it('3 posts a day in the first 7 days after verification, then 10', () => {
    const now = new Date('2026-12-24T10:00:00Z');
    assert.equal(dailyPostLimit(null, now), 3);
    assert.equal(dailyPostLimit(new Date(now.getTime() - 2 * DAY), now), 3);
    assert.equal(dailyPostLimit(new Date(now.getTime() - 7 * DAY), now), 10);
  });

  it('a post can be edited for 15 minutes', () => {
    const at = new Date('2026-12-24T10:00:00Z');
    assert.equal(canEdit(at, new Date('2026-12-24T10:15:00Z')), true);
    assert.equal(canEdit(at, new Date('2026-12-24T10:15:01Z')), false);
  });

  it('one notify window per 30 minutes', () => {
    assert.equal(
      notifyBucket(new Date('2026-12-24T10:01:00Z')),
      notifyBucket(new Date('2026-12-24T10:29:00Z')),
    );
    assert.notEqual(
      notifyBucket(new Date('2026-12-24T10:29:00Z')),
      notifyBucket(new Date('2026-12-24T10:31:00Z')),
    );
  });

  it('cursor round trip; junk is refused', () => {
    const at = new Date('2026-12-24T10:00:00.123Z');
    const id = '01900000-0000-7000-8000-000000000010';
    assert.deepEqual(decodeCursor(encodeCursor(at, id)), { at, id });
    assert.equal(decodeCursor('bm9wZQ'), null);
  });

  it('a post needs text, a photo or a voice note; at most 500 characters and 4 photos', () => {
    assert.equal(CreateBody.safeParse({ category: 'question', body: '  ' }).success, false);
    assert.equal(CreateBody.safeParse({ category: 'question', body: 'x'.repeat(501) }).success, false);
    const photo = '01900000-0000-7000-8000-000000000011';
    assert.equal(CreateBody.safeParse({ category: 'info', photo_upload_ids: [photo] }).success, true);
    assert.equal(
      CreateBody.safeParse({ category: 'info', photo_upload_ids: Array(5).fill(photo) }).success,
      false,
    );
    assert.equal(CreateBody.safeParse({ category: 'general', voice_upload_id: photo }).success, true);
    assert.equal(CreateBody.safeParse({ category: 'news', body: 'x' }).success, false);
  });

  it('replies are 1 to 500 characters; feed pages 1 to 50', () => {
    assert.equal(CommentBody.safeParse({ body: '' }).success, false);
    assert.equal(CommentBody.safeParse({ body: 'ok' }).success, true);
    assert.equal(FeedQuery.parse({}).limit, 20);
    assert.equal(FeedQuery.safeParse({ limit: '51' }).success, false);
  });

  it('upload types and sizes follow the purpose', () => {
    const ok = (purpose: string, content_type: string, size: number) =>
      UploadBody.safeParse({ purpose, content_type, size }).success;
    assert.equal(ok('post_photo', 'image/jpeg', 1000), true);
    assert.equal(ok('post_photo', 'application/pdf', 1000), false);
    assert.equal(ok('post_voice', 'audio/mp4', 1000), true);
    assert.equal(ok('post_voice', 'audio/mp4', 3 * 1024 * 1024), false);
    assert.equal(ok('verification_document', 'audio/mp4', 1000), false);
    assert.equal(ok('notice_attachment', 'application/pdf', 5 * 1024 * 1024), true);
  });

  it('report deadlines: safety 1 h, abuse 12 h, the rest 48 h', () => {
    assert.equal(SLA_HOURS.safety, 1);
    assert.equal(SLA_HOURS.abuse, 12);
    assert.equal(SLA_HOURS.spam, 48);
  });
});
