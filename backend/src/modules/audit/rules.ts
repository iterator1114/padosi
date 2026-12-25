/** Audit log search (BE-13, Figma CON-13): pure rules, no I/O. */

export const AUDIT_LIMITS = { page: 50, maxPage: 100, export: 5000, query: 80 } as const;

/** CON-13 "Who". A uuid also works: one person. */
export const ACTOR_KINDS = ['team', 'rwa', 'resident', 'system'] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

/** Never shown in the console or a CSV, even inside before/after values. */
const SECRET_KEYS =
  /^(phone|phone_e164|phone_hash|email|secret|secret_enc|token|refresh_token|otp|code|password|aadhaar|pan|document_number|push_token)$/i;
export const HIDDEN = '•••';

export function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [
        k,
        SECRET_KEYS.test(k) ? HIDDEN : redact(x),
      ]),
    );
  return v;
}

/** "flag." = every flag action; "flag.changed" = just that one. */
export function actionPatterns(list: string[]) {
  return list.map((a) => (a.endsWith('.') ? { prefix: a } : { exact: a }));
}

/** "u_8f21c": the last characters of an id, as the console shows them. */
export const shortRef = (prefix: string, id: string) => `${prefix}_${id.slice(-5)}`;

/** Paging: newest first, after (at, id) of the last row. */
export function encodeCursor(at: Date, id: string) {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}
export function decodeCursor(c: string): { at: Date; id: string } | null {
  const [at, id] = Buffer.from(c, 'base64url').toString().split('|');
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime()) || !id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { at: d, id };
}

/** One CSV cell: quoted, and safe to open in a spreadsheet (no formulas). */
export function csvCell(v: unknown) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
