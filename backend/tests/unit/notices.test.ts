import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeCursor, encodeCursor, isFuture, percent } from '@/modules/notices/rules.js';
import { CreateBody, PatchBody, ReachQuery } from '@/modules/notices/schemas.js';
import { canSee } from '@/modules/notices/service.js';
import { pushDecision } from '@/modules/notifications/rules.js';
import { render } from '@/modules/notifications/templates.js';

const BLOCK_A = '01900000-0000-7000-8000-000000000004';
const BLOCK_B = '01900000-0000-7000-8000-000000000005';
const base = { userId: 'u1', admin: false, blockIds: [BLOCK_A], owner: true, tenant: false };
const sent = (scope: 'all' | 'blocks' | 'owners' | 'tenants', blocks: string[] = []) => ({
  status: 'published' as const,
  audienceScope: scope,
  audienceBlockIds: blocks,
});

describe('notices: read percent', () => {
  it('rounds down, so it never shows 100% before every home read it', () => {
    assert.equal(percent(321, 412), 77);
    assert.equal(percent(411, 412), 99);
    assert.equal(percent(412, 412), 100);
    assert.equal(percent(0, 0), 0);
  });
});

describe('notices: cursor', () => {
  it('round-trips and refuses anything else', () => {
    const id = '01a2a889-b464-77c4-ae01-3c8a2a3fd21c';
    const c = encodeCursor(new Date('2026-12-24T10:00:00Z'), id);
    assert.deepEqual(decodeCursor(c), { at: '2026-12-24T10:00:00.000Z', id });
    assert.equal(decodeCursor('not-a-cursor'), null);
    assert.equal(decodeCursor(Buffer.from('2026-12-24|nope').toString('base64url')), null);
    assert.equal(decodeCursor(Buffer.from(`x|${id}`).toString('base64url')), null);
  });
});

describe('notices: who sees what', () => {
  it('residents see sent notices for their home only', () => {
    assert.equal(canSee(base, sent('all')), true);
    assert.equal(canSee(base, sent('blocks', [BLOCK_A])), true);
    assert.equal(canSee(base, sent('blocks', [BLOCK_B])), false);
    assert.equal(canSee(base, sent('owners')), true);
    assert.equal(canSee(base, sent('tenants')), false);
    assert.equal(canSee({ ...base, owner: false }, sent('owners')), false); // family member
  });

  it('drafts are for admins only; admins see everything', () => {
    const draft = { ...sent('all'), status: 'draft' as const };
    assert.equal(canSee(base, draft), false);
    assert.equal(canSee({ ...base, admin: true }, draft), true);
    assert.equal(canSee({ ...base, admin: true }, sent('blocks', [BLOCK_B])), true);
  });
});

describe('notices: input', () => {
  const ok = { title: 'Water tank cleaning', body: 'Sunday 10 to 2', priority: 'important' as const };

  it('block_ids only with scope blocks', () => {
    assert.ok(CreateBody.safeParse({ ...ok, audience: { scope: 'all' } }).success);
    assert.ok(CreateBody.safeParse({ ...ok, audience: { scope: 'blocks', block_ids: [BLOCK_A] } }).success);
    assert.ok(!CreateBody.safeParse({ ...ok, audience: { scope: 'blocks' } }).success);
    assert.ok(!CreateBody.safeParse({ ...ok, audience: { scope: 'all', block_ids: [BLOCK_A] } }).success);
  });

  it('fills defaults: general, not pinned, sent now, no files', () => {
    const r = CreateBody.parse({ ...ok, audience: { scope: 'all' } });
    assert.equal(r.category, 'general');
    assert.equal(r.pinned, false);
    assert.equal(r.draft, false);
    assert.deepEqual(r.attachments, []);
  });

  it('refuses an unknown priority and an empty patch', () => {
    assert.ok(!CreateBody.safeParse({ ...ok, priority: 'high', audience: { scope: 'all' } }).success);
    assert.ok(!PatchBody.safeParse({}).success);
    assert.ok(PatchBody.safeParse({ pinned: true }).success);
  });

  it('reads block ids from a comma list', () => {
    assert.deepEqual(ReachQuery.parse({ scope: 'blocks', block_ids: `${BLOCK_A},${BLOCK_B}` }).block_ids, [
      BLOCK_A,
      BLOCK_B,
    ]);
    assert.ok(!ReachQuery.safeParse({ scope: 'blocks', block_ids: 'x,y' }).success);
  });

  it('"Show until" must be in the future', () => {
    const now = new Date('2026-12-24T10:00:00Z');
    assert.equal(isFuture(null, now), true);
    assert.equal(isFuture(undefined, now), true);
    assert.equal(isFuture('2026-12-24T11:00:00Z', now), true);
    assert.equal(isFuture('2026-12-24T09:00:00Z', now), false);
  });
});

describe('notices: push', () => {
  const night = new Date(Date.UTC(2026, 11, 24, 23, 0) - 330 * 60_000); // 23:00 in India
  const IST = 'Asia/Kolkata';

  it('urgent notices go in quiet hours and past the daily cap, but respect the switch', () => {
    const urgent = render('notice.urgent', 'en', { notice_id: 'n1', title: 'Power cut' });
    assert.equal(urgent.ignoreQuiet, true);
    assert.equal(urgent.title, 'Urgent: Power cut');
    assert.equal(urgent.deeplink, 'padosi://notices/n1');
    assert.equal(pushDecision('notices', undefined, 0, night, IST, true), null);
    assert.equal(pushDecision('notices', undefined, 50, night, IST, true), null);
    const off = { categories: { notices: false }, quietFrom: '22:00', quietTo: '07:00' };
    assert.equal(pushDecision('notices', off, 0, night, IST, true), 'muted');
  });

  it('normal notices wait for quiet hours to end', () => {
    assert.equal(render('notice.published', 'en', { notice_id: 'n1', title: 'x' }).ignoreQuiet, false);
    assert.equal(pushDecision('notices', undefined, 0, night, IST), 'quiet_hours');
  });

  it('keeps the RWA title as written, in both languages', () => {
    const hi = render('notice.published', 'hi-IN', { notice_id: 'n1', title: 'Water tank cleaning' });
    assert.equal(hi.title, 'Water tank cleaning');
    assert.ok(/[ऀ-ॿ]/.test(hi.body));
  });
});
