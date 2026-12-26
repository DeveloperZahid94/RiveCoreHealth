import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { ErrorBody } from '@rivecore/contracts';
import { ZodError } from 'zod';
import { AppError, fromDatabaseError } from '../errors';

export const notFoundHandler: RequestHandler = () => {
  throw AppError.notFound('Route not found');
};

function toAppError(err: unknown): AppError | undefined {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return new AppError(400, 'invalid_input', 'Please check the highlighted fields', details);
  }
  const http = err as { type?: string; expose?: boolean; status?: number } | null;
  if (http?.type === 'entity.too.large') return new AppError(413, 'payload_too_large', 'The request is too large');
  if (http?.expose && http.status && http.status >= 400 && http.status < 500) {
    return new AppError(http.status, 'invalid_request', 'The request could not be read');
  }
  return fromDatabaseError(err);
}

/** The one place an error becomes a response. Never leaks internals (rule A-3). */
// Express recognises error handlers by their four arguments.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let e = toAppError(err);
  if (!e) {
    // Only the kind of failure: database messages can contain values, that is, patient data (P-1).
    const { name, code, stack, routine } = err ?? {};
    const where = typeof stack === 'string' ? stack.split('\n').filter((l: string) => l.startsWith('    at ')) : undefined;
    req.log.error({ error: { name, code, routine, where } }, 'Unhandled error');
    e = new AppError(500, 'internal_error', 'Something went wrong. Please try again.');
  }
  const body: ErrorBody = {
    error: { code: e.code, message: e.message, requestId: String(req.id), ...(e.details ? { details: e.details } : {}) },
  };
  res.status(e.status).json(body);
};
