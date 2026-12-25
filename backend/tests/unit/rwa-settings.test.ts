import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planCommittee, tidyRoles } from '@/modules/rwa-settings/rules.js';
import { SettingsPatchBody } from '@/modules/rwa-settings/schemas.js';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const member = (id: string, adminRoles: string[], status = 'verified') => ({
  id,
  userId: `u-${id}`,
  status,
  adminRoles,
});

describe('committee rules (BE-41)', () => {
  it('keeps roles once, president first', () => {
    assert.deepEqual(tidyRoles(['treasurer', 'president', 'treasurer']), ['president', 'treasurer']);
  });

  it('adds, changes and removes people', () => {
    const plan = planCommittee(
      [
        { membership_id: B, admin_roles: ['treasurer'] },
        { membership_id: A, admin_roles: ['president', 'secretary'] },
      ],
      [member(A, ['secretary']), member(B, [])],
      1,
    );
    assert.ok(plan.ok);
    assert.deepEqual(
      plan.changes.map((c) => [c.id, c.after]),
      [
        [B, ['treasurer']],
        [A, ['president', 'secretary']],
      ],
    );
  });

  it('skips people whose roles do not change', () => {
    const plan = planCommittee(
      [{ membership_id: A, admin_roles: ['secretary', 'secretary'] }],
      [member(A, ['secretary'])],
      1,
    );
    assert.ok(plan.ok);
    assert.equal(plan.changes.length, 0);
  });

  it('keeps at least one admin', () => {
    const last = planCommittee([{ membership_id: A, admin_roles: [] }], [member(A, ['secretary'])], 1);
    assert.equal(last.ok, false);
    assert.equal(!last.ok && last.code, 'INVALID_STATE_TRANSITION');

    // Handing over in one save is fine.
    const handover = planCommittee(
      [
        { membership_id: A, admin_roles: [] },
        { membership_id: B, admin_roles: ['secretary'] },
      ],
      [member(A, ['secretary']), member(B, [])],
      1,
    );
    assert.ok(handover.ok);
  });

  it('refuses people not in the colony, not verified, or listed twice', () => {
    const missing = planCommittee([{ membership_id: C, admin_roles: ['treasurer'] }], [], 1);
    assert.equal(!missing.ok && missing.code, 'NOT_FOUND');

    const pending = planCommittee(
      [{ membership_id: B, admin_roles: ['treasurer'] }],
      [member(B, [], 'pending')],
      1,
    );
    assert.equal(!pending.ok && pending.code, 'INVALID_STATE_TRANSITION');

    const twice = planCommittee(
      [
        { membership_id: A, admin_roles: [] },
        { membership_id: A, admin_roles: ['treasurer'] },
      ],
      [member(A, ['secretary'])],
      2,
    );
    assert.equal(!twice.ok && twice.code, 'VALIDATION_FAILED');
  });

  it('validates the body', () => {
    assert.equal(SettingsPatchBody.safeParse({ committee: [] }).success, false);
    assert.equal(
      SettingsPatchBody.safeParse({ committee: [{ membership_id: A, admin_roles: ['king'] }] }).success,
      false,
    );
    assert.ok(
      SettingsPatchBody.safeParse({ committee: [{ membership_id: A, admin_roles: ['committee_member'] }] })
        .success,
    );
  });
});
