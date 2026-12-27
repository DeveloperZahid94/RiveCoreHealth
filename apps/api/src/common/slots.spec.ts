import { Slots } from './slots';

it('lets so many through for one key, and never holds up another', async () => {
  const slots = new Slots(2), open: (() => void)[] = [], started: string[] = [];
  const start = (key: string, name: string) => slots.run(key, () => (started.push(name), new Promise<void>((r) => open.push(r))));
  const all = [start('a', 'a1'), start('a', 'a2'), start('a', 'a3'), start('b', 'b1')];
  await Promise.resolve();
  expect(started).toEqual(['a1', 'a2', 'b1']);
  open[0]();
  await all[0];
  await new Promise((r) => setTimeout(r));
  expect(started).toEqual(['a1', 'a2', 'b1', 'a3']);
  open.forEach((o) => o());
  open[3]?.();
  await Promise.all(all);
  await expect(slots.run('a', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
  expect(await slots.run('a', async () => 1)).toBe(1); // a failure gives its place back
});
