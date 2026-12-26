import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { provideRouter } from '@angular/router';
import type { Session } from '@rivecore/contracts';
import { firstValueFrom } from 'rxjs';
import { ApiError, apiInterceptor, authInterceptor, FormState, I18n, PAGE_LOAD, PlatformAuth, StaffAuth } from '../index';

const load = vi.fn();
const session = (accessToken: string): Session => ({ accessToken, expiresIn: 900, user: { id: 'u', fullName: 'Olive', email: 'o@example.test' } });
let http: HttpClient, server: HttpTestingController, auth: StaffAuth;
const settle = () => new Promise((r) => setTimeout(r));

beforeEach(() => {
  load.mockClear();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([authInterceptor, apiInterceptor])), provideHttpClientTesting(), provideRouter([]),
      { provide: PAGE_LOAD, useValue: load },
    ],
  });
  http = TestBed.inject(HttpClient);
  server = TestBed.inject(HttpTestingController);
  auth = TestBed.inject(StaffAuth);
  auth.session.set(session('old'));
});
afterEach(() => server.verify());

const refuse = (url: string) => server.expectOne(url).flush({ error: { code: 'unauthorized', message: 'x', requestId: 'r' } }, { status: 401, statusText: '' });

it("sends a token only to its own area's API", async () => {
  TestBed.inject(PlatformAuth);
  const calls = ['/api/v1/staff/clinic', '/api/v1/platform/me', '/api/v1/auth/staff/link', '/other'].map((u) => firstValueFrom(http.get(u)));
  const sent = ['/api/v1/staff/clinic', '/api/v1/platform/me', '/api/v1/auth/staff/link', '/other'].map((u) => {
    const r = server.expectOne(u);
    r.flush({});
    return r.request.headers.get('authorization');
  });
  await Promise.all(calls);
  expect(sent).toEqual(['Bearer old', null, null, null]);
});

it('refreshes once for several refused calls and repeats them', async () => {
  const calls = ['a', 'b'].map((p) => firstValueFrom(http.get(`/api/v1/staff/${p}`)));
  refuse('/api/v1/staff/a');
  refuse('/api/v1/staff/b');
  await settle();
  server.expectOne('/api/v1/auth/staff/refresh').flush(session('new'));
  await settle();
  for (const p of ['a', 'b']) {
    const r = server.expectOne(`/api/v1/staff/${p}`);
    expect(r.request.headers.get('authorization')).toBe('Bearer new');
    r.flush(p);
  }
  expect(await Promise.all(calls)).toEqual(['a', 'b']);
});

it('goes to sign-in when the session is over, but not when the server is unreachable', async () => {
  const lost = firstValueFrom(http.get('/api/v1/staff/a')).catch((e) => e);
  refuse('/api/v1/staff/a');
  await settle();
  server.expectOne('/api/v1/auth/staff/refresh').error(new ProgressEvent('error'));
  expect((await lost as ApiError).code).toBe('offline');
  expect([auth.session()?.accessToken, load.mock.calls.length]).toEqual(['old', 0]);

  const over = firstValueFrom(http.get('/api/v1/staff/a')).catch((e) => e);
  refuse('/api/v1/staff/a');
  await settle();
  server.expectOne('/api/v1/auth/staff/refresh').flush(null, { status: 204, statusText: '' });
  await over;
  expect(auth.session()).toBeNull();
  expect(load).toHaveBeenCalledWith('/login?ended=1&returnUrl=%2F');
});

it("shows the form's own errors, then the server's, and stops a second send", async () => {
  TestBed.inject(I18n).add({ 'error.required': 'Fill this in' });
  const form = new FormGroup({ name: new FormControl('', Validators.required) });
  const state = TestBed.runInInjectionContext(() => new FormState(form));
  const work = vi.fn(() => Promise.reject(new ApiError(409, 'duplicate', 'Taken', 'r1', [{ path: 'name', message: 'Already used' }])));
  expect(state.error('name')).toBe('');
  await state.submit(work);
  expect([state.error('name'), work.mock.calls.length]).toEqual(['Fill this in', 0]);
  form.setValue({ name: 'Main' });
  await Promise.all([state.submit(work), state.submit(work)]);
  expect([state.error('name'), state.summary(), state.busy(), work.mock.calls.length]).toEqual(['Already used', 'Taken', false, 1]);
  await state.submit(async () => 'ok');
  expect([state.error('name'), state.summary()]).toEqual(['', '']);
});
