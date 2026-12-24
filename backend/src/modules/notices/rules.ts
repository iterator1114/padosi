/** Small pure helpers for notices, kept apart so they are easy to unit test. */

export const PAGE = 20;
/** The "Not read yet" list in the read report. */
export const UNREAD_LIST_MAX = 500;

/** Whole percent, rounded down so 99.6% never shows as 100% before everyone has read it. */
export function percent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.floor((part * 100) / total);
}

export interface CursorKey {
  at: string;
  id: string;
}

/** Opaque page cursor: the sort time and id of the last row. */
export function encodeCursor(at: Date | string, id: string): string {
  const iso = at instanceof Date ? at.toISOString() : new Date(at).toISOString();
  return Buffer.from(`${iso}|${id}`).toString('base64url');
}

/** null when the cursor is not one we made. */
export function decodeCursor(cursor: string): CursorKey | null {
  const [at, id, extra] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (extra !== undefined || !at || !id) return null;
  if (Number.isNaN(Date.parse(at))) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return { at, id };
}

/** "Show until" must be later than now. null or missing means no end. */
export function isFuture(at: string | null | undefined, now = new Date()): boolean {
  return at === null || at === undefined || new Date(at).getTime() > now.getTime();
}

export const iso = (d: Date | string | null | undefined): string | null =>
  d === null || d === undefined ? null : new Date(d).toISOString();
