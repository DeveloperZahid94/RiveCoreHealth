import { importPKCS8, importSPKI, jwtVerify, SignJWT, type CryptoKey } from 'jose';

const ALG = 'EdDSA';
const ISSUER = 'rivecore';
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/** Who a token speaks for. Each realm has its own audience, so none accepts another's token (T-7). */
export interface Identities {
  staff: { tenantId: string; userId: string; sessionId: string };
  /** `codeAt`: when a code from an email was last entered. Records ask for a new one after a while. */
  patient: { tenantId: string; patientAccountId: string; sessionId: string; codeAt: string };
  platform: { adminId: string; sessionId: string };
}
export type Realm = keyof Identities;

/** Token claim behind each identity field. A token that lacks one is refused. */
const CLAIMS = {
  staff: { tenantId: 'tid', userId: 'sub', sessionId: 'sid' },
  patient: { tenantId: 'tid', patientAccountId: 'sub', sessionId: 'sid', codeAt: 'cat' },
  platform: { adminId: 'sub', sessionId: 'sid' },
} as const satisfies { [R in Realm]: Record<keyof Identities[R], string> };

export class TokenService {
  private constructor(
    private readonly privateKey: CryptoKey,
    private readonly publicKey: CryptoKey,
  ) {}

  static async create(privatePem: string, publicPem: string): Promise<TokenService> {
    return new TokenService(await importPKCS8(privatePem, ALG), await importSPKI(publicPem, ALG));
  }

  sign<R extends Realm>(realm: R, identity: Identities[R], ttlSeconds = ACCESS_TOKEN_TTL_SECONDS): Promise<string> {
    const values = identity as Record<string, string>;
    const claims = Object.fromEntries(Object.entries(CLAIMS[realm]).map(([field, claim]) => [claim, values[field]]));
    return new SignJWT(claims)
      .setProtectedHeader({ alg: ALG, typ: 'JWT' })
      .setIssuer(ISSUER)
      .setAudience(realm)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + ttlSeconds)
      .sign(this.privateKey);
  }

  async verify<R extends Realm>(realm: R, token: string): Promise<Identities[R]> {
    const { payload } = await jwtVerify(token, this.publicKey, {
      issuer: ISSUER,
      audience: realm,
      algorithms: [ALG], // never 'none' or a weaker algorithm
      requiredClaims: ['exp'],
    });
    const identity = Object.entries(CLAIMS[realm]).map(([field, claim]) => {
      const value = payload[claim];
      if (typeof value !== 'string' || !value) throw new Error('Malformed token');
      return [field, value];
    });
    return Object.fromEntries(identity) as Identities[R];
  }
}
