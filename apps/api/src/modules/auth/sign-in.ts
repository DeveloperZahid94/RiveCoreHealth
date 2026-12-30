import { randomUUID } from 'node:crypto';
import { toDataURL } from 'qrcode';
import type { AuthRealm, LinkInfo, Session, SessionOver, SignInResult, TwoStepSetup } from '@rivecore/contracts';
import { AppError } from '../../common/errors';
import { assertGoodPassword, hashPassword, verifyPassword } from '../../common/security/passwords';
import { hashRecoveryCode, hashToken, newCode, newRecoveryCodes, newToken, type SecretBox } from '../../common/security/secrets';
import type { SessionGuard } from '../../common/security/session-guard';
import { ACCESS_TOKEN_TTL_SECONDS, type TokenService } from '../../common/security/tokens';
import { newTotpSecret, totpUri, verifyTotp } from '../../common/security/totp';
import type { Call, Database } from '../../infrastructure/database/db';
import { codeMail, invitationMail, type Mailer, passwordResetMail } from '../../infrastructure/mail/mailer';
import type { ClinicMessenger } from '../../infrastructure/messages/clinic-messenger';

export interface Meta {
  requestId: string;
  ip?: string;
  device?: string;
}
interface DbSession {
  sessionId: string;
  subjectId: string;
  tenantId: string | null;
  fullName: string;
  email: string;
  expiresAt: string;
}
interface Account {
  accountId: string;
  hash: string | null;
}
interface TwoStep {
  accountId: string;
  secret: string | null;
  confirmed: boolean;
  recoveryCodesLeft?: number;
  required?: boolean;
}
/** A session plus the refresh token that belongs in the cookie. */
export interface Issued {
  session: Session;
  refresh: { token: string; expires: Date };
}
export type SignInOutcome = { result: SignInResult; issued?: Issued };

const badCredentials = () => new AppError(401, 'invalid_credentials', 'Incorrect email or password');
const badCode = () => {
  const message = 'That code is not right. Check the time on your phone and try the newest code.';
  return new AppError(400, 'invalid_code', message, [{ path: 'code', message }]);
};

export interface SignInDeps {
  db: Database;
  tokens: TokenService;
  guard: SessionGuard;
  box: SecretBox;
  mailer: Mailer;
  messages: ClinicMessenger;
  appUrl: string;
  platformTwoStep: boolean;
  checkBreaches: boolean;
}

/** Sign-in and own-account rules for one realm. Staff and platform admins share the code, never a session. */
export class SignIn {
  constructor(private readonly realm: AuthRealm, private readonly d: SignInDeps) {}

  // ---- Sign-in

  async withPassword(email: string, password: string, meta: Meta): Promise<SignInOutcome> {
    const account = await this.d.db.system(meta, (call) => call<Account | null>('sys.auth_password_get', this.realm, email));
    const ok = await verifyPassword(account?.hash, password);
    if (!account || !ok) {
      await this.d.db.system(meta, (call) => call('sys.auth_failed', account?.accountId ?? randomUUID())); // an unknown address takes the same steps
      throw badCredentials();
    }
    return this.d.db.system(meta, (call) => this.begin(call, account.accountId, meta));
  }

  // ---- A code by email instead of the password. Staff only: the functions behind it look nowhere else.

  /** Keyed and bound to the address, so nobody who sees the table can work the six digits out. */
  private emailMac = (email: string, code: string) => this.d.box.mac(code, `staff sign-in\n${email.trim().toLowerCase()}`);
  /** Not waited for, like a forgotten password: the answer never says whether the address is known. */
  async askEmailCode(email: string, meta: Meta): Promise<void> {
    const code = newCode();
    const to = await this.d.db.system(meta, (call) => call<{ email: string; clinic: string; tenantId: string } | null>('sys.auth_email_code_request', email, this.emailMac(email, code)));
    if (to) await this.d.messages.mail(to.tenantId, codeMail(to.email, to.clinic, code));
  }
  async withEmailCode(email: string, code: string, meta: Meta): Promise<SignInOutcome> {
    const outcome = await this.d.db.system(meta, async (call) => {
      const account = await call<string | null>('sys.auth_email_code_use', email, this.emailMac(email, code));
      return account && this.begin(call, account, meta);
    });
    if (outcome) return outcome;
    const message = 'This code is not right, or it is too old. Check the newest email or ask for a new code.';
    throw new AppError(400, 'invalid_code', message, [{ path: 'code', message }]);
  }

  /** The password or the emailed code is proven. Opens the session, or asks for the second step. */
  private async begin(call: Call<'sys'>, accountId: string, meta: Meta): Promise<SignInOutcome> {
    const token = newToken();
    const r = await call<{ step: SignInResult['step']; session: DbSession; email: string; fullName: string }>('sys.auth_begin', accountId, hashToken(token), meta.device ?? null, this.d.platformTwoStep);
    if (r.step === 'signed_in') return this.done(r.session, token);
    if (r.step === 'new_password') return { result: { step: 'new_password', challenge: token, email: r.email, fullName: r.fullName } };
    if (r.step === 'code') return { result: { step: 'code', challenge: token } };
    return { result: { step: 'setup', challenge: token, setup: await this.newSetup(call, accountId, r.email) } };
  }

  async withCode(challenge: string, code: string, meta: Meta): Promise<SignInOutcome> {
    const a = await this.d.db.system(meta, (call) => call<TwoStep>('sys.auth_challenge_get', this.realm, hashToken(challenge)));
    const step = a.secret ? verifyTotp(this.d.box.decrypt(a.secret, a.accountId), code) : null;
    const recoveryCodes = a.confirmed ? undefined : newRecoveryCodes();
    const token = newToken();
    // A code that does not match may be a recovery code, but not while setting up.
    const session = step === null && !a.confirmed ? null : await this.d.db.system(meta, (call) =>
      call<DbSession | null>('sys.auth_challenge_passed', hashToken(challenge), step, step === null ? hashRecoveryCode(code) : null,
        recoveryCodes?.map(hashRecoveryCode) ?? null, hashToken(token), meta.device));
    if (!session) {
      await this.d.db.system(meta, (call) => call('sys.auth_failed', a.accountId));
      throw badCode();
    }
    const outcome = await this.done(session, token);
    return { ...outcome, result: { step: 'signed_in', session: outcome.issued.session, ...(recoveryCodes ? { recoveryCodes } : {}) } };
  }

  async refresh(token: string, meta: Meta): Promise<Issued | null> {
    const next = newToken();
    const session = await this.d.db.system(meta, (call) => call<DbSession | null>('sys.auth_session_rotate', this.realm, hashToken(token), hashToken(next)));
    if (!session) this.d.guard.recheck(); // it may have ended because the token was stolen
    return session && (await this.done(session, next)).issued;
  }

  /** For the sign-in page, after a refresh that did not work. */
  why = (token: string, meta: Meta) => this.d.db.system(meta, (call) => call<SessionOver['ended'] | null>('sys.auth_session_why', this.realm, hashToken(token)));

  async signOut(token: string, meta: Meta): Promise<void> {
    await this.d.db.system(meta, (call) => call('sys.auth_sign_out', this.realm, hashToken(token)));
    this.d.guard.recheck();
  }

  private async done(s: DbSession, refreshToken: string) {
    const accessToken = this.realm === 'staff'
      ? await this.d.tokens.sign('staff', { tenantId: s.tenantId as string, userId: s.subjectId, sessionId: s.sessionId })
      : await this.d.tokens.sign('platform', { adminId: s.subjectId, sessionId: s.sessionId });
    const session: Session = { accessToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS, user: { id: s.subjectId, fullName: s.fullName, email: s.email } };
    return { result: { step: 'signed_in', session } as const, issued: { session, refresh: { token: refreshToken, expires: new Date(s.expiresAt) } } };
  }

  // ---- Links by email

  /** The token is after the #, so it is never sent to a server or written to a log. */
  link = (token: string) => `${this.d.appUrl}${this.realm === 'platform' ? '/platform' : ''}/set-password#${token}`;

  sendInvitation(to: { email: string; fullName: string; organisation: string }, token: string): Promise<boolean> {
    return this.d.mailer.send(invitationMail(to.email, to.fullName, to.organisation, this.link(token)));
  }

  /** Not waited for: the answer is the same, and as fast, whether or not the address is known. */
  async forgot(email: string, meta: Meta): Promise<void> {
    const token = newToken();
    const to = await this.d.db.system(meta, (call) => call<{ email: string; fullName: string } | null>('sys.auth_reset_request', this.realm, email, hashToken(token)));
    if (to) await this.d.mailer.send(passwordResetMail(to.email, to.fullName, this.link(token)));
  }

  linkInfo = (token: string, meta: Meta) => this.d.db.system(meta, (call) => call<{ kind: LinkInfo['kind']; email: string }>('sys.auth_link_get', this.realm, hashToken(token)));

  async setPassword(token: string, password: string, meta: Meta): Promise<SignInOutcome> {
    const { kind, email } = await this.linkInfo(token, meta);
    if (kind === 'new_password') {
      const old = await this.d.db.system(meta, (call) => call<Account | null>('sys.auth_password_get', this.realm, email));
      if (await verifyPassword(old?.hash, password)) {
        const message = 'Choose another one than the temporary password';
        throw new AppError(400, 'same_password', message, [{ path: 'password', message }]);
      }
    }
    await assertGoodPassword(password, email, this.d.checkBreaches);
    const hash = await hashPassword(password);
    const accountId = await this.d.db.system(meta, (call) => call<string>('sys.auth_password_set', this.realm, hashToken(token), hash));
    this.d.guard.recheck();
    return this.d.db.system(meta, (call) => this.begin(call, accountId, meta));
  }

  // ---- Own account. `subject` and `sessionId` come from the verified token.

  private async assertPassword(subject: string, password: string, field: string, meta: Meta): Promise<Account & { email: string }> {
    const account = await this.d.db.system(meta, (call) => call<Account & { email: string }>('sys.auth_password_of', this.realm, subject));
    if (await verifyPassword(account.hash, password)) return account;
    await this.d.db.system(meta, (call) => call('sys.auth_failed', account.accountId)); // counted and written down, as at the door
    const message = 'That is not your current password';
    throw new AppError(400, 'wrong_password', message, [{ path: field, message }]);
  }

  /** Asks again before something that cannot be undone: the password, and the code where two-step sign-in is on. */
  async confirm(subject: string, password: string, code: string | undefined, meta: Meta): Promise<void> {
    await this.assertPassword(subject, password, 'password', meta);
    const a = await this.twoStep(subject, meta);
    if (!a.confirmed || !a.secret) return;
    if (!code) {
      const message = 'Enter the code from your phone';
      throw new AppError(400, 'code_required', message, [{ path: 'code', message }]);
    }
    // Used up like at the door, so a code somebody saw over a shoulder is worth nothing.
    const step = verifyTotp(this.d.box.decrypt(a.secret, a.accountId), code);
    if (await this.d.db.system(meta, (call) => call<boolean>('sys.auth_code_use', this.realm, subject, step, step === null ? hashRecoveryCode(code) : null))) return;
    await this.d.db.system(meta, (call) => call('sys.auth_failed', a.accountId));
    throw badCode();
  }

  /** A support guest comes in with the one-minute code of the console, never with a password (docs 6.6). */
  async withSupportCode(code: string, meta: Meta): Promise<SignInOutcome> {
    const token = newToken();
    const session = await this.d.db.system(meta, (call) => call<DbSession>('sys.support_enter', hashToken(code), hashToken(token), meta.device ?? null));
    return this.done(session, token);
  }

  async changePassword(subject: string, sessionId: string, current: string, next: string, meta: Meta): Promise<void> {
    const { email } = await this.assertPassword(subject, current, 'currentPassword', meta);
    await assertGoodPassword(next, email, this.d.checkBreaches);
    const hash = await hashPassword(next);
    await this.d.db.system(meta, (call) => call('sys.auth_password_change', this.realm, subject, hash, sessionId));
    this.d.guard.recheck();
  }

  private async newSetup(call: Call<'sys'>, accountId: string, email: string): Promise<TwoStepSetup> {
    const secret = newTotpSecret();
    await call('sys.auth_totp_start', accountId, this.d.box.encrypt(secret, accountId));
    return { secret, qr: await toDataURL(totpUri(secret, email), { margin: 2, width: 200 }) };
  }

  twoStep = (subject: string, meta: Meta) => this.d.db.system(meta, (call) => call<TwoStep>('sys.auth_totp_get', this.realm, subject));

  async startTwoStep(subject: string, password: string, meta: Meta): Promise<TwoStepSetup> {
    const { accountId, email } = await this.assertPassword(subject, password, 'password', meta);
    return this.d.db.system(meta, (call) => this.newSetup(call, accountId, email));
  }

  async confirmTwoStep(subject: string, code: string, meta: Meta): Promise<string[]> {
    const a = await this.twoStep(subject, meta);
    if (!a.secret || a.confirmed) throw new AppError(409, 'totp_not_started', 'Start setting up two-step sign-in again');
    const step = verifyTotp(this.d.box.decrypt(a.secret, a.accountId), code);
    const codes = newRecoveryCodes();
    const ok = step !== null && await this.d.db.system(meta, (call) =>
      call<boolean>('sys.auth_totp_confirm', this.realm, subject, step, codes.map(hashRecoveryCode)));
    if (!ok) throw badCode();
    return codes;
  }

  async stopTwoStep(subject: string, password: string, code: string | undefined, meta: Meta): Promise<void> {
    if (this.realm === 'platform') throw new AppError(403, 'permission_denied', 'Two-step sign-in is required for the platform team');
    await this.confirm(subject, password, code, meta);
    await this.d.db.system(meta, (call) => call('sys.auth_totp_off', subject));
  }

  sessions = (subject: string, current: string, meta: Meta) => this.d.db.system(meta, (call) => call('sys.auth_session_list', this.realm, subject, current));

  async endSession(subject: string, sessionId: string, meta: Meta): Promise<void> {
    await this.d.db.system(meta, (call) => call('sys.auth_session_end', this.realm, subject, sessionId));
    this.d.guard.recheck();
  }
}
