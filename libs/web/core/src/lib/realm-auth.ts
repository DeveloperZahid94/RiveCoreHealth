import { HttpClient, type HttpInterceptorFn } from '@angular/common/http';
import { inject, Injectable, InjectionToken, Injector, signal, type Type } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { API_BASE, type AuthRealm, type LinkInfo, type Session, type SignInResult } from '@rivecore/contracts';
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
  abstract readonly realm: AuthRealm;
  /** Where the area starts: '' or '/platform'. */
  abstract readonly base: string;

  readonly session = signal<Session | null>(null);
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

  private post = <T>(path: string, body: unknown = {}) => firstValueFrom(this.http.post<T>(`${API_BASE}/auth/${this.realm}/${path}`, body));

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
    const session = await (navigator.locks
      ? navigator.locks.request(`rc-refresh-${this.realm}`, () => this.post<Session | null>('refresh'))
      : this.post<Session | null>('refresh'));
    this.keep(session);
    return !!session;
  }

  signIn = (email: string, password: string) => this.step(this.post<SignInResult>('sign-in', { email, password }));
  confirmCode = (challenge: string, code: string) => this.step(this.post<SignInResult>('code', { challenge, code }));
  setPassword = (token: string, password: string) => this.step(this.post<SignInResult>('set-password', { token, password }));
  linkInfo = (token: string) => this.post<LinkInfo>('link', { token });
  forgotPassword = (email: string) => this.post<null>('forgot-password', { email });

  private async step(answer: Promise<SignInResult>): Promise<SignInResult> {
    const result = await answer;
    if (result.step === 'signed_in') {
      noteActivity(this.realm);
      this.keep(result.session);
    }
    return result;
  }

  async signOut(returnUrl?: string): Promise<void> {
    await this.post('sign-out'); // if this fails the person is still signed in, and must see that
    this.tabs?.postMessage(this.realm);
    this.leave(returnUrl);
  }
  /** A full page load, so nothing about patients stays in memory (P-10). */
  leave(returnUrl?: string): void {
    this.keep(null);
    this.load(`${this.base}/login${returnUrl ? `?ended=1&returnUrl=${encodeURIComponent(returnUrl)}` : ''}`);
  }

  private keep(session: Session | null): void {
    clearTimeout(this.timer);
    this.session.set(session);
    if (session) this.timer = setTimeout(() => void this.refresh().catch(() => undefined), (session.expiresIn - 60) * 1000);
  }
}

@Injectable({ providedIn: 'root' })
export class StaffAuth extends RealmAuth {
  readonly realm = 'staff';
  readonly base = '';
}
@Injectable({ providedIn: 'root' })
export class PlatformAuth extends RealmAuth {
  readonly realm = 'platform';
  readonly base = '/platform';
}

/** The session of the area a shared page or the shell is shown in. */
export const AREA_AUTH = new InjectionToken<RealmAuth>('AREA_AUTH');

/** Sends the area's token with its own calls. When it is refused: refresh once and repeat, or go to sign-in. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const type: Type<RealmAuth> | undefined = req.url.startsWith(`${API_BASE}/staff/`) ? StaffAuth
    : req.url.startsWith(`${API_BASE}/platform/`) ? PlatformAuth : undefined;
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
  return router.createUrlTree([`${auth.base}/login`], state.url === (auth.base || '/') ? {} : { queryParams: { returnUrl: state.url } });
};
/** The sign-in page is not for someone who is signed in. */
export const signedOut: CanActivateFn = async () => {
  const auth = inject(AREA_AUTH);
  const router = inject(Router);
  return (await auth.ready().catch(() => false)) ? router.createUrlTree([auth.base || '/']) : true;
};
