/** Feed rules from BR-13 and the API spec. Change here, nowhere else. */
export const FEED_RULES = {
  /** Posts in 24 hours. */
  postsPerDay: 10,
  /** Posts in 24 hours during the first days after verification. */
  newMemberPostsPerDay: 3,
  newMemberDays: 7,
  commentsPerDay: 50,
  /** The author may correct a post for this long. */
  editWindowMs: 15 * 60 * 1000,
  /** At most one "new reply" notification per post (or per thread) in this window. */
  notifyWindowMs: 30 * 60 * 1000,
  commentsPage: 20,
  repliesPerComment: 50,
} as const;

/** Posts allowed in 24 hours for someone verified at this time. */
export function dailyPostLimit(verifiedAt: Date | null, now = new Date()): number {
  const days = verifiedAt ? (now.getTime() - verifiedAt.getTime()) / 86_400_000 : 0;
  return days < FEED_RULES.newMemberDays ? FEED_RULES.newMemberPostsPerDay : FEED_RULES.postsPerDay;
}

export function canEdit(createdAt: Date, now = new Date()): boolean {
  return now.getTime() - createdAt.getTime() <= FEED_RULES.editWindowMs;
}

/** Same value for every reply within one notify window, so the inbox gets one entry per window. */
export function notifyBucket(now = new Date()): number {
  return Math.floor(now.getTime() / FEED_RULES.notifyWindowMs);
}

export interface CursorKey {
  at: Date;
  id: string;
}

/** Opaque page cursor: base64url of "iso time|id". */
export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

export function decodeCursor(cursor: string): CursorKey | null {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!iso || !id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : { at, id };
}
