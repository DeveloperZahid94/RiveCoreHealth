import { HttpErrorResponse, HttpEventType, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { API_BASE, BUILD_HEADER, CLIENT_HEADER, IDEMPOTENCY_HEADER, isErrorBody, type ErrorBody } from '@rivecore/contracts';
import { catchError, from, switchMap, tap, throwError } from 'rxjs';
import { ConnectionService } from './connection.service';
import { I18n } from './i18n';
import { UpdateService } from './update.service';

/** Every failed API call becomes one of these. `message` can be shown to the user as it is. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly details: NonNullable<ErrorBody['error']['details']> = [],
  ) {
    super(message);
  }
  fieldError = (path: string) => this.details.find((d) => d.path === path)?.message;
}

/** Create once per user action and reuse it for every retry of that action (rule A-4). */
export const idempotencyHeaders = (key: string = crypto.randomUUID()) => ({ [IDEMPOTENCY_HEADER]: key });

export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(API_BASE)) return next(req);
  const connection = inject(ConnectionService);
  const update = inject(UpdateService);
  const i18n = inject(I18n);

  return next(req.clone({ setHeaders: { [CLIENT_HEADER]: '1' } })).pipe(
    tap((event) => {
      if (event.type !== HttpEventType.Response) return;
      connection.restored();
      connection.stopped.set('');
      update.seen(Number(event.headers.get(BUILD_HEADER) ?? 0));
    }),
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse)) return throwError(() => err);
      // 0: no answer at all. 502 and 504: the proxy answered, the API did not.
      if ([0, 502, 504].includes(err.status)) {
        connection.lost();
        return throwError(() => new ApiError(0, 'offline', i18n.t('error.offline')));
      }
      connection.restored();
      const known = (body: unknown) => {
        if (!isErrorBody(body)) return new ApiError(err.status, 'unexpected', i18n.t('error.unexpected'));
        const { code, message, requestId, details } = body.error;
        connection.stopped.set(code === 'maintenance' ? message : '');
        return new ApiError(err.status, code, message, requestId, details);
      };
      // A file was asked for, so the reason comes as one too.
      if (err.error instanceof Blob) return from(err.error.text().then((t): unknown => JSON.parse(t)).catch(() => null)).pipe(switchMap((body) => throwError(() => known(body))));
      return throwError(() => known(err.error));
    }),
  );
};
