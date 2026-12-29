import { ApplicationRef, computed, DestroyRef, effect, inject, Injectable, linkedSignal, type Resource, resource, type Signal, signal } from '@angular/core';
import { Router } from '@angular/router';

/** Rows of one page, here and in the database functions. */
export const PAGE_SIZE = 25;

/** What the pager needs to know about a list. */
export interface PageView {
  /** The page shown, from 0. */
  readonly index: Signal<number>;
  readonly rows: Signal<readonly unknown[]>;
  /** How many there are in all; null when that would be too slow to count. */
  readonly total: Signal<number | null>;
  readonly more: Signal<boolean>;
  /** The next page is on its way; the last one is still shown. */
  readonly busy: Signal<boolean>;
  go(index: number): void;
}

export interface ListPages<T> extends PageView { readonly rows: Signal<T[]>; readonly total: Signal<number> }

/**
 * Pages of a list that is short enough to be loaded at once: staff, suppliers, one patient's files.
 * `reset`: when this changes (a search), the first page is shown again. On paper the whole list is printed.
 */
export function listPages<T>(all: () => readonly T[] | null | undefined, reset: () => unknown = () => null): ListPages<T> {
  const wanted = linkedSignal({ source: reset, computation: () => 0 }), items = computed(() => all() ?? []), paper = signal(false), app = inject(ApplicationRef);
  // The page is printed as it is when this returns.
  const print = (on: boolean) => () => { paper.set(on); app.tick(); };
  const before = print(true), after = print(false);
  addEventListener('beforeprint', before);
  addEventListener('afterprint', after);
  inject(DestroyRef).onDestroy(() => { removeEventListener('beforeprint', before); removeEventListener('afterprint', after); });
  const index = computed(() => Math.min(wanted(), Math.max(0, Math.ceil(items().length / PAGE_SIZE) - 1)));
  return {
    index, rows: computed(() => (paper() ? [...items()] : items().slice(index() * PAGE_SIZE, (index() + 1) * PAGE_SIZE))), total: computed(() => items().length),
    more: computed(() => (index() + 1) * PAGE_SIZE < items().length), busy: signal(false).asReadonly(), go: (i) => wanted.set(i),
  };
}

/** Where a page starts: `cursor` is the last row before it, `offset` their number. A list uses one of them. */
export interface PageStart { cursor: string | null; offset: number }
/** The three ways in which the server answers. */
type Answer<T> = { rows: T[]; total: number } | { rows: (T & { id: string })[]; more: boolean } | { items: T[]; nextCursor: string | null };
type RowOf<D> = D extends { rows: (infer T)[] } ? T : D extends { items: (infer T)[] } ? T : never;
/** The answer as a resource. It keeps the last page while the next one loads. */
export interface PageResource<D> extends Resource<D> {
  reload(): boolean;
  hasValue(this: D extends undefined ? this : never): this is PageResource<Exclude<D, undefined>>;
  hasValue(): boolean;
}
export interface ServerPages<D> extends PageView { readonly rows: Signal<RowOf<D>[]>; readonly data: PageResource<D | undefined> }
interface Place { index: number; /** Of each page up to this one. */ cursors: (string | null)[] }

/** Which page of which list was open, so that Back returns to it. In memory only. */
@Injectable({ providedIn: 'root' })
class OpenPages extends Map<string, Place> {}

/**
 * Pages of a list that can grow, one at a time from the server. `data` is a resource for rc-load-state; its value is the whole answer.
 * Another filter in `params` starts at the first page. While the next page loads the last one stays, so nothing jumps.
 */
export function serverPages<P, D extends object>(o: {
  params: () => P | undefined;
  load: (params: P, start: PageStart) => Promise<D>;
  /** Of a list whose answer names it differently. */
  total?: (data: D) => number;
}): ServerPages<D> {
  const open = inject(OpenPages), list = location.pathname;
  let back = inject(Router, { optional: true })?.currentNavigation()?.trigger === 'popstate';
  const filter = computed(() => { const p = o.params(); return p === undefined ? undefined : { p, key: JSON.stringify(p) }; }, { equal: (a, b) => a?.key === b?.key });
  const place = linkedSignal<typeof filter extends Signal<infer F> ? F : never, Place>({
    source: filter,
    computation: (f) => {
      const known = back && f ? open.get(`${list} ${f.key}`) : undefined;
      if (f) back = false;
      return known ?? { index: 0, cursors: [null] };
    },
  });
  const loaded = resource({
    params: () => { const f = filter(); return f && { ...f, at: place() }; },
    loader: async ({ params: { p, key, at } }) => ({ key, index: at.index, data: await o.load(p, { cursor: at.cursors[at.index], offset: at.index * PAGE_SIZE }) }),
  });
  const shown = linkedSignal<{ now: { key: string; index: number; data: D } | undefined; key?: string; failed: boolean }, { key: string; index: number; data: D } | undefined>({
    source: () => ({ now: loaded.hasValue() ? loaded.value() : undefined, key: filter()?.key, failed: !!loaded.error() }),
    computation: ({ now, key, failed }, last) => now ?? (failed || last?.value?.key !== key ? undefined : last?.value),
  });
  const page = computed(() => {
    const d = shown()?.data as Answer<RowOf<D>> | undefined;
    if (!d) return { rows: [], total: null, next: null };
    const rows = 'items' in d ? d.items : d.rows, total = o.total?.(d as D) ?? ('total' in d ? d.total : null);
    return { rows, total, next: 'items' in d ? d.nextCursor : 'more' in d && d.more ? (d.rows.at(-1)?.id ?? null) : null };
  });
  const index = computed(() => shown()?.index ?? 0), more = computed(() => { const { total, next } = page(); return total === null ? next !== null : (index() + 1) * PAGE_SIZE < total; });
  const go = (i: number): void => {
    const f = filter(), { cursors } = place();
    if (!f || loaded.isLoading() || i === index() || i < 0) return;
    const to = { index: i, cursors: i > index() ? [...cursors.slice(0, index() + 1), page().next] : cursors };
    place.set(to);
    open.set(`${list} ${f.key}`, to);
  };
  // Somebody removed the last rows of the last page.
  effect(() => { if (shown() && !loaded.isLoading() && index() > 0 && !page().rows.length) go(0); });
  const value = computed(() => shown()?.data);
  const data = { value, error: loaded.error, status: loaded.status, isLoading: loaded.isLoading, hasValue: () => value() !== undefined, reload: () => loaded.reload() };
  return { data: data as unknown as PageResource<D | undefined>, rows: computed(() => page().rows as RowOf<D>[]), index, total: computed(() => page().total), more, busy: loaded.isLoading, go };
}
