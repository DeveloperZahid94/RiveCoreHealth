import { type Request, Router } from 'express';
import {
  addendumSchema, allergyCheckInputSchema, allergyCheckSchema, encounterSaveSchema, encounterSchema, encounterSignSchema, encounterStartSchema, favouriteSchema, fileRefSchema, icd10Schema, letterInputSchema,
  medicineSchema, myWorkSchema, patientVisitsSchema, preparationInputSchema, preparationSchema, prescriptionDocumentSchema, prescriptionSchema, reasonSchema, rxIssueSchema, rxLineInputSchema, rxReportQuerySchema, rxReportSchema, rxSaveSchema, savedSchema,
  searchTextSchema, templateInputSchema, templateSchema, templateUpdateSchema, versionSchema, vitalsSaveSchema,
} from '@rivecore/contracts';
import { idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import type { Call, Database } from '../../infrastructure/database/db';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';

/** Visits, vitals, templates, prescriptions, items. Who may read and write what is decided in the database. */
export function clinicalRoutes(db: Database, files: FileStore) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);
  const send = sendFile(files, tenantContext);

  // ---- Visits
  router.get('/branches/:id/my-work', async (req, res) => {
    const id = idParam(req);
    res.json(myWorkSchema.parse(await run(req, (call) => call('app.my_work_get', id))));
  });
  router.post('/encounters', async (req, res) => {
    const input = encounterStartSchema.parse(req.body);
    res.json({ id: await run(req, (call) => call('app.encounter_start', input)) }); // 200: the visit may have been there
  });
  router.get('/encounters/:id', async (req, res) => {
    const id = idParam(req);
    res.json(encounterSchema.parse(await run(req, (call) => call('app.encounter_get', id))));
  });
  router.put('/encounters/:id', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = encounterSaveSchema.parse(req.body);
    res.json(versionSchema.parse({ version: await run(req, (call) => call('app.encounter_save', id, version, input)) }));
  });
  router.post('/encounters/:id/take-over', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.encounter_take_over', id));
    res.status(204).end();
  });
  router.post('/encounters/:id/discard', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.encounter_discard', id));
    res.status(204).end();
  });
  router.post('/encounters/:id/sign', async (req, res) => {
    const id = idParam(req);
    const { version } = encounterSignSchema.parse(req.body);
    await run(req, (call) => call('app.encounter_sign', id, version));
    res.status(204).end();
  });
  router.post('/encounters/:id/addenda', async (req, res) => {
    const id = idParam(req);
    const { body } = addendumSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.addendum_add', id, body)) });
  });
  router.post('/encounters/:id/letters', async (req, res) => {
    const id = idParam(req), input = letterInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.letter_add', id, input)) });
  });
  router.get('/patients/:id/visits', async (req, res) => {
    const id = idParam(req);
    res.json(patientVisitsSchema.parse(await run(req, (call) => call('app.patient_visits_get', id))));
  });
  router.post('/patients/:id/vitals', async (req, res) => {
    const id = idParam(req);
    const { branchId, values } = vitalsSaveSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.vitals_save', id, branchId, values)) });
  });
  router.get('/queue/:id/preparation', async (req, res) => {
    const id = idParam(req);
    res.json(preparationSchema.parse(await run(req, (call) => call('app.preparation_get', id))));
  });
  router.post('/queue/:id/preparation', async (req, res) => {
    const id = idParam(req), input = preparationInputSchema.parse(req.body);
    await run(req, (call) => call('app.preparation_save', id, input));
    res.status(204).end();
  });
  router.post('/vitals/:id/void', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.vitals_void', id));
    res.status(204).end();
  });

  // ---- Prescriptions
  router.put('/encounters/:id/prescription', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = rxSaveSchema.parse(req.body);
    res.json(prescriptionSchema.parse(await run(req, (call) => call('app.prescription_save', id, version, input))));
  });
  router.post('/patients/:id/allergy-check', async (req, res) => {
    const id = idParam(req);
    const { medicineCode, name } = allergyCheckInputSchema.parse(req.body);
    res.json(allergyCheckSchema.parse(await run(req, (call) => call('app.allergy_check', id, medicineCode, name))));
  });
  router.get('/prescriptions/:id', async (req, res) => {
    const id = idParam(req);
    res.json(prescriptionDocumentSchema.parse(await run(req, (call) => call('app.prescription_get', id))));
  });
  router.post('/prescriptions/:id/issue', async (req, res) => {
    const id = idParam(req);
    const { version } = rxIssueSchema.parse(req.body);
    res.json(prescriptionSchema.parse(await run(req, (call) => call('app.prescription_issue', id, version))));
  });
  router.post('/prescriptions/:id/cancel', async (req, res) => {
    const id = idParam(req);
    const { reason } = reasonSchema.parse(req.body);
    await run(req, (call) => call('app.prescription_cancel', id, reason));
    res.status(204).end();
  });
  router.get('/reports/prescriptions', async (req, res) => {
    const { from, to, branchId, practitionerId } = rxReportQuerySchema.parse(req.query);
    res.json(rxReportSchema.parse(await run(req, (call) => call('app.prescription_report_get', from, to, branchId ?? null, practitionerId ?? null))));
  });

  // ---- Searching while typing: in the body, because what is looked for says something about the patient (P-1)
  for (const [path, fn, answer] of [['medicines', 'app.medicine_search', medicineSchema], ['diagnoses', 'app.icd10_search', icd10Schema]] as const) {
    router.post(`/${path}/search`, async (req, res) => {
      const { text } = searchTextSchema.parse(req.body);
      res.json(answer.array().parse(await run(req, (call) => call(fn, text))));
    });
  }
  router.get('/favourites', async (req, res) => void res.json(favouriteSchema.array().parse(await run(req, (call) => call('app.rx_favourite_list')))));
  router.post('/favourites', async (req, res) => {
    const line = rxLineInputSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('app.rx_favourite_save', line)) });
  });
  router.delete('/favourites/:id', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.rx_favourite_remove', id));
    res.status(204).end();
  });

  // ---- Templates
  router.get('/templates', async (req, res) => void res.json(templateSchema.array().parse(await run(req, (call) => call('app.template_list')))));
  router.post('/templates', async (req, res) => {
    const input = templateInputSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await run(req, (call) => call('app.template_save', null, null, input))));
  });
  router.put('/templates/:id', async (req, res) => {
    const id = idParam(req);
    const { version, ...input } = templateUpdateSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.template_save', id, version, input))));
  });

  // ---- Signatures
  router.get('/signature', async (req, res) => send(req, res, await run(req, (call) => call<StoredFile | null>('app.signature_get', null))));
  router.put('/signature', async (req, res) => {
    const { fileId } = fileRefSchema.parse(req.body);
    await run(req, (call) => call('app.my_signature_set', fileId));
    res.status(204).end();
  });
  router.get('/practitioners/:id/signature', async (req, res) => {
    const id = idParam(req);
    await send(req, res, await run(req, (call) => call<StoredFile | null>('app.signature_get', id)));
  });
  return router;
}
