import { EssentialsService } from '@/modules/essentials/service.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import * as repo from './repo.js';
import { changeFor, expiresFrom, isConfirmed, STATUS_RULES } from './rules.js';
import type { StatusKind, UpdateInput } from './schemas.js';
import { trackServer } from '@/modules/analytics/track.js';

/** Workers read across colonies: RLS allows it in staff mode only. */
const SYSTEM = { userId: null, nbhdIds: [], staff: true } as const;

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

interface Viewer {
  userId: string;
  admin: boolean;
  households: string[];
}

/**
 * Colony Status (BR-35): any verified resident reports power, water, gas, internet or lift.
 * Reports of the same kind merge into the open problem; "restored" closes it. A status stops showing
 * 6 hours after its last update. Followers get a push when a problem starts and when it is fixed,
 * sent by the notification worker after the `status.changed` event.
 */
export class StatusService {
  private readonly essentials: EssentialsService;

  constructor(private readonly c: Container) {
    this.essentials = new EssentialsService(c);
  }

  async list(auth: AuthContext, neighbourhoodId: string, kind: StatusKind | undefined) {
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      const [current, history, following, timings] = await Promise.all([
        repo.current(tx, neighbourhoodId, v.households, kind),
        repo.history(tx, neighbourhoodId, kind),
        repo.following(tx, v.userId, neighbourhoodId),
        this.essentials.timingsFor(tx, v.userId, neighbourhoodId),
      ]);
      return {
        current: current.map((s) => view(s)),
        history: history.map((h) => ({
          kind: h.kind,
          state: h.state,
          by_rwa: h.by_rwa,
          at: h.created_at.toISOString(),
        })),
        timings,
        following,
      };
    });
  }

  async update(auth: AuthContext, neighbourhoodId: string, input: UpdateInput) {
    // undefined = keep the old time when merging; null = clear it.
    const eta = input.eta ? new Date(input.eta) : (input.eta as null | undefined);
    if (eta && input.state !== 'issue') throw invalid('eta', 'An expected time is only for a problem.');
    if (eta && eta.getTime() <= Date.now()) throw invalid('eta', 'Pick a time in the future.');
    const note = input.note === '' ? null : input.note;

    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      if ((await repo.countRecent(tx, v.userId)) >= STATUS_RULES.perDay)
        throw new AppError('RATE_LIMITED', `At most ${STATUS_RULES.perDay} status updates in 24 hours.`, {
          retry_after_s: 3600,
        });

      await repo.lockKind(tx, neighbourhoodId, input.kind);
      const open = await repo.openFor(tx, neighbourhoodId, input.kind);
      const change = changeFor(input.state, open !== null);
      const now = new Date();
      const expiresAt = expiresFrom(now);
      let id: string;

      if (open) {
        id = open.id;
        await repo.merge(tx, id, {
          state: input.state,
          eta,
          note,
          userId: v.userId,
          byRwa: v.admin,
          close: input.state !== 'issue',
          expiresAt,
        });
      } else {
        id = newId();
        await repo.insert(tx, {
          id,
          neighbourhoodId,
          kind: input.kind,
          state: input.state,
          eta: eta ?? null,
          note: note ?? null,
          userId: v.userId,
          byRwa: v.admin,
          closed: input.state !== 'issue',
          expiresAt,
        });
      }
      // Reporting a problem counts the reporter's home as having it.
      if (input.state === 'issue' && v.households[0])
        await repo.confirm(tx, {
          statusId: id,
          householdId: v.households[0],
          userId: v.userId,
          neighbourhoodId,
        });

      await repo.addEvent(tx, {
        id: newId(),
        statusId: id,
        neighbourhoodId,
        kind: input.kind,
        state: input.state,
        userId: v.userId,
        byRwa: v.admin,
      });
      await trackServer(tx, this.c, {
        name: 'status_updated',
        userId: v.userId,
        nbhdId: neighbourhoodId,
        props: { kind: input.kind, state: input.state },
      });
      await enqueue(tx, 'status.changed', id, {
        status_id: id,
        neighbourhood_id: neighbourhoodId,
        kind: input.kind,
        change,
        by_rwa: v.admin,
        user_id: v.userId,
      });
      return { id, merged: open !== null, state: input.state };
    });
  }

  /** "Same problem here": one vote per household, on an open problem. */
  async confirm(auth: AuthContext, statusId: string) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => {
      const s = await repo.get(tx, statusId);
      if (!s) throw new AppError('NOT_FOUND');
      const v = await this.viewer(tx, auth.userId, s.neighbourhood_id, 'NOT_FOUND');
      if (s.state !== 'issue' || s.closed_at || s.expires_at.getTime() <= Date.now())
        throw new AppError('INVALID_STATE_TRANSITION', 'This problem is already fixed or no longer showing.');
      if (v.households[0])
        await repo.confirm(tx, {
          statusId: s.id,
          householdId: v.households[0],
          userId: v.userId,
          neighbourhoodId: s.neighbourhood_id,
        });
      const n = await repo.confirmCount(tx, s.id);
      return { confirm_count: n, confirmed: isConfirmed(n) };
    });
  }

  async follow(auth: AuthContext, neighbourhoodId: string, kinds: StatusKind[]) {
    return this.inColony(auth, neighbourhoodId, async (tx, v) => {
      await repo.setFollows(tx, v.userId, neighbourhoodId, [...new Set(kinds)]);
      return { kinds: await repo.following(tx, v.userId, neighbourhoodId) };
    });
  }

  /** For the worker: who gets the push for this change (followers, not the person who reported it). */
  async audience(statusId: string, exceptUserId: string) {
    return withTenantTx(this.c.db, SYSTEM, async (tx) => {
      const s = await repo.get(tx, statusId);
      if (!s) return null;
      const users = await repo.followers(tx, s.neighbourhood_id, s.kind);
      return { status: s, userIds: users.filter((u) => u !== exceptUserId) };
    });
  }

  private async viewer(
    tx: Tx,
    userId: string,
    neighbourhoodId: string,
    missing: 'MEMBERSHIP_REQUIRED' | 'NOT_FOUND' = 'MEMBERSHIP_REQUIRED',
  ): Promise<Viewer> {
    const homes = await repo.myHomes(tx, userId, neighbourhoodId);
    if (homes.length === 0) throw new AppError(missing);
    return {
      userId,
      admin: homes.some((h) => h.admin_roles.length > 0),
      households: homes.map((h) => h.household_id),
    };
  }

  /** Colony routes: verified residents of that colony only. */
  private inColony<T>(auth: AuthContext, neighbourhoodId: string, fn: (tx: Tx, v: Viewer) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [neighbourhoodId] }, async (tx) =>
      fn(tx, await this.viewer(tx, auth.userId, neighbourhoodId)),
    );
  }
}

function view(s: repo.StatusView) {
  const open = s.state === 'issue' && s.closed_at === null;
  return {
    id: s.id,
    kind: s.kind,
    state: s.state,
    eta: s.eta?.toISOString() ?? null,
    note: s.note,
    confirm_count: s.confirm_count,
    confirmed: isConfirmed(s.confirm_count),
    i_confirmed: s.i_confirmed,
    can_confirm: open && !s.i_confirmed,
    by_rwa: s.by_rwa,
    updated_at: s.updated_at.toISOString(),
    expires_at: s.expires_at.toISOString(),
  };
}
