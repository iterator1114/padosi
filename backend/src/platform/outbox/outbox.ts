import type { Tx } from '@/platform/db/client.js';
import { outbox } from '@/platform/db/schema.js';

/**
 * Topics are `<module>.<event>`. Topics starting with `sos.` or `alert.` go to the SOS queue.
 * Add a topic here when a module starts publishing it, so consumers can find every event in one place.
 */
export type Topic =
  | 'identity.session_created'
  | 'identity.refresh_reuse_detected'
  | 'identity.role_added'
  | 'colony.join_requested'
  | 'colony.founding_requested'
  | 'colony.created'
  | 'verification.vouch_requested'
  | 'verification.vouched'
  | 'verification.decided'
  | 'notice.published'
  | 'notice.reminder_requested'
  | 'post.commented'
  | 'status.changed'
  | 'rwa.claim_created'
  | 'rwa.claim_decided'
  | 'membership.ended'
  | 'complaint.created'
  | 'complaint.updated'
  | 'complaint.reopened'
  | 'complaint.escalated'
  | 'banner.published'
  | 'rwa.committee_changed'
  | 'household.invited'
  | 'household.joined'
  | (string & {});

/**
 * Write an event in the SAME transaction as the data change. The relay publishes it to SQS afterwards.
 * This is what guarantees "data saved ⇒ notification sent", with no lost or phantom events.
 */
export async function enqueue(
  tx: Tx,
  topic: Topic,
  key: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.insert(outbox).values({ topic, key, payload });
}
