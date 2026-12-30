import { type Request, Router } from 'express';
import { reviewDecideSchema, reviewListQuerySchema, reviewListSchema, ticketInputSchema, ticketListQuerySchema, ticketListSchema, ticketReplySchema, supportTicketSchema } from '@rivecore/contracts';
import { z } from 'zod';
import { idempotencyKey, idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';

/** What people write: requests to our support team (docs 6.7), and the reviews of patients (docs 5.12). */
export function ticketRoutes(db: Database) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);

  router.get('/tickets', async (req, res) => {
    const { all, offset } = ticketListQuerySchema.parse(req.query);
    res.json(ticketListSchema.parse(await run(req, (call) => call('app.ticket_list', all === 'false', offset))));
  });
  router.post('/tickets', async (req, res) => {
    const key = idempotencyKey(req), input = ticketInputSchema.parse(req.body);
    res.status(201).json({ id: z.uuid().parse(await run(req, (call) => call('app.ticket_create', key, input))) });
  });
  router.get('/tickets/:id', async (req, res) => {
    const id = idParam(req);
    res.json(supportTicketSchema.parse(await run(req, (call) => call('app.ticket_get', id))));
  });
  router.post('/tickets/:id/messages', async (req, res) => {
    const id = idParam(req), { body, solved } = ticketReplySchema.parse(req.body);
    await run(req, (call) => call('app.ticket_reply', id, body, solved));
    res.status(204).end();
  });

  router.get('/reviews', async (req, res) => {
    const { status, offset } = reviewListQuerySchema.parse(req.query);
    res.json(reviewListSchema.parse(await run(req, (call) => call('app.review_list', status ?? null, offset))));
  });
  router.put('/reviews/:id', async (req, res) => {
    const id = idParam(req), { version, publish, reply } = reviewDecideSchema.parse(req.body);
    await run(req, (call) => call('app.review_decide', id, version, publish, reply));
    res.status(204).end();
  });
  return router;
}
