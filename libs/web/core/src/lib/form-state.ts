import { afterNextRender, DOCUMENT, inject, Injector, signal } from '@angular/core';
import type { AbstractControl } from '@angular/forms';
import { ApiError } from './api';
import { I18n } from './i18n';

/**
 * Behaviour every form shares (docs 7.8): errors next to the field after leaving it or
 * sending, the server's own field messages, one summary, a busy state, nothing cleared.
 * Create it in a field initialiser: `readonly state = new FormState(this.form)`.
 */
export class FormState {
  readonly busy = signal(false);
  /** Message for the top of the form. */
  readonly summary = signal('');
  readonly requestId = signal<string | undefined>(undefined);
  private readonly failure = signal<ApiError | null>(null);
  private readonly sent = signal(false);
  private readonly i18n = inject(I18n);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  constructor(private readonly form: AbstractControl) {}

  error(field: string): string {
    const fromServer = this.failure()?.fieldError(field);
    if (fromServer) return fromServer;
    const c = this.form.get(field);
    if (!c?.errors || !(this.sent() || c.touched)) return '';
    const e = c.errors;
    if (e['required']) return this.i18n.t('error.required');
    if (e['email']) return this.i18n.t('error.email');
    if (e['minlength']) return this.i18n.t('error.minLength', { n: e['minlength'].requiredLength });
    if (e['min'] || e['max']) return this.i18n.t('error.range', { min: e['min']?.min ?? 1, max: e['max']?.max ?? '10,000,000' });
    return this.i18n.t('error.format');
  }

  /** Runs `work` if the form is valid. Returns its result, or undefined after showing what went wrong. */
  async submit<T>(work: () => Promise<T>): Promise<T | undefined> {
    if (this.busy()) return undefined;
    this.reset();
    this.sent.set(true);
    if (this.form.invalid) {
      this.fail(this.i18n.t('error.fields'));
      return undefined;
    }
    this.busy.set(true);
    try {
      const result = await work();
      this.sent.set(false);
      this.form.markAsPristine();
      return result;
    } catch (e) {
      const known = e instanceof ApiError ? e : new ApiError(0, 'unexpected', this.i18n.t('error.unexpected'));
      this.failure.set(known);
      this.fail(known.message, known.status >= 500 ? known.requestId : undefined);
      return undefined;
    } finally {
      this.busy.set(false);
    }
  }
  reset(): void {
    this.failure.set(null);
    this.sent.set(false);
    this.summary.set('');
    this.requestId.set(undefined);
  }
  private fail(message: string, requestId?: string): void {
    this.summary.set(message);
    this.requestId.set(requestId);
    // Take the person to the first field that needs attention.
    afterNextRender({ read: () => this.document.querySelector<HTMLElement>('form [aria-invalid="true"]')?.focus() }, { injector: this.injector });
  }
}
