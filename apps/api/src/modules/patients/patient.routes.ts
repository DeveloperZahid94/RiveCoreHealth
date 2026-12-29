import { createHash, randomUUID } from 'node:crypto';
import express, { type Request, type RequestHandler, Router } from 'express';
import {
  consentInputSchema, documentInputSchema, documentSchema, fileRefSchema, fileSchema, healthItemInputSchema, healthItemUpdateSchema, mergeSchema, noAllergiesSchema,
  patientCreateSchema, patientDuplicateSchema, patientLineSchema, patientPageSchema, patientSchema, patientSearchSchema, patientUpdateSchema, restrictSchema, savedSchema, timelineSchema,
} from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import type { Call, Database } from '../../infrastructure/database/db';
import { cleanFile } from '../../infrastructure/files/clean-file';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';

/** Patients and their files. Who may see what is decided in the database. */
export function patientRoutes(db: Database, files: FileStore) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);
  const send = sendFile(files, tenantContext);

  // ---- Files: first the bytes, then the record that uses them, so that titles stay out of addresses and headers.
  const uploads = limiter({ windowMinutes: 5, limit: 100, message: 'Many files at once. Please wait a few minutes.', key: (req) => tenantContext(req).userId });
  const allowed: RequestHandler = async (req, _res, next) => (await run(req, (call) => call('app.media_allowed')), next()); // before the bytes are taken in
  router.post('/files', uploads, allowed, express.raw({ type: 'application/octet-stream', limit: '15mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError(400, 'file_type', 'Choose a file');
    const { tenantId } = tenantContext(req);
    const { mime, bytes } = await cleanFile(req.body);
    const id = randomUUID();
    await run(req, async (call) => {
      await call('app.media_register', id, mime, bytes.length, createHash('sha256').update(bytes).digest());
      await files.save(tenantId, id, bytes); // inside the transaction: no record without its bytes
    }).catch(async (e) => {
      await files.remove(tenantId, id).catch(() => undefined);
      throw e;
    });
    res.status(201).json(fileSchema.parse({ id }));
  });
  router.get('/logo', async (req, res) => send(req, res, await run(req, (call) => call<StoredFile | null>('app.logo_get'))));
  router.put('/logo', async (req, res) => {
    const { fileId } = fileRefSchema.parse(req.body);
    await run(req, (call) => call('app.logo_set', fileId));
    res.status(204).end();
  });

  // ---- Finding and registering
  router.post('/patients/search', async (req, res) => {
    const { text, offset } = patientSearchSchema.parse(req.body);
    res.json(patientPageSchema.parse(await run(req, (call) => call('app.patient_search', text, offset))));
  });
  router.post('/patients/duplicates', async (req, res) => {
    const input = patientDuplicateSchema.parse(req.body);
    res.json(patientLineSchema.array().parse(await run(req, (call) => call('app.patient_duplicates_find', input))));
  });
  router.post('/patients', async (req, res) => {
    const input = patientCreateSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await run(req, (call) => call('app.patient_save', null, null, input))));
  });

  // ---- One patient
  router.get('/patients/:id', async (req, res) => {
    const id = idParam(req);
    res.json(patientSchema.parse(await run(req, (call) => call('app.patient_get', id))));
  });
  router.put('/patients/:id', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = patientUpdateSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.patient_save', id, version, input))));
  });
  router.get('/patients/:id/timeline', async (req, res) => {
    const id = idParam(req);
    res.json(timelineSchema.parse(await run(req, (call) => call('app.patient_timeline_get', id))));
  });
  router.get('/patients/:id/photo', async (req, res) => {
    const id = idParam(req);
    await send(req, res, await run(req, (call) => call<StoredFile | null>('app.patient_photo_get', id)));
  });
  router.put('/patients/:id/photo', async (req, res) => {
    const id = idParam(req);
    const { fileId } = fileRefSchema.parse(req.body);
    await run(req, (call) => call('app.patient_photo_set', id, fileId));
    res.status(204).end();
  });
  router.put('/patients/:id/restriction', async (req, res) => {
    const id = idParam(req);
    const { version, restricted, userIds } = restrictSchema.parse(req.body);
    await run(req, (call) => call('app.patient_restrict', id, version, restricted, userIds));
    res.status(204).end();
  });
  router.post('/patients/:id/merge', async (req, res) => {
    const id = idParam(req);
    const { intoId } = mergeSchema.parse(req.body);
    await run(req, (call) => call('app.patient_merge', id, intoId));
    res.status(204).end();
  });
  router.post('/patients/:id/unmerge', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.patient_unmerge', id));
    res.status(204).end();
  });

  // ---- Medical background
  router.post('/patients/:id/health', async (req, res) => {
    const id = idParam(req);
    const input = healthItemInputSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await run(req, (call) => call('app.health_item_save', id, null, null, input))));
  });
  router.put('/patients/:id/health/:item', async (req, res) => {
    const id = idParam(req), item = idParam(req, 'item');
    const { version, ...input } = healthItemUpdateSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.health_item_save', id, item, version, input))));
  });
  router.put('/patients/:id/no-known-allergies', async (req, res) => {
    const id = idParam(req);
    const { none } = noAllergiesSchema.parse(req.body);
    await run(req, (call) => call('app.no_known_allergies_set', id, none));
    res.status(204).end();
  });

  // ---- Documents and consents
  router.get('/patients/:id/documents', async (req, res) => {
    const id = idParam(req);
    res.json(documentSchema.array().parse(await run(req, (call) => call('app.document_list', id))));
  });
  router.post('/patients/:id/documents', async (req, res) => {
    const id = idParam(req);
    const input = documentInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.document_add', id, input)) });
  });
  router.get('/documents/:id/file', async (req, res) => {
    const id = idParam(req);
    await send(req, res, await run(req, (call) => call<StoredFile>('app.document_open', id)));
  });
  router.post('/documents/:id/archive', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.document_archive', id));
    res.status(204).end();
  });
  router.post('/patients/:id/consents', async (req, res) => {
    const id = idParam(req);
    const input = consentInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.consent_record', id, input)) });
  });
  router.post('/consents/:id/withdraw', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.consent_withdraw', id));
    res.status(204).end();
  });
  return router;
}
