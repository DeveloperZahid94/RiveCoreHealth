import { ApiError } from './api';
import { Draft } from './draft';

describe('Draft', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('saves two seconds after the last change, and every ten seconds while somebody keeps typing', async () => {
    const save = vi.fn().mockResolvedValue(undefined), d = new Draft(save);
    d.change();
    await pass(1500);
    d.change();
    await pass(1900);
    expect([save.mock.calls.length, d.state(), d.unsaved()]).toEqual([0, 'waiting', true]);
    await pass(100);
    expect([save.mock.calls.length, d.state(), d.unsaved()]).toEqual([1, 'saved', false]);
    for (let i = 0; i < 11; i++) {
      d.change();
      await pass(1000);
    }
    expect(save).toHaveBeenCalledTimes(2);
  });
  it('sends one request at a time and saves what was typed meanwhile', async () => {
    let done = () => undefined as void;
    const save = vi.fn(() => new Promise<void>((r) => (done = r))), d = new Draft(save);
    d.change();
    await pass(2000);
    d.change();
    await pass(5000);
    expect(save).toHaveBeenCalledTimes(1);
    done();
    await pass(300);
    expect(save).toHaveBeenCalledTimes(2);
    done();
    await pass(0);
    expect(d.unsaved()).toBe(false);
  });
  it('tries again by itself without a connection', async () => {
    const save = vi.fn().mockRejectedValueOnce(new ApiError(0, 'offline', 'x')).mockResolvedValue(undefined), d = new Draft(save);
    d.change();
    expect(await d.flush()).toBe(false);
    expect([d.state(), d.unsaved()]).toEqual(['failed', true]);
    await pass(5000);
    expect([d.state(), save.mock.calls.length]).toEqual(['saved', 2]);
  });
  it('waits for a decision when it is refused, and keeps the text', async () => {
    const save = vi.fn().mockRejectedValueOnce(new ApiError(409, 'version_conflict', 'x')).mockResolvedValue(undefined), d = new Draft(save);
    d.change();
    await pass(2000);
    d.change();
    await pass(60_000);
    expect([d.state(), save.mock.calls.length, d.problem()?.code, d.unsaved()]).toEqual(['blocked', 1, 'version_conflict', true]);
    d.resume();
    expect(await d.flush()).toBe(true);
  });
});
