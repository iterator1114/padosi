/** Padosi team console: authenticator check (CON-01) and user lookup (CON-10). */
export const OPS_USER_RULES = {
  /** Full phone numbers one staff member may see in 24 hours. */
  revealsPerDay: 30,
  /** How long the console shows a revealed number. */
  revealSeconds: 60,
  searchLimit: 20,
  suspendDays: [1, 7, 30] as const,
  /** Wrong authenticator codes before a 15-minute wait. */
  mfaMaxFails: 5,
  mfaLockMinutes: 15,
} as const;

export const REVEAL_REASONS = ['police', 'callback', 'safety'] as const;
