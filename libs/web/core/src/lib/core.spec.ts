import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiError, apiInterceptor, ConnectionService, I18n, PAGE_LOAD, UpdateService } from '../index';

@Component({ selector: 'rc-blank', template: '' })
class Blank {}

const load = vi.fn();
let http: HttpClient, server: HttpTestingController;
beforeEach(() => {
  load.mockClear();
  document.head.insertAdjacentHTML('beforeend', '<meta name="rc-build" content="5">');
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([apiInterceptor])), provideHttpClientTesting(),
      provideRouter([{ path: '**', component: Blank }]), { provide: PAGE_LOAD, useValue: load },
    ],
  });
  http = TestBed.inject(HttpClient);
  server = TestBed.inject(HttpTestingController);
});
afterEach(() => {
  server.verify();
  TestBed.inject(ConnectionService).restored();
  document.querySelector('meta[name=rc-build]')?.remove();
});

const fail = async (answer: () => void) => {
  const result = firstValueFrom(http.get('/api/v1/x')).catch((e) => e);
  answer();
  return (await result) as ApiError;
};

it('turns the standard error body into an ApiError with field messages', async () => {
  const error = { code: 'invalid_input', message: 'Check the fields', requestId: 'r1', details: [{ path: 'name', message: 'Too short' }] };
  const e = await fail(() => server.expectOne('/api/v1/x').flush({ error }, { status: 400, statusText: '' }));
  expect(e).toBeInstanceOf(ApiError);
  expect([e.status, e.code, e.message, e.fieldError('name')]).toEqual([400, 'invalid_input', 'Check the fields', 'Too short']);
});

it('never shows a raw server page', async () => {
  const e = await fail(() => server.expectOne('/api/v1/x').flush('<html>nginx</html>', { status: 500, statusText: '' }));
  expect([e.code, e.message]).toEqual(['unexpected', 'error.unexpected']);
});

it('notices a lost connection and its return', async () => {
  const connection = TestBed.inject(ConnectionService);
  const e = await fail(() => server.expectOne('/api/v1/x').error(new ProgressEvent('error')));
  expect([e.code, connection.online()]).toEqual(['offline', false]);
  const ok = firstValueFrom(http.get('/api/v1/x'));
  server.expectOne('/api/v1/x').flush({});
  await ok;
  expect(connection.online()).toBe(true);
});

it('loads a new version at the next navigation, but not over unsaved work', async () => {
  const update = TestBed.inject(UpdateService), router = TestBed.inject(Router);
  update.start();
  update.seen(5);
  expect(update.available()).toBe(false);
  update.seen(6);
  expect(update.available()).toBe(true);
  const saved = update.watchUnsaved(() => true);
  await router.navigateByUrl('/one');
  expect(load).not.toHaveBeenCalled();
  saved();
  await router.navigateByUrl('/two');
  expect(load).toHaveBeenCalledWith('/two');
});

it('fills placeholders and shows a missing key', () => {
  const i18n = TestBed.inject(I18n);
  i18n.add({ hi: 'Token {n} of {n}, {other}' });
  expect(i18n.t('hi', { n: 4 })).toBe('Token 4 of 4, {other}');
  expect(i18n.t('no.such')).toBe('no.such');
});
