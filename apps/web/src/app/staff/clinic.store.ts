import { HttpClient } from '@angular/common/http';
import { DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { API_BASE, type Clinic } from '@rivecore/contracts';
import { ApiError } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

/** The signed-in person's clinic: name, look, modules, permissions. */
@Injectable({ providedIn: 'root' })
export class ClinicStore {
  readonly clinic = signal<Clinic | null>(null);
  private readonly http = inject(HttpClient);
  private readonly root = inject(DOCUMENT).documentElement;

  async load(): Promise<void> {
    const clinic = await firstValueFrom(this.http.get<Clinic>(`${API_BASE}/staff/clinic`));
    this.clinic.set(clinic);
    this.root.dataset['theme'] = clinic.theme;
  }
}

/** Loads the clinic before the first page; a suspended clinic gets the notice instead. */
export const clinicLoaded: CanActivateFn = async () => {
  const router = inject(Router);
  const store = inject(ClinicStore);
  try {
    await store.load();
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'tenant_suspended') return router.createUrlTree(['/suspended']);
    throw e;
  }
};
