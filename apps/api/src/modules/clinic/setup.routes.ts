import { type Request, type RequestHandler, Router } from 'express';
import {
  archiveSchema, branchDetailSchema, branchHoursSchema, NUMBER_KINDS, numberFormatInputSchema, paymentMethodInputSchema, paymentMethodUpdateSchema,
  currencyInputSchema, roomInputSchema, roomUpdateSchema, savedSchema, serviceInputSchema, serviceSchema, serviceUpdateSchema, settingsInputs, settingsSchema, siteChoiceSchema, type SettingsSection,
  setupSchema, sitePictureInput, sitePictureSchema, taxRateInputSchema, taxRateUpdateSchema, versionSchema,
} from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { idParam } from '../../common/http';
import { tenantContext } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import type { Call, Database } from '../../infrastructure/database/db';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';
import { pictureBody, takeSitePicture, takeSiteVideo, videoBody } from '../../infrastructure/files/site-picture';

/** How the clinic works: settings, opening hours, rooms, services, taxes, payment methods. */
export function setupRoutes(db: Database, files: FileStore) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'app'>) => Promise<T>) => db.tenant(tenantContext(req), work);
  const oneOf = <T extends string>(req: Request, name: string, allowed: readonly T[]): T => {
    const value = req.params[name] as T;
    if (!allowed.includes(value)) throw AppError.notFound();
    return value;
  };

  router.get('/setup', async (req, res) => void res.json(setupSchema.parse(await run(req, (call) => call('app.setup_get')))));
  router.get('/settings', async (req, res) => void res.json(settingsSchema.parse(await run(req, (call) => call('app.settings_get')))));
  router.get('/site-templates', async (req, res) => void res.json(siteChoiceSchema.parse(await run(req, (call) => call('app.site_template_list')))));

  // ---- Pictures of the website
  const send = sendFile(files, tenantContext), uploads = limiter({ windowMinutes: 5, limit: 60, message: 'Many files at once. Please wait a few minutes.', key: (req) => tenantContext(req).userId });
  const allowed: RequestHandler = async (req, _res, next) => (await run(req, (call) => call('app.site_picture_list', true)), next()); // before the bytes are taken in
  router.get('/site-pictures', async (req, res) => void res.json(sitePictureSchema.array().parse(await run(req, (call) => call('app.site_picture_list', false)))));
  router.post('/site-pictures', uploads, allowed, pictureBody, (req, res) => takeSitePicture(files, tenantContext(req).tenantId, req, res, (id, mime, size, sha256, save) =>
    run(req, async (call) => { await call('app.site_picture_add', id, mime, size, sha256); await save(); })));
  router.post('/site-videos', uploads, allowed, videoBody, (req, res) => takeSiteVideo(files, tenantContext(req).tenantId, req, res, (id, mime, size, sha256, save) =>
    run(req, async (call) => { await call('app.site_picture_add', id, mime, size, sha256); await save(); })));
  router.post('/site-pictures/:id/poster', uploads, allowed, pictureBody, (req, res) => {
    const video = idParam(req);
    return takeSitePicture(files, tenantContext(req).tenantId, req, res, (id, mime, size, sha256, save) => run(req, async (call) => { await call('app.site_poster_add', video, id, mime, size, sha256); await save(); }));
  });
  router.get('/site-pictures/:id', async (req, res) => {
    const id = idParam(req);
    await send(req, res, await run(req, (call) => call<StoredFile | null>('app.site_picture_get', id)));
  });
  router.put('/site-pictures/:id', async (req, res) => {
    const id = idParam(req), { alt } = sitePictureInput.parse(req.body);
    await run(req, (call) => call('app.site_picture_change', id, alt));
    res.status(204).end();
  });
  router.delete('/site-pictures/:id', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('app.site_picture_change', id, null));
    res.status(204).end();
  });
  router.put('/settings/currency', async (req, res) => {
    const { version, currency, confirmed } = currencyInputSchema.parse(req.body);
    res.json(versionSchema.parse({ version: await run(req, (call) => call('app.currency_set', version, currency, confirmed)) }));
  });
  router.put('/settings/:section', async (req, res) => {
    const section = oneOf(req, 'section', Object.keys(settingsInputs) as SettingsSection[]);
    const { version, ...data } = settingsInputs[section].parse(req.body);
    res.json(versionSchema.parse({ version: await run(req, (call) => call('app.settings_update', version, section, data)) }));
  });
  router.put('/numbers/:kind', async (req, res) => {
    const kind = oneOf(req, 'kind', NUMBER_KINDS);
    const { prefix, digits, nextValue } = numberFormatInputSchema.parse(req.body);
    await run(req, (call) => call('app.number_format_set', kind, prefix, digits, nextValue));
    res.status(204).end();
  });

  // Small records with the same shape: add one, change or archive one.
  for (const [path, fn, input, update] of [
    ['/tax-rates', 'app.tax_rate_save', taxRateInputSchema, taxRateUpdateSchema],
    ['/payment-methods', 'app.payment_method_save', paymentMethodInputSchema, paymentMethodUpdateSchema],
    ['/services', 'app.service_save', serviceInputSchema, serviceUpdateSchema],
  ] as const) {
    router.post(path, async (req, res) => {
      const data = input.parse(req.body);
      res.status(201).json(savedSchema.parse(await run(req, (call) => call(fn, null, null, data))));
    });
    router.put(`${path}/:id`, async (req, res) => {
      const id = idParam(req);
      const { version, ...data } = update.parse(req.body);
      res.json(savedSchema.parse(await run(req, (call) => call(fn, id, version, data))));
    });
  }
  router.get('/services', async (req, res) => void res.json(serviceSchema.array().parse(await run(req, (call) => call('app.service_list')))));

  router.get('/branches/:id', async (req, res) => {
    const id = idParam(req);
    res.json(branchDetailSchema.parse(await run(req, (call) => call('app.branch_get', id))));
  });
  router.put('/branches/:id/hours', async (req, res) => {
    const id = idParam(req);
    const { version, hours, holidays } = branchHoursSchema.parse(req.body);
    // As text: the driver would turn a JavaScript array into a PostgreSQL array, not into JSON.
    res.json(versionSchema.parse({ version: await run(req, (call) => call('app.branch_hours_set', id, version, JSON.stringify(hours), JSON.stringify(holidays))) }));
  });
  router.post('/branches/:id/archive', async (req, res) => {
    const id = idParam(req);
    const { version } = archiveSchema.parse(req.body);
    await run(req, (call) => call('app.branch_archive', id, version));
    res.status(204).end();
  });
  router.post('/branches/:id/rooms', async (req, res) => {
    const branch = idParam(req);
    const data = roomInputSchema.parse(req.body);
    res.status(201).json(savedSchema.parse(await run(req, (call) => call('app.room_save', null, null, branch, data))));
  });
  router.put('/branches/:id/rooms/:roomId', async (req, res) => {
    const branch = idParam(req), room = idParam(req, 'roomId');
    const { version, ...data } = roomUpdateSchema.parse(req.body);
    res.json(savedSchema.parse(await run(req, (call) => call('app.room_save', room, version, branch, data))));
  });
  return router;
}
