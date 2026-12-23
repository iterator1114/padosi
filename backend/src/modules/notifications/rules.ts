import { ALWAYS_ON, type Category } from './templates.js';

/** Non-safety pushes per user in any 24 hours (engineering.html §13). The inbox still gets everything. */
export const DAILY_PUSH_CAP = 8;
export const INBOX_PAGE = 20;
export const DEFAULT_QUIET = { from: '22:00', to: '07:00' } as const;

export interface Prefs {
  categories: Record<string, boolean>;
  quietFrom: string;
  quietTo: string;
}

const minutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Minutes since midnight in the given time zone. */
export function minuteOfDay(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

/** from == to means quiet hours are off. A window can cross midnight (22:00 → 07:00). */
export function inQuietHours(now: Date, timeZone: string, from: string, to: string): boolean {
  const f = minutes(from);
  const t = minutes(to);
  if (f === t) return false;
  const m = minuteOfDay(now, timeZone);
  return f < t ? m >= f && m < t : m >= f || m < t;
}

export type SkipReason = 'muted' | 'quiet_hours' | 'daily_cap';

/** Whether to push now. Safety and account messages always go. */
export function pushDecision(
  category: Category,
  prefs: Prefs | undefined,
  pushedToday: number,
  now: Date,
  timeZone: string,
): SkipReason | null {
  if (ALWAYS_ON.includes(category)) return null;
  if (prefs?.categories[category] === false) return 'muted';
  const from = prefs?.quietFrom ?? DEFAULT_QUIET.from;
  const to = prefs?.quietTo ?? DEFAULT_QUIET.to;
  if (inQuietHours(now, timeZone, from, to)) return 'quiet_hours';
  if (pushedToday >= DAILY_PUSH_CAP) return 'daily_cap';
  return null;
}
