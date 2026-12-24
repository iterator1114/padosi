import { SWITCHES, URGENT_CATEGORIES, USER_SWITCHES, type Category, type UserSwitch } from './templates.js';

/** Non-safety pushes per user in any 24 hours (engineering.html §13). The inbox still gets everything. */
export const DAILY_PUSH_CAP = 8;
export const INBOX_PAGE = 20;
/** Quiet hours are a single on/off switch in the app (Figma RES-24); the window itself is fixed. */
export const DEFAULT_QUIET = { from: '22:00', to: '07:00' } as const;
/** Stored when quiet hours are off: an empty window. */
export const QUIET_OFF = { from: '00:00', to: '00:00' } as const;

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

/** The user's switch, or its default when they never changed it. */
export function switchOn(prefs: Prefs | undefined, key: UserSwitch): boolean {
  return prefs?.categories[key] ?? SWITCHES[key];
}

/**
 * Whether to push now. Safety and account messages always go. `ignoreQuiet` (urgent notices) skips
 * quiet hours and the daily cap, but a switch the user turned off still wins.
 */
export function pushDecision(
  category: Category,
  prefs: Prefs | undefined,
  pushedToday: number,
  now: Date,
  timeZone: string,
  ignoreQuiet = false,
): SkipReason | null {
  if (URGENT_CATEGORIES.includes(category)) return null;
  if ((USER_SWITCHES as readonly string[]).includes(category) && !switchOn(prefs, category as UserSwitch))
    return 'muted';
  if (ignoreQuiet) return null;
  const from = prefs?.quietFrom ?? DEFAULT_QUIET.from;
  const to = prefs?.quietTo ?? DEFAULT_QUIET.to;
  if (inQuietHours(now, timeZone, from, to)) return 'quiet_hours';
  if (pushedToday >= DAILY_PUSH_CAP) return 'daily_cap';
  return null;
}
