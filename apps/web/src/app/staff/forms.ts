import { inject } from '@angular/core';
import type { AbstractControl, FormControl } from '@angular/forms';
import { I18n, ToastService } from '@rivecore/web-core';

/** Leaving a field empty means "no value", not empty text. */
export const orNull = (text: string) => text.trim() || null;

/** Ticks one entry of a list of checkboxes. */
export function toggle<T>(control: FormControl<T[]>, value: T, on: boolean): void {
  control.setValue(on ? [...control.value, value] : control.value.filter((v) => v !== value));
  control.markAsDirty();
  control.markAsTouched();
}
/** Fills a form from the server, but not over what someone is typing. */
export function refill(form: AbstractControl, value: unknown): void {
  if (!form.dirty) form.reset(value);
}

/** "Saved", and what went wrong when there is no form to say it. */
export function injectSaved() {
  const toasts = inject(ToastService), i18n = inject(I18n);
  return {
    saved: () => toasts.success(i18n.t('staff.saved')),
    failed: (e: unknown) => toasts.error((e as Error).message),
  };
}
