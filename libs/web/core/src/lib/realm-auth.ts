import { HttpClient, type HttpInterceptorFn } from '@angular/common/http';
import { inject, Injectable, InjectionToken, Injector, signal, type Type } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { API_BASE, type AuthRealm, type LinkInfo, type Session, type SessionOver, type SignInResult } from '@rivecore/contracts';
import { catchError, firstValueFrom, from, switchMap, throwError } from 'rxjs';
import { ApiError } from './api';
import { noteActivity } from './idle.service';
import { PAGE_LOAD } from './update.service';

/**
 * The session of one area. The access token lives in memory only; the refresh token is an
 * httpOnly cookie that scripts cannot read. Each area has its own, so signing in to one
 * never signs in to another (docs 2.6).
 */
export abstract class RealmAuth {
  /** The part of the sign-in address that is its own: 'staff', 'platform', or 'portal/' and the clinic. */
  abstract readonly realm: string;
  /** Where the area starts: '', '/platform' or '/c/' and the clinic. */
  abstract readonly base: string;

  readonly session = signal<Session | null>(null);
  /** Why the last session ended, for the sign-in page. */
  readonly over = signal<SessionOver['ended'] | null>(null);
  private readonly http = inject(HttpClient);
  private readonly load = inject(PAGE_LOAD);
  private first?: Promise<boolean>;
  private refreshing?: Promise<boolean>;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly tabs = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('rc-auth');

  constructor() {
    // Signing out in one tab signs out the others.
    this.tabs?.addEventListener('message', (e: MessageEvent<string>) => {
      if (e.data === this.realm && this.session()) this.leave();
    });
  }

  protected post = <T>(path: string, body: unknown = {}) => firstValueFrom(this.http.post<T>(`${API_BASE}/auth/${this.realm}/${path}`, body));

  /** Signed in, also after a reload? Asks the server once. */
  ready(): Promise<boolean> {
    if (this.session()) return Promise.resolve(true);
    this.first ??= this.refresh().finally(() => (this.first = undefined));
    return this.first;
  }

  /** False when there is no session any more. Throws when the server cannot be reached. */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.exchange().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }
  private async exchange(): Promise<boolean> {
    // All tabs share one cookie, and each refresh token works once: take turns.
    const answer = await (navigator.locks
      ? navigator.locks.request(`rc-refresh-${this.realm}`, () => this.post<Session | SessionOver | null>('refresh'))
      : this.post<Session | SessionOver | null>('refresh'));
    const over = answer && 'ended' in answer ? answer : null, session = over ? null : (answer as Session | null);
    if (over) this.over.set(over.ended);
    this.keep(session);
    return !!session;
  }

  async signOut(returnUrl?: string): Promise<void> {
    await this.post('sign-out'); // if this fails the person is still signed in, and must see that
    this.tabs?.postMessage(this.realm);
    this.leave(returnUrl);
  }
  /** A full page load, so nothing about patients stays in memory (P-10). */
  leave(returnUrl?: string): void {
    this.keep(null);
    this.load(`${this.base}/login${returnUrl ? `?ended=${this.over() ?? 1}&returnUrl=${encodeURIComponent(returnUrl)}` : ''}`);
  }

  protected keep(session: Session | null): void {
    clearTimeout(this.timer);
    this.session.set(session);
    if (session) this.timer = setTimeout(() => void this.refresh().catch(() => undefined), (session.expiresIn - 60) * 1000);
  }
}

/** Staff and platform admins: a password, and a second step where the clinic wants it. */
export abstract class PasswordAuth extends RealmAuth {
  abstract override readonly realm: AuthRealm;

  signIn = (email: string, password: string) => this.step(this.post<SignInResult>('sign-in', { email, password }));
  confirmCode = (challenge: string, code: string) => this.step(this.post<SignInResult>('code', { challenge, code }));
  setPassword = (token: string, password: string) => this.step(this.post<SignInResult>('set-password', { token, password }));
  linkInfo = (token: string) => this.post<LinkInfo>('link', { token });
  forgotPassword = (email: string) => this.post<null>('forgot-password', { email });

  protected async step(answer: Promise<SignInResult>): Promise<SignInResult> {
    const result = await answer;
    if (result.step === 'signed_in') {
      noteActivity(this.realm);
      this.keep(result.session);
    }
    return result;
  }
}

@Injectable({ providedIn: 'root' })
export class StaffAuth extends PasswordAuth {
  readonly realm = 'staff';
  readonly base = '';
  /** Six digits by email instead of the password. */
  askEmailCode = (email: string) => this.post<null>('email-code', { email });
  enterEmailCode = (email: string, code: string) => this.step(this.post<SignInResult>('email-sign-in', { email, code }));
  /** A guest from RiveCoreHealth, with the one-minute code of the console (docs 6.6). */
  enterAsGuest = (code: string) => this.step(this.post<SignInResult>('support', { code }));
}
@Injectable({ providedIn: 'root' })
export class PlatformAuth extends PasswordAuth {
  readonly realm = 'platform';
  readonly base = '/platform';
}
/** Patients: a code by email. An account belongs to one clinic, so there is one session for each (docs 5.5). */
@Injectable({ providedIn: 'root' })
export class PatientAuth extends RealmAuth {
  private slug = '';
  get realm() { return `portal/${this.slug}`; }
  get base() { return `/c/${this.slug}`; }

  /** Before anything else of the area. The session of another clinic stays where it is. */
  useClinic(slug: string): void {
    if (slug === this.slug) return;
    this.slug = slug;
    this.keep(null);
  }
  askCode = (email: string) => this.post<null>('code', { email });
  /** A new code while signed in also opens the records again. */
  async enterCode(email: string, code: string): Promise<void> {
    this.keep(await this.post<Session>('sign-in', { email, code }));
  }
}

/** The session of the area a shared page or the shell is shown in. */
export const AREA_AUTH = new InjectionToken<RealmAuth>('AREA_AUTH');
/** For the pages with a password, which only the staff and platform areas have. */
export const injectPasswordAuth = () => inject(AREA_AUTH) as PasswordAuth;

/** Sends the area's token with its own calls. When it is refused: refresh once and repeat, or go to sign-in. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const type: Type<RealmAuth> | undefined = req.url.startsWith(`${API_BASE}/staff/`) ? StaffAuth
    : req.url.startsWith(`${API_BASE}/platform/`) ? PlatformAuth
    : req.url.startsWith(`${API_BASE}/portal/`) ? PatientAuth : undefined;
  if (!type) return next(req);
  const auth = inject(Injector).get(type);
  const router = inject(Router);
  const send = () => {
    const token = auth.session()?.accessToken;
    return next(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req);
  };
  return send().pipe(
    catchError((err: unknown) => {
      if (!(err instanceof ApiError) || err.status !== 401) return throwError(() => err);
      return from(auth.refresh()).pipe(
        switchMap((ok) => {
          if (ok) return send();
          auth.leave(router.url);
          return throwError(() => err);
        }),
      );
    }),
  );
};

/** Pages for signed-in people. For usability only: the API and the database decide. */
export const signedIn: CanActivateFn = async (_route, state) => {
  const auth = inject(AREA_AUTH);
  const router = inject(Router);
  // Throws when the server cannot be reached: that is no reason to ask for a password.
  if (await auth.ready()) return true;
  return router.createUrlTree([`${auth.base}/login`], state.url === (auth.base || '/') ? { queryParams: auth.over() === 'replaced' ? { ended: 'replaced' } : {} } : { queryParams: { returnUrl: state.url, ...(auth.over() ? { ended: auth.over() } : {}) } });
};
/** The sign-in page is not for someone who is signed in. */
export const signedOut: CanActivateFn = async () => {
  const auth = inject(AREA_AUTH);
  const router = inject(Router);
  return (await auth.ready().catch(() => false)) ? router.createUrlTree([auth.base || '/']) : true;
};
