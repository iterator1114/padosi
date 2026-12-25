import { POSITIONS } from '@/modules/claims/schemas.js';

/** Committee changes (BE-41). Pure, so the rules are unit-tested without a database. */

export type Member = { id: string; userId: string; status: string; adminRoles: string[] };
export type Change = { id: string; userId: string; before: string[]; after: string[] };
export type Plan =
  | { ok: true; changes: Change[] }
  | { ok: false; code: 'NOT_FOUND' | 'INVALID_STATE_TRANSITION' | 'VALIDATION_FAILED'; message: string };

/** Roles without repeats, in the order of POSITIONS (president first). */
export function tidyRoles(roles: readonly string[]): string[] {
  const set = new Set(roles);
  return POSITIONS.filter((p) => set.has(p));
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * What a committee save changes. `members` are the rows named in the request (locked);
 * `adminsNow` is how many verified residents have a role before the save.
 * The colony must keep at least one RWA admin: nobody else could approve residents or fix this.
 */
export function planCommittee(
  wanted: { membership_id: string; admin_roles: string[] }[],
  members: Member[],
  adminsNow: number,
): Plan {
  const ids = wanted.map((w) => w.membership_id);
  if (new Set(ids).size !== ids.length)
    return { ok: false, code: 'VALIDATION_FAILED', message: 'Each person can be listed only once.' };

  const byId = new Map(members.map((m) => [m.id, m]));
  const changes: Change[] = [];
  let admins = adminsNow;
  for (const w of wanted) {
    const m = byId.get(w.membership_id);
    if (!m) return { ok: false, code: 'NOT_FOUND', message: 'This person is not in this colony.' };
    const before = tidyRoles(m.adminRoles);
    const after = tidyRoles(w.admin_roles);
    if (same(before, after)) continue;
    if (m.status !== 'verified' && after.length > 0)
      return {
        ok: false,
        code: 'INVALID_STATE_TRANSITION',
        message: 'Only verified residents can join the committee.',
      };
    if (before.length === 0 && after.length > 0) admins += 1;
    if (before.length > 0 && after.length === 0 && m.status === 'verified') admins -= 1;
    changes.push({ id: m.id, userId: m.userId, before: m.adminRoles, after });
  }
  if (admins < 1)
    return {
      ok: false,
      code: 'INVALID_STATE_TRANSITION',
      message: 'The colony must keep at least one RWA admin.',
    };
  return { ok: true, changes };
}
