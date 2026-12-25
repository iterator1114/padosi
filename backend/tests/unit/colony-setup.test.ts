import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flatKey } from '@/modules/colony/flat.js';
import { renderPoster } from '@/modules/colony-setup/poster.js';
import { blockName, posterFileName, unitKey, unitLabel } from '@/modules/colony-setup/rules.js';
import { CreateBody, PatchBody } from '@/modules/colony-setup/schemas.js';

describe('colony setup rules', () => {
  it('names blocks in Hindi when it knows the word', () => {
    assert.deepEqual(blockName(' Block  A '), { en: 'Block A', hi: 'ब्लॉक A' });
    assert.deepEqual(blockName('Tower 3'), { en: 'Tower 3', hi: 'टावर 3' });
    assert.deepEqual(blockName('Gulmohar'), { en: 'Gulmohar' });
  });

  it('prefixes a flat with its block, once', () => {
    assert.equal(unitLabel('101', 'Block A'), 'A-101');
    assert.equal(unitLabel('A-101', 'Block A'), 'A-101');
    assert.equal(unitLabel('a101', 'Block A'), 'a101');
    assert.equal(unitLabel('104', 'Tower 1'), '1-104');
    assert.equal(unitLabel('1104', 'Tower 1'), '1-1104');
    assert.equal(unitLabel(' 12 ', null), '12');
    // What a resident types still finds it.
    assert.equal(flatKey(unitLabel('101', 'Block A'), 'Block A'), flatKey('101', 'Block A'));
    assert.equal(flatKey(unitLabel('104', 'Tower 1'), 'Tower 1'), flatKey('104', 'Tower 1'));
  });

  it('treats "101" and "A-101" in Block A as the same flat', () => {
    assert.equal(unitKey('101', 'Block A'), unitKey('A-101', 'block a'));
    assert.notEqual(unitKey('101', 'Block A'), unitKey('101', 'Block B'));
  });

  it('makes a safe poster file name', () => {
    assert.equal(posterFileName('Sushant Lok Phase 2'), 'padosi-poster-sushant-lok-phase-2.pdf');
    assert.equal(posterFileName('सुशांत'), 'padosi-poster-colony.pdf');
  });

  it('checks the create body', () => {
    const base = {
      name: { en: 'Test Colony' },
      city: { en: 'Gurgaon' },
      location: { lat: 28.4, lng: 77.08 },
    };
    const ok = CreateBody.parse(base);
    assert.equal(ok.status, 'pilot');
    assert.deepEqual(ok.languages, ['en', 'hi']);
    assert.deepEqual(ok.units, []);
    const open = {
      type: 'Polygon',
      coordinates: [
        [
          [77, 28],
          [77.1, 28],
          [77.1, 28.1],
          [77, 28.2],
        ],
      ],
    };
    assert.equal(CreateBody.safeParse({ ...base, polygon: open }).success, false, 'ring must close');
    assert.equal(CreateBody.safeParse({ ...base, location: { lat: 100, lng: 77 } }).success, false);
    assert.equal(PatchBody.safeParse({}).success, false);
  });

  it('draws a PDF poster with Hindi text', async () => {
    const pdf = await renderPoster({
      name: { en: 'Sushant Lok Phase 2', hi: 'सुशांत लोक फेज़ 2' },
      area: { en: 'Sector 56', hi: 'सेक्टर 56' },
      city: { en: 'Gurgaon', hi: 'गुड़गांव' },
      inviteUrl: 'https://padosi.app/join/ABC2345',
      code: 'ABC2345',
      claimUrl: 'https://rwa.padosi.app/login',
    });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdf.length > 10_000);
    assert.ok(pdf.includes('NotoSansDevanagari'), 'embeds the Hindi font');
  });
});
