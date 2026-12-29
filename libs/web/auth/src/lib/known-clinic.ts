import { Injectable, signal } from '@angular/core';

/** What the sign-in page shows of the clinic this device was last signed in to. Nothing about a person. */
export interface Known { name: string; theme: string; teeth: boolean; /** Of its website, when it has one. */ slug: string | null }
const KEY = 'rc-known-clinic';

function read(): Known | null {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return k && typeof k.name === 'string' && typeof k.theme === 'string' ? { name: k.name, theme: k.theme, teeth: k.teeth === true, slug: typeof k.slug === 'string' && /^[a-z0-9-]{3,50}$/.test(k.slug) ? k.slug : null } : null;
  } catch { return null; }
}

/** Before signing in nobody can say which clinic a person belongs to: the device remembers it. */
@Injectable({ providedIn: 'root' })
export class KnownClinic {
  readonly clinic = signal(read());
  keep({ name, theme, teeth, slug }: Known): void {
    this.clinic.set({ name, theme, teeth, slug });
    try { localStorage.setItem(KEY, JSON.stringify(this.clinic())); } catch { /* a nicety, not a need */ }
  }
  forget(): void {
    this.clinic.set(null);
    try { localStorage.removeItem(KEY); } catch { /* the same */ }
  }
}
