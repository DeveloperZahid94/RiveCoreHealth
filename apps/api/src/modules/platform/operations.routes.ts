import { type Request, type RequestHandler, Router } from 'express';
import {
  announcementInputSchema, announcementSchema, announcementUpdateSchema, backupSchema, categoryCreateSchema, categorySchema, categoryUpdateSchema, clinicDeleteSchema, clinicSiteInput, clinicSiteSchema, sitePictureInput, medicineCreateSchema, medicinePageSchema,
  medicineQuerySchema, medicineUpdateSchema, operationsSchema, proofSchema, subscriptionPaymentInputSchema, subscriptionPaymentSchema, siteGiveSchema, siteTemplateCreateSchema, siteTemplateSchema, siteTemplateUpdateSchema, supportAskSchema, supportGrantSchema, usageSchema,
} from '@rivecore/contracts';
import { z } from 'zod';
import { AppError } from '../../common/errors';
import { idempotencyKey, idParam, requestMeta } from '../../common/http';
import { ownIdentity, platformContext } from '../../common/middleware/authenticate';
import { limiter } from '../../common/rate-limit';
import type { Downloads, ReadyFile } from '../../common/security/downloads';
import { hashToken, newToken } from '../../common/security/secrets';
import type { SessionGuard } from '../../common/security/session-guard';
import type { Call, Database } from '../../infrastructure/database/db';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';
import { pictureBody, takeSitePicture } from '../../infrastructure/files/site-picture';
import type { SignIn } from '../auth/sign-in';

/** Super Admin console, second part: money, support, announcements, catalogue, operations, deletion. */
export function operationsRoutes(db: Database, files: FileStore, guard: SessionGuard, platform: SignIn, downloads: Downloads, production: boolean) {
  const router = Router();
  const run = <T>(req: Request, work: (call: Call<'plat'>) => Promise<T>) => db.platform(platformContext(req), work);
  const guesses = limiter({ windowMinutes: 15, limit: production ? 10 : 200, message: 'Too many attempts. Please wait a few minutes.', key: (req) => ownIdentity(req, 'platform').subject });
  const prove = (req: Request, { password, code }: { password: string; code?: string }) => platform.confirm(ownIdentity(req, 'platform').subject, password, code, requestMeta(req));
  const codeParam = (req: Request, shape: RegExp) => {
    const code = String(req.params['code']);
    if (!shape.test(code)) throw AppError.notFound();
    return code;
  };

  router.get('/clinics/:id/payments', async (req, res) => {
    const id = idParam(req);
    res.json(subscriptionPaymentSchema.array().parse(await run(req, (call) => call('plat.payment_list', id))));
  });
  router.post('/clinics/:id/payments', async (req, res) => {
    const id = idParam(req), key = idempotencyKey(req), input = subscriptionPaymentInputSchema.parse(req.body);
    await run(req, (call) => call('plat.payment_record', key, id, input));
    res.status(201).end();
  });
  router.get('/usage', async (req, res) => void res.json(usageSchema.array().parse(await run(req, (call) => call('plat.usage_list')))));

  // ---- Support access
  router.get('/support', async (req, res) => {
    const { clinic } = z.object({ clinic: z.uuid().optional() }).parse(req.query);
    res.json(supportGrantSchema.array().parse(await run(req, (call) => call('plat.support_list', clinic ?? null))));
  });
  router.post('/clinics/:id/support', async (req, res) => {
    const id = idParam(req), { reason, scope, minutes } = supportAskSchema.parse(req.body);
    res.status(201).json({ id: await run(req, (call) => call('plat.support_ask', id, reason, scope, minutes)) });
  });
  router.post('/support/:id/answer', async (req, res) => {
    const id = idParam(req), { give } = z.object({ give: z.boolean() }).parse(req.body);
    await run(req, (call) => call('plat.support_answer', id, give));
    res.status(204).end();
  });
  router.post('/support/:id/open', async (req, res) => {
    const id = idParam(req), code = newToken();
    await run(req, (call) => call('plat.support_open', id, hashToken(code)));
    res.json({ code });
  });
  router.post('/support/:id/end', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('plat.support_end', id));
    guard.recheck();
    res.status(204).end();
  });

  // ---- Announcements
  router.get('/announcements', async (req, res) => void res.json(announcementSchema.array().parse(await run(req, (call) => call('plat.announcement_list')))));
  router.post('/announcements', async (req, res) => {
    const input = announcementInputSchema.parse(req.body);
    await run(req, (call) => call('plat.announcement_save', null, null, input));
    res.status(201).end();
  });
  router.put('/announcements/:id', async (req, res) => {
    const id = idParam(req), { version, ...input } = announcementUpdateSchema.parse(req.body);
    await run(req, (call) => call('plat.announcement_save', id, version, input));
    res.status(204).end();
  });

  // ---- Catalogue
  router.get('/categories', async (req, res) => void res.json(categorySchema.array().parse(await run(req, (call) => call('plat.category_list')))));
  router.post('/categories', async (req, res) => {
    const { code, ...input } = categoryCreateSchema.parse(req.body);
    await run(req, (call) => call('plat.category_save', code, null, input));
    res.status(201).end();
  });
  router.put('/categories/:code', async (req, res) => {
    const code = codeParam(req, /^[a-z_]{2,40}$/), { version, ...input } = categoryUpdateSchema.parse(req.body);
    await run(req, (call) => call('plat.category_save', code, version, input));
    res.status(204).end();
  });
  router.get('/medicines', async (req, res) => {
    const { q, cursor } = medicineQuerySchema.parse(req.query);
    res.json(medicinePageSchema.parse(await run(req, (call) => call('plat.medicine_list', q ?? null, cursor ?? null, 25))));
  });
  router.post('/medicines', async (req, res) => {
    const { code, ...input } = medicineCreateSchema.parse(req.body);
    await run(req, (call) => call('plat.medicine_save', code, null, input));
    res.status(201).end();
  });
  router.put('/medicines/:code', async (req, res) => {
    const code = codeParam(req, /^[a-z0-9-]{2,120}$/), { version, ...input } = medicineUpdateSchema.parse(req.body);
    await run(req, (call) => call('plat.medicine_save', code, version, input));
    res.status(204).end();
  });

  // ---- Websites of the clinics
  router.get('/site-templates', async (req, res) => void res.json(siteTemplateSchema.array().parse(await run(req, (call) => call('plat.site_template_list')))));
  router.post('/site-templates', async (req, res) => {
    const { code, ...input } = siteTemplateCreateSchema.parse(req.body);
    await run(req, (call) => call('plat.site_template_save', code, null, input));
    res.status(201).end();
  });
  router.put('/site-templates/:code', async (req, res) => {
    const code = codeParam(req, /^[a-z_]{2,40}$/), { version, ...input } = siteTemplateUpdateSchema.parse(req.body);
    await run(req, (call) => call('plat.site_template_save', code, version, input));
    res.status(204).end();
  });
  router.put('/clinics/:id/site', async (req, res) => {
    const id = idParam(req), { version, template } = siteGiveSchema.parse(req.body);
    await run(req, (call) => call('plat.tenant_site_set', id, version, template));
    res.status(204).end();
  });

  // The words, parts and pictures of one clinic's website, written for it
  const send = sendFile(files, () => { throw AppError.notFound(); }), uploads = limiter({ windowMinutes: 5, limit: 60, message: 'Many files at once. Please wait a few minutes.', key: (req) => ownIdentity(req, 'platform').subject });
  const allowed: RequestHandler = async (req, _res, next) => { const id = idParam(req); await run(req, (call) => call('plat.tenant_site_picture_get', id, null)); next(); };
  const picture = (req: Request) => { const id = String(req.params['picture']); if (!z.uuid().safeParse(id).success) throw AppError.notFound(); return id; };
  router.get('/clinics/:id/website', async (req, res) => {
    const id = idParam(req);
    res.json(clinicSiteSchema.parse(await run(req, (call) => call('plat.tenant_site_get', id))));
  });
  router.put('/clinics/:id/website', async (req, res) => {
    const id = idParam(req), { version, ...site } = clinicSiteInput.parse(req.body);
    await run(req, (call) => call('plat.tenant_site_save', id, version, site));
    res.status(204).end();
  });
  router.post('/clinics/:id/site-pictures', uploads, allowed, pictureBody, (req, res) => {
    const tenant = idParam(req);
    return takeSitePicture(files, tenant, req, res, (id, mime, size, sha256, save) => run(req, async (call) => { await call('plat.tenant_site_picture_add', tenant, id, mime, size, sha256); await save(); }));
  });
  router.get('/clinics/:id/site-pictures/:picture', async (req, res) => {
    const id = idParam(req), file = picture(req);
    await send(req, res, await run(req, (call) => call<(StoredFile & { tenantId: string }) | null>('plat.tenant_site_picture_get', id, file)));
  });
  router.put('/clinics/:id/site-pictures/:picture', async (req, res) => {
    const id = idParam(req), file = picture(req), { alt } = sitePictureInput.parse(req.body);
    await run(req, (call) => call('plat.tenant_site_picture_change', id, file, alt));
    res.status(204).end();
  });
  router.delete('/clinics/:id/site-pictures/:picture', async (req, res) => {
    const id = idParam(req), file = picture(req);
    await run(req, (call) => call('plat.tenant_site_picture_change', id, file, null));
    res.status(204).end();
  });

  router.get('/operations', async (req, res) => void res.json(operationsSchema.parse(await run(req, (call) => call('plat.operations_get')))));

  // ---- Deleting a clinic
  router.get('/clinics/:id/backup', async (req, res) => {
    const id = idParam(req);
    res.json(backupSchema.parse(await run(req, (call) => call('plat.backup_get', id))));
  });
  router.post('/clinics/:id/backup', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('plat.backup_start', id));
    res.status(201).end();
  });
  router.post('/clinics/:id/backup/download', guesses, async (req, res) => {
    const id = idParam(req);
    await prove(req, proofSchema.parse(req.body));
    downloads.allow(res, await run(req, (call) => call<ReadyFile>('plat.backup_open', id)));
  });
  router.post('/clinics/:id/delete', guesses, async (req, res) => {
    const id = idParam(req), { slug, sha256, reason, ...proof } = clinicDeleteSchema.parse(req.body);
    await prove(req, proof);
    await db.platform(platformContext(req), (call) => call('plat.tenant_delete', id, slug, Buffer.from(sha256, 'hex'), reason), 600);
    guard.recheck();
    res.status(204).end();
  });
  router.post('/clinics/:id/delete-demo', async (req, res) => {
    const id = idParam(req);
    await run(req, (call) => call('plat.demo_delete', id));
    guard.recheck();
    res.status(204).end();
  });
  return router;
}
