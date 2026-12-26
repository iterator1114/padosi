import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Container } from '@/platform/container.js';
import { smsMessages, type SmsVendor } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import type { NoticeSmsSender } from '@/platform/providers/notice-sms.js';
import * as repo from './repo.js';
import { SMS_AUTO_AFTER, SMS_AUTO_MAX_AGE, smsVar, type SmsReceipt } from './rules.js';
import { trackServer } from '@/modules/analytics/track.js';

/** Workers and the webhook work across colonies: RLS allows it in staff mode only. */
const SYSTEM = { userId: null, nbhdIds: [], staff: true } as const;
const PARALLEL = 5;
const BATCH = 200;

type Notice = { id: string; neighbourhoodId: string; title: string; colony: { en: string; hi?: string } };
type Target = { user_id: string; phone_enc: Buffer; locale: string };

/**
 * The urgent-notice SMS (BE-35, BR-20). One SMS to one person in each home that has not read the
 * notice. Each send is claimed by a row in sms_messages first, so a retried event never texts twice.
 * Attempt 2 goes through the fallback vendor when attempt 1 failed or got no delivery report in time.
 */
export class NoticeSmsService {
  constructor(private readonly c: Container) {}

  /** Worker: the SMS round for a notice whose SMS was asked for (by the RWA or the 24-hour job). */
  async sendRound(noticeId: string) {
    const found = await withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const n = await repo.get(tx, noticeId);
      if (!n || n.status !== 'published' || n.priority !== 'urgent') return null;
      const colony = (await repo.colonyName(tx, n.neighbourhoodId)) ?? { en: '' };
      return {
        notice: { id: n.id, neighbourhoodId: n.neighbourhoodId, title: n.title, colony },
        targets: await repo.smsTargets(tx, n),
      };
    });
    const out = { sent: 0, failed: 0 };
    if (!found) return out;
    const { primary } = this.c.noticeSms;
    await inParallel(found.targets, async (t) => {
      const r = await this.sendOne(found.notice, t, 1, primary);
      if (r === 'sent') out.sent++;
      else if (r === 'failed') out.failed++;
    });
    return out;
  }

  /**
   * Job, every minute: attempt 1 failed, or sent with no delivery report in SMS_RECEIPT_WAIT_S →
   * send again through the fallback vendor. Without a fallback, "sent" just becomes "no_receipt".
   */
  async fallback(): Promise<{ affected: number }> {
    const fallback = this.c.noticeSms.fallback;
    const waitS = this.c.env.SMS_RECEIPT_WAIT_S;
    const rows = await withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const r = await tx.execute<{
        id: string;
        status: 'sent' | 'failed';
        notice_id: string;
        neighbourhood_id: string;
        title: string;
        colony: { en: string; hi?: string };
        user_id: string;
        phone_enc: Buffer;
        locale: string;
      }>(sql`
        SELECT s.id, s.status, s.notice_id, s.neighbourhood_id, n.title, p.name AS colony,
               us.id AS user_id, us.phone_enc, us.locale
        FROM sms_messages s
          JOIN notices n ON n.id = s.notice_id
          JOIN neighbourhoods nb ON nb.id = s.neighbourhood_id JOIN places p ON p.id = nb.place_id
          JOIN users us ON us.id = s.user_id
        WHERE s.attempt = 1 AND s.created_at > now() - interval '1 day'
          AND ((s.status = 'sent' AND s.sent_at < now() - make_interval(secs => ${waitS}))
               OR (s.status = 'failed' AND ${fallback !== null}))
          AND NOT EXISTS (SELECT 1 FROM sms_messages b
                          WHERE b.notice_id = s.notice_id AND b.user_id = s.user_id AND b.attempt = 2)
        ORDER BY s.sent_at NULLS FIRST
        LIMIT ${BATCH}`);
      const late = r.rows.filter((x) => x.status === 'sent').map((x) => x.id);
      if (late.length)
        await tx
          .update(smsMessages)
          .set({ status: 'no_receipt' })
          .where(and(inArray(smsMessages.id, late), eq(smsMessages.status, 'sent')));
      return r.rows;
    });
    if (!fallback) return { affected: rows.length };
    await inParallel(rows, (x) =>
      this.sendOne(
        { id: x.notice_id, neighbourhoodId: x.neighbourhood_id, title: x.title, colony: x.colony },
        x,
        2,
        fallback,
      ),
    );
    return { affected: rows.length };
  }

  /** Job, every hour: urgent notices still unread 24 hours after sending get the SMS once (BR-20). */
  async autoUrgent(): Promise<{ affected: number }> {
    return withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const r = await tx.execute<{ id: string; neighbourhood_id: string; author_id: string }>(sql`
        UPDATE notices SET sms_sent_at = now(), sms_sent_by = 'auto'
        WHERE priority = 'urgent' AND status = 'published' AND sms_sent_at IS NULL AND deleted_at IS NULL
          AND published_at <= now() - ${SMS_AUTO_AFTER}::interval
          AND published_at > now() - ${SMS_AUTO_MAX_AGE}::interval
          AND (expires_at IS NULL OR expires_at > now())
        RETURNING id, neighbourhood_id, author_id`);
      for (const n of r.rows) {
        // Counted for the notice's author: the RWA that sent it.
        await trackServer(tx, this.c, {
          name: 'notice_reminder_sent',
          userId: n.author_id,
          nbhdId: n.neighbourhood_id,
          props: { channel: 'sms', by: 'auto' },
        });
        await enqueue(tx, 'notice.reminder_requested', n.id, {
          notice_id: n.id,
          neighbourhood_id: n.neighbourhood_id,
          channel: 'sms',
          by: 'auto',
        });
      }
      return { affected: r.rows.length };
    });
  }

  /** Delivery reports from the webhook. Unknown ids are ignored. Returns the rows changed. */
  async receipts(vendor: SmsVendor, reports: SmsReceipt[]): Promise<number> {
    if (reports.length === 0) return 0;
    let changed = 0;
    await withTenantTx(this.c.db, SYSTEM, async (tx) => {
      for (const rep of reports) {
        const r = await tx
          .update(smsMessages)
          .set({ status: rep.status, receiptAt: new Date(), error: rep.error ?? null })
          .where(
            and(
              eq(smsMessages.vendor, vendor),
              eq(smsMessages.providerRef, rep.ref),
              inArray(smsMessages.status, ['sending', 'sent', 'no_receipt']),
            ),
          );
        changed += r.rowCount ?? 0;
      }
    });
    return changed;
  }

  /** For the read report: per person texted, the best outcome of their attempts. */
  async summary(noticeId: string) {
    return withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const r = await tx.execute<{ sent: number; delivered: number; failed: number }>(sql`
        SELECT count(*)::int AS sent,
          count(*) FILTER (WHERE 'delivered' = ANY (st))::int AS delivered,
          count(*) FILTER (WHERE st <@ ARRAY['failed']::text[])::int AS failed
        FROM (SELECT array_agg(status) AS st FROM sms_messages WHERE notice_id = ${noticeId} GROUP BY user_id) x`);
      return r.rows[0] ?? { sent: 0, delivered: 0, failed: 0 };
    });
  }

  private async sendOne(
    n: Notice,
    t: Target,
    attempt: 1 | 2,
    sender: NoticeSmsSender,
  ): Promise<'sent' | 'failed' | 'skipped'> {
    const id = newId();
    const claimed = await withTenantTx(this.c.db, SYSTEM, (tx) =>
      tx
        .insert(smsMessages)
        .values({
          id,
          purpose: 'notice',
          noticeId: n.id,
          neighbourhoodId: n.neighbourhoodId,
          userId: t.user_id,
          attempt,
          vendor: sender.vendor,
        })
        .onConflictDoNothing()
        .returning({ id: smsMessages.id }),
    );
    if (claimed.length === 0) return 'skipped';

    const finish = (set: Partial<typeof smsMessages.$inferInsert>) =>
      withTenantTx(this.c.db, SYSTEM, (tx) => tx.update(smsMessages).set(set).where(eq(smsMessages.id, id)));
    try {
      const hindi = sender.hindi && t.locale.startsWith('hi');
      const ref = await sender.send({
        to: this.c.pii.decrypt(t.phone_enc),
        hindi,
        colony: smsVar(hindi ? (n.colony.hi ?? n.colony.en) : n.colony.en),
        title: smsVar(n.title),
      });
      await finish({ status: 'sent', providerRef: ref, sentAt: new Date() });
      return 'sent';
    } catch (err) {
      // Vendor errors never carry the phone number (see the providers); cut to keep the row small.
      const message = err instanceof Error ? err.message : String(err);
      this.c.log.warn({ vendor: sender.vendor, attempt, notice_id: n.id, err: message }, 'notice sms failed');
      await finish({ status: 'failed', error: message.slice(0, 300) });
      return 'failed';
    }
  }
}

async function inParallel<T>(items: readonly T[], fn: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
}
