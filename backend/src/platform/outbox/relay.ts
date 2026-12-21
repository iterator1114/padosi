import { setTimeout as sleep } from 'node:timers/promises';
import type pg from 'pg';
import type { Logger } from '@/platform/logger.js';
import type { QueueClient } from '@/platform/queue/sqs.js';

interface OutboxRow {
  id: string;
  topic: string;
  key: string;
  payload: unknown;
  created_at: Date;
}

/**
 * Publishes one batch. FOR UPDATE SKIP LOCKED lets several relay tasks run side by side safely.
 * If SQS accepts but COMMIT fails, the batch is sent again: consumers de-duplicate on event_id.
 */
export async function relayOnce(pool: pg.Pool, queue: QueueClient, batch = 100): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<OutboxRow>(
      `SELECT id, topic, key, payload, created_at FROM outbox
        WHERE published_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [batch],
    );
    if (rows.length > 0) {
      await queue.publish(
        rows.map((r) => ({
          event_id: `ob-${r.id}`,
          topic: r.topic,
          key: r.key,
          payload: r.payload,
          occurred_at: r.created_at.toISOString(),
        })),
      );
      await client.query('UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])', [
        rows.map((r) => r.id),
      ]);
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function runRelay(
  pool: pg.Pool,
  queue: QueueClient,
  log: Logger,
  signal: AbortSignal,
): Promise<void> {
  log.info('outbox relay started');
  while (!signal.aborted) {
    try {
      const sent = await relayOnce(pool, queue);
      if (sent > 0) log.debug({ sent }, 'outbox batch published');
      // Busy: loop at once. Idle: poll every 500 ms (pilot latency target for notifications).
      if (sent === 0) await sleep(500, undefined, { signal }).catch(() => undefined);
    } catch (err) {
      log.error({ err }, 'outbox relay failed');
      await sleep(2_000, undefined, { signal }).catch(() => undefined);
    }
  }
  log.info('outbox relay stopped');
}
