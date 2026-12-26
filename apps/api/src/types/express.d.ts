import type { Identities } from '../common/security/tokens';

declare global {
  namespace Express {
    interface Request {
      /** Set by authenticate(realm), from a verified token only. */
      identity?: Partial<Identities>;
    }
  }
}
export {};
