import type { Container } from '@/platform/container.js';
import type { MembershipClaim } from '@/platform/security/tokens.js';
import type { ErrorCode } from './errors.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  ver: number;
  memberships: MembershipClaim[];
  /** Verified colonies; passed to RLS via withTenantTx. */
  nbhdIds: string[];
}

declare module 'fastify' {
  interface FastifyInstance {
    c: Container;
  }
  interface FastifyRequest {
    auth: AuthContext | null;
    idem?: { scope: string; key: string };
  }
  interface FastifyContextConfig {
    /** No login needed. Default is false: every route needs a token unless it opts out. */
    public?: boolean;
    /** Requires an Idempotency-Key header; a retried request gets the stored response. */
    idempotent?: boolean;
    /** Set false to skip the per-minute limit (health checks). */
    rateLimit?: boolean;
    /** Error codes special to this route, for the API docs. Common ones are added by themselves. */
    errors?: ErrorCode[];
    /**
     * Padosi team only, checked before the handler reads the body (plugins/staff.ts).
     * true: also needs the authenticator code of this login. 'before-mfa': for the code screen.
     */
    staff?: true | 'before-mfa';
  }
}
