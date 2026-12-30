import { type Request, Router } from 'express';
import { z } from 'zod';
import {
  bookableTimesSchema, deviceSchema, moveTimesQuerySchema, portalAppointmentSchema, portalBillsSchema, portalBookSchema, portalCancelSchema, portalInvoiceSchema, portalMeInputSchema, portalMeSchema,
  portalMoveSchema, portalPersonInputSchema, portalPlanAcceptSchema, portalPrescriptionDetailSchema, portalRecordsSchema, reviewInputSchema,
} from '@rivecore/contracts';
import { idempotencyKey, idParam, requestMeta } from '../../common/http';
import { ownIdentity, portalContext } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import { hashToken } from '../../common/security/secrets';
import type { SessionGuard } from '../../common/security/session-guard';
import type { Call, Database } from '../../infrastructure/database/db';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';

const added = z.object({ patientId: z.uuid() });

/** /portal/...: a signed-in patient (docs 5.7). Whose record it may be is decided in the database. */
export function portalRoutes(db: Database, files: FileStore, guard: SessionGuard, production: boolean) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'portal'>) => Promise<T>) => db.portal(portalContext(req), work);
  const send = sendFile(files, portalContext);
  const changing = limiter({ windowMinutes: 15, limit: production ? 60 : 2000, message: 'Too many changes. Please wait a few minutes.', key: (req) => ownIdentity(req, 'patient').subject });

  // ---- The account
  router.get('/me', async (req, res) => void res.json(portalMeSchema.parse(await run(req, (call) => call('portal.me_get')))));
  router.put('/me', changing, async (req, res) => {
    const input = portalMeInputSchema.parse(req.body);
    await run(req, (call) => call('portal.me_update', input));
    res.status(204).end();
  });
  router.post('/me/people', changing, async (req, res) => {
    const input = portalPersonInputSchema.parse(req.body);
    res.status(201).json(added.parse({ patientId: await run(req, (call) => call('portal.person_add', input)) }));
  });
  router.get('/me/sessions', async (req, res) => {
    const me = ownIdentity(req, 'patient');
    res.json(deviceSchema.array().parse(await db.system(requestMeta(req), (call) => call('sys.auth_session_list', 'patient', me.subject, me.sessionId))));
  });
  router.post('/me/sessions/end-all', async (req, res) => {
    await db.system(requestMeta(req), (call) => call('sys.auth_sessions_end_all', 'patient', ownIdentity(req, 'patient').subject));
    guard.recheck();
    res.status(204).end();
  });

  // ---- Visits
  router.get('/visits', async (req, res) => void res.json(portalAppointmentSchema.array().parse(await run(req, (call) => call('portal.appointment_list')))));
  router.post('/visits', changing, async (req, res) => {
    const key = idempotencyKey(req), { hold, patientId, note, answers } = portalBookSchema.parse(req.body);
    res.status(201).json(portalAppointmentSchema.parse(await run(req, (call) => call('portal.booking_confirm', key, hashToken(hold), patientId, note, answers))));
  });
  router.put('/visits/:id/review', changing, async (req, res) => {
    const id = idParam(req), input = reviewInputSchema.parse(req.body);
    await run(req, (call) => call('portal.review_save', id, input));
    res.status(204).end();
  });
  router.post('/visits/:id/cancel', changing, async (req, res) => {
    const id = idParam(req), { reason } = portalCancelSchema.parse(req.body);
    res.json(portalAppointmentSchema.parse(await run(req, (call) => call('portal.appointment_cancel', id, reason))));
  });
  router.get('/visits/:id/times', async (req, res) => {
    const id = idParam(req), q = moveTimesQuerySchema.parse(req.query);
    res.json(bookableTimesSchema.parse(await run(req, (call) => call('portal.move_times_get', id, q.practitionerId ?? null, q.from ?? null, q.days))));
  });
  router.post('/visits/:id/move', changing, async (req, res) => {
    const id = idParam(req), { version, ...input } = portalMoveSchema.parse(req.body);
    res.json(portalAppointmentSchema.parse(await run(req, (call) => call('portal.appointment_move', id, version, input))));
  });

  // ---- Records
  router.get('/people/:id/records', async (req, res) => {
    const id = idParam(req);
    res.json(portalRecordsSchema.parse(await run(req, (call) => call('portal.records_get', id))));
  });
  router.get('/people/:id/bills', async (req, res) => {
    const id = idParam(req);
    res.json(portalBillsSchema.parse(await run(req, (call) => call('portal.bills_get', id))));
  });
  router.get('/rx/:id', async (req, res) => {
    const id = idParam(req);
    res.json(portalPrescriptionDetailSchema.parse(await run(req, (call) => call('portal.prescription_get', id))));
  });
  router.get('/bills/:id', async (req, res) => {
    const id = idParam(req);
    res.json(portalInvoiceSchema.parse(await run(req, (call) => call('portal.invoice_get', id))));
  });
  router.get('/files/:id', async (req, res) => {
    const id = idParam(req);
    await send(req, res, await run(req, (call) => call<StoredFile>('portal.document_open', id)));
  });
  router.post('/plans/:id/accept', changing, async (req, res) => {
    const id = idParam(req), { version } = portalPlanAcceptSchema.parse(req.body);
    await run(req, (call) => call('portal.plan_accept', id, version));
    res.status(204).end();
  });
  return router;
}
