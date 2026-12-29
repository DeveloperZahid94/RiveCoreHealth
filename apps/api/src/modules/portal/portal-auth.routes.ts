import { type CookieOptions, type Request, type Response, Router } from 'express';
import { API_BASE, portalCodeRequestSchema, portalCodeSchema, type Session } from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { requestMeta } from '../../common/http';
import { ipKey, limiter } from '../../common/rate-limit';
import { hashToken, newCode, newToken, type SecretBox } from '../../common/security/secrets';
import type { SessionGuard } from '../../common/security/session-guard';
import { ACCESS_TOKEN_TTL_SECONDS, type TokenService } from '../../common/security/tokens';
import type { Database } from '../../infrastructure/database/db';
import { codeMail } from '../../infrastructure/mail/mailer';
import type { ClinicMessenger } from '../../infrastructure/messages/clinic-messenger';
import { slugParam } from './public.routes';

export interface PortalAuthDeps { db: Database; tokens: TokenService; guard: SessionGuard; box: SecretBox; messages: ClinicMessenger }
interface PatientSession { sessionId: string; subjectId: string; tenantId: string; fullName: string; email: string; expiresAt: string; codeAt: string }

const COOKIE = 'rc_patient';
const cookie = (req: Request) => req.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
const badCode = () => {
  const message = 'This code is not right, or it is too old. Check the newest email or ask for a new code.';
  return new AppError(400, 'invalid_code', message, [{ path: 'code', message }]);
};

/**
 * /auth/portal/{clinic}/...: a code by email instead of a password (docs 5.5). An account
 * belongs to one clinic, so its cookie travels to that clinic's address only.
 */
export function portalAuthRoutes({ db, tokens, guard, box, messages }: PortalAuthDeps, production: boolean) {
  const router = Router();
  const at = '/auth/portal/:slug';
  const options = (slug: string): CookieOptions => ({ httpOnly: true, secure: production, sameSite: 'strict', path: `${API_BASE}/auth/portal/${slug}` });
  const message = 'Too many attempts. Please wait a few minutes.';
  // The database counts for each address and clinic; this is against one computer trying many.
  const asking = limiter({ windowMinutes: 15, limit: production ? 30 : 2000, message });
  const who = (req: Request) => hashToken(String((req.body as { email?: unknown } | undefined)?.email ?? '').trim().toLowerCase()).toString('hex').slice(0, 16);
  const trying = [limiter({ windowMinutes: 15, limit: production ? 100 : 2000, message }), limiter({ windowMinutes: 15, limit: production ? 20 : 500, message, key: (req) => `${ipKey(req)}|${who(req)}` })];
  const mac = (slug: string, email: string, code: string) => box.mac(code, `${slug}\n${email}`);

  const answer = async (res: Response, slug: string, s: PatientSession, refresh: string) => {
    const accessToken = await tokens.sign('patient', { tenantId: s.tenantId, patientAccountId: s.subjectId, sessionId: s.sessionId, codeAt: s.codeAt });
    res.cookie(COOKIE, refresh, { ...options(slug), expires: new Date(s.expiresAt) });
    res.json({ accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS, user: { id: s.subjectId, fullName: s.fullName, email: s.email } } satisfies Session);
  };

  router.post(`${at}/code`, asking, async (req, res) => {
    const slug = slugParam(req), { email } = portalCodeRequestSchema.parse(req.body), code = newCode();
    const { clinic, tenantId } = await db.system(requestMeta(req), (call) => call<{ clinic: string; tenantId: string }>('sys.portal_code_request', slug, email, mac(slug, email, code)));
    void messages.mail(tenantId, codeMail(email, clinic, code)); // the same answer in the same time for every address
    res.status(202).end();
  });
  router.post(`${at}/sign-in`, ...trying, async (req, res) => {
    const slug = slugParam(req), { email, code } = portalCodeSchema.parse(req.body), refresh = newToken(), before = cookie(req);
    const session = await db.system(requestMeta(req), (call) => call<PatientSession | null>('sys.portal_code_verify', slug, email, mac(slug, email, code), hashToken(refresh), req.get('user-agent')?.slice(0, 300) ?? null));
    if (!session) throw badCode();
    if (before) {
      // A new code on the same device replaces its session.
      await db.system(requestMeta(req), (call) => call('sys.auth_sign_out', 'patient', hashToken(before)));
      guard.recheck();
    }
    await answer(res, slug, session, refresh);
  });
  router.post(`${at}/refresh`, async (req, res) => {
    const slug = slugParam(req), token = cookie(req), next = newToken();
    const session = token ? await db.system(requestMeta(req), (call) => call<PatientSession | null>('sys.auth_session_rotate', 'patient', hashToken(token), hashToken(next))) : null;
    if (session) return answer(res, slug, session, next);
    if (token) {
      guard.recheck(); // it may have ended because the token was stolen
      res.clearCookie(COOKIE, options(slug));
    }
    res.status(204).end();
  });
  router.post(`${at}/sign-out`, async (req, res) => {
    const slug = slugParam(req), token = cookie(req);
    if (token) await db.system(requestMeta(req), (call) => call('sys.auth_sign_out', 'patient', hashToken(token)));
    guard.recheck();
    res.clearCookie(COOKIE, options(slug)).status(204).end();
  });
  return router;
}
