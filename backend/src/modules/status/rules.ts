/** Colony Status rules (BR-35, FR-F25-01..04). */
export const STATUS_RULES = {
  /** Reports per person in 24 hours. */
  perDay: 10,
  /** A status stops showing this long after its last update. */
  ttlMs: 6 * 60 * 60 * 1000,
  historyDays: 30,
  historyLimit: 200,
  /** Households needed for "Confirmed". */
  confirmedAt: 2,
} as const;

export const expiresFrom = (now: Date) => new Date(now.getTime() + STATUS_RULES.ttlMs);

export const isConfirmed = (households: number) => households >= STATUS_RULES.confirmedAt;

/**
 * What a report does to the open row of its kind (one with `closed_at` null that has not expired):
 * - `issue`: a new problem (push to followers), or merged into the open one.
 * - `restored` / `ok`: closes the open problem (push "back"), or a closed "all fine" row when none is open.
 */
export type Change = 'issue_new' | 'issue_update' | 'restored' | 'ok';

export function changeFor(state: 'ok' | 'issue' | 'restored', hasOpen: boolean): Change {
  if (state === 'issue') return hasOpen ? 'issue_update' : 'issue_new';
  return hasOpen ? 'restored' : 'ok';
}
