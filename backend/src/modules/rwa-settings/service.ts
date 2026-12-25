import type { ColonyService } from '@/modules/colony/service.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import * as repo from './repo.js';
import { planCommittee } from './rules.js';
import type { SettingsPatchInput } from './schemas.js';

/**
 * Colony settings on RWA web (Figma RWA-14, BE-41). The profile is read only (name and blocks change
 * through Padosi support); RWA admins manage the committee here. Essentials and timings have their own
 * routes. Volunteers and the bank account come with their modules.
 */
export class RwaSettingsService {
  constructor(
    private readonly c: Container,
    private readonly colony: ColonyService,
  ) {}

  async settings(auth: AuthContext, neighbourhoodId: string) {
    return this.asAdmin(auth, neighbourhoodId, (tx) => this.view(tx, auth.userId, neighbourhoodId));
  }

  async update(auth: AuthContext, neighbourhoodId: string, input: SettingsPatchInput, ip: string) {
    return this.asAdmin(auth, neighbourhoodId, async (tx) => {
      const admins = await repo.lockCommittee(tx, neighbourhoodId);
      const ids = input.committee.map((w) => w.membership_id);
      const members = await repo.lockMembers(tx, neighbourhoodId, [...new Set(ids)]);
      const plan = planCommittee(input.committee, members, admins.length);
      if (!plan.ok) throw new AppError(plan.code, plan.message);

      for (const ch of plan.changes) {
        await repo.setRoles(tx, ch.id, ch.after);
        await tx.insert(auditLog).values({
          id: newId(),
          actorId: auth.userId,
          actorType: 'user',
          action: 'membership.admin_roles_changed',
          targetType: 'membership',
          targetId: ch.id,
          before: { admin_roles: ch.before },
          after: { admin_roles: ch.after },
          ip,
        });
      }
      if (plan.changes.length > 0) {
        // Their open apps reload: the RWA tab appears or goes, and the next token refresh carries the roles.
        await enqueue(tx, 'rwa.committee_changed', neighbourhoodId, {
          neighbourhood_id: neighbourhoodId,
          changed_by: auth.userId,
          added: plan.changes.filter((c) => c.before.length === 0).map((c) => c.userId),
          removed: plan.changes.filter((c) => c.after.length === 0).map((c) => c.userId),
          changed: plan.changes.filter((c) => c.before.length > 0 && c.after.length > 0).map((c) => c.userId),
        });
      }
      // Someone who took themselves off gets the list once more, with can_edit false: leave the dashboard.
      return this.view(tx, auth.userId, neighbourhoodId);
    });
  }

  private async view(tx: Tx, userId: string, neighbourhoodId: string) {
    const { id, name, area, city, families } = await this.colony.summary(tx, neighbourhoodId);
    const rows = await repo.committee(tx, neighbourhoodId);
    const committee = rows.map((r) => ({
      membership_id: r.id,
      name: r.name,
      flat: r.flat,
      block: r.block,
      admin_roles: r.adminRoles,
      is_me: r.userId === userId,
    }));
    return {
      colony: { id, name, area, city, families },
      committee,
      can_edit: committee.some((m) => m.is_me),
    };
  }

  private asAdmin<T>(auth: AuthContext, neighbourhoodId: string, fn: (tx: Tx) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) => {
      await this.colony.requireAdmin(tx, auth.userId, neighbourhoodId);
      return fn(tx);
    });
  }
}
