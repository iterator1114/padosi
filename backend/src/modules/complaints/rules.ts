/**
 * Complaints (F19, BE-63): categories, time limits and SM-COMPLAINT. Pure, so it is unit-tested
 * without a database. Lean v1 follows the Figma screens: no merge, reject, comments or voice yet.
 */

/** The chips on RES-33, plus "Other" (RWA-12). */
export const CATEGORIES = [
  'water',
  'lift',
  'electricity',
  'garbage',
  'parking',
  'security',
  'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export type Status = (typeof STATUSES)[number];

/** The time limit by priority (FR-F19-04 defaults). */
export const SLA_HOURS: Record<Priority, number> = { critical: 4, high: 24, medium: 72, low: 168 };

/** Priority a new complaint gets; the RWA can change it. */
export const DEFAULT_PRIORITY: Record<Category, Priority> = {
  security: 'critical',
  water: 'high',
  lift: 'high',
  electricity: 'high',
  garbage: 'medium',
  other: 'medium',
  parking: 'low',
};

export const RULES = {
  maxPhotos: 4,
  /** Complaints one person can raise in 24 hours. */
  perDay: 5,
  /** A resolved complaint closes by itself when the raiser does not answer. */
  autoCloseHours: 72,
  /** The raiser can reopen this long after it was marked resolved. */
  reopenDays: 7,
  /** "Is this the same?" looks back this far, in the same category. */
  similarHours: 48,
  pageSize: 30,
} as const;

export function slaDue(priority: Priority, from: Date): Date {
  return new Date(from.getTime() + SLA_HOURS[priority] * 3_600_000);
}

/** The list line: the first sentence of the description, at most 80 characters. */
export function titleOf(description: string): string {
  const line = description.trim().split(/\r?\n/)[0]!;
  const sentence = line.split(/(?<=[.!?।])\s/)[0]!.replace(/[.।]$/, '');
  return sentence.length <= 80 ? sentence : `${sentence.slice(0, 79).trimEnd()}…`;
}

/** What the RWA may set with PATCH: Open, In progress, Resolved (RWA-13). */
export function canMove(from: Status, to: Status): boolean {
  if (from === to) return true;
  if (from === 'open') return to === 'in_progress' || to === 'resolved';
  if (from === 'in_progress') return to === 'open' || to === 'resolved';
  return false;
}

/** "Still a problem": after Resolved, or after it closed, within 7 days of being resolved. */
export function canReopen(status: Status, resolvedAt: Date | null, now = new Date()): boolean {
  if (status !== 'resolved' && status !== 'closed') return false;
  if (!resolvedAt) return false;
  return now.getTime() - resolvedAt.getTime() <= RULES.reopenDays * 86_400_000;
}

/** "Overdue 1 day", "Due today", "2 days left" on RWA-12: hours until the limit, negative when late. */
export function hoursLeft(slaDueAt: Date, now = new Date()): number {
  return Math.round((slaDueAt.getTime() - now.getTime()) / 3_600_000);
}

/** `YYYY-MM` → the month's start and the next month's start, in UTC. */
export function monthRange(month: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  return { from: new Date(Date.UTC(y, mo, 1)), to: new Date(Date.UTC(y, mo + 1, 1)) };
}

export type CursorKey = { at: Date; id: string };

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(cursor: string): CursorKey | null {
  const [iso, id, extra] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (extra !== undefined || !iso || !id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : { at, id };
}
