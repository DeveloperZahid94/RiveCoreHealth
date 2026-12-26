import type { Request } from 'express';
import { z } from 'zod';
import { IDEMPOTENCY_HEADER } from '@rivecore/contracts';
import { AppError } from './errors';

const uuid = z.uuid();

/** A UUID path parameter. Malformed ids are "not found", like unknown ones (rule T-8). */
export function idParam(req: Request, name = 'id'): string {
  const parsed = uuid.safeParse(req.params[name]);
  if (!parsed.success) throw AppError.notFound();
  return parsed.data;
}

/** Required on bookings, invoices, payments, dispensing and stock postings (rule A-4). */
export function idempotencyKey(req: Request): string {
  const parsed = uuid.safeParse(req.get(IDEMPOTENCY_HEADER));
  if (!parsed.success) throw new AppError(400, 'idempotency_key_required', `An ${IDEMPOTENCY_HEADER} header (UUID) is required`);
  return parsed.data;
}

export const requestMeta = (req: Request) => ({ requestId: String(req.id), ip: req.ip });
