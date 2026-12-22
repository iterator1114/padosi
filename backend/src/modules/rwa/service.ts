import type { ColonyService } from '@/modules/colony/service.js';
import type { VerificationService } from '@/modules/verification/service.js';
import type { Container } from '@/platform/container.js';
import { withTenantTx } from '@/platform/db/tx.js';
import type { AuthContext } from '@/platform/http/types.js';

/**
 * The RWA web dashboard (Figma RWA-03). No tables of its own: it puts together what other modules own.
 * Cards for modules not built yet come back as null, so the dashboard can hide them.
 */
export class RwaService {
  constructor(
    private readonly c: Container,
    private readonly colony: ColonyService,
    private readonly verification: VerificationService,
  ) {}

  async dashboard(auth: AuthContext, neighbourhoodId: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) => {
      const roles = await this.colony.requireAdmin(tx, auth.userId, neighbourhoodId);
      return {
        colony: await this.colony.summary(tx, neighbourhoodId),
        me: { admin_roles: roles },
        approvals: await this.verification.approvalsSummary(tx, neighbourhoodId),
        // Filled in by their modules: notices, billing, complaints, colony status, plans.
        last_notice: null,
        collections: null,
        complaints: null,
        colony_status: null,
        plan: null,
      };
    });
  }
}
