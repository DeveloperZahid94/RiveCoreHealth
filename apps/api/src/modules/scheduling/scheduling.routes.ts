import { type Request, Router } from 'express';
import {
  appointmentSchema, availabilityQuerySchema, bookSchema, calendarQuerySchema, calendarSchema, callNextSchema, cancelSchema, dashboardSchema, patientAppointmentsSchema, queueActionSchema, queueSchema,
  recallInputSchema, recallQuerySchema, recallPageSchema, recallUpdateSchema, reminderSchema, rescheduleSchema, savedSchema, slotSchema, ticketSchema, visitLinkSchema, visitSchema, walkInSchema,
} from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { idempotencyKey, idParam, requestMeta } from '../../common/http';
import { ownIdentity, tenantContext } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import { hashToken } from '../../common/security/secrets';
import type { SessionGuard } from '../../common/security/session-guard';
import type { Call, Database } from '../../infrastructure/database/db';
import type { LiveUpdates } from '../../infrastructure/live/live-updates';

/** Calendar, booking, queue, recalls. What is allowed, and which time is free, is decided in the database. */
export function schedulingRoutes(db: Database, guard: SessionGuard, live: LiveUpdates) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);

  // ---- One branch: what a screen shows, and when to look again
  router.get('/branches/:id/live', async (req, res) => {
    const id = idParam(req), { tenantId } = tenantContext(req), { sessionId } = ownIdentity(req, 'staff');
    const mine = await run(req, (call) => call<{ id: string }[]>('app.branch_list'));
    if (!mine.some((b) => b.id === id)) throw AppError.notFound();
    live.open(res, tenantId, id, sessionId, () => guard.isOpen('staff', sessionId));
  });
  router.get('/branches/:id/availability', async (req, res) => {
    const id = idParam(req);
    const { serviceId, practitionerId, from, days, except } = availabilityQuerySchema.parse(req.query);
    res.json(slotSchema.array().parse(await run(req, (call) => call('app.availability_get', id, serviceId, practitionerId ?? null, from, days, except ?? null))));
  });
  router.get('/branches/:id/calendar', async (req, res) => {
    const id = idParam(req);
    const { from, days } = calendarQuerySchema.parse(req.query);
    res.json(calendarSchema.parse(await run(req, (call) => call('app.calendar_get', id, from, days))));
  });
  router.get('/branches/:id/dashboard', async (req, res) => {
    const id = idParam(req);
    res.json(dashboardSchema.parse(await run(req, (call) => call('app.dashboard_get', id))));
  });
  router.get('/branches/:id/queue', async (req, res) => {
    const id = idParam(req);
    res.json(queueSchema.parse(await run(req, (call) => call('app.queue_get', id))));
  });
  router.post('/branches/:id/queue/next', async (req, res) => {
    const id = idParam(req);
    const { practitionerId } = callNextSchema.parse(req.body);
    res.json(ticketSchema.nullable().parse(await run(req, (call) => call('app.queue_call_next', id, practitionerId))));
  });
  router.get('/branches/:id/reminders', async (req, res) => {
    const id = idParam(req);
    res.json(reminderSchema.array().parse(await run(req, (call) => call('app.reminder_list', id))));
  });
  router.get('/branches/:id/recalls', async (req, res) => {
    const id = idParam(req);
    const { days, offset } = recallQuerySchema.parse(req.query);
    res.json(recallPageSchema.parse(await run(req, (call) => call('app.recall_list', id, days, offset))));
  });

  // ---- Appointments
  router.post('/appointments', async (req, res) => {
    const key = idempotencyKey(req), input = bookSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.appointment_book', key, input)) });
  });
  router.get('/appointments/:id', async (req, res) => {
    const id = idParam(req);
    res.json(appointmentSchema.parse(await run(req, (call) => call('app.appointment_get', id))));
  });
  router.put('/appointments/:id', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = rescheduleSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.appointment_reschedule', id, version, input))));
  });
  for (const [path, fn] of [['confirm', 'app.appointment_confirm'], ['no-show', 'app.appointment_no_show'], ['no-answer', 'app.reminder_no_answer']] as const) {
    router.post(`/appointments/:id/${path}`, async (req, res) => {
      const id = idParam(req);
      await run(req, (call) => call(fn, id));
      res.status(204).end();
    });
  }
  router.post('/appointments/:id/cancel', async (req, res) => {
    const id = idParam(req);
    const { reason, following } = cancelSchema.parse(req.body);
    res.json({ cancelled: await run(req, (call) => call('app.appointment_cancel', id, reason, following)) });
  });
  router.post('/appointments/:id/check-in', async (req, res) => {
    const id = idParam(req);
    res.json(ticketSchema.parse(await run(req, (call) => call('app.appointment_check_in', id))));
  });
  router.get('/patients/:id/appointments', async (req, res) => {
    const id = idParam(req);
    res.json(patientAppointmentsSchema.parse(await run(req, (call) => call('app.patient_appointments_get', id))));
  });

  // ---- Queue and recalls
  router.post('/walk-ins', async (req, res) => {
    const key = idempotencyKey(req), input = walkInSchema.parse(req.body);
    res.status(201).json(ticketSchema.parse(await run(req, (call) => call('app.walk_in_create', key, input))));
  });
  router.post('/queue/:id', async (req, res) => {
    const id = idParam(req);
    const { action, practitionerId } = queueActionSchema.parse(req.body);
    await run(req, (call) => call('app.queue_update', id, action, practitionerId));
    res.status(204).end();
  });
  router.post('/recalls', async (req, res) => {
    const input = recallInputSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await run(req, (call) => call('app.recall_save', null, null, input))));
  });
  router.put('/recalls/:id', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = recallUpdateSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.recall_save', id, version, input))));
  });
  return router;
}

/** The link in a reminder, without signing in. The token is in the body, never in an address. */
export function visitRoutes(db: Database, production: boolean) {
  const router = Router();
  const limit = limiter({ windowMinutes: 15, limit: production ? 60 : 1000 });
  for (const [path, fn] of [['link', 'sys.visit_link_get'], ['confirm', 'sys.visit_link_confirm']] as const) {
    router.post(`/visit/${path}`, limit, async (req, res) => {
      const { token } = visitLinkSchema.parse(req.body);
      res.json(visitSchema.parse(await db.system(requestMeta(req), (call) => call(fn, hashToken(token)))));
    });
  }
  return router;
}
