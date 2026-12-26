import type { Request, RequestHandler } from 'express';
import type { PlatformContext, PortalContext, TenantContext } from '../../infrastructure/database/db';
import { AppError } from '../errors';
import { requestMeta } from '../http';
import type { Identities, Realm, TokenService } from '../security/tokens';

/**
 * Accepts only a valid token of this realm.
 * Phase 1 adds the check that the token's session (`sid`) is still open; nothing issues
 * tokens before that exists.
 */
export const authenticate =
  (tokens: TokenService, realm: Realm): RequestHandler =>
  async (req, _res, next) => {
    const [scheme, token] = (req.get('authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw AppError.unauthorized();
    try {
      req.identity = { [realm]: await tokens.verify(realm, token) };
    } catch {
      throw AppError.unauthorized('Your session has expired. Please sign in again.');
    }
    next();
  };

function identity<R extends Realm>(req: Request, realm: R): Identities[R] {
  const found = req.identity?.[realm];
  if (!found) throw AppError.unauthorized();
  return found as Identities[R];
}

/** Database contexts, built strictly from the verified token. */
export const tenantContext = (req: Request): TenantContext => {
  const { tenantId, userId } = identity(req, 'staff');
  return { tenantId, userId, ...requestMeta(req) };
};
export const portalContext = (req: Request): PortalContext => {
  const { tenantId, patientAccountId } = identity(req, 'patient');
  return { tenantId, patientAccountId, ...requestMeta(req) };
};
export const platformContext = (req: Request): PlatformContext => {
  const { adminId } = identity(req, 'platform');
  return { adminId, ...requestMeta(req) };
};
