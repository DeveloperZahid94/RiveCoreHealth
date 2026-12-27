import type { ErrorBody } from '@rivecore/contracts';

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ErrorBody['error']['details'],
  ) {
    super(message);
  }
  static unauthorized = (message = 'Please sign in') => new AppError(401, 'unauthorized', message);
  static forbidden = (message = 'You do not have permission to do this') => new AppError(403, 'permission_denied', message);
  static notFound = (message = 'Not found') => new AppError(404, 'not_found', message);
}

/** SQLSTATEs raised by our own functions (docs 4.5). Their messages are written for users. */
const OURS: Record<string, [status: number, code: string]> = {
  RC400: [400, 'invalid_input'],
  RC401: [401, 'session_ended'],
  RC403: [403, 'permission_denied'],
  RC404: [404, 'not_found'],
  RC409: [409, 'conflict'],
  RC422: [422, 'business_rule'],
  RC429: [429, 'rate_limited'],
};
/** Constraint errors caused by bad input: a plain 400, with nothing of PostgreSQL's own message. */
const BAD_INPUT = new Set(['22001', '22003', '22007', '22008', '22P02', '23502', '23514']);

export function fromDatabaseError(err: unknown): AppError | undefined {
  const { code, hint, message } = (err ?? {}) as { code?: unknown; hint?: string; message: string };
  if (typeof code !== 'string') return undefined;
  const ours = OURS[code];
  if (ours) return new AppError(ours[0], hint || ours[1], message);
  if (BAD_INPUT.has(code)) return new AppError(400, 'invalid_input', 'Some of the information is not valid');
  return undefined;
}
