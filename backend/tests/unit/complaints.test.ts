import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canMove,
  canReopen,
  decodeCursor,
  DEFAULT_PRIORITY,
  encodeCursor,
  hoursLeft,
  monthRange,
  slaDue,
  titleOf,
} from '@/modules/complaints/rules.js';
import { CreateBody, PatchBody } from '@/modules/complaints/schemas.js';

const H = 3_600_000;

describe('complaint rules (F19)', () => {
  it('sets the time limit from the category', () => {
    const at = new Date('2026-12-25T08:10:00Z');
    assert.equal(DEFAULT_PRIORITY.security, 'critical');
    assert.equal(slaDue('critical', at).getTime() - at.getTime(), 4 * H);
    assert.equal(slaDue(DEFAULT_PRIORITY.water, at).getTime() - at.getTime(), 24 * H);
    assert.equal(slaDue(DEFAULT_PRIORITY.garbage, at).getTime() - at.getTime(), 72 * H);
    assert.equal(slaDue(DEFAULT_PRIORITY.parking, at).getTime() - at.getTime(), 168 * H);
  });

  it('takes the first sentence as the title', () => {
    assert.equal(
      titleOf('No water in our block since 6 am. The tank seems empty.'),
      'No water in our block since 6 am',
    );
    assert.equal(titleOf('सुबह से पानी नहीं है। टंकी खाली है।'), 'सुबह से पानी नहीं है');
    assert.equal(titleOf('a'.repeat(100)).length, 80);
  });

  it('follows SM-COMPLAINT for RWA updates', () => {
    assert.ok(canMove('open', 'in_progress'));
    assert.ok(canMove('open', 'resolved'));
    assert.ok(canMove('in_progress', 'open'));
    assert.ok(!canMove('resolved', 'in_progress'));
    assert.ok(!canMove('closed', 'open'));
  });

  it('reopens within 7 days of resolved', () => {
    const now = new Date('2026-12-25T00:00:00Z');
    const day = 24 * H;
    assert.ok(canReopen('resolved', new Date(now.getTime() - day), now));
    assert.ok(canReopen('closed', new Date(now.getTime() - 6 * day), now));
    assert.ok(!canReopen('closed', new Date(now.getTime() - 8 * day), now));
    assert.ok(!canReopen('open', null, now));
  });

  it('counts hours to the limit, negative when late', () => {
    const now = new Date('2026-12-25T00:00:00Z');
    assert.equal(hoursLeft(new Date(now.getTime() - 24 * H), now), -24);
    assert.equal(hoursLeft(new Date(now.getTime() + 48 * H), now), 48);
  });

  it('reads months and cursors', () => {
    assert.deepEqual(monthRange('2026-12'), {
      from: new Date('2026-12-01T00:00:00Z'),
      to: new Date('2027-01-01T00:00:00Z'),
    });
    assert.equal(monthRange('2026-13'), null);
    const id = '01900000-0000-7000-8000-000000000001';
    const at = new Date('2026-12-25T08:10:00Z');
    assert.deepEqual(decodeCursor(encodeCursor(at, id)), { at, id });
    assert.equal(decodeCursor('bad'), null);
  });

  it('validates the bodies', () => {
    assert.equal(
      CreateBody.safeParse({ category: 'water', description: 'No', visibility: 'public' }).success,
      false,
    );
    assert.equal(
      CreateBody.safeParse({ category: 'noise', description: 'Loud', visibility: 'public' }).success,
      false,
    );
    assert.ok(
      CreateBody.safeParse({ category: 'water', description: 'No water', visibility: 'private' }).success,
    );
    assert.equal(PatchBody.safeParse({}).success, false);
    assert.ok(PatchBody.safeParse({ status: 'resolved' }).success);
    assert.ok(PatchBody.safeParse({ assignee: null }).success);
  });
});
