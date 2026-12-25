import type { Container } from '@/platform/container.js';
import type { Db, Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enterStaffMode } from '@/platform/security/staff.js';
import * as repo from './repo.js';
import { COHORTS, COUNTRY, isOn, scopeRank, type Target } from './rules.js';
import type { FlagRuleInput, NewFlagInput } from './schemas.js';

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOWHERE: Target = { neighbourhoodId: null, cityId: null, cohort: null };

const targetOf = (c: repo.ColonyRow): Target => ({
  neighbourhoodId: c.id,
  cityId: c.city_id,
  cohort: c.status,
});

/** Feature flags (BE-14, Figma CON-12): what the app gets in GET /config, and the console's Flags tab. */
export class FeatureFlagsService {
  constructor(private readonly c: Container) {}

  /** GET /config → flags: every flag, on or off, for the colony the app has open (or none). */
  async flagsFor(db: Db | Tx, neighbourhoodId?: string): Promise<Record<string, boolean>> {
    // One query at a time: db is often a transaction, and pg runs one query per connection.
    const defs = await repo.defs(db);
    const rules = await repo.rules(db);
    const colony = neighbourhoodId ? await repo.colony(db, neighbourhoodId) : null;
    const at = colony ? targetOf(colony) : NOWHERE;
    return Object.fromEntries(
      defs.map((d) => [
        d.key,
        isOn(
          rules.filter((r) => r.key === d.key),
          at,
          d.locked,
        ),
      ]),
    );
  }

  // ---------------------------------------------------------------- Padosi team

  async list(auth: AuthContext) {
    return this.asStaff(auth, async (tx) => {
      const defs = await repo.defs(tx);
      const rules = await repo.rules(tx);
      const colonies = await repo.colonies(tx);
      const names = await repo.placeNames(tx, this.placeIds(rules));
      const cities = new Map<string, repo.ColonyRow['name']>();
      for (const c of colonies) if (c.city_id && c.city) cities.set(c.city_id, c.city);
      return {
        data: defs.map((d) => this.view(d, rules, colonies, names)),
        targets: {
          cohorts: [...COHORTS],
          cities: [...cities].map(([id, name]) => ({ id, name })),
          colonies: colonies.map((c) => ({
            id: c.id,
            name: c.name,
            status: c.status as (typeof COHORTS)[number],
            city_id: c.city_id,
          })),
        },
      };
    });
  }

  async create(auth: AuthContext, input: NewFlagInput, ip: string) {
    return this.asStaff(auth, async (tx) => {
      const description = input.description.hi
        ? { en: input.description.en, hi: input.description.hi }
        : { en: input.description.en };
      if (!(await repo.insertDef(tx, { key: input.key, description, by: auth.userId })))
        throw invalid('key', 'A flag with this key already exists.');
      await this.audit(tx, auth.userId, 'flag.created', ip, { key: input.key, description }, null);
      return this.one(tx, input.key);
    });
  }

  /** CON-12 toggle and "Turn on … for …": one rule, with a reason. */
  async setRule(auth: AuthContext, input: FlagRuleInput, ip: string) {
    return this.asStaff(auth, async (tx) => {
      await repo.lockFlag(tx, input.key);
      const def = await repo.def(tx, input.key);
      if (!def) throw new AppError('NOT_FOUND', 'No flag with this key.');
      if (def.locked)
        throw new AppError('INVALID_STATE_TRANSITION', 'This flag is locked: it cannot be changed here.');
      await this.checkTarget(tx, input.scope, input.scope_id);

      const before = (await repo.rules(tx, input.key)).find(
        (r) => r.scope === input.scope && r.scope_id === input.scope_id,
      );
      const rule = { key: input.key, scope: input.scope, scopeId: input.scope_id };
      if (input.enabled === null) await repo.removeRule(tx, rule);
      else await repo.setRule(tx, { ...rule, enabled: input.enabled, by: auth.userId });

      await this.audit(
        tx,
        auth.userId,
        'flag.changed',
        ip,
        { key: input.key, scope: input.scope, scope_id: input.scope_id, enabled: input.enabled },
        input.reason,
        before ? { enabled: before.enabled } : null,
      );
      return this.one(tx, input.key);
    });
  }

  // ---------------------------------------------------------------- helpers

  private async checkTarget(tx: Tx, scope: FlagRuleInput['scope'], id: string) {
    const ok =
      scope === 'country'
        ? id === COUNTRY
        : scope === 'cohort'
          ? (COHORTS as readonly string[]).includes(id)
          : UUID.test(id) &&
            (scope === 'city' ? Boolean(await repo.city(tx, id)) : Boolean(await repo.colony(tx, id)));
    if (!ok) throw invalid('scope_id', `No ${scope === 'neighbourhood' ? 'colony' : scope} with this id.`);
  }

  private async one(tx: Tx, key: string) {
    const def = await repo.def(tx, key);
    const rules = await repo.rules(tx, key);
    const colonies = await repo.colonies(tx);
    const names = await repo.placeNames(tx, this.placeIds(rules));
    return this.view(def!, rules, colonies, names);
  }

  private placeIds(rules: repo.RuleRow[]) {
    return [
      ...new Set(
        rules.filter((r) => r.scope === 'city' || r.scope === 'neighbourhood').map((r) => r.scope_id),
      ),
    ];
  }

  private view(
    d: repo.DefRow,
    all: repo.RuleRow[],
    colonies: repo.ColonyRow[],
    names: Map<string, repo.ColonyRow['name']>,
  ) {
    const rules = all
      .filter((r) => r.key === d.key && scopeRank(r.scope) >= 0)
      .sort((a, b) => scopeRank(a.scope) - scopeRank(b.scope) || a.scope_id.localeCompare(b.scope_id));
    const latest = rules.reduce<repo.RuleRow | null>(
      (m, r) => (!m || r.updated_at > m.updated_at ? r : m),
      null,
    );
    return {
      key: d.key,
      description: d.description,
      locked: d.locked,
      rules: rules.map((r) => ({
        scope: r.scope as FlagRuleInput['scope'],
        scope_id: r.scope_id,
        name: names.get(r.scope_id) ?? null,
        enabled: r.enabled,
        updated_at: r.updated_at.toISOString(),
        updated_by: r.updated_by,
      })),
      reach: {
        on: colonies.filter((c) => isOn(rules, targetOf(c), d.locked)).length,
        of: colonies.length,
      },
      updated_at: (latest?.updated_at ?? d.created_at).toISOString(),
      updated_by: latest?.updated_by ?? null,
    };
  }

  private asStaff<T>(auth: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      await enterStaffMode(tx, auth);
      return fn(tx);
    });
  }

  private async audit(
    tx: Tx,
    actorId: string,
    action: string,
    ip: string,
    after: Record<string, unknown>,
    reason: string | null,
    before: Record<string, unknown> | null = null,
  ) {
    await tx.insert(auditLog).values({
      id: newId(),
      actorId,
      actorType: 'user',
      action,
      targetType: 'feature_flag',
      targetId: null,
      before,
      after,
      reason,
      ip,
    });
  }
}
