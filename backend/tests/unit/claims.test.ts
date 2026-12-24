import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { ClaimBody, DecideBody } from '@/modules/claims/schemas.js';

describe('rwa admin claim schemas', () => {
  const base = { neighbourhood_id: randomUUID(), position: 'secretary' };

  it('needs a document or 2 committee numbers', () => {
    assert.ok(ClaimBody.safeParse({ ...base, proof_upload_ids: [randomUUID()] }).success);
    assert.ok(ClaimBody.safeParse({ ...base, other_member_phones: ['9876543210', '9812345678'] }).success);
    assert.ok(!ClaimBody.safeParse({ ...base, other_member_phones: ['9876543210'] }).success);
    assert.ok(!ClaimBody.safeParse(base).success);
  });

  it('limits files, numbers and positions', () => {
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    assert.ok(!ClaimBody.safeParse({ ...base, proof_upload_ids: ids }).success);
    assert.ok(!ClaimBody.safeParse({ ...base, other_member_phones: ['1', '2', '3', '4'] }).success);
    assert.ok(!ClaimBody.safeParse({ ...base, position: 'owner', proof_upload_ids: [ids[0]] }).success);
    assert.ok(
      ClaimBody.safeParse({ ...base, position: 'committee_member', proof_upload_ids: [ids[0]] }).success,
    );
  });

  it('a rejection needs a reason', () => {
    assert.ok(DecideBody.safeParse({ decision: 'approve' }).success);
    assert.ok(!DecideBody.safeParse({ decision: 'reject' }).success);
    assert.ok(!DecideBody.safeParse({ decision: 'reject', reason: '   ' }).success);
    assert.ok(DecideBody.safeParse({ decision: 'reject', reason: 'Letter not signed' }).success);
  });
});
