import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { render } from '@/modules/notifications/templates.js';
import { changeFor, expiresFrom, isConfirmed } from '@/modules/status/rules.js';
import { FollowBody, UpdateBody } from '@/modules/status/schemas.js';

describe('colony status rules', () => {
  it('a report opens, merges into or closes the open problem', () => {
    assert.equal(changeFor('issue', false), 'issue_new');
    assert.equal(changeFor('issue', true), 'issue_update');
    assert.equal(changeFor('restored', true), 'restored');
    assert.equal(changeFor('ok', true), 'restored');
    assert.equal(changeFor('restored', false), 'ok');
    assert.equal(changeFor('ok', false), 'ok');
  });

  it('shows for 6 hours; 2 households confirm', () => {
    const now = new Date('2026-12-25T10:00:00Z');
    assert.equal(expiresFrom(now).toISOString(), '2026-12-25T16:00:00.000Z');
    assert.equal(isConfirmed(1), false);
    assert.equal(isConfirmed(2), true);
  });

  it('validates the report', () => {
    assert.ok(UpdateBody.safeParse({ kind: 'water', state: 'issue', note: 'No supply since 6 am' }).success);
    assert.ok(!UpdateBody.safeParse({ kind: 'cable', state: 'issue' }).success);
    assert.ok(!UpdateBody.safeParse({ kind: 'water', state: 'down' }).success);
    assert.ok(!UpdateBody.safeParse({ kind: 'water', state: 'issue', note: 'x'.repeat(141) }).success);
    assert.ok(!UpdateBody.safeParse({ kind: 'water', state: 'issue', eta: 'tomorrow' }).success);
    assert.ok(!FollowBody.safeParse({ kinds: ['tv'] }).success);
  });

  it('push text in English and Hindi, issue also in quiet hours', () => {
    const issue = render('status.issue', 'hi-IN', { kind: 'water', by_rwa: 'true' });
    assert.equal(issue.title, 'आपकी कॉलोनी में पानी की समस्या');
    assert.ok(issue.body.includes('RWA'));
    assert.equal(issue.ignoreQuiet, true);
    assert.equal(issue.deeplink, 'padosi://status/water');
    const back = render('status.restored', 'en', { kind: 'power' });
    assert.equal(back.title, 'Power is back');
    assert.equal(back.ignoreQuiet, false);
    assert.equal(render('status.restored', 'hi', { kind: 'power' }).title, 'बिजली वापस आ गई');
  });
});
