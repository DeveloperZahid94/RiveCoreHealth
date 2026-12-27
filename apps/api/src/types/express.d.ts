import type { Identities } from '../common/security/tokens';

declare global {
  namespace Express {
    interface Request {
      /** Set by authenticate(realm), from a verified token only. */
      identity?: Partial<Identities>;
      /** The database has done its part: what fails after this is our fault, not the caller's. */
      answered?: boolean;
    }
  }
}
export {};
