import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type PageStart, serverPages } from '../index';

const settle = () => TestBed.inject(TestBedStable).wait();
class TestBedStable { wait = async () => { for (let i = 0; i < 5; i++) { TestBed.tick(); await new Promise((r) => setTimeout(r)); } }; }
const rows = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: String(from + i) }));

beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([]), TestBedStable] }));

it('asks for one page at a time, keeps the last one while the next loads, and starts again after another filter', async () => {
  const text = signal('a'), asked: (PageStart & { text: string })[] = [];
  const pages = TestBed.runInInjectionContext(() => serverPages({
    params: () => ({ text: text() }),
    load: async (p, at) => { asked.push({ ...at, ...p }); return { rows: rows(at.offset + 1, at.offset === 50 ? 10 : 25), total: 60 }; },
  }));
  await settle();
  expect([pages.index(), pages.rows()[0].id, pages.total(), pages.more()]).toEqual([0, '1', 60, true]);
  pages.go(2);
  TestBed.tick();
  expect([pages.busy(), pages.index(), pages.rows()[0].id]).toEqual([true, 0, '1']);
  await settle();
  expect([pages.index(), pages.rows()[0].id, pages.more()]).toEqual([2, '51', false]);
  text.set('b');
  TestBed.tick();
  expect(pages.rows()).toEqual([]);
  await settle();
  expect(pages.index()).toBe(0);
  expect(asked.map((a) => [a.text, a.offset])).toEqual([['a', 0], ['a', 50], ['b', 0]]);
});

it('goes forward and back by the last row of a page, when nobody counts', async () => {
  const asked: (string | null)[] = [];
  const pages = TestBed.runInInjectionContext(() => serverPages({
    params: () => ({}),
    load: async (_, { cursor }) => { asked.push(cursor); return { rows: rows(Number(cursor ?? 0) + 1, 25), more: cursor !== '50' }; },
  }));
  await settle();
  for (const to of [1, 2, 3, 1]) { if (to < 3 || pages.more()) pages.go(to); await settle(); }
  expect([pages.index(), pages.rows()[0].id, pages.total()]).toEqual([1, '26', null]);
  expect(asked).toEqual([null, '25', '50', '25']);
});

it('goes to the first page when the page it was on is gone', async () => {
  let total = 26;
  const pages = TestBed.runInInjectionContext(() => serverPages({ params: () => ({}), load: async (_, { offset }) => ({ rows: rows(offset + 1, Math.max(0, Math.min(25, total - offset))), total }) }));
  await settle();
  pages.go(1);
  await settle();
  expect(pages.rows()).toHaveLength(1);
  total = 25;
  pages.data.reload();
  await settle();
  expect([pages.index(), pages.rows().length]).toEqual([0, 25]);
});
