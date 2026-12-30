import { type CookieOptions, type Request, type Response, Router } from 'express';
import {
  API_BASE, type AuthRealm, changePasswordSchema, codeSchema, confirmCodeSchema, confirmPasswordSchema, deviceSchema, emailCodeSchema,
  forgotPasswordSchema, linkInfoSchema, linkSchema, proofSchema, setPasswordSchema, signInSchema, supportCodeSchema, type SessionOver, type TwoStepState,
} from '@rivecore/contracts';
import type { ServiceGate } from '../../common/security/service-gate';
import { idParam, requestMeta } from '../../common/http';
import { ownIdentity } from '../../common/middleware/authenticate';
import { ipKey, limiter } from '../../common/rate-limit';
import { hashToken } from '../../common/security/secrets';
import type { Issued, Meta, SignIn, SignInOutcome } from './sign-in';

const meta = (req: Request): Meta => ({ ...requestMeta(req), device: req.get('user-agent')?.slice(0, 300) });

const cookie = (req: Request, name: string) =>
  req.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

/**
 * /auth/{realm}/...: reachable without signing in. The app puts the CSRF check in front of all
 * of it. Each realm has its own cookie on its own path, so one never travels with the other.
 */
export function authRoutes(realm: AuthRealm, signIn: SignIn, production: boolean) {
  const router = Router();
  const at = `/auth/${realm}`;
  const COOKIE = `rc_${realm}`;
  const cookieOptions: CookieOptions = { httpOnly: true, secure: production, sameSite: 'strict', path: `${API_BASE}${at}` };

  // Per person and address, so one Wi-Fi address with a whole clinic behind it is not locked
  // out at the start of a shift; ten times that per address against trying many people.
  const attempts = production ? 10 : 200;
  const message = 'Too many attempts. Please wait a few minutes.';
  const who = (req: Request) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    return hashToken(String(b['email'] ?? b['challenge'] ?? b['token'] ?? '').trim().toLowerCase()).toString('hex').slice(0, 16);
  };
  const limits = [
    limiter({ windowMinutes: 15, limit: attempts * 10, message }),
    limiter({ windowMinutes: 15, limit: attempts, message, key: (req) => `${ipKey(req)}|${who(req)}` }),
  ];

  const setCookie = (res: Response, { refresh }: Issued) => res.cookie(COOKIE, refresh.token, { ...cookieOptions, expires: refresh.expires });
  const answer = (res: Response, { result, issued }: SignInOutcome) => {
    if (issued) setCookie(res, issued);
    res.json(result);
  };

  router.post(`${at}/sign-in`, ...limits, async (req, res) => {
    const { email, password } = signInSchema.parse(req.body);
    answer(res, await signIn.withPassword(email, password, meta(req)));
  });
  router.post(`${at}/code`, ...limits, async (req, res) => {
    const { challenge, code } = codeSchema.parse(req.body);
    answer(res, await signIn.withCode(challenge, code, meta(req)));
  });
  router.post(`${at}/refresh`, async (req, res) => {
    const token = cookie(req, COOKIE);
    const issued = token ? await signIn.refresh(token, meta(req)) : null;
    if (issued) {
      setCookie(res, issued);
      res.json(issued.session);
      return;
    }
    // Not an error: simply nobody signed in on this device.
    if (token) {
      res.clearCookie(COOKIE, cookieOptions);
      const ended = await signIn.why(token, meta(req));
      if (ended) return void res.json({ ended } satisfies SessionOver);
    }
    res.status(204).end();
  });
  router.post(`${at}/sign-out`, async (req, res) => {
    const token = cookie(req, COOKIE);
    if (token) await signIn.signOut(token, meta(req));
    res.clearCookie(COOKIE, cookieOptions).status(204).end();
  });
  router.post(`${at}/forgot-password`, ...limits, async (req, res) => {
    const { email } = forgotPasswordSchema.parse(req.body);
    void signIn.forgot(email, meta(req)).catch(() => req.log.error('A password link could not be made'));
    res.status(202).end();
  });
  router.post(`${at}/link`, ...limits, async (req, res) => {
    res.json(linkInfoSchema.parse(await signIn.linkInfo(linkSchema.parse(req.body).token, meta(req))));
  });
  router.post(`${at}/set-password`, ...limits, async (req, res) => {
    const { token, password } = setPasswordSchema.parse(req.body);
    answer(res, await signIn.setPassword(token, password, meta(req)));
  });
  if (realm === 'staff') {
    router.post(`${at}/email-code`, ...limits, async (req, res) => {
      const { email } = forgotPasswordSchema.parse(req.body);
      void signIn.askEmailCode(email, meta(req)).catch(() => req.log.error('A sign-in code could not be made'));
      res.status(202).end();
    });
    router.post(`${at}/email-sign-in`, ...limits, async (req, res) => {
      const { email, code } = emailCodeSchema.parse(req.body);
      answer(res, await signIn.withEmailCode(email, code, meta(req)));
    });
    router.post(`${at}/support`, ...limits, async (req, res) => {
      answer(res, await signIn.withSupportCode(supportCodeSchema.parse(req.body).code, meta(req)));
    });
  }
  return router;
}

/** /{realm}/account/...: the signed-in person's own password, two-step sign-in and devices. */
export function accountRoutes(realm: AuthRealm, signIn: SignIn, production: boolean, service: ServiceGate) {
  const router = Router();
  // The current password can be guessed here too, by someone at an unlocked computer.
  const limits = limiter({
    windowMinutes: 15, limit: production ? 10 : 200, message: 'Too many attempts. Please wait a few minutes.',
    key: (req) => ownIdentity(req, realm).subject,
  });

  // Asked again and again by an open page: reaching this line means the session still counts.
  router.get('/session', async (_req, res) => void res.json(await service.notice()));
  router.post('/account/password', limits, async (req, res) => {
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    const me = ownIdentity(req, realm);
    await signIn.changePassword(me.subject, me.sessionId, currentPassword, newPassword, meta(req));
    res.status(204).end();
  });
  router.get('/account/two-step', async (req, res) => {
    const s = await signIn.twoStep(ownIdentity(req, realm).subject, meta(req));
    res.json({ on: s.confirmed, recoveryCodesLeft: s.recoveryCodesLeft ?? 0, required: realm === 'platform' || !!s.required } satisfies TwoStepState);
  });
  router.post('/account/two-step/start', limits, async (req, res) => {
    res.json(await signIn.startTwoStep(ownIdentity(req, realm).subject, confirmPasswordSchema.parse(req.body).password, meta(req)));
  });
  router.post('/account/two-step/confirm', limits, async (req, res) => {
    res.json({ recoveryCodes: await signIn.confirmTwoStep(ownIdentity(req, realm).subject, confirmCodeSchema.parse(req.body).code, meta(req)) });
  });
  router.post('/account/two-step/stop', limits, async (req, res) => {
    const { password, code } = proofSchema.parse(req.body);
    await signIn.stopTwoStep(ownIdentity(req, realm).subject, password, code, meta(req));
    res.status(204).end();
  });
  router.get('/account/sessions', async (req, res) => {
    const me = ownIdentity(req, realm);
    res.json(deviceSchema.array().parse(await signIn.sessions(me.subject, me.sessionId, meta(req))));
  });
  router.delete('/account/sessions/:id', async (req, res) => {
    await signIn.endSession(ownIdentity(req, realm).subject, idParam(req), meta(req));
    res.status(204).end();
  });
  return router;
}
