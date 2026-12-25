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

// ---------------------------------------------------------------- reminders (BE-35)

/** "Remind on the app" again only after this long. */
export const PUSH_REMINDER_GAP_MS = 6 * 60 * 60_000;
/** BR-20: an urgent notice still unread this long after sending gets the SMS by itself. */
export const SMS_AUTO_AFTER = '24 hours';
/** ...but not notices older than this (e.g. right after this feature goes live). */
export const SMS_AUTO_MAX_AGE = '72 hours';
/** DLT template variables take at most 30 characters. */
export const SMS_VAR_MAX = 30;

/** One line, at most 30 characters, plain ASCII dots when cut. */
export function smsVar(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length <= SMS_VAR_MAX ? one : `${one.slice(0, SMS_VAR_MAX - 3).trimEnd()}...`;
}

export interface SmsReceipt {
  /** The vendor's message id, as returned when the SMS was sent. */
  ref: string;
  status: 'delivered' | 'failed';
  error?: string;
}

const list = (body: unknown): Record<string, unknown>[] => {
  const wrapped =
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: unknown[] }).data
      : body;
  const items = Array.isArray(wrapped) ? wrapped : [wrapped];
  return items.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object');
};
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

const MSG91_DELIVERED = new Set(['1', 'delivered']);
const MSG91_FAILED = new Set(['2', '9', '16', '17', '25', '26', 'failed', 'rejected', 'blocked', 'ndnc']);

/**
 * MSG91 SMS webhook (dashboard → SMS → Webhook), set to send JSON with requestId, status and
 * failureReason. One object, a list, or { data: [...] }. Statuses that are not final are skipped.
 */
export function parseMsg91Receipts(body: unknown): SmsReceipt[] {
  const out: SmsReceipt[] = [];
  for (const x of list(body)) {
    const ref = text(x.requestId ?? x.request_id);
    const status = text(x.status).toLowerCase();
    if (!ref) continue;
    if (MSG91_DELIVERED.has(status)) out.push({ ref, status: 'delivered' });
    else if (MSG91_FAILED.has(status))
      out.push({
        ref,
        status: 'failed',
        error: `msg91 ${status} ${text(x.failureReason ?? x.description)}`.trim(),
      });
  }
  return out;
}

const MC_FAILED = new Set(['EXPIRED', 'UNDELIV', 'REJECTD']);

/** Message Central delivery report: { messageId, status: DELIVRD | EXPIRED | UNDELIV | UNKNOWN | REJECTD, errorCode }. */
export function parseMessageCentralReceipts(body: unknown): SmsReceipt[] {
  const out: SmsReceipt[] = [];
  for (const x of list(body)) {
    const ref = text(x.messageId ?? x.transactionId);
    const status = text(x.status).toUpperCase();
    if (!ref) continue;
    if (status === 'DELIVRD') out.push({ ref, status: 'delivered' });
    else if (MC_FAILED.has(status))
      out.push({ ref, status: 'failed', error: `messagecentral ${status} ${text(x.errorCode)}`.trim() });
  }
  return out;
}
