import { SignJWT, errors, importPKCS8, importSPKI, jwtVerify } from 'jose';
import { z } from 'zod';
import type { Env } from '@/config/env.js';
import { AppError } from '@/platform/http/errors.js';

type Key = Awaited<ReturnType<typeof importPKCS8>>;

/** Compact membership claim: colony id, role, admin roles (TR-AUTH-07). */
export interface MembershipClaim {
  n: string;
  r: string;
  a?: string[];
}

export interface AccessClaims {
  sub: string;
  sid: string;
  ver: number;
  nbhd: MembershipClaim[];
}

const ClaimsSchema = z.object({
  sub: z.string().min(1),
  sid: z.string().min(1),
  ver: z.number().int(),
  nbhd: z.array(z.object({ n: z.string(), r: z.string(), a: z.array(z.string()).optional() })),
});

const AUDIENCE = 'padosi-app';

/** Access tokens: ES256 JWT, 15 min. Keys come from env now; move to KMS before Stage 1. */
export class TokenService {
  readonly accessTtlS = 15 * 60;

  private constructor(
    private readonly privateKey: Key,
    private readonly publicKey: Key,
    private readonly issuer: string,
  ) {}

  static async create(
    env: Pick<Env, 'JWT_PRIVATE_KEY' | 'JWT_PUBLIC_KEY' | 'JWT_ISSUER'>,
  ): Promise<TokenService> {
    const [priv, pub] = await Promise.all([
      importPKCS8(env.JWT_PRIVATE_KEY, 'ES256'),
      importSPKI(env.JWT_PUBLIC_KEY, 'ES256'),
    ]);
    return new TokenService(priv, pub, env.JWT_ISSUER);
  }

  signAccess(c: AccessClaims): Promise<string> {
    return new SignJWT({ sid: c.sid, ver: c.ver, nbhd: c.nbhd })
      .setProtectedHeader({ alg: 'ES256', typ: 'JWT' })
      .setSubject(c.sub)
      .setIssuer(this.issuer)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.accessTtlS}s`)
      .sign(this.privateKey);
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    try {
      const { payload } = await jwtVerify(token, this.publicKey, {
        issuer: this.issuer,
        audience: AUDIENCE,
        algorithms: ['ES256'],
      });
      return ClaimsSchema.parse(payload);
    } catch (err) {
      if (err instanceof errors.JWTExpired) throw new AppError('TOKEN_EXPIRED');
      throw new AppError('TOKEN_INVALID');
    }
  }
}
