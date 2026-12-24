/** Essentials card and timings board (BE-39, FR-F25-05). */

export const ESSENTIAL_CATEGORIES = [
  'emergency',
  'police',
  'medical',
  'helpline',
  'utility',
  'rwa',
  'security',
  'other',
] as const;
export type EssentialCategory = (typeof ESSENTIAL_CATEGORIES)[number];

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];

export const ESSENTIALS_RULES = {
  maxNumbers: 40,
  maxTimings: 20,
  /** The reminder goes this long before the time. */
  remindBeforeMin: 30,
} as const;

/** National numbers every colony starts with. The RWA admin can edit or remove them. */
export const DEFAULT_ESSENTIALS: {
  key: string;
  category: EssentialCategory;
  phone: string;
  en: string;
  hi: string;
}[] = [
  {
    key: 'emergency',
    category: 'emergency',
    phone: '112',
    en: 'Emergency (all services)',
    hi: 'आपातकालीन सहायता (सभी सेवाएँ)',
  },
  { key: 'police', category: 'police', phone: '100', en: 'Police', hi: 'पुलिस' },
  { key: 'fire', category: 'emergency', phone: '101', en: 'Fire brigade', hi: 'फ़ायर ब्रिगेड' },
  { key: 'ambulance', category: 'medical', phone: '108', en: 'Ambulance', hi: 'एम्बुलेंस' },
  { key: 'women', category: 'helpline', phone: '1091', en: 'Women helpline', hi: 'महिला हेल्पलाइन' },
  { key: 'child', category: 'helpline', phone: '1098', en: 'Child helpline', hi: 'चाइल्ड हेल्पलाइन' },
  { key: 'cyber', category: 'helpline', phone: '1930', en: 'Cyber fraud helpline', hi: 'साइबर फ़्रॉड हेल्पलाइन' },
  { key: 'electricity', category: 'utility', phone: '1912', en: 'Electricity complaint', hi: 'बिजली शिकायत' },
  { key: 'lpg', category: 'utility', phone: '1906', en: 'LPG gas leak', hi: 'एलपीजी गैस लीकेज' },
];

export const defaultId = (key: string) => `default-${key}`;

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};

/** Minute of day and weekday in the colony's time zone. */
export function localNow(now: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    day: parts.weekday!.toLowerCase().slice(0, 3) as Day,
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/**
 * Whether a reminder is due now: the time is at most 30 minutes ahead (today, or just after midnight)
 * and falls on one of its days. Returns the date of that time, for the dedupe key.
 */
export function reminderDue(
  item: { time: string; days: Day[] },
  now: Date,
  timeZone: string,
): { date: string } | null {
  const local = localNow(now, timeZone);
  const t = minutes(item.time);
  const ahead = (t - local.minute + 1440) % 1440;
  if (ahead === 0 || ahead > ESSENTIALS_RULES.remindBeforeMin) return null;
  const tomorrow = t < local.minute;
  const at = tomorrow ? new Date(now.getTime() + 24 * 3600_000) : now;
  const day = tomorrow ? localNow(at, timeZone) : local;
  if (item.days.length > 0 && !item.days.includes(day.day)) return null;
  return { date: day.date };
}

/** "6:30 am" / "सुबह 6:30" for push text. */
export function spokenTime(hhmm: string, lang: 'en' | 'hi'): string {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mm = String(m).padStart(2, '0');
  if (lang === 'en') return `${h12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
  const part = h >= 4 && h < 12 ? 'सुबह' : h >= 12 && h < 16 ? 'दोपहर' : h >= 16 && h < 20 ? 'शाम' : 'रात';
  return `${part} ${h12}:${mm}`;
}
