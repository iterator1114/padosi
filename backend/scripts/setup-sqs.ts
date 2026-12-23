import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  SetQueueAttributesCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';

/**
 * Creates (or updates) the SQS queues for one environment, each with a dead-letter queue:
 *   padosi-<env>-default  (+ -dlq)   push, SMS, receipts
 *   padosi-<env>-sos      (+ -dlq)   SOS and safety alerts
 * Safe to run again. Prints the lines to put in .env.
 *
 * Usage: npm run setup:sqs -- dev
 * Needs AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY (an IAM user with SQS access) and AWS_REGION in .env.
 */
const envName = process.argv[2] ?? '';
if (!/^[a-z0-9-]{2,20}$/.test(envName)) {
  console.error('Usage: npm run setup:sqs -- <env name, e.g. dev>');
  process.exit(2);
}

const region = process.env.AWS_REGION ?? 'ap-south-1';
const sqs = new SQSClient({
  region,
  ...(process.env.SQS_ENDPOINT ? { endpoint: process.env.SQS_ENDPOINT } : {}),
});

const MAX_TRIES = 5;

async function ensure(name: string, attributes: Record<string, string>): Promise<string> {
  const created = await sqs
    .send(new CreateQueueCommand({ QueueName: name, Attributes: attributes }))
    .catch(async (err: { name?: string }) => {
      // Exists with other settings: create without them, then update.
      if (err.name !== 'QueueNameExists' && err.name !== 'QueueAlreadyExists') throw err;
      const r = await sqs.send(new CreateQueueCommand({ QueueName: name }));
      await sqs.send(new SetQueueAttributesCommand({ QueueUrl: r.QueueUrl, Attributes: attributes }));
      return r;
    });
  if (!created.QueueUrl) throw new Error(`no URL for ${name}`);
  return created.QueueUrl;
}

async function arnOf(url: string): Promise<string> {
  const r = await sqs.send(new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ['QueueArn'] }));
  const arn = r.Attributes?.QueueArn;
  if (!arn) throw new Error(`no ARN for ${url}`);
  return arn;
}

async function lane(lane: 'default' | 'sos', visibilityS: number): Promise<string> {
  const base = `padosi-${envName}-${lane}`;
  const dlqUrl = await ensure(`${base}-dlq`, { MessageRetentionPeriod: String(14 * 86_400) });
  return ensure(base, {
    // Long polling: one request waits up to 20 s for a message, so idle workers cost almost nothing.
    ReceiveMessageWaitTimeSeconds: '20',
    VisibilityTimeout: String(visibilityS),
    MessageRetentionPeriod: String(4 * 86_400),
    RedrivePolicy: JSON.stringify({ deadLetterTargetArn: await arnOf(dlqUrl), maxReceiveCount: MAX_TRIES }),
  });
}

try {
  const defaultUrl = await lane('default', 60);
  const sosUrl = await lane('sos', 30);
  console.log(`Queues ready in ${region}. Put these in .env:\n`);
  console.log(`SQS_DEFAULT_QUEUE_URL=${defaultUrl}`);
  console.log(`SQS_SOS_QUEUE_URL=${sosUrl}`);
  console.log(`\nDead-letter queues: padosi-${envName}-default-dlq, padosi-${envName}-sos-dlq`);
} catch (err) {
  console.error('Could not set up the queues:', (err as Error).message);
  process.exit(1);
}
