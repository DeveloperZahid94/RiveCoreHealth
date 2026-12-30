import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IdleService, noteActivity, type RealmAuth } from '../index';

const signOut = vi.fn(() => Promise.resolve());
const leave = vi.fn();
const auth = { realm: 'staff', signOut, leave, over: { set: vi.fn() } } as unknown as RealmAuth;
const minutes = (n: number) => vi.advanceTimersByTime(n * 60_000);
let idle: IdleService;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  idle = TestBed.inject(IdleService);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it('warns in the last minute, listens to an answer, and then signs out', async () => {
  expect(idle.start(auth, 10)).toBe(true);
  minutes(8);
  dispatchEvent(new Event('pointermove'));
  minutes(8);
  expect(idle.secondsLeft()).toBeNull();
  minutes(1.5);
  expect(idle.secondsLeft()).toBe(30);
  dispatchEvent(new Event('pointermove')); // not an answer
  expect(idle.secondsLeft()).toBe(30);
  dispatchEvent(new Event('keydown'));
  expect(idle.secondsLeft()).toBeNull();
  minutes(10);
  expect(signOut).toHaveBeenCalledExactlyOnceWith('/');
});

it('counts work in another tab, and time while the app was closed', () => {
  idle.start(auth, 10);
  minutes(9.5);
  noteActivity('staff');
  minutes(1);
  expect([idle.secondsLeft(), signOut.mock.calls.length]).toEqual([null, 0]);

  minutes(5);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  expect(TestBed.inject(IdleService).start(auth, 5)).toBe(false);
});

it('clears the page also when the server cannot be reached', async () => {
  signOut.mockRejectedValueOnce(new Error('offline'));
  idle.start(auth, 5);
  minutes(6);
  await Promise.resolve();
  expect(leave).toHaveBeenCalledWith('/');
});
