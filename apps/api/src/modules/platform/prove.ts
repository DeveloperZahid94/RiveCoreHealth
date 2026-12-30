import type { Request, RequestHandler } from 'express';
import type { Proof } from '@rivecore/contracts';
import { requestMeta } from '../../common/http';
import { ownIdentity } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import type { SignIn } from '../auth/sign-in';

/** The admin's password, asked again before something that cannot be undone or that shows a clinic. Guesses are counted over all of these pages. */
export interface Prove { limit: RequestHandler; check(req: Request, proof: Proof): Promise<void> }
export const prover = (platform: SignIn, production: boolean): Prove => ({
  limit: limiter({ windowMinutes: 15, limit: production ? 20 : 400, message: 'Too many attempts. Please wait a few minutes.', key: (req) => ownIdentity(req, 'platform').subject }),
  check: async (req, { password, code }) => void (await platform.confirm(ownIdentity(req, 'platform').subject, password, code, requestMeta(req))),
});
