import { v7 as uuidv7 } from 'uuid';

/** UUIDv7: time-sortable, generated in the app (TR-DB-01). Good index locality, no DB round trip. */
export const newId = (): string => uuidv7();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
