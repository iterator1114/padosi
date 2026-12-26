import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, lt, ne, notInArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '@/platform/db/client.js';
import {
  memberships,
  neighbourhoods,
  places,
  units,
  users,
  verificationDocuments,
  vouchRequests,
  type DocumentStatus,
  type VerificationPath,
  type VouchStatus,
} from '@/platform/db/schema.js';

const block = alias(places, 'block');

/** Name, flat and block of a membership, for the screens. */
const person = {
  id: memberships.id,
  userId: memberships.userId,
  neighbourhoodId: memberships.neighbourhoodId,
  unitId: memberships.unitId,
  role: memberships.role,
  status: memberships.status,
  createdAt: memberships.createdAt,
  name: users.name,
  unitLabel: units.label,
  block: block.name,
};

/** The user's latest join request in any state but cancelled. RLS: needs app.user_id. */
export async function latestMembership(tx: Tx, userId: string) {
  const [row] = await tx
    .select({
      id: memberships.id,
      neighbourhoodId: memberships.neighbourhoodId,
      unitId: memberships.unitId,
      status: memberships.status,
      requestedMethod: memberships.requestedMethod,
      verificationMethod: memberships.verificationMethod,
      decisionReason: memberships.decisionReason,
      verifiedAt: memberships.verifiedAt,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), ne(memberships.status, 'ended')))
    .orderBy(sql`${memberships.createdAt} desc`)
    .limit(1);
  return row;
}

/** The user's own pending request, locked. RLS: needs app.user_id. */
export async function lockOwnPending(tx: Tx, userId: string, id: string) {
  const [row] = await tx
    .select({
      id: memberships.id,
      status: memberships.status,
      neighbourhoodId: memberships.neighbourhoodId,
      requestedMethod: memberships.requestedMethod,
    })
    .from(memberships)
    .where(and(eq(memberships.id, id), eq(memberships.userId, userId)))
    .for('update');
  return row;
}

export async function setRequestedMethod(tx: Tx, id: string, method: VerificationPath): Promise<void> {
  await tx.update(memberships).set({ requestedMethod: method }).where(eq(memberships.id, id));
}

/** True when a verified member of the colony is an RWA admin. RLS: scope to the colony. */
export async function hasRwaAdmin(tx: Tx, neighbourhoodId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.neighbourhoodId, neighbourhoodId),
        eq(memberships.status, 'verified'),
        sql`cardinality(${memberships.adminRoles}) > 0`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Users who run the colony's RWA dashboard (verified members with a committee role). */
export async function rwaAdminUserIds(tx: Tx, neighbourhoodId: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.neighbourhoodId, neighbourhoodId),
        eq(memberships.status, 'verified'),
        sql`cardinality(${memberships.adminRoles}) > 0`,
      ),
    );
  return rows.map((r) => r.userId);
}

/** Vouches asked for or given on one request, with the neighbour's name. */
export function vouchesFor(tx: Tx, membershipId: string) {
  return tx
    .select({
      id: vouchRequests.id,
      status: vouchRequests.status,
      voucherUnitId: vouchRequests.voucherUnitId,
      name: users.name,
      createdAt: vouchRequests.createdAt,
    })
    .from(vouchRequests)
    .innerJoin(users, eq(users.id, vouchRequests.voucherUserId))
    .where(eq(vouchRequests.membershipId, membershipId))
    .orderBy(asc(vouchRequests.createdAt));
}

export interface VoucherFilter {
  neighbourhoodId: string;
  /** The requester: never their own home or themselves. */
  requesterUserId: string;
  requesterUnitId: string | null;
  /** Verified before this moment (BR-02: 30 days). */
  verifiedBefore: Date;
  /** Vouches counted from this moment for the monthly limit. */
  monthStart: Date;
  maxPerMonth: number;
}

/** Neighbours who may vouch now. RLS: scope to the colony. */
export function eligibleVouchers(
  tx: Tx,
  f: VoucherFilter,
  opts: { q?: string; ids?: string[]; limit: number },
) {
  const given = tx
    .select({ voucher: vouchRequests.voucherUserId })
    .from(vouchRequests)
    .where(and(eq(vouchRequests.status, 'vouched'), gt(vouchRequests.decidedAt, f.monthStart)))
    .groupBy(vouchRequests.voucherUserId)
    .having(sql`count(*) >= ${f.maxPerMonth}`);
  const q = opts.q?.replace(/[\\%_]/g, '\\$&');

  return tx
    .select({
      id: memberships.id,
      userId: memberships.userId,
      unitId: memberships.unitId,
      name: users.name,
      block: block.name,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .leftJoin(block, eq(block.id, units.blockPlaceId))
    .where(
      and(
        eq(memberships.neighbourhoodId, f.neighbourhoodId),
        eq(memberships.status, 'verified'),
        lt(memberships.verifiedAt, f.verifiedBefore),
        ne(memberships.userId, f.requesterUserId),
        f.requesterUnitId
          ? or(sql`${memberships.unitId} is null`, ne(memberships.unitId, f.requesterUnitId))
          : undefined,
        eq(users.status, 'active'),
        notInArray(memberships.userId, given),
        opts.ids ? inArray(memberships.id, opts.ids) : undefined,
        q
          ? or(
              ilike(users.name, `%${q}%`),
              sql`concat_ws(' ', ${block.name}->>'en', ${block.name}->>'hi') ilike ${`%${q}%`}`,
            )
          : undefined,
      ),
    )
    .orderBy(sql`${users.name} nulls last`, memberships.id)
    .limit(opts.limit);
}

export function countSent(tx: Tx, membershipId: string) {
  return tx
    .select({ n: sql<number>`count(*)::int` })
    .from(vouchRequests)
    .where(and(eq(vouchRequests.membershipId, membershipId), eq(vouchRequests.status, 'sent')))
    .then((r) => r[0]?.n ?? 0);
}

export async function insertVouchRequest(tx: Tx, v: typeof vouchRequests.$inferInsert): Promise<void> {
  await tx.insert(vouchRequests).values(v).onConflictDoNothing();
}

/** The voucher's own verified home in that colony. RLS: needs app.user_id. */
export async function verifiedHome(tx: Tx, userId: string, neighbourhoodId: string) {
  const [row] = await tx
    .select({ id: memberships.id, unitId: memberships.unitId, verifiedAt: memberships.verifiedAt })
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.neighbourhoodId, neighbourhoodId),
        eq(memberships.status, 'verified'),
      ),
    )
    .limit(1);
  return row;
}

/** Any membership with name, flat and block. RLS decides who may read it. */
export async function personById(tx: Tx, id: string, opts: { lock?: boolean } = {}) {
  if (opts.lock)
    await tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.id, id)).for('update');
  const [row] = await tx
    .select(person)
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .leftJoin(block, eq(block.id, units.blockPlaceId))
    .where(eq(memberships.id, id))
    .limit(1);
  return row;
}

export function vouchesGivenSince(tx: Tx, voucherUserId: string, since: Date) {
  return tx
    .select({ n: sql<number>`count(*)::int` })
    .from(vouchRequests)
    .where(
      and(
        eq(vouchRequests.voucherUserId, voucherUserId),
        eq(vouchRequests.status, 'vouched'),
        gt(vouchRequests.decidedAt, since),
      ),
    )
    .then((r) => r[0]?.n ?? 0);
}

export async function myAnswer(tx: Tx, membershipId: string, voucherUserId: string) {
  const [row] = await tx
    .select({ status: vouchRequests.status })
    .from(vouchRequests)
    .where(and(eq(vouchRequests.membershipId, membershipId), eq(vouchRequests.voucherUserId, voucherUserId)))
    .limit(1);
  return row?.status;
}

/** Records yes or no. A neighbour who answered may change it while the request is still pending. */
export async function answerVouch(tx: Tx, v: typeof vouchRequests.$inferInsert & { status: VouchStatus }) {
  await tx
    .insert(vouchRequests)
    .values(v)
    .onConflictDoUpdate({
      target: [vouchRequests.membershipId, vouchRequests.voucherUserId],
      set: { status: v.status, decidedAt: v.decidedAt, voucherUnitId: v.voucherUnitId },
      setWhere: ne(vouchRequests.status, 'expired'),
    });
}

/** Vouches from different homes. */
export function vouchedHomes(tx: Tx, membershipId: string) {
  return tx
    .select({ n: sql<number>`count(distinct ${vouchRequests.voucherUnitId})::int` })
    .from(vouchRequests)
    .where(
      and(
        eq(vouchRequests.membershipId, membershipId),
        eq(vouchRequests.status, 'vouched'),
        isNotNull(vouchRequests.voucherUnitId),
      ),
    )
    .then((r) => r[0]?.n ?? 0);
}

/** Requests sent to this neighbour that still wait for an answer. */
export function incomingRequests(tx: Tx, voucherUserId: string) {
  return tx
    .select({ ...person, askedAt: vouchRequests.createdAt })
    .from(vouchRequests)
    .innerJoin(memberships, eq(memberships.id, vouchRequests.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .leftJoin(block, eq(block.id, units.blockPlaceId))
    .where(
      and(
        eq(vouchRequests.voucherUserId, voucherUserId),
        eq(vouchRequests.status, 'sent'),
        eq(memberships.status, 'pending'),
      ),
    )
    .orderBy(asc(vouchRequests.createdAt))
    .limit(50);
}

/** Pending → verified. Returns false if it was no longer pending. */
export async function markVerified(
  tx: Tx,
  id: string,
  method: VerificationPath,
  decidedBy: string | null,
): Promise<boolean> {
  const rows = await tx
    .update(memberships)
    .set({ status: 'verified', verificationMethod: method, verifiedAt: new Date(), decidedBy })
    .where(and(eq(memberships.id, id), eq(memberships.status, 'pending')))
    .returning({ id: memberships.id });
  return rows.length === 1;
}

export async function markRejected(tx: Tx, id: string, decidedBy: string, reason: string): Promise<boolean> {
  const rows = await tx
    .update(memberships)
    .set({ status: 'rejected', decidedBy, decisionReason: reason, endedAt: new Date() })
    .where(and(eq(memberships.id, id), eq(memberships.status, 'pending')))
    .returning({ id: memberships.id });
  return rows.length === 1;
}

/** Closes open vouch requests once the request is decided. */
export async function closeVouches(tx: Tx, membershipId: string): Promise<void> {
  await tx
    .update(vouchRequests)
    .set({ status: 'expired', decidedAt: new Date() })
    .where(and(eq(vouchRequests.membershipId, membershipId), eq(vouchRequests.status, 'sent')));
}

export interface MemberFilter {
  status: 'pending' | 'verified';
  /** Name or flat, as typed. */
  q?: string;
  /** A full phone number typed in search, already hashed. */
  phoneHash?: Buffer;
  role?: 'owner' | 'tenant' | 'family';
  blockId?: string;
}

const decider = alias(users, 'decider');

/** The document waiting for review (at most one per request), for the Proof column. */
const openDoc = alias(verificationDocuments, 'open_doc');
const openDocJoin = and(eq(openDoc.membershipId, memberships.id), eq(openDoc.status, 'submitted'));

const vouchCount = sql<number>`(select count(distinct v.voucher_unit_id)::int from vouch_requests v
  where v.membership_id = ${memberships.id} and v.status = 'vouched')`;

function memberWhere(neighbourhoodId: string, f: MemberFilter) {
  const q = f.q?.replace(/[\\%_]/g, '\\$&');
  return and(
    eq(memberships.neighbourhoodId, neighbourhoodId),
    eq(memberships.status, f.status),
    f.role ? eq(memberships.role, f.role) : undefined,
    f.blockId ? eq(units.blockPlaceId, f.blockId) : undefined,
    f.phoneHash
      ? eq(users.phoneHash, f.phoneHash)
      : q
        ? or(ilike(users.name, `%${q}%`), ilike(units.label, `%${q}%`))
        : undefined,
  );
}

/** RWA-04 / RWA-05 list, oldest first. RLS: scope to the colony. */
export function listMembers(
  tx: Tx,
  neighbourhoodId: string,
  f: MemberFilter,
  after: string | undefined,
  limit: number,
) {
  return tx
    .select({
      ...person,
      phoneEnc: users.phoneEnc,
      verifiedAt: memberships.verifiedAt,
      requestedMethod: memberships.requestedMethod,
      vouchCount,
      documentId: openDoc.id,
      documentType: openDoc.docType,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .leftJoin(block, eq(block.id, units.blockPlaceId))
    .leftJoin(openDoc, openDocJoin)
    .where(and(memberWhere(neighbourhoodId, f), after ? gt(memberships.id, after) : undefined))
    .orderBy(asc(memberships.id))
    .limit(limit);
}

/** How many rows the same filter matches, for "12 residents waiting". */
export async function countMembers(tx: Tx, neighbourhoodId: string, f: MemberFilter): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .where(memberWhere(neighbourhoodId, f));
  return row?.n ?? 0;
}

/** Pending requests in total and those waiting longer than `olderThan`. RLS: scope to the colony. */
export async function pendingStats(tx: Tx, neighbourhoodId: string, olderThan: Date) {
  const [row] = await tx
    .select({
      pending: sql<number>`count(*)::int`,
      waitingLong: sql<number>`(count(*) filter (where ${memberships.createdAt} < ${olderThan}))::int`,
    })
    .from(memberships)
    .where(and(eq(memberships.neighbourhoodId, neighbourhoodId), eq(memberships.status, 'pending')));
  return row ?? { pending: 0, waitingLong: 0 };
}

/** One member for the side panel. RLS: scope to the colony. */
export async function memberDetail(tx: Tx, neighbourhoodId: string, id: string) {
  const [row] = await tx
    .select({
      ...person,
      phoneEnc: users.phoneEnc,
      adminRoles: memberships.adminRoles,
      verifiedAt: memberships.verifiedAt,
      verificationMethod: memberships.verificationMethod,
      requestedMethod: memberships.requestedMethod,
      decisionReason: memberships.decisionReason,
      decidedByName: decider.name,
      unitId: memberships.unitId,
      vouchCount,
      documentId: openDoc.id,
      documentType: openDoc.docType,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .leftJoin(block, eq(block.id, units.blockPlaceId))
    .leftJoin(decider, eq(decider.id, memberships.decidedBy))
    .leftJoin(openDoc, openDocJoin)
    .where(and(eq(memberships.id, id), eq(memberships.neighbourhoodId, neighbourhoodId)))
    .limit(1);
  return row;
}

/** Locks the given requests of this colony. RLS: scope to the colony. */
export function lockMany(tx: Tx, neighbourhoodId: string, ids: string[]) {
  return tx
    .select({ id: memberships.id, userId: memberships.userId, status: memberships.status })
    .from(memberships)
    .where(and(eq(memberships.neighbourhoodId, neighbourhoodId), inArray(memberships.id, ids)))
    .orderBy(asc(memberships.id))
    .for('update');
}

// ---------------------------------------------------------------- documents (path B)

export type DocumentRow = typeof verificationDocuments.$inferSelect;
export type StoredFile = Pick<DocumentRow, 'id' | 'bucket' | 'objectKey'>;

export async function insertDocument(tx: Tx, d: typeof verificationDocuments.$inferInsert): Promise<void> {
  await tx.insert(verificationDocuments).values(d);
}

/** The newest document of a request, in any state, for the status screen. */
export async function latestDocument(tx: Tx, membershipId: string) {
  const [row] = await tx
    .select()
    .from(verificationDocuments)
    .where(eq(verificationDocuments.membershipId, membershipId))
    .orderBy(desc(verificationDocuments.createdAt))
    .limit(1);
  return row;
}

/** One document, optionally locked. `neighbourhoodId` null = any colony (Padosi team). */
export async function documentById(
  tx: Tx,
  neighbourhoodId: string | null,
  id: string,
  opts: { lock?: boolean } = {},
) {
  const q = tx
    .select()
    .from(verificationDocuments)
    .where(
      and(
        eq(verificationDocuments.id, id),
        neighbourhoodId ? eq(verificationDocuments.neighbourhoodId, neighbourhoodId) : undefined,
      ),
    );
  const [row] = await (opts.lock ? q.for('update') : q);
  return row;
}

/** Verified members of a flat, other than `exceptId`. RLS decides who may read them. */
export function sameFlat(tx: Tx, unitId: string, exceptId: string) {
  return tx
    .select({ name: users.name, role: memberships.role, verifiedAt: memberships.verifiedAt })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(eq(memberships.unitId, unitId), eq(memberships.status, 'verified'), ne(memberships.id, exceptId)),
    )
    .orderBy(asc(memberships.verifiedAt));
}

/** Closes the waiting document of a request (replaced, or the request was decided another way). */
export function closeOpenDocuments(tx: Tx, membershipId: string): Promise<StoredFile[]> {
  return tx
    .update(verificationDocuments)
    .set({ status: 'closed', decidedAt: new Date() })
    .where(
      and(
        eq(verificationDocuments.membershipId, membershipId),
        eq(verificationDocuments.status, 'submitted'),
      ),
    )
    .returning({
      id: verificationDocuments.id,
      bucket: verificationDocuments.bucket,
      objectKey: verificationDocuments.objectKey,
    });
}

export async function decideDocument(
  tx: Tx,
  id: string,
  d: {
    status: Extract<DocumentStatus, 'approved' | 'rejected'>;
    by: string;
    role: 'rwa' | 'ops';
    reason?: string;
  },
): Promise<boolean> {
  const rows = await tx
    .update(verificationDocuments)
    .set({
      status: d.status,
      decidedBy: d.by,
      reviewedByRole: d.role,
      decidedAt: new Date(),
      reason: d.reason ?? null,
    })
    .where(and(eq(verificationDocuments.id, id), eq(verificationDocuments.status, 'submitted')))
    .returning({ id: verificationDocuments.id });
  return rows.length === 1;
}

/** BR-04: the user's rejected documents since `since`, newest first. RLS: needs app.user_id. */
export function rejectionsSince(tx: Tx, userId: string, since: Date) {
  return tx
    .select({ decidedAt: verificationDocuments.decidedAt })
    .from(verificationDocuments)
    .where(
      and(
        eq(verificationDocuments.userId, userId),
        eq(verificationDocuments.status, 'rejected'),
        gt(verificationDocuments.decidedAt, since),
      ),
    )
    .orderBy(desc(verificationDocuments.decidedAt));
}

export async function markFilesDeleted(tx: Tx, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await tx
    .update(verificationDocuments)
    .set({ fileDeletedAt: new Date() })
    .where(inArray(verificationDocuments.id, ids));
}

/** Waiting documents in colonies with no RWA admin on Padosi. */
function opsQueueWhere() {
  return and(
    eq(verificationDocuments.status, 'submitted'),
    sql`not exists (select 1 from memberships a where a.neighbourhood_id = ${verificationDocuments.neighbourhoodId}
      and a.status = 'verified' and cardinality(a.admin_roles) > 0)`,
  );
}

const colonyPlace = alias(places, 'colony_place');

/** The Padosi document queue, oldest first. RLS: staff mode. */
export function opsQueue(tx: Tx, after: string | undefined, limit: number) {
  return tx
    .select({
      id: verificationDocuments.id,
      docType: verificationDocuments.docType,
      contentType: verificationDocuments.contentType,
      createdAt: verificationDocuments.createdAt,
      neighbourhoodId: verificationDocuments.neighbourhoodId,
      colonyName: colonyPlace.name,
      membershipId: memberships.id,
      name: users.name,
      unitLabel: units.label,
      block: block.name,
      role: memberships.role,
    })
    .from(verificationDocuments)
    .innerJoin(memberships, eq(memberships.id, verificationDocuments.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(neighbourhoods, eq(neighbourhoods.id, verificationDocuments.neighbourhoodId))
    .innerJoin(colonyPlace, eq(colonyPlace.id, neighbourhoods.placeId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .leftJoin(block, eq(block.id, units.blockPlaceId))
    .where(and(opsQueueWhere(), after ? gt(verificationDocuments.id, after) : undefined))
    .orderBy(asc(verificationDocuments.id))
    .limit(limit);
}

export async function opsQueueCount(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(verificationDocuments)
    .where(opsQueueWhere());
  return row?.n ?? 0;
}
