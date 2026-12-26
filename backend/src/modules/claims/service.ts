import { normalizeIndianPhone } from '@/modules/identity/phone.js';
import { UploadService } from '@/modules/uploads/service.js';
import { UPLOAD_RULES } from '@/modules/uploads/schemas.js';
import type { Container } from '@/platform/container.js';
import type { Tx } from '@/platform/db/client.js';
import { auditLog, type PostFile } from '@/platform/db/schema.js';
import { withTenantTx } from '@/platform/db/tx.js';
import { AppError } from '@/platform/http/errors.js';
import type { AuthContext } from '@/platform/http/types.js';
import { newId } from '@/platform/ids.js';
import { enqueue } from '@/platform/outbox/outbox.js';
import { enterStaffMode } from '@/platform/security/staff.js';
import * as repo from './repo.js';
import type { ClaimInput, ClaimStatus, DecideInput } from './schemas.js';
import { trackServer } from '@/modules/analytics/track.js';

const PAGE = 50;

const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { issues: [{ path, message }] });

const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);

function encodeCursor(at: string, id: string) {
  return Buffer.from(`${new Date(at).toISOString()}|${id}`).toString('base64url');
}
function decodeCursor(cursor: string) {
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/i.test(id))
    throw invalid('cursor', 'This cursor is not valid. Start from the first page.');
  return { at, id };
}

/**
 * RWA admin claim (BR-05): a resident of the colony asks to be an RWA admin with proof, and the Padosi
 * team calls and checks before approving. Two open claims for a colony are a dispute: nobody becomes
 * admin until the team decides each. Approved = their home is verified with the committee position.
 */
export class ClaimService {
  private readonly uploads: UploadService;

  constructor(private readonly c: Container) {
    this.uploads = new UploadService(c);
  }

  // ---------------------------------------------------------------- claimant

  async create(auth: AuthContext, input: ClaimInput, ip: string) {
    const phones: string[] = [];
    for (const [i, raw] of input.other_member_phones.entries()) {
      const p = normalizeIndianPhone(raw);
      if (!p) throw invalid(`other_member_phones.${i}`, 'Enter a 10-digit mobile number.');
      if (!phones.includes(p)) phones.push(p);
    }
    if (input.proof_upload_ids.length === 0 && phones.length < 2)
      throw invalid('other_member_phones', 'Add the numbers of 2 different committee members.');

    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [input.neighbourhood_id] }, async (tx) => {
      const home = await repo.homeIn(tx, auth.userId, input.neighbourhood_id);
      if (!home) throw new AppError('MEMBERSHIP_REQUIRED', 'Join this colony in the Padosi app first.');
      if (home.status === 'verified' && home.admin_roles.length > 0)
        throw new AppError('INVALID_STATE_TRANSITION', 'You are already an RWA admin of this colony.');
      if (await repo.hasOpenClaim(tx, auth.userId, input.neighbourhood_id))
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'Your claim for this colony is already with the Padosi team.',
        );

      const proof: PostFile[] = [];
      for (const id of new Set(input.proof_upload_ids)) {
        const f = await this.uploads.attach(tx, auth.userId, id, 'rwa_claim_proof');
        proof.push({
          upload_id: f.uploadId,
          bucket: f.bucket,
          object_key: f.objectKey,
          content_type: f.contentType,
          size_bytes: f.sizeBytes,
        });
      }
      const id = newId();
      await repo.insert(tx, {
        id,
        neighbourhoodId: input.neighbourhood_id,
        userId: auth.userId,
        membershipId: home.id,
        position: input.position,
        proof,
        phonesEnc: phones.map((p) => this.c.pii.encrypt(p).toString('base64')),
      });
      await this.audit(tx, auth.userId, 'rwa_claim.created', id, ip);
      await enqueue(tx, 'rwa.claim_created', id, {
        claim_id: id,
        neighbourhood_id: input.neighbourhood_id,
      });
      return { claim_id: id, status: 'pending_ops' as const };
    });
  }

  async mine(auth: AuthContext) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: auth.nbhdIds }, async (tx) => ({
      data: (await repo.mine(tx, auth.userId)).map((r) => ({
        ...r,
        created_at: iso(r.created_at)!,
        decided_at: iso(r.decided_at),
      })),
    }));
  }

  // ---------------------------------------------------------------- Padosi team

  async queue(auth: AuthContext, status: ClaimStatus, cursor: string | undefined) {
    const after = cursor ? decodeCursor(cursor) : undefined;
    return this.asStaff(auth, async (tx) => {
      const rows = await repo.queue(tx, status, after, PAGE + 1);
      const page = rows.slice(0, PAGE);
      const last = page.at(-1);
      return {
        data: page.map((r) => this.item(r)),
        next_cursor: rows.length > PAGE && last ? encodeCursor(last.created_at, last.id) : null,
      };
    });
  }

  /** Everything needed to check a claim: the documents and the numbers to call. Opening it is audited. */
  async detail(auth: AuthContext, id: string, ip: string) {
    return this.asStaff(auth, async (tx) => {
      const r = await repo.get(tx, id);
      if (!r) throw new AppError('NOT_FOUND');
      await this.audit(tx, auth.userId, 'rwa_claim.viewed', id, ip);
      const proof = [];
      for (const [i, f] of r.proof.entries()) {
        const ext = (UPLOAD_RULES.rwa_claim_proof.types as Record<string, string>)[f.content_type];
        const link = await this.uploads.viewUrl(
          f.bucket,
          f.object_key,
          `proof-${i + 1}${ext ? `.${ext}` : ''}`,
        );
        proof.push({ url: link.url, content_type: f.content_type, expires_at: link.expires_at });
      }
      return {
        ...this.item(r),
        claimant_phone: this.phone(r.phone_enc),
        member_phones_full: r.member_phones_enc
          .map((p) => this.phone(Buffer.from(p, 'base64')))
          .filter((p): p is string => p !== null),
        proof,
        others: (await repo.others(tx, r.neighbourhood_id, r.id)).map((o) => ({
          ...o,
          created_at: iso(o.created_at)!,
        })),
      };
    });
  }

  async decide(auth: AuthContext, id: string, input: DecideInput, ip: string) {
    return this.asStaff(auth, async (tx) => {
      const r = await repo.get(tx, id, true);
      if (!r) throw new AppError('NOT_FOUND');
      if (r.status !== 'pending_ops')
        throw new AppError('INVALID_STATE_TRANSITION', 'This claim is already decided.');
      const approve = input.decision === 'approve';
      if (approve && !(await repo.makeAdmin(tx, r.membership_id, r.position)))
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          'Their home in this colony is no longer open (rejected or moved out). Reject the claim.',
        );
      const status = approve ? 'approved' : 'rejected';
      await repo.decide(tx, id, {
        status,
        reason: approve ? null : (input.reason ?? null),
        reviewerId: auth.userId,
      });
      await this.audit(tx, auth.userId, `rwa_claim.${status}`, id, ip);
      if (approve)
        await trackServer(tx, this.c, {
          name: 'rwa_admin_claimed',
          userId: r.user_id,
          nbhdId: r.neighbourhood_id,
          props: { position: r.position },
        });
      await enqueue(tx, 'rwa.claim_decided', id, {
        claim_id: id,
        user_id: r.user_id,
        neighbourhood_id: r.neighbourhood_id,
        status,
      });
      return { id, status };
    });
  }

  // ---------------------------------------------------------------- helpers

  private item(r: repo.ClaimRow) {
    return {
      id: r.id,
      colony: { id: r.neighbourhood_id, name: r.colony },
      claimant: {
        user_id: r.user_id,
        name: r.name,
        phone_masked: this.masked(r.phone_enc),
        unit_label: r.unit_label,
        block: r.block,
        home_status: r.home_status === 'verified' ? ('verified' as const) : ('pending' as const),
      },
      position: r.position,
      status: r.status,
      files: r.proof.length,
      member_phones: r.member_phones_enc.length,
      other_claims: r.other_claims,
      current_admins: r.current_admins,
      reason: r.reason,
      created_at: iso(r.created_at)!,
      decided_at: iso(r.decided_at),
    };
  }

  private phone(enc: Buffer): string | null {
    try {
      return this.c.pii.decrypt(enc);
    } catch {
      return null; // sample users from the seed have no real number
    }
  }

  private masked(enc: Buffer): string | null {
    const d = this.phone(enc)?.replace(/^\+91/, '');
    return d && d.length === 10 ? `+91 ${d.slice(0, 2)}xxx xx${d.slice(7)}` : null;
  }

  private asStaff<T>(auth: AuthContext, fn: (tx: Tx) => Promise<T>) {
    return withTenantTx(this.c.db, { userId: auth.userId, nbhdIds: [] }, async (tx) => {
      await enterStaffMode(tx, auth);
      return fn(tx);
    });
  }

  private async audit(tx: Tx, actorId: string, action: string, claimId: string, ip: string) {
    await tx.insert(auditLog).values({
      id: newId(),
      actorId,
      actorType: 'user',
      action,
      targetType: 'rwa_claim',
      targetId: claimId,
      ip,
    });
  }
}
