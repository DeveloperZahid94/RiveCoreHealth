import { type Request, Router } from 'express';
import { fileRefSchema, patientPortalSchema, portalInboxSchema, portalLinkActionSchema, releaseSchema } from '@rivecore/contracts';
import { idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import { hashToken, newToken } from '../../common/security/secrets';
import type { Call, Database } from '../../infrastructure/database/db';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';

/** What the clinic does about its portal: answers requests, confirms relationships, releases documents. */
export function portalInboxRoutes(db: Database, files: FileStore) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);
  const send = sendFile(files, tenantContext);

  router.get('/branches/:id/online', async (req, res) => {
    const id = idParam(req);
    res.json(portalInboxSchema.parse(await run(req, (call) => call('app.portal_inbox_get', id))));
  });
  router.post('/appointments/:id/approve', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.appointment_approve', id));
    res.status(204).end();
  });
  router.post('/portal-links/:id', async (req, res) => {
    const id = idParam(req), { action } = portalLinkActionSchema.parse(req.body);
    await run(req, (call) => call('app.portal_link_update', id, action));
    res.status(204).end();
  });
  router.get('/patients/:id/portal', async (req, res) => {
    const id = idParam(req);
    res.json(patientPortalSchema.parse(await run(req, (call) => call('app.patient_portal_get', id))));
  });
  router.put('/documents/:id/released', async (req, res) => {
    const id = idParam(req), { released } = releaseSchema.parse(req.body);
    await run(req, (call) => call('app.document_release', id, released));
    res.status(204).end();
  });
  router.get('/people/:id/photo', async (req, res) => {
    const id = idParam(req);
    await send(req, res, await run(req, (call) => call<StoredFile | null>('app.practitioner_photo_get', id)));
  });
  router.put('/people/:id/photo', async (req, res) => {
    const id = idParam(req), { fileId } = fileRefSchema.parse(req.body);
    await run(req, (call) => call('app.practitioner_photo_set', id, fileId));
    res.status(204).end();
  });
  // The link is shown once: the database keeps only its hash.
  router.post('/branches/:id/queue-screen', async (req, res) => {
    const id = idParam(req), token = newToken();
    await run(req, (call) => call('app.queue_screen_set', id, hashToken(token)));
    res.status(201).json({ token });
  });
  router.delete('/branches/:id/queue-screen', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.queue_screen_set', id, null));
    res.status(204).end();
  });
  return router;
}
