import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CATALOGUE, checkEvent, SERVER_EVENTS } from '@/modules/analytics/catalogue.js';

describe('analytics event catalogue', () => {
  it('accepts known events with listed props', () => {
    assert.equal(
      checkEvent('post_created', { category: 'question', media_type: 'photo', audience: 'colony' }),
      null,
    );
    assert.equal(checkEvent('search_performed', { results: 12 }), null);
    assert.equal(checkEvent('feed_viewed', {}), null);
    assert.equal(checkEvent('ui_language_changed', { language: 'hi' }), null);
  });

  it('keeps outcome events for the server, so each action is counted once', () => {
    assert.equal(checkEvent('otp_verified', { is_new_user: true }), 'server_only');
    assert.equal(checkEvent('complaint_created', {}), 'server_only');
    assert.equal(checkEvent('otp_verified', { is_new_user: true }, 'server'), null);
    assert.equal(checkEvent('household_member_linked', { relation: 'mother', senior: true }, 'server'), null);
    assert.equal(checkEvent('otp_verified', { is_new_user: 'yes' }, 'server'), 'bad_value:is_new_user');
    // The server cannot write app events either.
    assert.equal(checkEvent('feed_viewed', {}, 'server'), 'unknown_event');
    assert.ok(SERVER_EVENTS.includes('notice_sent') && !SERVER_EVENTS.includes('app_opened'));
  });

  it('rejects unknown events and props, and anything that could be free text', () => {
    assert.equal(checkEvent('made_up', {}), 'unknown_event');
    assert.equal(checkEvent('toString', {}), 'unknown_event');
    assert.equal(checkEvent('__proto__', {}), 'unknown_event');
    assert.equal(checkEvent('feed_viewed', { phone: '9876543210' }), 'unknown_prop:phone');
    assert.equal(checkEvent('feed_viewed', { constructor: 1 }), 'unknown_prop:constructor');
    assert.equal(checkEvent('post_created', { category: 'Rahul ka sawaal' }), 'bad_value:category');
    assert.equal(checkEvent('search_performed', { results: '12' }), 'bad_value:results');
    assert.equal(checkEvent('search_performed', { results: -1 }), 'bad_value:results');
    assert.equal(checkEvent('search_performed', { results: 1.5 }), 'bad_value:results');
    assert.equal(checkEvent('ui_language_changed', { language: 'fr' }), 'bad_value:language');
    assert.equal(checkEvent('post_created', { category: { en: 'x' } }), 'bad_value:category');
  });

  it('names every event snake_case, with only bool, int or fixed-value props', () => {
    for (const [name, spec] of Object.entries(CATALOGUE)) {
      assert.match(name, /^[a-z][a-z0-9_]{1,63}$/, name);
      for (const [key, type] of Object.entries(spec.props)) {
        assert.match(key, /^[a-z][a-z0-9_]*$/, `${name}.${key}`);
        assert.ok(
          type === 'bool' || type === 'int' || (Array.isArray(type) && type.length > 0),
          `${name}.${key}`,
        );
      }
    }
  });
});
