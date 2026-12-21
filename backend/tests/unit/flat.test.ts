import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flatKey } from '@/modules/colony/flat.js';

describe('flatKey', () => {
  it('treats the usual ways of writing a flat as the same', () => {
    for (const s of ['204', 'C-204', 'c 204', 'C204', ' c/204 '])
      assert.equal(flatKey(s, 'Block C'), '204', s);
  });

  it('keeps different flats apart', () => {
    assert.notEqual(flatKey('204', 'Block C'), flatKey('205', 'Block C'));
    assert.notEqual(flatKey('A-204', 'Block C'), flatKey('C-204', 'Block C'));
    assert.equal(flatKey('204-B', 'Block C'), '204B');
  });

  it('does not eat the first digit when the block is a number', () => {
    assert.equal(flatKey('104', 'Tower 1'), '104');
    assert.equal(flatKey('1-104', 'Tower 1'), '104');
  });

  it('works without a block', () => {
    assert.equal(flatKey('12 / 3'), flatKey('12-3'));
    assert.notEqual(flatKey('12/3'), flatKey('123'));
  });
});
