import type { HandlerMap } from '@/platform/queue/consumer.js';

/**
 * Consumers of the SOS queue (topics `sos.*`, `alert.*`). Runs in its own process and never scales to zero.
 * The alerts module adds `sos.triggered` (find responders with PostGIS → high-priority push + SMS to
 * emergency contacts, always) and `alert.verified` (fan-out to the colony and nearby area).
 */
export const alertHandlers: HandlerMap = {};
