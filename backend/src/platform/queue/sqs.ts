import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SendMessageBatchCommand,
  SQSClient,
  type Message,
} from '@aws-sdk/client-sqs';
import type { Env } from '@/config/env.js';

/** Every async message has this shape. `event_id` lets consumers drop duplicates (SQS is at-least-once). */
export interface EventEnvelope<P = unknown> {
  event_id: string;
  topic: string;
  key: string;
  payload: P;
  occurred_at: string;
}

export type QueueName = 'default' | 'sos';

/** SOS and safety alerts get their own queue and worker, so normal traffic never delays them. */
export const queueForTopic = (topic: string): QueueName =>
  topic.startsWith('sos.') || topic.startsWith('alert.') ? 'sos' : 'default';

/**
 * Seconds before a failed message is tried again (exponential). SQS moves it to the dead-letter queue
 * after maxReceiveCount tries (5, set by scripts/setup-sqs.ts).
 * default: 5, 10, 20, 40 s … max 15 min. sos: 1, 2, 4, 8 s … max 30 s.
 */
export function retryDelayS(queue: QueueName, receiveCount: number): number {
  const n = Math.max(1, receiveCount);
  return queue === 'sos' ? Math.min(2 ** (n - 1), 30) : Math.min(5 * 2 ** (n - 1), 900);
}

export class QueueClient {
  readonly client: SQSClient;
  private readonly urls: Record<QueueName, string>;

  constructor(env: Pick<Env, 'AWS_REGION' | 'SQS_ENDPOINT' | 'SQS_DEFAULT_QUEUE_URL' | 'SQS_SOS_QUEUE_URL'>) {
    this.client = new SQSClient({
      region: env.AWS_REGION,
      ...(env.SQS_ENDPOINT ? { endpoint: env.SQS_ENDPOINT } : {}),
    });
    this.urls = { default: env.SQS_DEFAULT_QUEUE_URL, sos: env.SQS_SOS_QUEUE_URL };
  }

  async publish(events: EventEnvelope[]): Promise<void> {
    const byQueue = new Map<QueueName, EventEnvelope[]>();
    for (const e of events) {
      const q = queueForTopic(e.topic);
      byQueue.set(q, [...(byQueue.get(q) ?? []), e]);
    }
    for (const [queue, list] of byQueue) {
      for (let i = 0; i < list.length; i += 10) {
        const chunk = list.slice(i, i + 10);
        const res = await this.client.send(
          new SendMessageBatchCommand({
            QueueUrl: this.urls[queue],
            Entries: chunk.map((e, j) => ({
              Id: String(j),
              MessageBody: JSON.stringify(e),
              MessageAttributes: { topic: { DataType: 'String', StringValue: e.topic } },
            })),
          }),
        );
        if (res.Failed?.length) {
          throw new Error(
            `SQS rejected ${res.Failed.length} message(s): ${res.Failed[0]?.Message ?? 'unknown'}`,
          );
        }
      }
    }
  }

  async receive(queue: QueueName, signal: AbortSignal, max = 10, waitSeconds = 20): Promise<Message[]> {
    const res = await this.client.send(
      new ReceiveMessageCommand({
        QueueUrl: this.urls[queue],
        MaxNumberOfMessages: max,
        WaitTimeSeconds: waitSeconds,
        MessageSystemAttributeNames: ['ApproximateReceiveCount'],
      }),
      { abortSignal: signal },
    );
    return res.Messages ?? [];
  }

  /** Makes a failed message visible again after `seconds`, instead of the queue's fixed timeout. */
  async retryLater(queue: QueueName, receiptHandle: string, seconds: number): Promise<void> {
    await this.client.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl: this.urls[queue],
        ReceiptHandle: receiptHandle,
        VisibilityTimeout: seconds,
      }),
    );
  }

  async delete(queue: QueueName, receiptHandle: string): Promise<void> {
    await this.client.send(
      new DeleteMessageCommand({ QueueUrl: this.urls[queue], ReceiptHandle: receiptHandle }),
    );
  }
}
