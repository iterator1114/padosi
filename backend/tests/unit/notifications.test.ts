import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { pino } from 'pino';
import { DAILY_PUSH_CAP, inQuietHours, minuteOfDay, pushDecision } from '@/modules/notifications/rules.js';
import { PrefsBody } from '@/modules/notifications/schemas.js';
import { CATEGORIES, render, TEMPLATES, type NotificationType } from '@/modules/notifications/templates.js';
import {
  classifyExpoError,
  EXPO_TOKEN_RE,
  ExpoPushProvider,
  PushUnavailableError,
} from '@/platform/providers/push.js';
import { retryDelayS } from '@/platform/queue/sqs.js';

const IST = 'Asia/Kolkata';
/** A UTC instant that is hh:mm in India (UTC+5:30). */
const ist = (hh: number, mm = 0) => new Date(Date.UTC(2026, 11, 24, hh, mm) - 330 * 60_000);

describe('quiet hours', () => {
  it('reads the time in India, not UTC', () => {
    assert.equal(minuteOfDay(ist(23, 15), IST), 23 * 60 + 15);
    assert.equal(minuteOfDay(ist(0, 5), IST), 5);
  });

  it('handles a window across midnight', () => {
    assert.equal(inQuietHours(ist(22, 0), IST, '22:00', '07:00'), true);
    assert.equal(inQuietHours(ist(3, 0), IST, '22:00:00', '07:00:00'), true);
    assert.equal(inQuietHours(ist(7, 0), IST, '22:00', '07:00'), false);
    assert.equal(inQuietHours(ist(12, 0), IST, '22:00', '07:00'), false);
  });

  it('handles a same-day window, and from == to means off', () => {
    assert.equal(inQuietHours(ist(14, 30), IST, '13:00', '16:00'), true);
    assert.equal(inQuietHours(ist(16, 0), IST, '13:00', '16:00'), false);
    assert.equal(inQuietHours(ist(3, 0), IST, '00:00', '00:00'), false);
  });
});

describe('push decision', () => {
  const noon = ist(12);
  const night = ist(23);

  it('safety and account always go', () => {
    const muted = { categories: { safety: false, account: false }, quietFrom: '22:00', quietTo: '07:00' };
    assert.equal(pushDecision('safety', muted, 99, night, IST), null);
    assert.equal(pushDecision('account', muted, 99, night, IST), null);
  });

  it('muted, quiet hours, then the daily cap', () => {
    const prefs = { categories: { notices: false }, quietFrom: '22:00', quietTo: '07:00' };
    assert.equal(pushDecision('notices', prefs, 0, noon, IST), 'muted');
    assert.equal(pushDecision('verification', prefs, 0, night, IST), 'quiet_hours');
    assert.equal(pushDecision('verification', undefined, 0, night, IST), 'quiet_hours');
    assert.equal(pushDecision('verification', prefs, DAILY_PUSH_CAP, noon, IST), 'daily_cap');
    assert.equal(pushDecision('verification', prefs, DAILY_PUSH_CAP - 1, noon, IST), null);
  });

  it('switch defaults match Figma RES-24: feed off, notices and complaints on', () => {
    assert.equal(pushDecision('feed', undefined, 0, noon, IST), 'muted');
    assert.equal(pushDecision('notices', undefined, 0, noon, IST), null);
    assert.equal(pushDecision('complaints', undefined, 0, noon, IST), null);
    const feedOn = { categories: { feed: true }, quietFrom: '00:00', quietTo: '00:00' };
    assert.equal(pushDecision('feed', feedOn, 0, night, IST), null); // quiet hours off
  });
});

describe('templates', () => {
  it('every type has English and Hindi text and a known category', () => {
    for (const type of Object.keys(TEMPLATES) as NotificationType[]) {
      const p = {
        membership_id: 'm1',
        count: 1,
        needed: 2,
        notice_id: 'n1',
        title: 'Water tank cleaning',
        post_id: 'p1',
        name: 'Amit',
        kind: 'water',
        label: 'Water supply',
        time: '06:30',
        ticket_id: 't1',
        number: 214,
        category: 'water',
        text_en: 'UPI payments may be slow until 6 pm.',
        text_hi: 'शाम 6 बजे तक UPI पेमेंट धीमा हो सकता है।',
      };
      const en = render(type, 'en-IN', p);
      const hi = render(type, 'hi-IN', p);
      assert.ok(en.title && en.body, type);
      // A notice title is the RWA's own words, in whatever language they wrote it.
      const ownTitle = type.startsWith('notice.');
      assert.ok((ownTitle || /[ऀ-ॿ]/.test(hi.title)) && /[ऀ-ॿ]/.test(hi.body), `${type} Hindi`);
      assert.ok(!/[ऀ-ॿ]/.test(en.title + en.body), `${type} English has no Devanagari`);
      assert.ok(CATEGORIES.includes(en.category), type);
      assert.ok(!/undefined/.test(en.body + hi.body + (en.deeplink ?? '')), `${type} params`);
    }
  });

  it('picks Hindi for hi-*, English otherwise', () => {
    assert.equal(render('verification.verified', 'hi-IN').title, 'आप वेरिफ़ाई हो गए!');
    assert.equal(render('verification.verified', 'en-IN').title, 'You are verified!');
    assert.equal(render('verification.verified', 'xx').title, 'You are verified!');
  });
});

describe('preferences body', () => {
  it('takes only the user switches and the quiet hours switch', () => {
    const ok = (b: object) => PrefsBody.safeParse(b).success;
    assert.equal(ok({ categories: { notices: false } }), true);
    assert.equal(ok({ quiet_hours: { enabled: false } }), true);
    assert.equal(ok({ categories: { safety: false } }), false);
    assert.equal(ok({ categories: { verification: false } }), false);
    assert.equal(ok({ quiet_hours: { enabled: true, from: '23:00' } }), false);
    assert.equal(ok({}), false);
  });
});

describe('queue retry delay', () => {
  it('grows exponentially with a cap, faster on the SOS lane', () => {
    assert.deepEqual(
      [1, 2, 3, 4, 5].map((n) => retryDelayS('default', n)),
      [5, 10, 20, 40, 80],
    );
    assert.equal(retryDelayS('default', 20), 900);
    assert.deepEqual(
      [1, 2, 3, 4, 5].map((n) => retryDelayS('sos', n)),
      [1, 2, 4, 8, 16],
    );
    assert.equal(retryDelayS('sos', 20), 30);
  });
});

describe('expo push provider', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const provider = () =>
    new ExpoPushProvider({ baseUrl: 'https://expo.test/push', timeoutMs: 1000 }, pino({ level: 'silent' }));

  it('accepts Expo tokens only', () => {
    assert.ok(EXPO_TOKEN_RE.test('ExponentPushToken[abc-DEF_123]'));
    assert.ok(EXPO_TOKEN_RE.test('ExpoPushToken[abc]'));
    assert.ok(!EXPO_TOKEN_RE.test('fcm-token'));
  });

  it('maps tickets, and sends safety as high priority on the sos channel', async () => {
    let sent: { priority: string; channelId: string }[] = [];
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
      sent = JSON.parse(init.body) as typeof sent;
      return new Response(
        JSON.stringify({
          data: [
            { status: 'ok', id: 't1' },
            { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
            { status: 'error', message: 'slow down', details: { error: 'MessageRateExceeded' } },
          ],
        }),
      );
    }) as typeof fetch;
    const msg = { to: 'ExponentPushToken[a]', title: 't', data: {}, urgent: false };
    const r = await provider().send([msg, msg, { ...msg, urgent: true }]);
    assert.deepEqual(r[0], { ok: true, ticketId: 't1' });
    assert.equal(r[1]!.ok === false && r[1]!.reason, 'gone');
    assert.equal(r[2]!.ok === false && r[2]!.reason, 'retry');
    assert.equal(sent[0]!.priority, 'default');
    assert.equal(sent[2]!.priority, 'high');
    assert.equal(sent[2]!.channelId, 'sos');
  });

  it('throws PushUnavailableError on HTTP errors, so the queue retries', async () => {
    globalThis.fetch = (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch;
    await assert.rejects(
      provider().send([{ to: 'ExponentPushToken[a]', title: 't', data: {}, urgent: false }]),
      PushUnavailableError,
    );
  });

  it('classifies error codes', () => {
    assert.equal(classifyExpoError('DeviceNotRegistered'), 'gone');
    assert.equal(classifyExpoError('MessageRateExceeded'), 'retry');
    assert.equal(classifyExpoError('MessageTooBig'), 'drop');
  });
});
