import { type Request, Router } from 'express';
import { dentalChartSchema, dentalRecordInputSchema, dentalRemoveSchema, treatmentPlanCreateSchema, treatmentPlanDocumentSchema, treatmentPlanMoveSchema, treatmentPlanUpdateSchema, savedSchema } from '@rivecore/contracts';
import { idempotencyKey, idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';

/** Tooth chart and treatment plans. What was done is recorded by signing the visit (clinical.routes.ts). */
export function dentalRoutes(db: Database) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);

  router.get('/patients/:id/dental', async (req, res) => {
    const id = idParam(req);
    res.json(dentalChartSchema.parse(await run(req, (call) => call('app.dental_chart_get', id))));
  });
  router.post('/patients/:id/dental', async (req, res) => {
    const id = idParam(req), input = dentalRecordInputSchema.parse(req.body);
    await run(req, (call) => call('app.dental_chart_record', id, input));
    res.status(204).end();
  });
  router.post('/dental-records/:id/remove', async (req, res) => {
    const id = idParam(req), { branchId, reason } = dentalRemoveSchema.parse(req.body);
    await run(req, (call) => call('app.dental_record_remove', id, branchId, reason));
    res.status(204).end();
  });

  router.post('/treatment-plans', async (req, res) => {
    const key = idempotencyKey(req), input = treatmentPlanCreateSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await run(req, (call) => call('app.treatment_plan_save', null, null, key, input))));
  });
  router.get('/treatment-plans/:id', async (req, res) => {
    const id = idParam(req);
    res.json(treatmentPlanDocumentSchema.parse(await run(req, (call) => call('app.treatment_plan_get', id))));
  });
  router.put('/treatment-plans/:id', async (req, res) => {
    const id = idParam(req), { version, ...input } = treatmentPlanUpdateSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.treatment_plan_save', id, version, null, input))));
  });
  router.post('/treatment-plans/:id/move', async (req, res) => {
    const id = idParam(req), { version, action, ...data } = treatmentPlanMoveSchema.parse(req.body);
    res.json({ id: await run(req, (call) => call('app.treatment_plan_move', id, version, action, data)) });
  });
  return router;
}
