import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ToastService } from '@rivecore/web-core';
import { Field, InputDirective, Toasts } from '../index';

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
