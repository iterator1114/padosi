import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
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

/** Polls this often when LISTEN works (safety net), and when it does not. */
const FALLBACK_POLL_MS = 1_000;
const NO_LISTEN_POLL_MS = 500;

/**
 * Waits for `outbox_new` (sent by a trigger on COMMIT) on its own connection, so an event reaches SQS
 * within tens of ms. If the connection drops, it reconnects and the relay polls meanwhile.
 * Needs a direct or session-mode connection: Supabase's transaction pooler (port 6543) cannot LISTEN.
 */
class OutboxListener {
  private client: pg.Client | null = null;
  private wake: (() => void) | null = null;
  private pending = false;
  listening = false;

  constructor(
    private readonly connectionString: string,
    private readonly log: Logger,
    private readonly signal: AbortSignal,
  ) {}

  async start(): Promise<void> {
    while (!this.signal.aborted && !this.listening) {
      const client = new pg.Client({
        connectionString: this.connectionString,
        application_name: 'padosi-relay-listen',
      });
      try {
        await client.connect();
        client.on('notification', () => this.notify());
        const lost = (err?: unknown) => {
          if (this.client !== client || this.signal.aborted) return; // already handled, or we stopped it
          this.log.warn({ err }, 'outbox listen connection lost, polling until it is back');
          this.drop(client);
          void sleep(2_000, undefined, { signal: this.signal })
            .then(() => this.start())
            .catch(() => undefined);
        };
        client.on('error', lost);
        client.on('end', () => lost());
        this.client = client;
        await client.query('LISTEN outbox_new');
        this.listening = true;
        this.log.info('outbox relay listening');
        this.notify(); // catch anything committed while we were connecting
      } catch (err) {
        this.log.warn({ err }, 'outbox LISTEN failed, polling every 500 ms');
        if (this.client === client) this.client = null;
        await client.end().catch(() => undefined);
        await sleep(5_000, undefined, { signal: this.signal }).catch(() => undefined);
      }
    }
  }

  /** Resolves on the next notification, or after `ms`. */
  wait(ms: number): Promise<void> {
    if (this.pending) {
      this.pending = false;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.signal.removeEventListener('abort', done);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.signal.addEventListener('abort', done, { once: true });
      this.wake = done;
    });
  }

  async stop(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.listening = false;
    if (client) await client.end().catch(() => undefined);
  }

  private notify(): void {
    if (this.wake) this.wake();
    else this.pending = true;
  }

  private drop(client: pg.Client): void {
    if (this.client === client) {
      this.client = null;
      this.listening = false;
    }
    void client.end().catch(() => undefined);
  }
}

export async function runRelay(
  pool: pg.Pool,
  queue: QueueClient,
  log: Logger,
  signal: AbortSignal,
  listenUrl?: string,
): Promise<void> {
  const listener = listenUrl ? new OutboxListener(listenUrl, log, signal) : null;
  void listener?.start();
  log.info('outbox relay started');
  while (!signal.aborted) {
    try {
      const sent = await relayOnce(pool, queue);
      if (sent > 0) log.debug({ sent }, 'outbox batch published');
      // Busy: loop at once. Idle: wait for a NOTIFY (or poll when not listening).
      if (sent === 0) {
        if (listener?.listening) await listener.wait(FALLBACK_POLL_MS);
        else await sleep(NO_LISTEN_POLL_MS, undefined, { signal }).catch(() => undefined);
      }
    } catch (err) {
      log.error({ err }, 'outbox relay failed');
      await sleep(2_000, undefined, { signal }).catch(() => undefined);
    }
  }
  await listener?.stop();
  log.info('outbox relay stopped');
}
