import { type Request, Router } from 'express';
import { z } from 'zod';
import {
  copyRequestSchema, copySchema, LOG_PAGES, logPersonSchema, logQuerySchema, newsSchema, packAdoptSchema, packNewsSchema, proofSchema, supportAnswerSchema, supportRequestSchema,
} from '@rivecore/contracts';
import { idParam, requestMeta } from '../../common/http';
import { ownIdentity, tenantContext } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import type { Downloads, ReadyFile } from '../../common/security/downloads';
import type { SessionGuard } from '../../common/security/session-guard';
import type { Call, Database } from '../../infrastructure/database/db';
import type { SignIn } from '../auth/sign-in';

/** For the people who run the clinic: activity, support access, copies of the data, news from the platform. */
export function administrationRoutes(db: Database, guard: SessionGuard, signIn: SignIn, downloads: Downloads, production: boolean) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);
  // The password can be guessed here too.
  const guesses = limiter({ windowMinutes: 15, limit: production ? 10 : 200, message: 'Too many attempts. Please wait a few minutes.', key: (req) => ownIdentity(req, 'staff').subject });
  const prove = (req: Request, { password, code }: { password: string; code?: string }) => signIn.confirm(ownIdentity(req, 'staff').subject, password, code, requestMeta(req));

  // A POST: the filter can name a patient (P-1).
  router.post('/logs/search', async (req, res) => {
    const { log, cursor, ...filter } = logQuerySchema.parse(req.body);
    res.json(LOG_PAGES[log].parse(await run(req, (call) => call('app.log_list', log, filter, cursor ?? null, 25))));
  });
  router.post('/logs/export', async (req, res) => {
    const { log, cursor, ...filter } = logQuerySchema.parse(req.body);
    void cursor;
    res.json(LOG_PAGES[log].parse(await run(req, (call) => call('app.log_export', log, filter))));
  });
  router.get('/logs/people', async (req, res) => void res.json(logPersonSchema.array().parse(await run(req, (call) => call('app.log_people')))));

  router.get('/support', async (req, res) => void res.json(supportRequestSchema.array().parse(await run(req, (call) => call('app.support_list')))));
  router.post('/support/:id/answer', async (req, res) => {
    const id = idParam(req), { answer } = supportAnswerSchema.parse(req.body);
    await run(req, (call) => call('app.support_answer', id, answer));
    guard.recheck();
    res.status(204).end();
  });

  router.get('/copies', async (req, res) => void res.json(copySchema.array().parse(await run(req, (call) => call('app.export_list')))));
  router.post('/copies', guesses, async (req, res) => {
    const { patientId, ...proof } = copyRequestSchema.parse(req.body);
    await prove(req, proof);
    res.status(201).json({ id: z.uuid().parse(await run(req, (call) => call('app.export_request', patientId))) });
  });
  router.post('/copies/:id/download', guesses, async (req, res) => {
    const id = idParam(req);
    await prove(req, proofSchema.parse(req.body));
    downloads.allow(res, { ...(await run(req, (call) => call<Omit<ReadyFile, 'tenantId'>>('app.export_open', id))), tenantId: tenantContext(req).tenantId });
  });

  router.get('/news', async (req, res) => void res.json(newsSchema.array().parse(await run(req, (call) => call('app.announcement_list')))));
  router.get('/pack-news', async (req, res) => void res.json(packNewsSchema.array().parse(await run(req, (call) => call('app.pack_news')))));
  router.post('/pack-news', async (req, res) => {
    const { names } = packAdoptSchema.parse(req.body);
    res.json({ added: await run(req, (call) => call<number>('app.pack_adopt', names)) });
  });
  return router;
}
