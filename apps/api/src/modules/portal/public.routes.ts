import { type Request, Router } from 'express';
import {
  bookableTimesSchema, holdInputSchema, holdReleaseSchema, holdSchema, linkTokenSchema, publicClinicSchema, publicTimesQuerySchema, queueScreenSchema, recallLinkSchema,
} from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { idParam, requestMeta } from '../../common/http';
import { limiter } from '../../common/rate-limit';
import { hashToken, newToken } from '../../common/security/secrets';
import type { Call, Database } from '../../infrastructure/database/db';
import type { FileStore } from '../../infrastructure/files/file-store';
import { sendFile, type StoredFile } from '../../infrastructure/files/send-file';

const SLUG = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
/** The clinic's public address. The database turns it into a clinic, and only while its portal is open. */
export function slugParam(req: Request): string {
  const slug = String(req.params['slug']);
  if (!SLUG.test(slug)) throw AppError.notFound();
  return slug;
}

/** What anybody may see and do without signing in (docs 5.7): the clinic's page, free times, and keeping one for five minutes. */
export function publicRoutes(db: Database, files: FileStore, production: boolean) {
  const router = Router();
  const at = '/public/clinics/:slug';
  const run = <T>(req: Request, work: (call: Call<'sys'>) => Promise<T>) => db.system(requestMeta(req), work);
  const send = sendFile(files, () => { throw AppError.notFound(); });
  const looking = limiter({ windowMinutes: 1, limit: production ? 120 : 6000 });
  const holding = limiter({ windowMinutes: 15, limit: production ? 60 : 2000, message: 'Too many attempts. Please wait a few minutes.' });

  router.get(at, looking, async (req, res) => {
    const slug = slugParam(req);
    const clinic = await run(req, (call) => call('sys.public_clinic_get', slug));
    if (!clinic) throw new AppError(404, 'portal_closed', 'Online booking is not open here. Please contact the clinic.');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(publicClinicSchema.parse(clinic));
  });
  router.get(`${at}/manifest.webmanifest`, looking, async (req, res) => {
    const slug = slugParam(req);
    const clinic = await run(req, (call) => call<{ name: string } | null>('sys.public_clinic_get', slug));
    if (!clinic) throw AppError.notFound();
    res.setHeader('Cache-Control', 'public, max-age=3600');
    // Its own app for each clinic, and only for the clinic's pages.
    res.type('application/manifest+json').send(JSON.stringify({
      id: `/c/${slug}`, name: clinic.name, short_name: clinic.name.slice(0, 24), start_url: `/c/${slug}`, scope: `/c/${slug}`, display: 'standalone', background_color: '#ffffff', theme_color: '#0f766e',
      icons: [{ src: '/c/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/c/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/c/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    }));
  });
  const picture = (id: (req: Request) => string | null) => async (req: Request, res: Parameters<typeof send>[1]) => {
    const slug = slugParam(req), practitioner = id(req);
    const file = await run(req, (call) => call<(StoredFile & { tenantId: string }) | null>('sys.public_file_get', slug, practitioner));
    res.setHeader('Cache-Control', 'public, max-age=300');
    await send(req, res, file);
  };
  // What a picture shows never changes: a new one has a new id.
  router.get(`${at}/pictures/:id`, looking, async (req, res) => {
    const slug = slugParam(req), id = idParam(req);
    const file = await run(req, (call) => call<(StoredFile & { tenantId: string }) | null>('sys.public_site_picture_get', slug, id));
    if (!file) throw AppError.notFound();
    res.setHeader('Cache-Control', 'public, max-age=604800');
    await send(req, res, file);
  });
  router.get(`${at}/logo`, looking, picture(() => null));
  router.get(`${at}/practitioners/:id/photo`, looking, picture((req) => idParam(req)));

  router.get(`${at}/times`, looking, async (req, res) => {
    const slug = slugParam(req), q = publicTimesQuerySchema.parse(req.query);
    res.json(bookableTimesSchema.parse(await run(req, (call) => call('sys.public_availability_get', slug, q.branchId, q.serviceId, q.practitionerId ?? null, q.from ?? null, q.days))));
  });
  router.post(`${at}/hold`, holding, async (req, res) => {
    const slug = slugParam(req), { hold, ...input } = holdInputSchema.parse(req.body);
    const token = newToken();
    const held = await run(req, (call) => call<object>('sys.portal_hold_place', slug, hold && hashToken(hold), hashToken(token), input));
    res.status(201).json(holdSchema.parse({ ...held, hold: token }));
  });
  router.post(`${at}/hold/release`, holding, async (req, res) => {
    const slug = slugParam(req), { hold } = holdReleaseSchema.parse(req.body);
    await run(req, (call) => call('sys.portal_hold_release', slug, hashToken(hold)));
    res.status(204).end();
  });

  // ---- Links that carry their own token: in the body, never in an address.
  const link = limiter({ windowMinutes: 15, limit: production ? 60 : 1000 });
  for (const [path, fn] of [['get', 'sys.recall_link_get'], ['stop', 'sys.recall_link_stop']] as const) {
    router.post(`/public/recall-emails/${path}`, link, async (req, res) => {
      const { token } = linkTokenSchema.parse(req.body);
      res.json(recallLinkSchema.parse(await run(req, (call) => call(fn, hashToken(token)))));
    });
  }
  router.post('/public/queue-screen', limiter({ windowMinutes: 1, limit: production ? 60 : 1000 }), async (req, res) => {
    const { token } = linkTokenSchema.parse(req.body);
    res.json(queueScreenSchema.parse(await run(req, (call) => call('sys.queue_screen_get', hashToken(token)))));
  });
  return router;
}
