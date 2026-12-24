import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_ESSENTIALS, reminderDue, spokenTime } from '@/modules/essentials/rules.js';
import { EssentialsBody, TimingsBody } from '@/modules/essentials/schemas.js';
import { render } from '@/modules/notifications/templates.js';

const IST = 'Asia/Kolkata';
/** A time in India on Thursday 24 Dec 2026. */
const at = (hhmm: string, day = '24') => new Date(`2026-12-${day}T${hhmm}:00+05:30`);

describe('essentials rules', () => {
  it('default numbers have both languages and unique keys', () => {
    assert.equal(new Set(DEFAULT_ESSENTIALS.map((d) => d.key)).size, DEFAULT_ESSENTIALS.length);
    for (const d of DEFAULT_ESSENTIALS) assert.ok(d.en && /[ऀ-ॿ]/.test(d.hi), d.key);
    assert.ok(DEFAULT_ESSENTIALS.some((d) => d.phone === '112'));
  });

  it('a reminder is due in the 30 minutes before the time', () => {
    const water = { time: '06:30', days: [] };
    assert.equal(reminderDue(water, at('05:59'), IST), null);
    assert.deepEqual(reminderDue(water, at('06:00'), IST), { date: '2026-12-24' });
    assert.deepEqual(reminderDue(water, at('06:29'), IST), { date: '2026-12-24' });
    assert.equal(reminderDue(water, at('06:30'), IST), null);
    assert.equal(reminderDue(water, at('07:00'), IST), null);
  });

  it('just after midnight counts for the next day, and days are checked', () => {
    assert.deepEqual(reminderDue({ time: '00:10', days: [] }, at('23:50'), IST), { date: '2026-12-25' });
    // 24 Dec 2026 is a Thursday.
    assert.ok(reminderDue({ time: '07:00', days: ['thu'] }, at('06:45'), IST));
    assert.equal(reminderDue({ time: '07:00', days: ['mon', 'sat'] }, at('06:45'), IST), null);
    assert.ok(reminderDue({ time: '00:10', days: ['fri'] }, at('23:50'), IST), 'Friday’s 00:10');
  });

  it('speaks the time in English and Hindi', () => {
    assert.equal(spokenTime('06:30', 'en'), '6:30 am');
    assert.equal(spokenTime('12:05', 'en'), '12:05 pm');
    assert.equal(spokenTime('00:15', 'en'), '12:15 am');
    assert.equal(spokenTime('06:30', 'hi'), 'सुबह 6:30');
    assert.equal(spokenTime('14:00', 'hi'), 'दोपहर 2:00');
    assert.equal(spokenTime('18:45', 'hi'), 'शाम 6:45');
    assert.equal(spokenTime('22:00', 'hi'), 'रात 10:00');
    assert.equal(
      render('timing.reminder', 'en', { label: 'Water supply', time: '06:30' }).title,
      'Water supply at 6:30 am',
    );
    assert.equal(render('timing.reminder', 'hi', { label: 'पानी', time: '06:30' }).title, 'पानी: सुबह 6:30');
  });

  it('validates numbers and timings', () => {
    const ok = (phone: string) =>
      EssentialsBody.safeParse({ items: [{ category: 'rwa', name: 'Office', phone }] }).success;
    assert.ok(ok('112'));
    assert.ok(ok('+91 98100 12345'));
    assert.ok(ok('0124-4567890'));
    assert.ok(!ok('12'));
    assert.ok(!ok('call me'));
    assert.ok(!ok('+91 98100 12345 678 999'));
    const t = (time: string) => TimingsBody.safeParse({ items: [{ label: 'Milk', time }] }).success;
    assert.ok(t('06:30'));
    assert.ok(t('23:59'));
    assert.ok(!t('6:30'));
    assert.ok(!t('24:00'));
    assert.ok(
      !TimingsBody.safeParse({ items: [{ label: 'Milk', time: '06:00', days: ['funday'] }] }).success,
    );
  });
});
