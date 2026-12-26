import type { RequestHandler } from 'express';
import { CLIENT_HEADER } from '@rivecore/contracts';
import { AppError } from '../errors';

/**
 * CSRF defence for cookie endpoints: an allow-listed Origin AND a custom header, which
 * browsers cannot send cross-site without a CORS preflight that we refuse.
 */
export const requireTrustedOrigin =
  (allowed: readonly string[]): RequestHandler =>
  (req, _res, next) => {
    const origin = req.get('origin');
    if (!origin || !allowed.includes(origin) || req.get(CLIENT_HEADER) !== '1') {
      throw new AppError(403, 'origin_not_allowed', 'Request origin not allowed');
    }
    next();
  };
