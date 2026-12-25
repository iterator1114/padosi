import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareVersions, termsVersion, toHtml } from '@/modules/config/rules.js';

describe('config rules', () => {
  it('compares app versions by number, not as text', () => {
    assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
    assert.equal(compareVersions('1.2.0', '1.2.0'), 0);
    assert.equal(compareVersions('0.9.9', '1.0.0'), -1);
  });

  it('names the terms version after terms then privacy', () => {
    assert.equal(termsVersion(2, 3), '2.3');
    assert.equal(termsVersion(0, 0), '0.0');
  });

  it('turns plain text into safe HTML', () => {
    const html = toHtml(
      '# Privacy\nWe keep your flat number.\nOnly your RWA sees it.\n\n## What we share\n- Name\n- Block\n\n<script>alert(1)</script> & "more"',
    );
    assert.equal(
      html,
      [
        '<h2>Privacy</h2>',
        '<p>We keep your flat number.<br>Only your RWA sees it.</p>',
        '<h3>What we share</h3>',
        '<ul><li>Name</li><li>Block</li></ul>',
        '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;more&quot;</p>',
      ].join('\n'),
    );
    assert.equal(toHtml('\r\n\r\n'), '');
    assert.equal(toHtml('नियम\r\n- पड़ोसी'), '<p>नियम</p>\n<ul><li>पड़ोसी</li></ul>');
  });
});
