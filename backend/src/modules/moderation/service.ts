import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import * as repo from './repo.js';
import { SLA_HOURS, type ReportInput } from './schemas.js';

/** Reports and reviews are written in staff mode: residents never see other people's reports. */
const SYSTEM = { userId: null, nbhdIds: [], staff: true } as const;

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

/**
 * Report and block (RES-25). Every report of the same thing joins one open review for the Padosi
 * team (CON-08 moderation queue, not built yet), with a deadline from the most urgent reason.
 */
export class ModerationService {
  constructor(private readonly c: Container) {}

  /** For the console user card (CON-10 "Reports against"). Call inside a staff transaction. */
  reportsAgainst(tx: Tx, userId: string): Promise<number> {
    return repo.reportsAgainst(tx, userId);
  }

  async report(auth: AuthContext, input: ReportInput) {
    // What the reporter can see decides what they can report.
    const t = await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, (tx) =>
      repo.target(tx, input.content_type, input.content_id),
    );
    if (!t) throw new AppError('NOT_FOUND');
    if (t.author_id === auth.userId) throw invalid('content_id', 'You cannot report yourself.');

    return withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const before = await repo.findReport(tx, auth.userId, input.content_type, input.content_id);
      if (before) return { report_id: before.id };
      const itemId = await repo.addToReview(
        tx,
        { type: input.content_type, id: input.content_id, neighbourhoodId: t.neighbourhood_id },
        input.reason,
        SLA_HOURS[input.reason],
      );
      const id = newId();
      await repo.insertReport(tx, {
        id,
        reporterId: auth.userId,
        contentType: input.content_type,
        contentId: input.content_id,
        neighbourhoodId: t.neighbourhood_id,
        reason: input.reason,
        note: input.note || null,
        moderationItemId: itemId,
      });
      return { report_id: id };
    });
  }

  async block(auth: AuthContext, userRef: string) {
    if (userRef === auth.userId) throw invalid('user_ref', 'You cannot block yourself.');
    await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      if (!(await repo.userExists(tx, userRef))) throw new AppError('NOT_FOUND');
      await repo.block(tx, auth.userId, userRef);
    });
  }

  async unblock(auth: AuthContext, userId: string) {
    await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, (tx) =>
      repo.unblock(tx, auth.userId, userId),
    );
  }

  async blocks(auth: AuthContext) {
    const rows = await withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, (tx) =>
      repo.myBlocks(tx, auth.userId),
    );
    return {
      data: rows.map((r) => ({ user_id: r.userId, name: r.name, blocked_at: r.blockedAt.toISOString() })),
    };
  }
}
