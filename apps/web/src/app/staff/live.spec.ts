import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StaffAuth } from '@rivecore/web-core';
import { onLiveChange } from './live';

describe('live changes', () => {
  /** A server that says something when the test does. */
  let push: (value: string) => void;
  const body = () => ({ pipeThrough: () => ({ getReader: () => ({ read: () => new Promise((done) => (push = (value) => done({ value, done: false }))) }) }) });
  const calls: { signal: AbortSignal }[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    vi.stubGlobal('TextDecoderStream', class {});
    vi.stubGlobal('fetch', vi.fn((_url: string, init: { signal: AbortSignal }) => {
      calls.push(init);
      return Promise.resolve({ ok: true, status: 200, body: body() });
    }));
    TestBed.configureTestingModule({ providers: [{ provide: StaffAuth, useValue: { session: () => ({ accessToken: 'x' }) } }] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('uses one connection for all parts of a page and tells each only what it asked for', async () => {
    const branch = signal<string | undefined>('b1'), stock = vi.fn(), visits = vi.fn();
    TestBed.runInInjectionContext(() => {
      onLiveChange(branch, ['stock.changed'], stock);
      onLiveChange(branch, ['visit.changed'], visits);
    });
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toHaveLength(1);

    push('data: stock.changed\n\ndata: stock.changed\n\n');
    await vi.advanceTimersByTimeAsync(300);
    expect(stock).toHaveBeenCalledTimes(1);
    expect(visits).not.toHaveBeenCalled();

    // Another branch: the old connection ends, a new one starts.
    branch.set('b2');
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(1100);
    expect(calls).toHaveLength(2);
    expect(calls.map((c) => c.signal.aborted)).toEqual([true, false]);
  });
});
