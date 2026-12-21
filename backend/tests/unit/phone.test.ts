import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeIndianPhone } from '@/modules/identity/phone.js';

describe('normalizeIndianPhone', () => {
  const valid: [string, string][] = [
    ['9812345678', '+919812345678'],
    ['98123 45678', '+919812345678'],
    ['+91-98123-45678', '+919812345678'],
    ['919812345678', '+919812345678'],
    ['09812345678', '+919812345678'],
  ];
  for (const [input, expected] of valid) {
    it(`accepts ${input}`, () => assert.equal(normalizeIndianPhone(input), expected));
  }

  for (const input of ['12345', '5812345678', '+1 415 555 0100', 'abcdefghij']) {
    it(`rejects ${input}`, () => assert.equal(normalizeIndianPhone(input), null));
  }
});
