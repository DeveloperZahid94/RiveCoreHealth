import { type Request, Router } from 'express';
import { adminReplySchema, adminTicketListSchema, adminTicketQuerySchema, adminTicketSchema, ticketUpdateSchema } from '@rivecore/contracts';
import { idParam } from '../../common/http';
import { platformContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';

/** The requests of all clinics, for our team (docs 6.7). */
export function platformTicketRoutes(db: Database) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'plat'>) => Promise<T>) => db.platform(platformContext(req), work);

  router.get('/tickets', async (req, res) => {
    const { offset, ...filter } = adminTicketQuerySchema.parse(req.query);
    res.json(adminTicketListSchema.parse(await run(req, (call) => call('plat.ticket_list', filter, offset))));
  });
  router.get('/tickets/:id', async (req, res) => {
    const id = idParam(req);
    res.json(adminTicketSchema.parse(await run(req, (call) => call('plat.ticket_get', id))));
  });
  router.post('/tickets/:id/messages', async (req, res) => {
    const id = idParam(req), { body, note, status } = adminReplySchema.parse(req.body);
    await run(req, (call) => call('plat.ticket_reply', id, body, note, status));
    res.status(204).end();
  });
  router.put('/tickets/:id', async (req, res) => {
    const id = idParam(req), { version, ...input } = ticketUpdateSchema.parse(req.body);
    await run(req, (call) => call('plat.ticket_update', id, version, input));
    res.status(204).end();
  });
  return router;
}
