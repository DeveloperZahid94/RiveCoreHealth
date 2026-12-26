import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ToastService } from '@rivecore/web-core';
import { FormControl } from '@angular/forms';
import { Field, InputDirective, type Period, Toasts, validWeek, WeekHours } from '../index';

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
