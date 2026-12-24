import { setTimeout as sleep } from 'node:timers/promises';
import type { Message } from '@aws-sdk/client-sqs';
import { and, eq } from 'drizzle-orm';
import type { Container } from '@/platform/container.js';
import { processedEvents } from '@/platform/db/schema.js';
import type { Logger } from '@/platform/logger.js';
import { retryDelayS, type EventEnvelope, type QueueName } from './sqs.js';

export interface HandlerContext {
  c: Container;
  log: Logger;
}

/** Handlers must be idempotent: the same event can arrive twice. */
export type Handler = (event: EventEnvelope, ctx: HandlerContext) => Promise<void>;
export type HandlerMap = Record<string, Handler>;

interface ConsumerOptions {
  c: Container;
  queue: QueueName;
  /** Unique consumer name, used for de-duplication. */
  name: string;
  handlers: HandlerMap;
  signal: AbortSignal;
}

/**
 * Long-polls one queue and runs handlers. A failed message is not deleted, so SQS retries it
 * after the visibility timeout and moves it to the dead-letter queue after maxReceiveCount.
 */
export async function runConsumer({ c, queue, name, handlers, signal }: ConsumerOptions): Promise<void> {
  const log = c.log.child({ consumer: name, queue });
  log.info({ topics: Object.keys(handlers) }, 'consumer started');

  while (!signal.aborted) {
    let messages: Message[];
    try {
      messages = await c.queue.receive(queue, signal);
    } catch (err) {
      if (signal.aborted) break;
      log.error({ err }, 'receive failed');
      await sleep(2_000, undefined, { signal }).catch(() => undefined);
      continue;
    }
    await Promise.all(messages.map((m) => processOne(m)));
  }
  log.info('consumer stopped');

  async function processOne(m: Message): Promise<void> {
    if (!m.Body || !m.ReceiptHandle) return;
    let event: EventEnvelope;
    try {
      event = JSON.parse(m.Body) as EventEnvelope;
    } catch {
      log.error({ messageId: m.MessageId }, 'unparseable message, dropping');
      await c.queue.delete(queue, m.ReceiptHandle);
      return;
    }
    const elog = log.child({ event_id: event.event_id, topic: event.topic });
    const handler = handlers[event.topic];
    if (!handler) {
      elog.warn('no handler for topic, dropping');
      await c.queue.delete(queue, m.ReceiptHandle);
      return;
    }
    try {
      const seen = await c.db
        .select({ id: processedEvents.eventId })
        .from(processedEvents)
        .where(and(eq(processedEvents.consumer, name), eq(processedEvents.eventId, event.event_id)))
        .limit(1);
      if (seen.length === 0) {
        await handler(event, { c, log: elog });
        await c.db
          .insert(processedEvents)
          .values({ consumer: name, eventId: event.event_id })
          .onConflictDoNothing();
      }
      await c.queue.delete(queue, m.ReceiptHandle);
    } catch (err) {
      const receiveCount = Number(m.Attributes?.ApproximateReceiveCount ?? 1);
      const delay = retryDelayS(queue, receiveCount);
      elog.error({ err, receiveCount, retryInS: delay }, 'handler failed, will retry');
      await c.queue
        .retryLater(queue, m.ReceiptHandle, delay)
        .catch((e: unknown) => elog.warn({ err: e }, 'could not set retry delay, queue default applies'));
    }
  }
}
