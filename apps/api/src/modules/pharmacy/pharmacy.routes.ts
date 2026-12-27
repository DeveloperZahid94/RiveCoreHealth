import { type Request, Router } from 'express';
import { dispensationPageSchema, dispensationSchema, dispensationsQuerySchema, dispenseInputSchema, dispenseQueueSchema, dispenseSchema, handedOutSchema, returnInputSchema, saleInputSchema } from '@rivecore/contracts';
import { idempotencyKey, idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';

/** Dispensing, counter sales, returns. Stock and invoice change together, or not at all (I-6). */
export function pharmacyRoutes(db: Database) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);

  router.get('/branches/:id/dispense-queue', async (req, res) => {
    const id = idParam(req);
    res.json(dispenseQueueSchema.parse(await run(req, (call) => call('app.dispense_queue_get', id))));
  });
  router.get('/prescriptions/:id/dispense/:location', async (req, res) => {
    const id = idParam(req), location = idParam(req, 'location');
    res.json(dispenseSchema.parse(await run(req, (call) => call('app.dispense_get', id, location))));
  });
  router.post('/prescriptions/:id/dispense', async (req, res) => {
    const id = idParam(req), key = idempotencyKey(req), input = dispenseInputSchema.parse(req.body);
    res.status(201).json(handedOutSchema.parse(await run(req, (call) => call('app.prescription_dispense', id, key, input))));
  });
  router.post('/sales', async (req, res) => {
    const key = idempotencyKey(req), input = saleInputSchema.parse(req.body);
    res.status(201).json(handedOutSchema.parse(await run(req, (call) => call('app.counter_sale_create', key, input))));
  });
  router.post('/dispensations/search', async (req, res) => {
    const { branchId, text, before } = dispensationsQuerySchema.parse(req.body);
    res.json(dispensationPageSchema.parse(await run(req, (call) => call('app.dispensation_list', branchId, text, before))));
  });
  router.get('/dispensations/:id', async (req, res) => {
    const id = idParam(req);
    res.json(dispensationSchema.parse(await run(req, (call) => call('app.dispensation_get', id))));
  });
  router.post('/dispensations/:id/returns', async (req, res) => {
    const id = idParam(req), key = idempotencyKey(req), input = returnInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.patient_return_post', id, key, input)) });
  });
  return router;
}
