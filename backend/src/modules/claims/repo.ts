import { sql } from 'drizzle-orm';
import type { Tx } from '@/platform/db/client.js';
import type { PostFile } from '@/platform/db/schema.js';
import type { ClaimStatus, Position } from './schemas.js';

type LocalText = { en: string; hi?: string };

export type Home = { id: string; status: 'pending' | 'verified'; admin_roles: string[] };

/** The user's open home in the colony; a verified one first. */
export async function homeIn(tx: Tx, userId: string, neighbourhoodId: string): Promise<Home | null> {
  const r = await tx.execute<Home>(sql`
    SELECT id, status, admin_roles FROM memberships
    WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId} AND status IN ('pending', 'verified')
    ORDER BY (status = 'verified') DESC, created_at
    LIMIT 1`);
  return r.rows[0] ?? null;
}

export async function hasOpenClaim(tx: Tx, userId: string, neighbourhoodId: string) {
  const r = await tx.execute(sql`
    SELECT 1 FROM rwa_claims
    WHERE user_id = ${userId} AND neighbourhood_id = ${neighbourhoodId} AND status = 'pending_ops'`);
  return r.rows.length > 0;
}

export async function insert(
  tx: Tx,
  v: {
    id: string;
    neighbourhoodId: string;
    userId: string;
    membershipId: string;
    position: Position;
    proof: PostFile[];
    phonesEnc: string[];
  },
) {
  await tx.execute(sql`
    INSERT INTO rwa_claims (id, neighbourhood_id, user_id, membership_id, position, proof, member_phones_enc)
    VALUES (${v.id}, ${v.neighbourhoodId}, ${v.userId}, ${v.membershipId}, ${v.position},
      ${JSON.stringify(v.proof)}::jsonb, ${JSON.stringify(v.phonesEnc)}::jsonb)`);
}

export type MyClaimRow = {
  id: string;
  neighbourhood_id: string;
  colony: LocalText;
  position: Position;
  status: ClaimStatus;
  reason: string | null;
  created_at: string;
  decided_at: string | null;
};

export async function mine(tx: Tx, userId: string) {
  const r = await tx.execute<MyClaimRow>(sql`
    SELECT c.id, c.neighbourhood_id, p.name AS colony, c.position, c.status, c.reason, c.created_at, c.decided_at
    FROM rwa_claims c
    JOIN neighbourhoods n ON n.id = c.neighbourhood_id
    JOIN places p ON p.id = n.place_id
    WHERE c.user_id = ${userId}
    ORDER BY c.created_at DESC
    LIMIT 20`);
  return r.rows;
}

export type ClaimRow = {
  id: string;
  neighbourhood_id: string;
  colony: LocalText;
  user_id: string;
  membership_id: string;
  name: string | null;
  phone_enc: Buffer;
  unit_label: string | null;
  block: LocalText | null;
  home_status: 'pending' | 'verified' | 'rejected' | 'ended';
  position: Position;
  status: ClaimStatus;
  proof: PostFile[];
  member_phones_enc: string[];
  reason: string | null;
  created_at: string;
  decided_at: string | null;
  other_claims: number;
  current_admins: number;
};

const ROW = sql`
  SELECT c.id, c.neighbourhood_id, cp.name AS colony, c.user_id, c.membership_id, u.name, u.phone_enc,
    un.label AS unit_label, bp.name AS block, m.status AS home_status, c.position, c.status, c.proof,
    c.member_phones_enc, c.reason, c.created_at, c.decided_at,
    (SELECT count(*)::int FROM rwa_claims o
      WHERE o.neighbourhood_id = c.neighbourhood_id AND o.status = 'pending_ops' AND o.id <> c.id) AS other_claims,
    (SELECT count(*)::int FROM memberships a
      WHERE a.neighbourhood_id = c.neighbourhood_id AND a.status = 'verified' AND a.admin_roles <> '{}') AS current_admins
  FROM rwa_claims c
  JOIN users u ON u.id = c.user_id
  JOIN memberships m ON m.id = c.membership_id
  LEFT JOIN units un ON un.id = m.unit_id
  LEFT JOIN places bp ON bp.id = un.block_place_id
  JOIN neighbourhoods n ON n.id = c.neighbourhood_id
  JOIN places cp ON cp.id = n.place_id`;

/** Staff mode. Oldest first for open claims (first come, first reviewed), newest first for decided ones. */
export async function queue(
  tx: Tx,
  status: ClaimStatus,
  after: { at: string; id: string } | undefined,
  limit: number,
) {
  const asc = status === 'pending_ops';
  const r = await tx.execute<ClaimRow>(sql`
    ${ROW}
    WHERE c.status = ${status}
      ${
        after
          ? asc
            ? sql`AND (c.created_at, c.id) > (${after.at}::timestamptz, ${after.id}::uuid)`
            : sql`AND (c.created_at, c.id) < (${after.at}::timestamptz, ${after.id}::uuid)`
          : sql``
      }
    ORDER BY c.created_at ${asc ? sql`ASC` : sql`DESC`}, c.id ${asc ? sql`ASC` : sql`DESC`}
    LIMIT ${limit}`);
  return r.rows;
}

export async function get(tx: Tx, id: string, lock = false) {
  const r = await tx.execute<ClaimRow>(sql`${ROW} WHERE c.id = ${id} ${lock ? sql`FOR UPDATE OF c` : sql``}`);
  return r.rows[0] ?? null;
}

export async function others(tx: Tx, neighbourhoodId: string, exceptId: string) {
  const r = await tx.execute<{ id: string; name: string | null; position: Position; created_at: string }>(sql`
    SELECT c.id, u.name, c.position, c.created_at FROM rwa_claims c JOIN users u ON u.id = c.user_id
    WHERE c.neighbourhood_id = ${neighbourhoodId} AND c.status = 'pending_ops' AND c.id <> ${exceptId}
    ORDER BY c.created_at`);
  return r.rows;
}

export async function decide(
  tx: Tx,
  id: string,
  v: { status: 'approved' | 'rejected'; reason: string | null; reviewerId: string },
) {
  await tx.execute(sql`
    UPDATE rwa_claims SET status = ${v.status}, reason = ${v.reason}, reviewer_id = ${v.reviewerId},
      decided_at = now()
    WHERE id = ${id}`);
}

/** Approved: the home is verified (if it was waiting) and gets the committee position. */
export async function makeAdmin(tx: Tx, membershipId: string, position: Position) {
  const r = await tx.execute(sql`
    UPDATE memberships SET
      status = 'verified',
      verification_method = coalesce(verification_method, 'founding'),
      verified_at = coalesce(verified_at, now()),
      admin_roles = CASE WHEN ${position} = ANY (admin_roles) THEN admin_roles
                         ELSE array_append(admin_roles, ${position}::text) END
    WHERE id = ${membershipId} AND status IN ('pending', 'verified')`);
  return (r.rowCount ?? 0) > 0;
}
