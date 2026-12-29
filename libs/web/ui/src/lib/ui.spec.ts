import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { listPages, ToastService } from '@rivecore/web-core';
import { FormControl } from '@angular/forms';
import { provideRouter } from '@angular/router';
import { Avatar, Field, InputDirective, Pager, type Period, TableCards, TabPage, TabPages, Toasts, ToothChart, type ToothMark, validWeek, WeekHours } from '../index';

@Component({
  selector: 'rc-host',
  imports: [Field, InputDirective],
  template: `<rc-field label="Phone" hint="With country code" [error]="error()" [required]="true"><input rcInput /></rc-field>`,
})
class Host {
  readonly error = signal('');
}

it('connects label, hint and error to the control', async () => {
  const f = TestBed.createComponent(Host);
  await f.whenStable();
  const root: HTMLElement = f.nativeElement;
  const input = root.querySelector('input') as HTMLInputElement;
  expect(root.querySelector('label')?.htmlFor).toBe(input.id);
  expect(input.getAttribute('aria-invalid')).toBeNull();
  f.componentInstance.error.set('Enter a phone number');
  await f.whenStable();
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(input.getAttribute('aria-required')).toBe('true');
  const described = input.getAttribute('aria-describedby')?.split(' ').map((id) => root.querySelector(`#${id}`)?.textContent?.trim());
  expect(described).toEqual(['Enter a phone number', 'With country code']);
});

it('keeps errors until dismissed; other messages leave by themselves', async () => {
  vi.useFakeTimers();
  try {
    const f = TestBed.createComponent(Toasts);
    const toasts = TestBed.inject(ToastService);
    toasts.success('Saved');
    toasts.error('Not saved');
    vi.advanceTimersByTime(60_000);
    f.detectChanges();
    expect([...f.nativeElement.querySelectorAll('p')].map((p: HTMLElement) => p.textContent)).toEqual(['Not saved']);
    f.nativeElement.querySelector('button').click();
    f.detectChanges();
    expect(f.nativeElement.querySelector('p')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('edits a week: a break, the same hours on another day, and what does not fit', async () => {
  const f = TestBed.createComponent(WeekHours);
  f.componentRef.setInput('empty', 'Closed');
  let value: readonly Period[] = [];
  f.componentInstance.registerOnChange((v) => (value = v));
  await f.whenStable();
  const root: HTMLElement = f.nativeElement;
  const day = (n: number) => root.querySelectorAll<HTMLElement>('[role=group]')[n - 1];
  const press = async (n: number, button: number) => {
    day(n).querySelectorAll<HTMLElement>('.actions button')[button].click();
    await f.whenStable();
  };
  const type = async (n: number, field: number, time: string) => {
    const input = day(n).querySelectorAll('input')[field];
    input.value = time;
    input.dispatchEvent(new Event('change'));
    await f.whenStable();
  };
  expect(day(1).querySelectorAll('.actions button')).toHaveLength(1); // nothing to copy yet
  await press(1, 0);
  await type(1, 1, '13:00');
  await press(1, 0);
  await press(2, 1);
  const hours = (weekday: number) => value.filter((p) => p.weekday === weekday).map((p) => `${p.from}-${p.to}`);
  expect([hours(1), hours(2), hours(3)]).toEqual([['09:00-13:00', '14:00-18:00'], ['09:00-13:00', '14:00-18:00'], []]);
  expect(validWeek(new FormControl(value))).toBeNull();
  await type(2, 2, '12:00');
  expect(root.querySelectorAll('[role=alert]')).toHaveLength(2);
  expect(validWeek(new FormControl(value))).toEqual({ week: true });
});

it('draws the teeth, says what they have, and works with the keyboard', async () => {
  const f = TestBed.createComponent(ToothChart), mark = (layer: ToothMark['layer'], slot = 'surface', symbol = 'fill'): ToothMark => ({ slot, symbol, surfaces: ['M'], layer, finding: false, label: `Filling M, ${layer}` });
  f.componentRef.setInput('label', 'Teeth');
  f.componentRef.setInput('describe', (t: number) => `tooth ${t}`);
  f.componentRef.setInput('marks', new Map([[16, [mark('there')]], [26, [mark('planned')]], [18, [mark('there', 'presence', 'cross')]]]));
  await f.whenStable();
  const root: HTMLElement = f.nativeElement, tooth = (n: number) => root.querySelector<HTMLElement>(`[data-tooth="${n}"]`) as HTMLElement;
  expect(root.querySelectorAll('button')).toHaveLength(32);
  expect(tooth(16).getAttribute('aria-label')).toBe('16, tooth 16; Filling M, there');
  // Mesial is towards the middle: to the right on the patient's right side, to the left on the other.
  const area = (n: number) => tooth(n).querySelector('.area')?.getAttribute('d');
  expect([area(16)?.startsWith('M38'), area(26)?.startsWith('M2')]).toEqual([true, true]);
  expect(tooth(18).querySelector('.gone')).not.toBeNull();
  // One stop for Tab; the arrows go from tooth to tooth and to the row below.
  expect([...root.querySelectorAll('[tabindex="0"]')]).toEqual([tooth(18)]);
  document.body.append(root);
  tooth(18).focus();
  for (const key of ['ArrowRight', 'ArrowDown']) document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key }));
  expect(document.activeElement).toBe(tooth(47));
  const tapped: number[] = [];
  f.componentInstance.toggled.subscribe((t) => tapped.push(t));
  tooth(47).click();
  f.componentRef.setInput('chosen', [47]);
  await f.whenStable();
  expect(tooth(47).getAttribute('aria-pressed')).toBe('true');
  expect(tapped).toEqual([47]);
});

@Component({
  selector: 'rc-tab-host',
  imports: [TabPage, TabPages],
  template: `<rc-tabs label="Clinic"><rc-tab-page key="a" label="Profile"><input /></rc-tab-page>@if (two()) {<rc-tab-page key="b" label="Plan">Plan</rc-tab-page>}</rc-tabs>`,
})
class TabHost {
  readonly two = signal(true);
}

it('shows one part of a page at a time, by click and by arrow key, and keeps what was typed', async () => {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const f = TestBed.createComponent(TabHost);
  await f.whenStable();
  const root: HTMLElement = f.nativeElement;
  const tabs = () => Array.from(root.querySelectorAll<HTMLButtonElement>('[role=tab]')), shown = () => Array.from(root.querySelectorAll<HTMLElement>('[role=tabpanel]')).filter((p) => !p.hidden).map((p) => p.id);
  expect(shown()).toEqual(['tab-a']);
  (root.querySelector('input') as HTMLInputElement).value = 'typed';
  tabs()[1].click();
  await vi.waitFor(() => { f.detectChanges(); expect(shown()).toEqual(['tab-b']); });
  expect(tabs().map((t) => [t.getAttribute('aria-selected'), t.tabIndex])).toEqual([['false', -1], ['true', 0]]);
  tabs()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await vi.waitFor(() => { f.detectChanges(); expect(shown()).toEqual(['tab-a']); });
  expect(root.querySelector('input')?.value).toBe('typed');
  // With one part left there is nothing to choose, so there are no tabs.
  f.componentInstance.two.set(false);
  await f.whenStable();
  expect(tabs()).toEqual([]);
  expect(root.querySelector('#tab-a')?.hasAttribute('role')).toBe(false);
});

@Component({
  selector: 'rc-table-host',
  imports: [TableCards],
  template: `<table class="rc-table"><thead><tr><th>Item</th><th>Batch</th><th>Price</th><th>Action</th></tr></thead>
    <tbody>@for (x of rows(); track x) {<tr><th>{{ x }}</th><td></td><td>$1.00</td><td><button>Edit</button></td></tr>}</tbody></table>`,
})
class TableHost {
  readonly rows = signal(['Gloves']);
}

it('names the cells of a table for its cards on a phone, also in rows that come later', async () => {
  const f = TestBed.createComponent(TableHost);
  await f.whenStable();
  const cells = (row: number) => Array.from((f.nativeElement as HTMLElement).querySelectorAll('tbody tr')[row].children).map((c) => [c.getAttribute('data-label'), c.hasAttribute('data-empty'), c.hasAttribute('data-actions')]);
  const expected = [[null, false, false], ['Batch', true, false], ['Price', false, false], [null, false, true]];
  expect(cells(0)).toEqual(expected);
  f.componentInstance.rows.set(['Gloves', 'Masks']);
  await f.whenStable();
  await vi.waitFor(() => expect(cells(1)).toEqual(expected));
});

it('makes initials of a name, without the title', async () => {
  const f = TestBed.createComponent(Avatar);
  const letters = async (name: string) => { f.componentRef.setInput('name', name); await f.whenStable(); return (f.nativeElement as HTMLElement).dataset['letters']; };
  expect(await letters('Dr Dana van Dentist')).toBe('DD');
  expect(await letters('Élodie')).toBe('É');
});

@Component({ selector: 'rc-listed', imports: [Pager], template: `<ul>@for (n of pages.rows(); track n) {<li>{{ n }}</li>}</ul><rc-pager [of]="pages" />` })
class Listed {
  readonly count = signal(60);
  readonly search = signal('');
  readonly pages = listPages(() => Array.from({ length: this.count() }, (_, i) => i + 1), this.search);
}

it('shows a list in pages, starts again after a search, and prints all of it', async () => {
  Element.prototype.scrollIntoView = vi.fn(); // jsdom has none
  const f = TestBed.createComponent(Listed), root: HTMLElement = f.nativeElement;
  const shown = () => { const all = [...root.querySelectorAll('li')].map((li) => Number(li.textContent)); return [all[0], all.at(-1)]; };
  const press = async (name: string) => { (root.querySelector(`button.${name}`) as HTMLElement).click(); await f.whenStable(); };
  await f.whenStable();
  expect(shown()).toEqual([1, 25]);
  await press('back'); // already the first
  expect(shown()).toEqual([1, 25]);
  await press('next');
  await press('next');
  await press('next'); // there is no fourth
  expect(shown()).toEqual([51, 60]);
  expect(root.querySelector('[aria-current=page]')?.textContent?.trim()).toBe('3');
  dispatchEvent(new Event('beforeprint'));
  expect(shown()).toEqual([1, 60]);
  dispatchEvent(new Event('afterprint'));
  expect(shown()).toEqual([51, 60]);
  f.componentInstance.count.set(30); // rows were removed: the last page that is left
  await f.whenStable();
  expect(shown()).toEqual([26, 30]);
  f.componentInstance.search.set('a');
  await f.whenStable();
  expect(shown()).toEqual([1, 25]);
  f.componentInstance.count.set(25);
  await f.whenStable();
  expect(root.querySelector('rc-pager button')).toBeNull();
});
