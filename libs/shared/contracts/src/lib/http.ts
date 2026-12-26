export const API_BASE = '/api/v1';
/** Sent by the web app on every request; required on cookie endpoints (CSRF). */
export const CLIENT_HEADER = 'X-RiveCore-Client';
/** Release number of the API, on every response, so an open tab learns about a new version. */
export const BUILD_HEADER = 'X-RiveCore-Build';
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

/**
 * The one error body (rule A-3). A plain type and guard, not a Zod schema: the web app needs
 * it on first load, and this file must not pull Zod into that bundle.
 */
export interface ErrorBody {
  error: { code: string; message: string; requestId: string; details?: { path: string; message: string }[] };
}
export function isErrorBody(value: unknown): value is ErrorBody {
  const e = (value as Partial<ErrorBody> | null)?.error;
  return typeof e?.code === 'string' && typeof e.message === 'string' && typeof e.requestId === 'string';
}
