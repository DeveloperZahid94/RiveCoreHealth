import type { Request, RequestHandler } from 'express';
import type { PlatformContext, PortalContext, TenantContext } from '../../infrastructure/database/db';
import { AppError } from '../errors';
import { requestMeta } from '../http';
import type { SessionGuard } from '../security/session-guard';
import type { Identities, Realm, TokenService } from '../security/tokens';

/**
 * Accepts only a valid token of this realm whose session is still open.
 */
export const authenticate =
  (tokens: TokenService, guard: SessionGuard, realm: Realm): RequestHandler =>
  async (req, _res, next) => {
    const [scheme, token] = (req.get('authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw AppError.unauthorized();
    const found = await tokens.verify(realm, token).catch(() => {
      throw AppError.unauthorized('Your session has expired. Please sign in again.');
    });
    if (!(await guard.isOpen(realm, found.sessionId))) {
      throw new AppError(401, 'session_ended', 'Your session has ended. Please sign in again.');
    }
    req.identity = { [realm]: found };
    next();
  };

function identity<R extends Realm>(req: Request, realm: R): Identities[R] {
  const found = req.identity?.[realm];
  if (!found) throw AppError.unauthorized();
  return found as Identities[R];
}

/** The signed-in person themselves, for their own password, devices and two-step sign-in. */
export function ownIdentity(req: Request, realm: Realm): { subject: string; sessionId: string } {
  const me = identity(req, realm);
  return { subject: 'userId' in me ? me.userId : 'adminId' in me ? me.adminId : me.patientAccountId, sessionId: me.sessionId };
}

const meta = (req: Request) => ({ ...requestMeta(req), answered: () => void (req.answered = true) });
/** Database contexts, built strictly from the verified token. */
export const tenantContext = (req: Request): TenantContext => {
  const { tenantId, userId } = identity(req, 'staff');
  return { tenantId, userId, ...meta(req) };
};
export const portalContext = (req: Request): PortalContext => {
  const { tenantId, patientAccountId, codeAt } = identity(req, 'patient');
  return { tenantId, patientAccountId, codeAt, ...meta(req) };
};
export const platformContext = (req: Request): PlatformContext => {
  const { adminId } = identity(req, 'platform');
  return { adminId, ...meta(req) };
};
