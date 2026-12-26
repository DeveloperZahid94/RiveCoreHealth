import { Router } from 'express';
import { branchInputSchema, branchSchema, branchUpdateSchema, clinicSchema, savedSchema } from '@rivecore/contracts';
import { idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Database } from '../../infrastructure/database/db';

export function clinicRoutes(db: Database) {
  const router = Router();

  router.get('/clinic', async (req, res) => {
    res.json(clinicSchema.parse(await db.tenant(tenantContext(req), (call) => call('app.tenant_get'))));
  });

  router.get('/branches', async (req, res) => {
    res.json(branchSchema.array().parse(await db.tenant(tenantContext(req), (call) => call('app.branch_list'))));
  });

  router.post('/branches', async (req, res) => {
    const input = branchInputSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await db.tenant(tenantContext(req), (call) => call('app.branch_save', null, null, input))));
  });

  router.put('/branches/:id', async (req, res) => {
    const { version, ...input } = branchUpdateSchema.parse(req.body);
    const id = idParam(req);
    res.json(savedSchema.parse(await db.tenant(tenantContext(req), (call) => call('app.branch_save', id, version, input))));
  });

  return router;
}
