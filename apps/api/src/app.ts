import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { API_BASE, BUILD_HEADER, CLIENT_HEADER, IDEMPOTENCY_HEADER } from '@rivecore/contracts';
import { authenticate } from './common/middleware/authenticate';
import { errorHandler, notFoundHandler } from './common/middleware/error-handler';
import { limiter } from './common/rate-limit';
import { requireTrustedOrigin } from './common/middleware/trusted-origin';
import { Downloads } from './common/security/downloads';
import type { SecretBox } from './common/security/secrets';
import { ServiceGate } from './common/security/service-gate';
import { SessionGuard } from './common/security/session-guard';
import type { TokenService } from './common/security/tokens';
import type { Env } from './config/env';
import type { Database } from './infrastructure/database/db';
import type { FileStore } from './infrastructure/files/file-store';
import type { LiveUpdates } from './infrastructure/live/live-updates';
import type { Mailer } from './infrastructure/mail/mailer';
import type { ClinicMessenger } from './infrastructure/messages/clinic-messenger';
import { importRoutes } from './modules/administration/import.routes';
import { administrationRoutes } from './modules/administration/administration.routes';
import { ticketRoutes } from './modules/administration/tickets.routes';
import { accountRoutes, authRoutes } from './modules/auth/auth.routes';
import { SignIn, type SignInDeps } from './modules/auth/sign-in';
import { clinicRoutes } from './modules/clinic/clinic.routes';
import { setupRoutes } from './modules/clinic/setup.routes';
import { staffRoutes } from './modules/clinic/staff.routes';
import { billingRoutes } from './modules/billing/billing.routes';
import { expenseRoutes } from './modules/expenses/expenses.routes';
import { teamRoutes } from './modules/team/team.routes';
import { inventoryRoutes } from './modules/inventory/inventory.routes';
import { pharmacyRoutes } from './modules/pharmacy/pharmacy.routes';
import { clinicalRoutes } from './modules/clinical/clinical.routes';
import { dentalRoutes } from './modules/dental/dental.routes';
import { healthRoutes } from './modules/health/health.routes';
import { patientRoutes } from './modules/patients/patient.routes';
import { portalInboxRoutes } from './modules/portal/inbox.routes';
import { portalAuthRoutes } from './modules/portal/portal-auth.routes';
import { portalRoutes } from './modules/portal/portal.routes';
import { publicRoutes } from './modules/portal/public.routes';
import { operationsRoutes } from './modules/platform/operations.routes';
import { channelRoutes } from './modules/platform/channels.routes';
import { prover } from './modules/platform/prove';
import { platformTicketRoutes } from './modules/platform/tickets.routes';
import { toolRoutes } from './modules/platform/tools.routes';
import { platformRoutes } from './modules/platform/platform.routes';
import { schedulingRoutes, visitRoutes } from './modules/scheduling/scheduling.routes';

export interface AppDeps {
  env: Env;
  db: Database;
  tokens: TokenService;
  mailer: Mailer;
  messages: ClinicMessenger;
  files: FileStore;
  box: SecretBox;
  live: LiveUpdates;
  logger: Logger;
}

export function createApp({ env, db, tokens, mailer, messages, files, box, live, logger }: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.set('query parser', 'simple');

  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Method, path and status only: no headers (credentials) and no query (a patient search is patient data, P-1).
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, path: String(req.url).split('?')[0] }),
        res: (res) => ({ statusCode: res.statusCode }),
        err: () => undefined,
      },
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', CLIENT_HEADER, IDEMPOTENCY_HEADER],
      exposedHeaders: [BUILD_HEADER, 'X-Request-Id'],
      maxAge: 600,
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader(BUILD_HEADER, String(env.BUILD_NUMBER));
    res.setHeader('Cache-Control', 'no-store'); // clinical data must not stay in any cache
    next();
  });
  app.use(healthRoutes(db));
  // A whole clinic can share one address: room for all its desks. Signing in and codes have their own, strict limits.
  app.use(limiter({ windowMinutes: 1, limit: env.NODE_ENV === 'production' ? 3000 : 6000 }));

  const production = env.NODE_ENV === 'production';
  const guard = new SessionGuard(db);
  const deps: SignInDeps = {
    db, tokens, guard, mailer, messages, box, appUrl: env.APP_URL,
    platformTwoStep: env.PLATFORM_TWO_STEP === 'on',
    checkBreaches: env.PASSWORD_BREACH_CHECK ? env.PASSWORD_BREACH_CHECK === 'on' : production,
  };
  const staff = new SignIn('staff', deps), platform = new SignIn('platform', deps);

  const gate = new ServiceGate(db);
  const downloads = new Downloads(box, files, production);

  const api = express.Router();
  api.use(healthRoutes(db)); // also here, where the web app can reach it to see when the connection is back
  api.use(downloads.routes()); // before compression: the size is known, and it is compressed already
  // Sign-in is checked before the body is even read (rule A-7).
  api.use('/auth', requireTrustedOrigin(env.CORS_ORIGINS));
  api.use(['/auth/staff', '/staff'], gate.for('staff'));
  api.use(['/auth/portal', '/portal', '/public', '/visit'], gate.for('patients'));
  api.use('/visit', requireTrustedOrigin(env.CORS_ORIGINS));
  const trusted = requireTrustedOrigin(env.CORS_ORIGINS);
  api.use('/public', (req, res, next) => (req.method === 'GET' ? next() : trusted(req, res, next)));
  api.use('/staff', authenticate(tokens, guard, 'staff'));
  api.use('/platform', authenticate(tokens, guard, 'platform'));
  api.use('/portal', authenticate(tokens, guard, 'patient'));
  api.use('/staff', importRoutes(db)); // files with many rows: its own limit
  api.use(compression(), express.json({ limit: '100kb' }));
  api.use(authRoutes('staff', staff, production), authRoutes('platform', platform, production), visitRoutes(db, production), publicRoutes(db, files, production), portalAuthRoutes({ db, tokens, guard, box, messages }, production));
  api.use('/staff', accountRoutes('staff', staff, production, gate), clinicRoutes(db), setupRoutes(db, files), staffRoutes(db, guard, staff), patientRoutes(db, files), schedulingRoutes(db, guard, live), clinicalRoutes(db, files), billingRoutes(db), expenseRoutes(db, files), teamRoutes(db, files), inventoryRoutes(db), pharmacyRoutes(db), dentalRoutes(db), portalInboxRoutes(db, files), administrationRoutes(db, guard, staff, downloads, production), ticketRoutes(db));
  api.use('/portal', portalRoutes(db, files, guard, production));
  api.use('/platform', accountRoutes('platform', platform, production, gate), platformRoutes(db, guard, staff, platform), operationsRoutes(db, files, guard), platformTicketRoutes(db), toolRoutes({ db, files, guard, gate, downloads, prove: prover(platform, production), uploadsDir: join(env.FILES_DIR, 'restore') }), channelRoutes(db, box, messages, production));

  app.use(API_BASE, api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
