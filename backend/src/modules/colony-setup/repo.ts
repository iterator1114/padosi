import { sql } from 'drizzle-orm';
import type { DbOrTx, Tx } from '@/platform/db/client.js';
import type { ColonyStatus, PolygonInput } from './schemas.js';

type LocalText = { en: string; hi?: string };
type Level = 'city' | 'area' | 'neighbourhood' | 'block';

/** A city, or an area under its city, with this English name (any case). */
export async function findPlace(tx: Tx, level: Level, parentId: string | null, nameEn: string) {
  const r = await tx.execute<{ id: string }>(sql`
    SELECT id FROM places
    WHERE level = ${level} AND lower(name->>'en') = lower(${nameEn})
      AND parent_id IS NOT DISTINCT FROM ${parentId}::uuid
    ORDER BY created_at LIMIT 1`);
  return r.rows[0]?.id ?? null;
}

export async function insertPlace(
  tx: Tx,
  p: {
    id: string;
    parentId: string | null;
    level: Level;
    name: LocalText;
    polygon?: PolygonInput | null;
    point?: { lat: number; lng: number } | null;
  },
) {
  await tx.execute(sql`
    INSERT INTO places (id, country_code, parent_id, level, name, geom, centroid)
    VALUES (${p.id}, 'IN', ${p.parentId}, ${p.level}, ${JSON.stringify(p.name)}::jsonb,
      ${p.polygon ? sql`ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(p.polygon)}), 4326))` : null},
      ${p.point ? sql`ST_SetSRID(ST_MakePoint(${p.point.lng}, ${p.point.lat}), 4326)` : null})`);
}

/** Checks a polygon without saving it: valid shape, and whether the pin is inside. */
export async function checkPolygon(tx: Tx, polygon: PolygonInput, point: { lat: number; lng: number }) {
  const r = await tx.execute<{ valid: boolean; reason: string; inside: boolean }>(sql`
    WITH g AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(polygon)}), 4326) AS geom)
    SELECT ST_IsValid(geom) AS valid, ST_IsValidReason(geom) AS reason,
      ST_Covers(geom, ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)) AS inside
    FROM g`);
  return r.rows[0]!;
}

/** Other colonies whose boundary overlaps (more than touching) this one. */
export async function overlapping(tx: Tx, polygon: PolygonInput) {
  const r = await tx.execute<{ id: string; name: LocalText }>(sql`
    SELECT n.id, p.name FROM neighbourhoods n JOIN places p ON p.id = n.place_id
    WHERE p.geom IS NOT NULL
      AND ST_Intersects(p.geom, ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(polygon)}), 4326))
      AND NOT ST_Touches(p.geom, ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(polygon)}), 4326))
    LIMIT 10`);
  return r.rows;
}

/** A colony with this English name under the same area (or city). */
export async function sameName(tx: Tx, parentId: string, nameEn: string) {
  const r = await tx.execute<{ id: string }>(sql`
    SELECT n.id FROM neighbourhoods n JOIN places p ON p.id = n.place_id
    WHERE p.parent_id = ${parentId} AND lower(p.name->>'en') = lower(${nameEn}) LIMIT 1`);
  return r.rows[0]?.id ?? null;
}

export async function insertNeighbourhood(
  tx: Tx,
  n: {
    id: string;
    placeId: string;
    status: ColonyStatus;
    kind: 'gated' | 'open';
    languages: string[];
    pincode: string | null;
    createdBy: string;
  },
) {
  const r = await tx.execute<{ invite_code: string }>(sql`
    INSERT INTO neighbourhoods (id, place_id, status, kind, languages, pincode, created_by, launched_at)
    VALUES (${n.id}, ${n.placeId}, ${n.status}, ${n.kind}, ${sql.param(n.languages)}::text[], ${n.pincode},
      ${n.createdBy},
      ${n.status === 'setup' ? null : sql`now()`})
    RETURNING invite_code`);
  return r.rows[0]!.invite_code;
}

export async function colonyPlace(tx: Tx, id: string) {
  const r = await tx.execute<{ place_id: string }>(sql`SELECT place_id FROM neighbourhoods WHERE id = ${id}`);
  return r.rows[0]?.place_id ?? null;
}

export async function blocksOf(tx: Tx, colonyPlaceId: string) {
  const r = await tx.execute<{ id: string; name: LocalText }>(sql`
    SELECT id, name FROM places WHERE parent_id = ${colonyPlaceId} AND level = 'block'`);
  return r.rows;
}

/** RLS: the transaction must be scoped to this colony (units policy). */
export async function unitsOf(tx: Tx, neighbourhoodId: string) {
  const r = await tx.execute<{ label: string; block: string | null }>(sql`
    SELECT u.label, b.name->>'en' AS block FROM units u LEFT JOIN places b ON b.id = u.block_place_id
    WHERE u.neighbourhood_id = ${neighbourhoodId}`);
  return r.rows;
}

/** One statement for the whole list. RLS: scoped to this colony. */
export async function insertUnits(
  tx: Tx,
  neighbourhoodId: string,
  rows: { id: string; blockId: string | null; label: string; type: string }[],
) {
  if (rows.length === 0) return 0;
  const r = await tx.execute(sql`
    INSERT INTO units (id, neighbourhood_id, block_place_id, label, type)
    SELECT id, ${neighbourhoodId}::uuid, block_id, label, type
    FROM unnest(${sql.param(rows.map((x) => x.id))}::uuid[], ${sql.param(rows.map((x) => x.blockId))}::uuid[],
      ${sql.param(rows.map((x) => x.label))}::text[], ${sql.param(rows.map((x) => x.type))}::text[])
      AS t(id, block_id, label, type)
    ON CONFLICT (neighbourhood_id, label) DO NOTHING`);
  return r.rowCount ?? 0;
}

export type Row = {
  id: string;
  name: LocalText;
  area: LocalText | null;
  city: LocalText | null;
  pincode: string | null;
  status: ColonyStatus;
  kind: 'gated' | 'open';
  units: number;
  residents: number;
  verified: number;
  admins: number;
  open_claims: number;
  created_at: string;
};

const ROW = sql`
  SELECT n.id, p.name,
    CASE WHEN a.level = 'area' THEN a.name END AS area,
    CASE WHEN a.level = 'city' THEN a.name ELSE c.name END AS city,
    n.pincode, n.status, n.kind, n.created_at,
    (SELECT count(*)::int FROM units u WHERE u.neighbourhood_id = n.id) AS units,
    (SELECT count(*)::int FROM memberships m
      WHERE m.neighbourhood_id = n.id AND m.status IN ('pending', 'verified')) AS residents,
    (SELECT count(*)::int FROM memberships m
      WHERE m.neighbourhood_id = n.id AND m.status = 'verified') AS verified,
    (SELECT count(*)::int FROM memberships m
      WHERE m.neighbourhood_id = n.id AND m.status = 'verified' AND cardinality(m.admin_roles) > 0) AS admins,
    (SELECT count(*)::int FROM rwa_claims rc
      WHERE rc.neighbourhood_id = n.id AND rc.status = 'pending_ops') AS open_claims
  FROM neighbourhoods n
  JOIN places p ON p.id = n.place_id
  LEFT JOIN places a ON a.id = p.parent_id
  LEFT JOIN places c ON c.id = a.parent_id`;

/** Newest first. Staff mode (memberships and claims of every colony). */
export async function list(
  tx: Tx,
  f: { q?: string; status?: ColonyStatus; after?: { at: string; id: string } },
  limit: number,
) {
  const words = (f.q ?? '').split(/\s+/).filter(Boolean);
  const haystack = sql`concat_ws(' ', p.name->>'en', p.name->>'hi', a.name->>'en', a.name->>'hi', c.name->>'en', c.name->>'hi', n.pincode)`;
  const r = await tx.execute<Row>(sql`${ROW}
    WHERE true
      ${f.status ? sql`AND n.status = ${f.status}` : sql``}
      ${sql.join(
        words.map((w) => sql`AND ${haystack} ILIKE ${`%${w.replace(/[\\%_]/g, '\\$&')}%`}`),
        sql` `,
      )}
      ${f.after ? sql`AND (n.created_at, n.id) < (${f.after.at}::timestamptz, ${f.after.id}::uuid)` : sql``}
    ORDER BY n.created_at DESC, n.id DESC
    LIMIT ${limit}`);
  return r.rows;
}

export type DetailRow = Row & {
  languages: ('en' | 'hi')[];
  invite_code: string;
  launched_at: string | null;
  lat: number | null;
  lng: number | null;
  has_polygon: boolean;
  polygon: { type: 'MultiPolygon'; coordinates: number[][][][] } | null;
  place_id: string;
  created_by: string | null;
  created_by_name: string | null;
  verified_homes: number;
  pending: number;
  pending_over_sla: number;
  joins_from_link: number;
};

/** Staff mode. `slaHours`: a request waiting longer counts in `pending_over_sla`. */
export async function get(tx: Tx, id: string, slaHours: number) {
  const r = await tx.execute<DetailRow>(sql`
    SELECT x.*, n.languages, n.invite_code, n.launched_at, n.place_id,
      ST_Y(p.centroid) AS lat, ST_X(p.centroid) AS lng, p.geom IS NOT NULL AS has_polygon,
      ST_AsGeoJSON(p.geom, 7)::json AS polygon,
      n.created_by, cb.name AS created_by_name,
      (SELECT count(DISTINCT m.unit_id)::int FROM memberships m
        WHERE m.neighbourhood_id = n.id AND m.status = 'verified') AS verified_homes,
      (SELECT count(*)::int FROM memberships m
        WHERE m.neighbourhood_id = n.id AND m.status = 'pending') AS pending,
      (SELECT count(*)::int FROM memberships m
        WHERE m.neighbourhood_id = n.id AND m.status = 'pending'
          AND m.created_at < now() - make_interval(hours => ${slaHours})) AS pending_over_sla,
      (SELECT count(*)::int FROM memberships m
        WHERE m.neighbourhood_id = n.id AND m.joined_via = n.invite_code
          AND m.status IN ('pending', 'verified')) AS joins_from_link
    FROM (${ROW} WHERE n.id = ${id}) x
    JOIN neighbourhoods n ON n.id = x.id JOIN places p ON p.id = n.place_id
    LEFT JOIN users cb ON cb.id = n.created_by`);
  return r.rows[0] ?? null;
}

/** Verified residents with an RWA admin role, longest-serving first. Staff mode. */
export async function admins(tx: Tx, neighbourhoodId: string) {
  const r = await tx.execute<{ user_id: string; name: string | null; roles: string[] }>(sql`
    SELECT m.user_id, u.name, m.admin_roles AS roles
    FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.neighbourhood_id = ${neighbourhoodId} AND m.status = 'verified'
      AND cardinality(m.admin_roles) > 0
    ORDER BY m.verified_at NULLS LAST, m.created_at`);
  return r.rows;
}

/** Cities with how many colonies, and the middle of their colony pins. */
export async function cities(tx: Tx) {
  const r = await tx.execute<{
    id: string;
    name: LocalText;
    lat: number | null;
    lng: number | null;
    colonies: number;
  }>(sql`
    WITH col AS (
      SELECT coalesce(c.id, a.id) AS city_id, p.centroid
      FROM neighbourhoods n JOIN places p ON p.id = n.place_id
      JOIN places a ON a.id = p.parent_id
      LEFT JOIN places c ON c.id = a.parent_id AND a.level = 'area'
    )
    SELECT ci.id, ci.name,
      ST_Y(ST_Centroid(ST_Collect(col.centroid))) AS lat,
      ST_X(ST_Centroid(ST_Collect(col.centroid))) AS lng,
      count(col.city_id)::int AS colonies
    FROM places ci LEFT JOIN col ON col.city_id = ci.id
    WHERE ci.level = 'city'
    GROUP BY ci.id, ci.name
    ORDER BY ci.name->>'en'`);
  return r.rows;
}

/** Units per block, for the detail page. Staff mode. */
export async function blockCounts(tx: Tx, colonyPlaceId: string, neighbourhoodId: string) {
  const r = await tx.execute<{ id: string; name: LocalText; units: number }>(sql`
    SELECT b.id, b.name,
      (SELECT count(*)::int FROM units u WHERE u.neighbourhood_id = ${neighbourhoodId}
        AND u.block_place_id = b.id) AS units
    FROM places b WHERE b.parent_id = ${colonyPlaceId} AND b.level = 'block'
    ORDER BY b.name->>'en'`);
  return r.rows;
}

export async function update(
  tx: Tx,
  id: string,
  p: { status?: ColonyStatus; kind?: 'gated' | 'open'; languages?: string[]; pincode?: string | null },
) {
  const r = await tx.execute(sql`
    UPDATE neighbourhoods SET
      ${p.pincode !== undefined ? sql`pincode = ${p.pincode},` : sql``}
      status = coalesce(${p.status ?? null}, status),
      kind = coalesce(${p.kind ?? null}, kind),
      languages = coalesce(${p.languages ? sql.param(p.languages) : null}::text[], languages),
      launched_at = CASE WHEN coalesce(${p.status ?? null}, status) IN ('pilot', 'live')
        THEN coalesce(launched_at, now()) ELSE launched_at END
    WHERE id = ${id}`);
  return (r.rowCount ?? 0) > 0;
}

/** New boundary and pin of the colony's place. */
export async function reshapePlace(
  tx: Tx,
  placeId: string,
  polygon: PolygonInput,
  point: { lat: number; lng: number },
) {
  await tx.execute(sql`
    UPDATE places SET
      geom = ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(polygon)}), 4326)),
      centroid = ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)
    WHERE id = ${placeId}`);
}

export async function renamePlace(tx: Tx, placeId: string, name: LocalText) {
  await tx.execute(sql`UPDATE places SET name = ${JSON.stringify(name)}::jsonb WHERE id = ${placeId}`);
}

/** The colony an invite code opens, if residents can join it now. */
export async function byInviteCode(db: DbOrTx, code: string) {
  const r = await db.execute<{
    id: string;
    name: LocalText;
    area: LocalText | null;
    city: LocalText | null;
  }>(sql`
    SELECT n.id, p.name,
      CASE WHEN a.level = 'area' THEN a.name END AS area,
      CASE WHEN a.level = 'city' THEN a.name ELSE c.name END AS city
    FROM neighbourhoods n
    JOIN places p ON p.id = n.place_id
    LEFT JOIN places a ON a.id = p.parent_id
    LEFT JOIN places c ON c.id = a.parent_id
    WHERE n.invite_code = upper(${code}) AND n.status IN ('pilot', 'live')`);
  return r.rows[0] ?? null;
}

/** Homes with a verified resident. RLS: scoped to this colony. */
export async function families(tx: Tx, neighbourhoodId: string) {
  const r = await tx.execute<{ n: number }>(sql`
    SELECT count(DISTINCT unit_id)::int AS n FROM memberships
    WHERE neighbourhood_id = ${neighbourhoodId} AND status = 'verified'`);
  return r.rows[0]?.n ?? 0;
}
