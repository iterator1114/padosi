/** Feature flags (BE-14, Figma CON-12): pure rules, no I/O. */

/** The console sets these. `user` rules exist in the table for later, not in the API yet. */
export const FLAG_SCOPES = ['country', 'city', 'cohort', 'neighbourhood'] as const;
export type FlagScope = (typeof FLAG_SCOPES)[number];

/** Cohorts are colony stages: "All pilot colonies". More come with billing (verified bank account). */
export const COHORTS = ['pilot', 'live'] as const;
export type Cohort = (typeof COHORTS)[number];

export const COUNTRY = 'IN';

export const FLAG_KEY = /^[a-z][a-z0-9_]{1,40}$/;
export const FLAG_LIMITS = { descriptionChars: 80, reasonChars: 200 } as const;

/** A wider rule loses to a narrower one. */
const RANK: Record<FlagScope, number> = { country: 0, city: 1, cohort: 2, neighbourhood: 3 };

export type Rule = { scope: string; scope_id: string; enabled: boolean };

/** Where the app is: the colony, its city and its stage. All null when no colony is open. */
export type Target = { neighbourhoodId: string | null; cityId: string | null; cohort: string | null };

/** The most specific rule that matches; no rule = off. A locked flag only has its country rule. */
export function isOn(rules: Rule[], at: Target, locked = false): boolean {
  let best: Rule | null = null;
  for (const r of rules) {
    if (!(r.scope in RANK)) continue;
    if (locked && r.scope !== 'country') continue;
    const match =
      (r.scope === 'country' && r.scope_id === COUNTRY) ||
      (r.scope === 'city' && r.scope_id === at.cityId) ||
      (r.scope === 'cohort' && r.scope_id === at.cohort) ||
      (r.scope === 'neighbourhood' && r.scope_id === at.neighbourhoodId);
    if (match && (!best || RANK[r.scope as FlagScope] > RANK[best.scope as FlagScope])) best = r;
  }
  return best?.enabled ?? false;
}

export const scopeRank = (s: string) => RANK[s as FlagScope] ?? -1;
