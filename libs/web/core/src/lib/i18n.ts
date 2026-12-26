import { inject, Injectable, Pipe, type PipeTransform, signal } from '@angular/core';

/**
 * Text from language files (rule U-7). Each area adds its own file when it loads, so the
 * files are lazy like the code. Whole sentences with {placeholders}; never joined fragments.
 */
@Injectable({ providedIn: 'root' })
export class I18n {
  private readonly texts = signal<Readonly<Record<string, string>>>({});

  add(texts: Record<string, string>): void {
    this.texts.update((all) => ({ ...all, ...texts }));
  }
  /** A missing key shows itself, so it is noticed in development and harmless in production. */
  t(key: string, values: Record<string, string | number> = {}): string {
    return (this.texts()[key] ?? key).replace(/\{(\w+)\}/g, (whole, name) => String(values[name] ?? whole));
  }
}

/** Impure on purpose: the text may arrive after the key does. The lookup is one property read. */
@Pipe({ name: 't', pure: false })
export class TranslatePipe implements PipeTransform {
  private readonly i18n = inject(I18n);
  transform = (key: string, values?: Record<string, string | number>) => this.i18n.t(key, values);
}
