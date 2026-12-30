import { type Request, Router } from 'express';
import {
  type Added, adminInviteSchema, adminSchema, adminUpdateSchema, auditListSchema, auditQuerySchema, clinicDetailSchema, clinicListQuerySchema,
  clinicListSchema, clinicOnboardSchema, clinicProfileSchema, clinicStatusSchema, clinicSubscriptionSchema, type Invited, overviewSchema,
  planCreateSchema, planSchema, planUpdateSchema, platformMeSchema, referenceSchema, type TemporaryPassword,
} from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { idParam } from '../../common/http';
import { platformContext } from '../../common/middleware/authenticate';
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

/** The Super Admin console. Roles are checked in every plat function. */
export function platformRoutes(db: Database, guard: SessionGuard, staff: SignIn, platform: SignIn) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'plat'>) => Promise<T>) => db.platform(platformContext(req), work);
  const planCode = (req: Request) => {
    const code = String(req.params['code']);
    if (!/^[a-z_]{2,40}$/.test(code)) throw AppError.notFound();
    return code;
  };

  router.get('/me', async (req, res) => void res.json(platformMeSchema.parse(await run(req, (call) => call('plat.me_get')))));
  router.get('/overview', async (req, res) => void res.json(overviewSchema.parse(await run(req, (call) => call('plat.overview_get')))));
  router.get('/reference', async (req, res) => void res.json(referenceSchema.parse(await run(req, (call) => call('plat.reference_get')))));

  router.get('/plans', async (req, res) => void res.json(planSchema.array().parse(await run(req, (call) => call('plat.plan_list')))));
  router.post('/plans', async (req, res) => {
    const { code, ...plan } = planCreateSchema.parse(req.body);
    await run(req, (call) => call('plat.plan_save', code, null, plan));
    res.status(201).end();
  });
  router.put('/plans/:code', async (req, res) => {
    const { version, ...plan } = planUpdateSchema.parse(req.body);
    await run(req, (call) => call('plat.plan_save', planCode(req), version, plan));
    res.status(204).end();
  });

  router.get('/clinics', async (req, res) => {
    const { q, status, cursor, limit } = clinicListQuerySchema.parse(req.query);
    res.json(clinicListSchema.parse(await run(req, (call) => call('plat.tenant_list', q, status, cursor, limit))));
  });
  router.post('/clinics', async (req, res) => {
    const { firstSignIn, ...input } = clinicOnboardSchema.parse(req.body);
    if (firstSignIn === 'password') {
      const password = newTemporaryPassword(), hash = await hashPassword(password);
      const added = await run(req, async (call) => {
        const { id, ownerId } = await call<{ id: string; ownerId: string }>('plat.tenant_create', input, null);
        return { id, until: await call<string>('plat.owner_temporary_password', id, ownerId, hash) };
      });
      res.status(201).json({ id: added.id, temporary: { password, until: added.until } } satisfies Added);
      return;
    }
    const token = newToken();
    const owner = await run(req, (call) => call<Invitee>('plat.tenant_create', input, hashToken(token)));
    // After the commit: an email problem must not undo the clinic.
    res.status(201).json({ id: owner.id, emailSent: await staff.sendInvitation(owner, token) } satisfies Added);
  });
  router.get('/clinics/:id', async (req, res) => {
    const id = idParam(req);
    res.json(clinicDetailSchema.parse(await run(req, (call) => call('plat.tenant_get', id))));
  });
  router.put('/clinics/:id', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = clinicProfileSchema.parse(req.body);
    await run(req, (call) => call('plat.tenant_update', id, version, input));
    res.status(204).end();
  });
  router.put('/clinics/:id/subscription', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = clinicSubscriptionSchema.parse(req.body);
    await run(req, (call) => call('plat.subscription_set', id, version, input));
    res.status(204).end();
  });
  router.post('/clinics/:id/status', async (req, res) => {
    const id = idParam(req);
    const { status, reason } = clinicStatusSchema.parse(req.body);
    await run(req, (call) => call('plat.tenant_status_set', id, status, reason));
    guard.recheck();
    res.status(204).end();
  });
  router.post('/clinics/:id/owners/:userId/invitation', async (req, res) => {
    const id = idParam(req), userId = idParam(req, 'userId');
    const token = newToken();
    const owner = await run(req, (call) => call<Invitee>('plat.owner_invite', id, userId, hashToken(token)));
    res.json({ id: userId, emailSent: await staff.sendInvitation(owner, token) } satisfies Invited);
  });

  router.post('/clinics/:id/owners/:userId/temporary-password', async (req, res) => {
    const id = idParam(req), userId = idParam(req, 'userId');
    const password = newTemporaryPassword(), hash = await hashPassword(password);
    const until = await run(req, (call) => call<string>('plat.owner_temporary_password', id, userId, hash));
    res.json({ password, until } satisfies TemporaryPassword);
  });

  router.get('/admins', async (req, res) => void res.json(adminSchema.array().parse(await run(req, (call) => call('plat.admin_list')))));
  router.post('/admins', async (req, res) => {
    const { email, fullName, role } = adminInviteSchema.parse(req.body);
    const token = newToken();
    const id = await run(req, (call) => call<string>('plat.admin_invite', email, fullName, role, hashToken(token)));
    res.status(201).json({ id, emailSent: await platform.sendInvitation({ email, fullName, organisation: 'RiveCoreHealth' }, token) } satisfies Invited);
  });
  router.put('/admins/:id', async (req, res) => {
    const id = idParam(req);
    const { version, role, enabled } = adminUpdateSchema.parse(req.body);
    await run(req, (call) => call('plat.admin_update', id, version, role, enabled));
    guard.recheck();
    res.status(204).end();
  });
  router.post('/admins/:id/invitation', async (req, res) => {
    const id = idParam(req);
    const token = newToken();
    const to = await run(req, (call) => call<Invitee>('plat.admin_reinvite', id, hashToken(token)));
    res.json({ id, emailSent: await platform.sendInvitation({ ...to, organisation: 'RiveCoreHealth' }, token) } satisfies Invited);
  });
  for (const [path, fn] of [['two-step-reset', 'plat.admin_two_step_reset'], ['sign-out', 'plat.admin_sign_out']] as const) {
    router.post(`/admins/:id/${path}`, async (req, res) => {
      const id = idParam(req);
      await run(req, (call) => call(fn, id));
      guard.recheck();
      res.status(204).end();
    });
  }

  router.get('/audit', async (req, res) => {
    const { clinic, cursor, limit } = auditQuerySchema.parse(req.query);
    res.json(auditListSchema.parse(await run(req, (call) => call('plat.audit_list', clinic, cursor, limit))));
  });
  return router;
}
