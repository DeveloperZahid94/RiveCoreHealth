import { type Request, Router } from 'express';
import {
  type Added, exceptionInputSchema, type Invited, personDeleteSchema, personEnabledSchema, personInviteSchema, personSchema, personUpdateSchema, practitionerInputSchema, practitionerListSchema,
  savedSchema, scheduleInputSchema, scheduleSchema, staffReferenceSchema, type TemporaryPassword, versionSchema,
} from '@rivecore/contracts';
import { idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import { hashPassword } from '../../common/security/passwords';
import { hashToken, newTemporaryPassword, newToken } from '../../common/security/secrets';
import type { SessionGuard } from '../../common/security/session-guard';
import type { Call, Database } from '../../infrastructure/database/db';
import type { SignIn } from '../auth/sign-in';

interface Invitee {
  id: string;
  email: string;
  fullName: string;
  organisation: string;
}

/** The people of the clinic, who sees patients, and when. Who may manage whom is decided in the database. */
export function staffRoutes(db: Database, guard: SessionGuard, staff: SignIn) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);

  router.get('/staff-reference', async (req, res) => void res.json(staffReferenceSchema.parse(await run(req, (call) => call('app.staff_reference_get')))));
  router.get('/people', async (req, res) => void res.json(personSchema.array().parse(await run(req, (call) => call('app.staff_list')))));
  router.post('/people', async (req, res) => {
    const { firstSignIn, ...input } = personInviteSchema.parse(req.body);
    if (firstSignIn === 'password') {
      const password = newTemporaryPassword(), hash = await hashPassword(password);
      const added = await run(req, async (call) => {
        const { id } = await call<{ id: string }>('app.staff_save', null, null, input, null);
        return { id, until: await call<string>('app.staff_temporary_password', id, hash) };
      });
      res.status(201).json({ id: added.id, temporary: { password, until: added.until } } satisfies Added);
      return;
    }
    const token = newToken();
    const person = await run(req, (call) => call<Invitee>('app.staff_save', null, null, input, hashToken(token)));
    // After the commit: an email problem must not undo the person.
    res.status(201).json({ id: person.id, emailSent: await staff.sendInvitation(person, token) } satisfies Added);
  });
  router.put('/people/:id', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = personUpdateSchema.parse(req.body);
    await run(req, (call) => call('app.staff_save', id, version, input, null));
    res.status(204).end();
  });
  const again = limiter({ windowMinutes: 60, limit: 5, message: 'This invitation was sent several times already. Please wait an hour.', key: (req) => `${tenantContext(req).tenantId}|${req.params['id']}` });
  router.post('/people/:id/invitation', again, async (req, res) => {
    const id = idParam(req);
    const token = newToken();
    const person = await run(req, (call) => call<Invitee>('app.staff_reinvite', id, hashToken(token)));
    res.json({ id, emailSent: await staff.sendInvitation(person, token) } satisfies Invited);
  });
  router.post('/people/:id/temporary-password', async (req, res) => {
    const id = idParam(req);
    const password = newTemporaryPassword(), hash = await hashPassword(password);
    const until = await run(req, (call) => call<string>('app.staff_temporary_password', id, hash));
    guard.recheck();
    res.json({ password, until } satisfies TemporaryPassword);
  });
  router.post('/people/:id/enabled', async (req, res) => {
    const id = idParam(req);
    const { version, enabled } = personEnabledSchema.parse(req.body);
    await run(req, (call) => call('app.staff_enable', id, version, enabled));
    guard.recheck();
    res.status(204).end();
  });
  router.post('/people/:id/delete', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.staff_delete', id, personDeleteSchema.parse(req.body).version));
    guard.recheck();
    res.status(204).end();
  });
  router.post('/people/:id/two-step-reset', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.staff_two_step_reset', id));
    guard.recheck();
    res.status(204).end();
  });
  router.put('/people/:id/practitioner', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = practitionerInputSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.practitioner_save', id, version, input))));
  });

  router.get('/practitioners', async (req, res) => void res.json(practitionerListSchema.parse(await run(req, (call) => call('app.practitioner_list')))));
  router.get('/practitioners/:id/schedule', async (req, res) => {
    const id = idParam(req);
    res.json(scheduleSchema.parse(await run(req, (call) => call('app.schedule_get', id))));
  });
  router.put('/practitioners/:id/schedule', async (req, res) => {
    const id = idParam(req);
    const { version, branchId, week } = scheduleInputSchema.parse(req.body);
    res.json(versionSchema.parse({ version: await run(req, (call) => call('app.schedule_set', id, version, branchId, JSON.stringify(week))) }));
  });
  router.post('/practitioners/:id/exceptions', async (req, res) => {
    const id = idParam(req);
    const input = exceptionInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.schedule_exception_add', id, input)) });
  });
  router.post('/schedule-exceptions/:id/cancel', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.schedule_exception_cancel', id));
    res.status(204).end();
  });
  return router;
}
