import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import { enterStaffMode } from '@/platform/security/staff.js';
import { olaAutocomplete, PlacesUnavailable } from './places.js';
import { renderPoster } from './poster.js';
import * as repo from './repo.js';
import {
  blockName,
  claimUrl,
  inviteUrl,
  PAGE,
  posterFileName,
  SLA_HOURS,
  posterPath,
  unitKey,
  unitLabel,
} from './rules.js';
import type { ColonyStatus, CreateInput, PatchInput, UnitInput } from './schemas.js';
import { trackServer } from '@/modules/analytics/track.js';

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);

function encodeCursor(at: string | Date, id: string) {
  return Buffer.from(`${new Date(at).toISOString()}|${id}`).toString('base64url');
}
function decodeCursor(cursor: string) {
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/i.test(id))
    throw invalid('cursor', 'This cursor is not valid. Start from the first page.');
  return { at, id };
}

/**
 * The Padosi team sets up a colony (CON-03): its place in the city → area → colony → block tree,
 * a pin and an optional boundary, and its flats. Then shares the invite link and the poster (CON-04).
 * Every call checks the staff table first (ROLE_FORBIDDEN otherwise).
 */
export class ColonySetupService {
  constructor(private readonly c: Container) {}

  async create(auth: AuthContext, input: CreateInput, ip: string) {
    const id = newId();
    const placeId = newId();
    // Scoped to the new colony too: the units policy lets a transaction insert only its colony's flats.
    return this.asStaff(auth, [id], async (tx) => {
      const warnings = {
        overlaps: [] as { id: string; name: { en: string; hi?: string } }[],
        pin_outside: false,
      };
      if (input.polygon) {
        const check = await repo.checkPolygon(tx, input.polygon, input.location);
        if (!check.valid) throw invalid('polygon', `The boundary is not a valid shape: ${check.reason}.`);
        warnings.pin_outside = !check.inside;
        warnings.overlaps = await repo.overlapping(tx, input.polygon);
      }

      const cityId = await this.place(tx, 'city', null, input.city);
      const parentId = input.area ? await this.place(tx, 'area', cityId, input.area) : cityId;
      if (await repo.sameName(tx, parentId, input.name.en))
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'A colony with this name is already in this area. Open it from the list instead.',
        );

      await repo.insertPlace(tx, {
        id: placeId,
        parentId,
        level: 'neighbourhood',
        name: input.name,
        polygon: input.polygon ?? null,
        point: input.location,
      });
      const code = await repo.insertNeighbourhood(tx, {
        id,
        placeId,
        status: input.status,
        kind: input.kind,
        languages: [...new Set(input.languages)],
        pincode: input.pincode ?? null,
        createdBy: auth.userId,
      });
      const imported = await this.importUnits(tx, id, placeId, input.units);

      await this.audit(tx, auth.userId, 'colony.created', id, ip, { units: imported.units_imported });
      await enqueue(tx, 'colony.created', id, { neighbourhood_id: id, created_by: auth.userId });
      await trackServer(tx, this.c, { name: 'colony_created', userId: auth.userId, nbhdId: id });
      return {
        id,
        invite_code: code,
        invite_url: inviteUrl(this.c.env.INVITE_BASE_URL, code),
        units_imported: imported.units_imported,
        blocks_created: imported.blocks_created,
        warnings,
      };
    });
  }

  async addUnits(auth: AuthContext, id: string, units: UnitInput[], ip: string) {
    return this.asStaff(auth, [id], async (tx) => {
      const placeId = await repo.colonyPlace(tx, id);
      if (!placeId) throw new AppError('NOT_FOUND', 'Colony not found.');
      const result = await this.importUnits(tx, id, placeId, units);
      await this.audit(tx, auth.userId, 'colony.units_imported', id, ip, { units: result.units_imported });
      return result;
    });
  }

  async list(auth: AuthContext, f: { q?: string; status?: ColonyStatus; cursor?: string }) {
    const after = f.cursor ? decodeCursor(f.cursor) : undefined;
    return this.asStaff(auth, [], async (tx) => {
      const rows = await repo.list(tx, { q: f.q, status: f.status, after }, PAGE + 1);
      const page = rows.slice(0, PAGE);
      const last = page.at(-1);
      return {
        data: page.map((r) => this.item(r)),
        next_cursor: rows.length > PAGE && last ? encodeCursor(last.created_at, last.id) : null,
      };
    });
  }

  async detail(auth: AuthContext, id: string) {
    return this.asStaff(auth, [], (tx) => this.read(tx, id));
  }

  /** Cities for the New colony form, with where to centre the map. */
  async cities(auth: AuthContext) {
    const rows = await this.asStaff(auth, [], (tx) => repo.cities(tx));
    return {
      data: rows.map((r) => ({
        id: r.id,
        name: r.name,
        center: r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null,
        colonies: r.colonies,
      })),
    };
  }

  /** Place suggestions for the boundary map. UPSTREAM_UNAVAILABLE: no key, or Ola is down (use OSM search). */
  async places(auth: AuthContext, q: string, near: { lat: number; lng: number } | null) {
    await this.asStaff(auth, [], async () => undefined);
    const apiKey = this.c.env.OLA_MAPS_API_KEY;
    if (!apiKey) throw new AppError('UPSTREAM_UNAVAILABLE', 'Place search is not set up.');
    try {
      const r = await olaAutocomplete(
        { baseUrl: this.c.env.OLA_MAPS_BASE_URL, apiKey, timeoutMs: 5000 },
        q,
        near,
      );
      if (r.predictions > 0 && r.hits.length === 0)
        this.c.log.warn({ predictions: r.predictions }, 'ola maps predictions had no coordinates');
      return { data: r.hits };
    } catch (err) {
      if (!(err instanceof PlacesUnavailable)) throw err;
      this.c.log.warn({ reason: err.message }, 'place search unavailable');
      throw new AppError('UPSTREAM_UNAVAILABLE', 'Place search is not answering.');
    }
  }

  async update(auth: AuthContext, id: string, input: PatchInput, ip: string) {
    return this.asStaff(auth, [], async (tx) => {
      const placeId = await repo.colonyPlace(tx, id);
      if (!placeId) throw new AppError('NOT_FOUND', 'Colony not found.');
      if (input.name) await repo.renamePlace(tx, placeId, input.name);
      if (input.polygon && input.location) {
        const check = await repo.checkPolygon(tx, input.polygon, input.location);
        if (!check.valid) throw invalid('polygon', `The boundary is not a valid shape: ${check.reason}.`);
        await repo.reshapePlace(tx, placeId, input.polygon, input.location);
      }
      await repo.update(tx, id, {
        status: input.status,
        kind: input.kind,
        languages: input.languages ? [...new Set(input.languages)] : undefined,
        pincode: input.pincode,
      });
      await this.audit(tx, auth.userId, 'colony.updated', id, ip, {
        fields: Object.keys(input).filter((k) => input[k as keyof PatchInput] !== undefined),
        ...(input.status ? { status: input.status } : {}),
      });
      return this.read(tx, id);
    });
  }

  /** The A4 poster as PDF bytes. */
  async poster(auth: AuthContext, id: string) {
    const row = await this.asStaff(auth, [], (tx) => repo.get(tx, id, SLA_HOURS));
    if (!row) throw new AppError('NOT_FOUND', 'Colony not found.');
    const pdf = await renderPoster({
      name: row.name,
      area: row.area,
      city: row.city,
      inviteUrl: inviteUrl(this.c.env.INVITE_BASE_URL, row.invite_code),
      code: row.invite_code,
      claimUrl: claimUrl(this.c.env.RWA_WEB_URL),
    });
    return { pdf, fileName: posterFileName(row.name.en) };
  }

  /** Public: what an invite link opens. Only colonies residents can join now. */
  async invite(code: string) {
    const colony = await repo.byInviteCode(this.c.db, code);
    if (!colony) throw new AppError('NOT_FOUND', 'This invite link is not valid.');
    const families = await withTenantTx(this.c.db, { userId: null, nbhdIds: [colony.id] }, (tx) =>
      repo.families(tx, colony.id),
    );
    return {
      neighbourhood_id: colony.id,
      name: colony.name,
      area: colony.area,
      city: colony.city,
      families,
    };
  }

  // ---------------------------------------------------------------- helpers

  private async read(tx: Tx, id: string) {
    const r = await repo.get(tx, id, SLA_HOURS);
    if (!r) throw new AppError('NOT_FOUND', 'Colony not found.');
    const blocks = await repo.blockCounts(tx, r.place_id, id);
    const admins = await repo.admins(tx, id);
    return {
      ...this.item(r),
      languages: r.languages,
      location: r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null,
      has_polygon: r.has_polygon,
      polygon: r.polygon,
      blocks,
      launched_at: iso(r.launched_at),
      created_by: r.created_by ? { id: r.created_by, name: r.created_by_name } : null,
      verified_homes: r.verified_homes,
      pending: r.pending,
      pending_over_sla: r.pending_over_sla,
      rwa_admins: admins,
      joins_from_link: r.joins_from_link,
      invite_code: r.invite_code,
      invite_url: inviteUrl(this.c.env.INVITE_BASE_URL, r.invite_code),
      poster_pdf_url: posterPath(id),
      claim_url: claimUrl(this.c.env.RWA_WEB_URL),
    };
  }

  private item(r: repo.Row) {
    return {
      id: r.id,
      name: r.name,
      area: r.area,
      city: r.city,
      pincode: r.pincode,
      status: r.status,
      kind: r.kind,
      units: r.units,
      residents: r.residents,
      verified: r.verified,
      admins: r.admins,
      open_claims: r.open_claims,
      created_at: iso(r.created_at)!,
    };
  }

  /** The city or area with this name, made if it is new. */
  private async place(
    tx: Tx,
    level: 'city' | 'area',
    parentId: string | null,
    name: { en: string; hi?: string },
  ) {
    const found = await repo.findPlace(tx, level, parentId, name.en);
    if (found) return found;
    const id = newId();
    await repo.insertPlace(tx, { id, parentId, level, name });
    return id;
  }

  /**
   * Adds blocks that are new and the flats that are not there yet. A flat listed twice in the same call is
   * a mistake in the sheet (VALIDATION_FAILED); one already saved is skipped, so a sheet can be sent again.
   */
  private async importUnits(tx: Tx, neighbourhoodId: string, placeId: string, units: UnitInput[]) {
    if (units.length === 0) return { units_imported: 0, blocks_created: 0, skipped: 0 };

    const existing = await repo.unitsOf(tx, neighbourhoodId);
    const withBlocks = units.some((u) => u.block) || existing.some((u) => u.block);
    const seen = new Map<string, number>();
    for (const [i, u] of units.entries()) {
      const block = u.block ?? null;
      if (withBlocks && !block)
        throw invalid(`units.${i}.block`, 'This colony has blocks: give every flat its block.');
      const key = unitKey(u.label, block);
      const first = seen.get(key);
      if (first !== undefined)
        throw invalid(
          `units.${i}.label`,
          `Flat ${u.label}${block ? ` in ${block}` : ''} is listed twice (rows ${first + 1} and ${i + 1}).`,
        );
      seen.set(key, i);
    }

    const blocks = new Map((await repo.blocksOf(tx, placeId)).map((b) => [b.name.en.toLowerCase(), b.id]));
    let blocksCreated = 0;
    for (const u of units) {
      const raw = u.block?.trim().replace(/\s+/g, ' ');
      if (!raw || blocks.has(raw.toLowerCase())) continue;
      const id = newId();
      await repo.insertPlace(tx, { id, parentId: placeId, level: 'block', name: blockName(raw) });
      blocks.set(raw.toLowerCase(), id);
      blocksCreated++;
    }

    const have = new Set(existing.map((u) => unitKey(u.label, u.block)));
    const labels = new Map(existing.map((u) => [u.label.toUpperCase(), u.block]));
    const rows: { id: string; blockId: string | null; label: string; type: string }[] = [];
    for (const [i, u] of units.entries()) {
      const block = u.block?.trim().replace(/\s+/g, ' ') ?? null;
      if (have.has(unitKey(u.label, block))) continue;
      const label = unitLabel(u.label, block);
      const clash = labels.get(label.toUpperCase());
      if (clash !== undefined)
        throw invalid(
          `units.${i}.block`,
          `${block ?? 'This flat'} and ${clash ?? 'another flat'} would both save flat ${label}. Rename one block.`,
        );
      labels.set(label.toUpperCase(), block);
      rows.push({
        id: newId(),
        blockId: block ? blocks.get(block.toLowerCase())! : null,
        label,
        type: u.type,
      });
    }

    const imported = await repo.insertUnits(tx, neighbourhoodId, rows);
    return { units_imported: imported, blocks_created: blocksCreated, skipped: units.length - imported };
  }

  private asStaff<T>(auth: AuthContext, nbhdIds: string[], fn: (tx: Tx) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds }, async (tx) => {
      await enterStaffMode(tx, auth);
      return fn(tx);
    });
  }

  private async audit(
    tx: Tx,
    actorId: string,
    action: string,
    neighbourhoodId: string,
    ip: string,
    meta: Record<string, unknown>,
  ) {
    await tx.insert(auditLog).values({
      id: newId(),
      actorId,
      actorType: 'user',
      action,
      targetType: 'neighbourhood',
      targetId: neighbourhoodId,
      ip,
      after: meta,
    });
  }
}
